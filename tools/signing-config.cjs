'use strict';

const fs = require('node:fs');
const path = require('node:path');

const file = path.resolve(__dirname, '../signing.local.json');
const variables = {
  developmentSHA1: 'CHATDOCK_DEV_SIGN_IDENTITY',
  releaseIdentity: 'CHATDOCK_SIGN_IDENTITY',
  notaryProfile: 'CHATDOCK_NOTARY_PROFILE',
};

function signingConfig(filename = file, env = process.env) {
  let local = {};
  try { local = JSON.parse(fs.readFileSync(filename, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!local || typeof local !== 'object' || Array.isArray(local)
      || Object.keys(local).some(key => !Object.hasOwn(variables, key) || typeof local[key] !== 'string')) {
    throw new Error('Configuration de signature invalide. Consultez signing.local.example.json.');
  }
  const config = Object.fromEntries(Object.entries(variables)
    .map(([key, variable]) => [key, env[variable]?.trim() || local[key]?.trim() || '']));
  config.developmentSHA1 = config.developmentSHA1.toUpperCase();
  if (config.developmentSHA1 && !/^[0-9A-F]{40}$/.test(config.developmentSHA1)) {
    throw new Error('Empreinte Apple Development invalide (40 caractères hexadécimaux attendus).');
  }
  return config;
}

// The optional Rust launcher pins the same development certificate at build time.
if (require.main === module) console.log(signingConfig().developmentSHA1);
module.exports = { signingConfig };
