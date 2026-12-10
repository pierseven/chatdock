'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');

const manifestName = 'SHASUMS256.txt';

function downloadReleaseFile(version, file, destination) {
  execFileSync('/usr/bin/curl', ['-fsSL', '--retry', '2', '-o', destination,
    `https://github.com/electron/electron/releases/download/v${version}/${file}`], { stdio: 'inherit' });
}

async function expectedHash(manifest, zip) {
  let contents;
  try { contents = await fs.readFile(manifest, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  for (const line of contents.split(/\r?\n/)) {
    const [sum, file] = line.trim().split(/\s+/);
    if (file?.replace(/^\*/, '') === zip && /^[0-9a-f]{64}$/i.test(sum)) {
      return sum.toLowerCase();
    }
  }
  return undefined;
}

async function archiveHash(file) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(file)) hash.update(chunk);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  return hash.digest('hex');
}

async function verifiedElectronArchive(cache, version, arch, download = downloadReleaseFile) {
  const zip = `electron-v${version}-darwin-${arch}.zip`;
  const archive = path.join(cache, zip);
  const manifest = path.join(cache, manifestName);
  const cachedHash = await archiveHash(archive);
  if (cachedHash && cachedHash === await expectedHash(manifest, zip)) return archive;

  await fs.mkdir(cache, { recursive: true });
  const pending = await fs.mkdtemp(path.join(cache, '.electron-download-'));
  try {
    const freshManifest = path.join(pending, manifestName);
    await download(version, manifestName, freshManifest);
    const expected = await expectedHash(freshManifest, zip);
    if (!expected) throw new Error(`La somme SHA-256 officielle d’Electron manque pour ${zip}.`);

    if (cachedHash !== expected) {
      const freshArchive = path.join(pending, zip);
      await download(version, zip, freshArchive);
      if (await archiveHash(freshArchive) !== expected) {
        throw new Error(`L’archive Electron téléchargée ne correspond pas à sa somme SHA-256 (${zip}).`);
      }
      await fs.rename(freshArchive, archive);
    }
    await fs.rename(freshManifest, manifest);
    return archive;
  } finally {
    await fs.rm(pending, { recursive: true, force: true });
  }
}

module.exports = { verifiedElectronArchive };
