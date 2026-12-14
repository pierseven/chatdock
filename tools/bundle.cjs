'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LANGUAGES, localization } = require('../desktop/localization.cjs');
const { isUpdateRepository } = require('../desktop/updates.cjs');
const { developerIdentity, localDevelopmentIdentity, signBundle, notarizeBundle } = require('./distribution.cjs');
const { verifiedElectronArchive } = require('./electron-cache.cjs');
const { signingConfig } = require('./signing-config.cjs');

const root = path.resolve(__dirname, '..');
const version = '45.6.2';
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const metadata = require('../package.json');
const name = metadata.productName;
const identifier = metadata.bundleIdentifier;
const cache = path.join(root, '.electron-cache');
const bundleName = `${name}.app`;

function run(program, arguments_, options = {}) {
  execFileSync(program, arguments_, { stdio: 'inherit', ...options });
}

function installLocal(bundle, identity, swiftOptions) {
  const directory = path.join(os.homedir(), 'Applications');
  fs.mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, bundleName);
  const existing = fs.lstatSync(destination, { throwIfNoEntry: false });
  const requirement = `-R=identifier "${identifier}" and anchor apple generic and certificate leaf = H"${identity}"`;
  if (existing) {
    if (!existing.isDirectory()) throw new Error(`Installation interrompue : ${destination} n’est pas un dossier d’application.`);
    // Never replace a different application with the same filename.
    try { run('/usr/bin/codesign', ['--verify', requirement, destination]); }
    catch {
      throw new Error(`Copie existante conservée : son identité diffère. Quittez ChatDock et déplacez ${destination} dans un dossier de sauvegarde avant de relancer npm run bundle.`);
    }
  }
  const scratch = fs.mkdtempSync(path.join(directory, '.chatdock-install-'));
  try {
    const staged = path.join(scratch, bundleName);
    run('/usr/bin/ditto', [bundle, staged]);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
    run('/usr/bin/codesign', ['--verify', requirement, staged]);
    // Keep the installed version intact until its verified replacement is ready.
    run('/usr/bin/swift', [path.join(__dirname, 'install-local.swift'), staged, destination,
      existing ? 'swap' : 'create'], swiftOptions);
    console.log(`Installée : ${destination}`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function replace(plist, key, value) {
  run('/usr/bin/plutil', ['-replace', key, '-string', value, plist]);
}

function compilePermissions(destination) {
  const toolchain = path.resolve(path.dirname(fs.realpathSync(process.execPath)), '..');
  const installPrefix = process.config.variables.node_prefix;
  const include = [toolchain, installPrefix, '/opt/homebrew', '/usr/local']
    .filter(Boolean)
    .map(prefix => path.join(prefix, 'include', 'node'))
    .find(directory => fs.existsSync(path.join(directory, 'node_api.h')));
  if (!include) throw new Error('Les en-têtes Node.js sont nécessaires pour compiler les autorisations macOS.');
  run('/usr/bin/xcrun', ['clang', '-arch', arch === 'arm64' ? 'arm64' : 'x86_64',
    '-mmacosx-version-min=12.0', '-fobjc-arc', '-bundle', '-undefined', 'dynamic_lookup', '-I', include,
    '-framework', 'AppKit', '-framework', 'CoreGraphics', '-framework', 'CoreBluetooth', '-framework', 'IOBluetooth',
    path.join(__dirname, 'permissions.m'), path.join(__dirname, 'reload-button.m'), '-o', destination]);
}

function writePermissionDescriptions(plist, resources) {
  const keys = {
    NSCameraUsageDescription: 'cameraUsage',
    NSMicrophoneUsageDescription: 'microphoneUsage',
    NSBluetoothAlwaysUsageDescription: 'bluetoothUsage',
    NSScreenCaptureUsageDescription: 'screenCaptureUsage',
  };
  const defaults = localization('en').strings;
  for (const [key, message] of Object.entries(keys)) replace(plist, key, defaults[message]);
  for (const language of LANGUAGES.filter(value => value !== 'system')) {
    const directory = path.join(resources, `${language}.lproj`);
    const { strings } = localization(language);
    fs.mkdirSync(directory, { recursive: true });
    const descriptions = Object.entries(keys)
      .map(([key, message]) => `"${key}" = ${JSON.stringify(strings[message])};`).join('\n');
    fs.writeFileSync(path.join(directory, 'InfoPlist.strings'), descriptions + '\n');
  }
}

function writeIcns(iconset, destination) {
  function chunk(type, bytes) {
    const header = Buffer.alloc(8);
    header.write(type, 0, 'ascii');
    header.writeUInt32BE(bytes.length + header.length, 4);
    return Buffer.concat([header, bytes]);
  }

  const images = [
    ['icp4', '16x16'], ['icp5', '32x32'], ['icp6', '32x32@2x'],
    ['ic07', '128x128'], ['ic08', '256x256'], ['ic09', '512x512'], ['ic10', '512x512@2x'],
    ['ic11', '16x16@2x'], ['ic12', '32x32@2x'], ['ic13', '128x128@2x'], ['ic14', '256x256@2x'],
  ].map(([type, size]) => chunk(type, fs.readFileSync(path.join(iconset, `icon_${size}.png`))));
  fs.writeFileSync(destination, chunk('icns', Buffer.concat(images)));
}

function encryptSessionCookies(frameworks) {
  const file = path.join(frameworks, 'Electron Framework.framework', 'Electron Framework');
  const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
  const binary = fs.readFileSync(file);
  const marker = binary.indexOf(sentinel);
  const header = marker + sentinel.length;
  const cookieFuse = header + 3; // Two header bytes, then the second Electron v1 fuse.
  if (marker < 0 || binary.indexOf(sentinel, header) >= 0
      || binary[header] !== 1 || binary[header + 1] < 2
      || ![0x30, 0x31].includes(binary[cookieFuse])) {
    throw new Error('Le réglage de chiffrement des sessions Electron est introuvable.');
  }
  const handle = fs.openSync(file, 'r+');
  try {
    fs.writeSync(handle, Buffer.from('1'), 0, 1, cookieFuse);
  } finally {
    fs.closeSync(handle);
  }
}

async function assemble({ release: releaseRequested = false, notarize = false,
  contributor = false, install = true, updateRepository, outputDirectory } = {}) {
  if (process.platform !== 'darwin') throw new Error('Cet assemblage nécessite macOS.');
  const release = releaseRequested || notarize;
  if (release && contributor) throw new Error('Le mode contributeur est incompatible avec une distribution officielle.');
  if (updateRepository !== undefined && (!notarize || !isUpdateRepository(updateRepository))) {
    throw new Error('Les mises à jour nécessitent un dépôt GitHub OWNER/REPO et une app notarisée.');
  }
  const kind = contributor ? 'contributor' : release ? 'release' : 'apple-development';
  const output = outputDirectory ?? path.join(root, 'dist', `${name}-${metadata.version}-darwin-${arch}-${kind}`);
  const config = contributor ? {} : signingConfig();
  const notaryProfile = config.notaryProfile;
  if (notarize && !notaryProfile) {
    throw new Error('Indiquez le profil de notarisation dans signing.local.json ou CHATDOCK_NOTARY_PROFILE.');
  }
  const signingIdentity = contributor ? '-' : release ? developerIdentity(config.releaseIdentity)
    : localDevelopmentIdentity(config.developmentSHA1);
  const archive = await verifiedElectronArchive(cache, version, arch);

  // Sign the complete bundle before moving it into a potentially synced Documents folder.
  const staging = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'chatdock-bundle-'));
  try {
    // Keep Swift's module cache independent of how the checkout path is spelled.
    const swiftOptions = { env: { ...process.env, CLANG_MODULE_CACHE_PATH: path.join(staging, 'swift-module-cache') } };
    run('/usr/bin/ditto', ['-x', '-k', archive, staging]);
    const extracted = path.join(staging, 'Electron.app');
    const bundle = path.join(staging, bundleName);
    fs.renameSync(extracted, bundle);
    const contents = path.join(bundle, 'Contents');
    const resources = path.join(contents, 'Resources');
    fs.copyFileSync(path.join(root, 'LICENSE'), path.join(resources, 'LICENSE.chatdock.txt'));
    // Keep the license notices shipped alongside the upstream Electron bundle.
    fs.copyFileSync(path.join(staging, 'LICENSE'), path.join(resources, 'LICENSE.electron.txt'));
    fs.copyFileSync(path.join(staging, 'LICENSES.chromium.html'), path.join(resources, 'LICENSES.chromium.html'));
    const plist = path.join(contents, 'Info.plist');
    const desktop = path.join(resources, 'app', 'desktop');

    fs.renameSync(path.join(contents, 'MacOS', 'Electron'), path.join(contents, 'MacOS', name));
    replace(plist, 'CFBundleExecutable', name);
    replace(plist, 'CFBundleName', name);
    replace(plist, 'CFBundleDisplayName', name);
    replace(plist, 'CFBundleIdentifier', identifier);
    replace(plist, 'CFBundleShortVersionString', metadata.version);
    replace(plist, 'CFBundleVersion', metadata.version);
    replace(plist, 'CFBundleIconFile', 'ChatDock.icns');
    writePermissionDescriptions(plist, resources);

    const frameworks = path.join(contents, 'Frameworks');
    const helpers = fs.readdirSync(frameworks).filter(item => item.startsWith('Electron Helper') && item.endsWith('.app'));
    for (const helper of helpers) {
      const currentName = path.basename(helper, '.app');
      const newName = currentName.replace(/^Electron/, name);
      const helperContents = path.join(frameworks, helper, 'Contents');
      const helperPlist = path.join(helperContents, 'Info.plist');
      fs.renameSync(path.join(helperContents, 'MacOS', currentName), path.join(helperContents, 'MacOS', newName));
      replace(helperPlist, 'CFBundleExecutable', newName);
      replace(helperPlist, 'CFBundleName', newName);
      replace(helperPlist, 'CFBundleDisplayName', newName);
      const suffix = ['GPU', 'Plugin', 'Renderer'].find(kind => currentName.endsWith(`(${kind})`));
      replace(helperPlist, 'CFBundleIdentifier', `${identifier}.helper${suffix ? '.' + suffix.toLowerCase() : ''}`);
      fs.renameSync(path.join(frameworks, helper), path.join(frameworks, `${newName}.app`));
    }

    fs.mkdirSync(desktop, { recursive: true });
    const sources = path.join(root, 'desktop');
    for (const file of fs.readdirSync(sources)) {
      if (!file.endsWith('.test.cjs') && /\.(cjs|html|css)$/.test(file)) {
        fs.copyFileSync(path.join(sources, file), path.join(desktop, file));
      }
    }
    const nativeModule = path.join(desktop, 'permissions.node');
    compilePermissions(nativeModule);
    const { name: packageName, productName, version: packageVersion, main } = metadata;
    fs.writeFileSync(path.join(resources, 'app', 'package.json'),
      JSON.stringify({ name: packageName, productName, version: packageVersion, main,
        ...(updateRepository ? { updateRepository } : {}),
        ...(contributor ? { contributorBuild: true } : {}) }));
    const iconset = path.join(staging, 'ChatDock.iconset');
    run('/usr/bin/swift', [path.join(__dirname, 'draw-icon.swift'),
      path.join(desktop, 'icon.png'), iconset, path.join(desktop, 'icon-dark.png')], swiftOptions);
    writeIcns(iconset, path.join(resources, 'ChatDock.icns'));
    encryptSessionCookies(frameworks);
    signBundle(bundle, nativeModule, signingIdentity, release);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
    if (!contributor) run('/usr/bin/codesign', ['--verify',
      `-R=identifier "${identifier}" and anchor apple generic and certificate leaf[subject.OU] = "${metadata.chatdockSigning.teamID}" and certificate leaf = H"${signingIdentity}"`, bundle]);
    if (notarize) notarizeBundle(bundle, path.join(staging, 'ChatDock.zip'), notaryProfile);

    fs.mkdirSync(output, { recursive: true });
    const destination = path.join(output, bundleName);
    fs.rmSync(destination, { recursive: true, force: true });
    run('/usr/bin/ditto', [bundle, destination]);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', destination]);
    if (!release && !contributor && install) {
      installLocal(bundle, signingIdentity, swiftOptions);
    }
    if (notarize) run('/usr/bin/xcrun', ['stapler', 'validate', destination]);
    console.log(destination);
    return { bundle: destination, signingIdentity };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

if (require.main === module) {
  assemble({
    notarize: process.argv.includes('--notarize'),
    release: process.argv.includes('--release'),
    contributor: process.argv.includes('--contributor'),
    install: !process.argv.includes('--no-install'),
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { assemble };
