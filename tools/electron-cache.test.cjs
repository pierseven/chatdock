'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { verifiedElectronArchive } = require('./electron-cache.cjs');

const version = '1.2.3';
const arch = 'arm64';
const archiveName = `electron-v${version}-darwin-${arch}.zip`;
const manifestName = 'SHASUMS256.txt';
const archive = 'verified Electron archive fixture';
const sha = createHash('sha256').update(archive).digest('hex');
const manifest = `${sha} *${archiveName}\n`;

async function fixture(t) {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'chatdock-cache-test-'));
  t.after(() => fs.rm(cache, { recursive: true, force: true }));
  const calls = [];
  const files = { [manifestName]: manifest, [archiveName]: archive };
  const verify = () => verifiedElectronArchive(cache, version, arch, async (requestedVersion, file, destination) => {
    assert.equal(requestedVersion, version);
    calls.push(file);
    await fs.writeFile(destination, files[file]);
  });
  return { cache, calls, files, verify };
}

test('reuses an archive verified against the cached checksum without downloading', async t => {
  const { cache, calls, verify } = await fixture(t);
  const file = path.join(cache, archiveName);
  await fs.writeFile(file, archive);
  await fs.writeFile(path.join(cache, manifestName), manifest);
  assert.equal(await verify(), file);
  assert.deepEqual(calls, []);
});

test('replaces a corrupt archive with a verified download', async t => {
  const { cache, calls, verify } = await fixture(t);
  await fs.writeFile(path.join(cache, archiveName), 'truncated copy');
  await fs.writeFile(path.join(cache, manifestName), manifest);
  assert.equal(await fs.readFile(await verify(), 'utf8'), archive);
  assert.deepEqual(calls, [manifestName, archiveName]);
});

test('repairs a corrupt checksum without redownloading a sound archive', async t => {
  const { cache, calls, verify } = await fixture(t);
  await fs.writeFile(path.join(cache, archiveName), archive);
  await fs.writeFile(path.join(cache, manifestName), 'invalid checksum');
  await verify();
  assert.deepEqual(calls, [manifestName]);
  assert.equal(await fs.readFile(path.join(cache, manifestName), 'utf8'), manifest);
});

test('rejects a corrupt download and clears temporary files before the next attempt', async t => {
  const { cache, files, verify } = await fixture(t);
  files[archiveName] = 'corrupt download';
  await assert.rejects(verify(), /SHA-256/);
  assert.deepEqual(await fs.readdir(cache), []);
  files[archiveName] = archive;
  assert.equal(await fs.readFile(await verify(), 'utf8'), archive);
});
