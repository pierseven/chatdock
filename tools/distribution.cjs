'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chatdockSigning } = require('../package.json');

const appEntitlements = path.join(__dirname, 'distribution-entitlements.plist');
const machOMagic = new Set([
  0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe,
  0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca,
]);

function signingIdentities() {
  return execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
}

function localDevelopmentIdentity(fingerprint, listing) {
  if (!/^[0-9A-F]{40}$/.test(fingerprint)) throw new Error('Empreinte Apple Development requise dans signing.local.json ou CHATDOCK_DEV_SIGN_IDENTITY. Sans certificat, utilisez npm run bundle:contributor.');
  const identities = (listing ?? signingIdentities()).matchAll(/^\s*\d+\) ([0-9A-F]{40}) "Apple Development: [^"\r\n]+"\s*$/gim);
  for (const [, hash] of identities) {
    if (hash.toUpperCase() === fingerprint) return fingerprint;
  }
  throw new Error(`Identité Apple Development de Dunder Mifflin Capital (${fingerprint}) indisponible. Vérifiez le certificat et sa clé privée dans le trousseau.`);
}

function developerIdentity(requested, listing = signingIdentities()) {
  const available = [...listing.matchAll(/^\s*\d+\) ([a-f0-9]{40}) "(Developer ID Application: [^"\r\n]+)"\s*$/gim)]
    .filter(([, , name]) => name.endsWith(`(${chatdockSigning.teamID})`));
  const candidates = requested ? available.filter(([, hash, name]) =>
    hash === requested.toUpperCase() || name === requested) : available;
  if (candidates.length === 0) {
    throw new Error(`Aucune identité Developer ID Application utilisable pour l’équipe ${chatdockSigning.teamID}. Vérifiez le certificat et sa clé privée dans le trousseau.`);
  }
  if (candidates.length > 1) {
    throw new Error('Plusieurs certificats Developer ID Application sont disponibles. Indiquez celui de ChatDock dans signing.local.json ou CHATDOCK_SIGN_IDENTITY.');
  }
  return candidates[0][1];
}

function isMachO(file) {
  const header = Buffer.alloc(4);
  const fd = fs.openSync(file, 'r');
  try {
    return fs.readSync(fd, header, 0, header.length, 0) === header.length && machOMagic.has(header.readUInt32BE());
  } finally {
    fs.closeSync(fd);
  }
}

function signBundle(bundle, nativeModule, identity, release) {
  function sign(file, entitlements) {
    const options = ['--force', '--sign', identity];
    if (release) options.push('--timestamp', '--options', 'runtime');
    else options.push('--timestamp=none');
    if (release && entitlements) options.push('--entitlements', entitlements);
    execFileSync('/usr/bin/codesign', [...options, file], { stdio: 'inherit' });
  }

  const frameworks = path.join(bundle, 'Contents', 'Frameworks');
  const entries = fs.readdirSync(frameworks);
  sign(nativeModule);
  for (const entry of entries.filter(name => name.endsWith('.framework'))) {
    const framework = path.join(frameworks, entry);
    const version = fs.realpathSync(path.join(framework, 'Versions', 'Current'));
    const mainBinary = path.join(version, path.basename(entry, '.framework'));
    for (const child of fs.readdirSync(version, { recursive: true, withFileTypes: true })) {
      if (!child.isFile()) continue;
      const file = path.join(child.parentPath, child.name);
      if (file !== mainBinary && isMachO(file)) sign(file);
    }
    sign(framework);
  }
  for (const helper of entries.filter(name => name.endsWith('.app'))) {
    sign(path.join(frameworks, helper), appEntitlements);
  }
  sign(bundle, appEntitlements);
}

function archiveBundle(bundle, archive) {
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, archive], { stdio: 'inherit' });
}

function notarizeBundle(bundle, archive, profile) {
  archiveBundle(bundle, archive);
  notarizeArtifact(archive, bundle, profile);
}

function notarizeArtifact(upload, stapleTarget, profile) {
  const result = JSON.parse(execFileSync('/usr/bin/xcrun', [
    'notarytool', 'submit', upload, '--keychain-profile', profile,
    '--wait', '--timeout', '15m', '--output-format', 'json',
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  if (result.status !== 'Accepted') {
    throw new Error(`Notarisation Apple ${result.status ?? 'sans résultat'} (${result.id ?? 'identifiant indisponible'}).`);
  }
  execFileSync('/usr/bin/xcrun', ['stapler', 'staple', stapleTarget], { stdio: 'inherit' });
}

module.exports = { developerIdentity, localDevelopmentIdentity, signBundle, archiveBundle, notarizeArtifact, notarizeBundle };
