'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { chatdockSigning } = require('../package.json');
const { developerIdentity, localDevelopmentIdentity } = require('./distribution.cjs');

const pinned = 'A'.repeat(40);
const other = '0'.repeat(40);
const identity = (hash, name) => `  1) ${hash} "${name}"\n`;

test('a release always uses a Developer ID Application identity from the configured team', () => {
  const name = `Developer ID Application: Dunder Mifflin Capital (${chatdockSigning.teamID})`;
  const team = identity('1'.repeat(40), name);
  const foreign = identity(other, 'Developer ID Application: Another Team (1234567890)');
  const installer = identity('3'.repeat(40), name.replace('Application', 'Installer'));
  assert.equal(developerIdentity(undefined, foreign + installer + team), '1'.repeat(40));
  assert.throws(() => developerIdentity(other, foreign + team), /Aucune identité/);
  assert.throws(() => developerIdentity(undefined, foreign + installer), /Aucune identité/);
  const both = team + identity('2'.repeat(40), name);
  assert.throws(() => developerIdentity(undefined, both), /Plusieurs certificats/);
  assert.equal(developerIdentity('2'.repeat(40), both), '2'.repeat(40));
});

test('selects the pinned development certificate when several identities are usable', () => {
  const listing = identity(other, 'Apple Development: Autre') + identity(pinned, 'Apple Development: Exemple');
  assert.equal(localDevelopmentIdentity(pinned, listing), pinned);
});

test('fails closed without the exact development certificate', () => {
  for (const listing of ['', identity(other, 'Apple Development: Exemple'),
    identity(pinned, 'Developer ID Application: Example')]) {
    assert.throws(() => localDevelopmentIdentity(pinned, listing), /indisponible/);
  }
  assert.throws(() => localDevelopmentIdentity('-', ''), /Empreinte/);
});
