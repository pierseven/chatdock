'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { githubReleaseAssets, checkReleaseAssets } = require('./github-release.cjs');

test('GitHub installer names stay stable per architecture and update archives stay versioned', () => {
  assert.deepEqual(githubReleaseAssets('arm64', '1.4.5'), {
    directory: 'ChatDock-1.4.5-darwin-arm64-github',
    dmg: 'ChatDock-arm64.dmg',
    zip: 'ChatDock-1.4.5-darwin-arm64.zip',
  });
  assert.equal(githubReleaseAssets('arm64', '2.0.0').dmg, 'ChatDock-arm64.dmg');
  assert.equal(githubReleaseAssets('x64', '2.0.0').dmg, 'ChatDock-x64.dmg');
});

test('release verification only reuses complete uploads with the exact name and digest', () => {
  const installer = { name: 'ChatDock-arm64.dmg', size: 100, digest: 'sha256:installer' };
  const updater = { name: 'ChatDock-1.4.5-darwin-arm64.zip', size: 120, digest: 'sha256:updater' };
  const expected = [installer, updater];
  const uploaded = { ...installer, state: 'uploaded' };
  assert.deepEqual(checkReleaseAssets(expected, [uploaded]), [updater]);
  assert.deepEqual(checkReleaseAssets(expected, [uploaded, { ...updater, state: 'uploaded' }]), []);
  assert.throws(() => checkReleaseAssets(expected, [{ ...uploaded, name: 'ChatDock-1.4.5-arm64.dmg' }]), /Unexpected release asset/);
  assert.throws(() => checkReleaseAssets(expected, [{ ...uploaded, digest: 'sha256:different' }]), /does not match/);
  assert.throws(() => checkReleaseAssets(expected, [{ ...uploaded, state: 'starter' }]), /does not match/);
});
