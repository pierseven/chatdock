'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { signingConfig } = require('./signing-config.cjs');

function configPath(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatdock-signing-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'signing.local.json');
}

test('a checkout without local settings has no credentials or default identity', t => {
  assert.deepEqual(signingConfig(configPath(t), {}), {
    developmentSHA1: '', releaseIdentity: '', notaryProfile: '',
  });
});

test('local choices are normalized and environment overrides apply per field', t => {
  const file = configPath(t);
  fs.writeFileSync(file, JSON.stringify({
    developmentSHA1: 'a'.repeat(40), releaseIdentity: ' local identity ', notaryProfile: 'local',
  }));
  assert.deepEqual(signingConfig(file, { CHATDOCK_NOTARY_PROFILE: ' ci ' }), {
    developmentSHA1: 'A'.repeat(40), releaseIdentity: 'local identity', notaryProfile: 'ci',
  });
  assert.deepEqual(signingConfig(file, {
    CHATDOCK_DEV_SIGN_IDENTITY: 'b'.repeat(40), CHATDOCK_SIGN_IDENTITY: 'ci identity',
  }), { developmentSHA1: 'B'.repeat(40), releaseIdentity: 'ci identity', notaryProfile: 'local' });
});

test('invalid selectors and unknown local settings are rejected', t => {
  const file = configPath(t);
  for (const value of ['[]', 'null', '{"password":"example"}', '{"notaryProfile":42}', '{']) {
    fs.writeFileSync(file, value);
    assert.throws(() => signingConfig(file, {}));
  }
  fs.writeFileSync(file, '{"developmentSHA1":"wrong"}');
  assert.throws(() => signingConfig(file, {}), /Empreinte/);
});

test('a contributor build cannot select either distribution mode', { skip: process.platform !== 'darwin' }, () => {
  for (const option of ['--release', '--notarize']) {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'bundle.cjs'), '--contributor', option], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /incompatible/);
  }
});

test('update metadata requires notarization even when a release signing mode is requested',
  { skip: process.platform !== 'darwin' }, async () => {
    const { assemble } = require('./bundle.cjs');
    await assert.rejects(assemble({ release: true, updateRepository: 'example/chatdock' }), /app notarisée/);
  });

test('the GitHub assets command refuses a missing or invalid repository before signing',
  { skip: process.platform !== 'darwin' }, () => {
    const env = { ...process.env };
    delete env.CHATDOCK_UPDATE_REPOSITORY;
    for (const repository of [undefined, 'https://github.com/example/chatdock']) {
      const result = spawnSync(process.execPath, [path.join(__dirname, 'dmg.cjs'), '--github-assets'], {
        env: repository ? { ...env, CHATDOCK_UPDATE_REPOSITORY: repository } : env,
        encoding: 'utf8',
      });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /OWNER\/REPO/);
    }
  });
