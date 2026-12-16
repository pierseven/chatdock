'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('./feedback-config.cjs');
const { resolveFeedback, technicalDetails, supportAddress } = require('./feedback.cjs');

test('feedback destinations must be exact trusted HTTPS pages', () => {
  const resolved = resolveFeedback(config);
  if (config.enabled) {
    assert.ok(['window', 'browser'].includes(config.supportPresentation));
    assert.ok(resolved.supportUrl);
    assert.ok(resolved.suggestionsUrl);
  }
  assert.deepEqual(resolveFeedback({ ...config, enabled: false }), {});
  for (const address of [
    'http://pierseven.app/support.html',
    'https://pierseven.app.evil.test/support.html',
    'https://person@pierseven.app/support.html',
    'https://pierseven.app:1500/support.html',
    'https://pierseven.app/support.html?redirect=1',
    'https://pierseven.app/support.html#old',
    'https://pierseven.app/privacy.html',
    'javascript:void(0)',
    undefined,
  ]) {
    assert.equal(resolveFeedback({ ...config, enabled: true, supportUrl: address }).supportUrl, null);
  }
  assert.equal(resolveFeedback({ ...config, enabled: true, suggestionsUrl: undefined }).suggestionsUrl, null);
});

test('technical details include only available app and system values', () => {
  const details = technicalDetails('1.4.4', '26.1.0', 'arm64');
  assert.deepEqual(details, { v: '1.4.4', os: '26.1.0', arch: 'arm64' });
  assert.deepEqual(technicalDetails('<script>', '0.1.2.3', 'unknown'), {});
  assert.deepEqual(technicalDetails('1.2.3+build.2', '13.0', 'x64'), {
    v: '1.2.3+build.2', os: '13.0', arch: 'x86_64',
  });
});

test('both presentations prefill diagnostics using only the fragment', () => {
  const base = 'https://pierseven.app/support.html';
  const details = technicalDetails('1.2.3+review', '26.1', 'arm64');
  const integrated = new URL(supportAddress(base, 'fr', true, details));
  const browser = new URL(supportAddress(base, 'fr', false, details));
  assert.deepEqual(Object.fromEntries(browser.searchParams), { compose: 'manual', lang: 'fr' });
  assert.equal(integrated.searchParams.get('compose'), '1');
  assert.equal(integrated.searchParams.get('view'), 'window');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(browser.hash.slice(1))), details);
  assert.equal(integrated.hash, browser.hash);
  assert.equal(new URL(supportAddress(base, 'fr', true)).hash, '');
  assert.equal(new URL(supportAddress(base, 'xx', false)).searchParams.get('lang'), 'en');
});
