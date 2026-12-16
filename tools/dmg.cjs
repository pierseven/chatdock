'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assemble } = require('./bundle.cjs');
const { archiveBundle, notarizeArtifact } = require('./distribution.cjs');
const { isUpdateRepository } = require('../desktop/updates.cjs');
const { signingConfig } = require('./signing-config.cjs');
const { githubReleaseAssets } = require('./github-release.cjs');
const { productName, version, bundleIdentifier } = require('../package.json');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const run = (binary, args) => execFileSync(binary, args, { cwd: root, stdio: 'inherit' });

async function createDiskImage() {
  if (process.platform !== 'darwin') throw new Error('La création du DMG nécessite macOS.');
  const githubAssets = process.argv.includes('--github-assets');
  const notarize = githubAssets || process.argv.includes('--notarize');
  const release = notarize || process.argv.includes('--release');
  const updateRepository = githubAssets ? process.env.CHATDOCK_UPDATE_REPOSITORY?.trim() : undefined;
  if (githubAssets && !isUpdateRepository(updateRepository)) {
    throw new Error('Indiquez le dépôt GitHub public au format OWNER/REPO dans CHATDOCK_UPDATE_REPOSITORY.');
  }

  const { notaryProfile: profile } = signingConfig();
  if (notarize && !profile) throw new Error('Indiquez le profil de notarisation dans signing.local.json ou CHATDOCK_NOTARY_PROFILE.');
  const kind = release ? 'release' : 'apple-development';
  const prefix = `${productName}-${version}-darwin-${process.arch}`;
  const github = githubReleaseAssets(process.arch);
  const name = githubAssets ? github.dmg : `${prefix}-${notarize ? 'notarized' : kind}.dmg`;
  const { zip: archive } = github;
  const outputDirectory = githubAssets ? path.join(dist, github.directory) : dist;
  if (githubAssets && fs.existsSync(outputDirectory)) {
    throw new Error(`Des fichiers de publication existent déjà dans ${outputDirectory}. Déplacez-les avant de reconstruire cette version.`);
  }

  fs.mkdirSync(dist, { recursive: true });
  const working = fs.mkdtempSync(path.join(dist, '.dmg-'));
  try {
    const payload = fs.mkdtempSync(path.join(os.tmpdir(), 'chatdock-dmg-'));
    try {
      const { bundle, signingIdentity } = await assemble({
        release, notarize: githubAssets, install: false, updateRepository,
        outputDirectory: githubAssets ? payload : undefined,
      });
      if (!githubAssets) run('/usr/bin/ditto', [bundle, path.join(payload, `${productName}.app`)]);
      fs.symlinkSync('/Applications', path.join(payload, 'Applications'));

      const assets = path.join(working, 'assets');
      fs.mkdirSync(assets);
      const image = path.join(assets, name);
      run('/usr/bin/hdiutil', ['create', '-volname', productName, '-fs', 'HFS+', '-format', 'UDZO',
        '-srcfolder', payload, image]);
      if (release) {
        run('/usr/bin/codesign', ['--sign', signingIdentity, '--timestamp', '--identifier', `${bundleIdentifier}.dmg`, image]);
        run('/usr/bin/codesign', ['--verify', '--strict', image]);
      }
      if (notarize) {
        notarizeArtifact(image, image, profile);
        run('/usr/bin/xcrun', ['stapler', 'validate', image]);
      }
      run('/usr/bin/hdiutil', ['verify', image]);

      if (githubAssets) {
        // Use the same signed and stapled app as the DMG for the update archive.
        const zip = path.join(assets, archive);
        archiveBundle(bundle, zip);
        run('/usr/bin/unzip', ['-tq', zip]);
        fs.renameSync(assets, outputDirectory);
        console.log(path.join(outputDirectory, archive));
      } else {
        fs.renameSync(image, path.join(outputDirectory, name));
      }
      console.log(path.join(outputDirectory, name));
    } finally {
      fs.rmSync(payload, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(working, { recursive: true, force: true });
  }
}

createDiskImage().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
