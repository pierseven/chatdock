'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { isUpdateRepository } = require('../desktop/updates.cjs');
const { chatdockSigning, productName, version } = require('../package.json');

const root = path.resolve(__dirname, '..');
const architectures = ['arm64', 'x64'];

function githubReleaseAssets(arch, releaseVersion = version) {
  const prefix = `${productName}-${releaseVersion}-darwin-${arch}`;
  return {
    directory: `${prefix}-github`,
    dmg: `${productName}-${arch}.dmg`,
    zip: `${prefix}.zip`,
  };
}

function checkReleaseAssets(expected, uploaded) {
  const byName = new Map(expected.map(asset => [asset.name, asset]));
  const found = new Set();
  for (const asset of uploaded) {
    if (!byName.has(asset.name) || found.has(asset.name)) {
      throw new Error(`Unexpected release asset: ${asset.name}`);
    }
    const local = byName.get(asset.name);
    if (asset.state !== 'uploaded' || asset.size !== local.size || asset.digest !== local.digest) {
      throw new Error(`Release asset does not match the verified local file: ${asset.name}`);
    }
    found.add(asset.name);
  }
  return expected.filter(asset => !found.has(asset.name));
}

function run(binary, args) {
  return execFileSync(binary, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

function api(endpoint, ...flags) {
  return JSON.parse(run('gh', ['api', '--hostname', 'github.com', ...flags, endpoint]));
}

async function describeAsset(file) {
  const size = fs.statSync(file).size;
  if (!size) throw new Error(`Empty release asset: ${file}`);
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return { file, name: path.basename(file), size, digest: `sha256:${hash.digest('hex')}` };
}

async function verifyLocalAssets(repository, arch) {
  const names = githubReleaseAssets(arch);
  const directory = path.join(root, 'dist', names.directory);
  const dmg = path.join(directory, names.dmg);
  const zip = path.join(directory, names.zip);

  const requirement = `anchor apple generic and certificate leaf[subject.OU] = "${chatdockSigning.teamID}"`;
  run('/usr/bin/codesign', ['--verify', '--strict', `-R=${requirement}`, dmg]);
  run('/usr/bin/xcrun', ['stapler', 'validate', dmg]);
  run('/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', dmg]);
  run('/usr/bin/hdiutil', ['verify', dmg]);
  run('/usr/bin/unzip', ['-tq', zip]);

  const packageEntry = `${productName}.app/Contents/Resources/app/package.json`;
  const built = JSON.parse(run('/usr/bin/unzip', ['-p', zip, packageEntry]));
  if (built.version !== version || built.updateRepository !== repository) {
    throw new Error(`Update ZIP has an unexpected app version or update repository: ${zip}`);
  }
  return Promise.all([describeAsset(dmg), describeAsset(zip)]);
}

async function verifyPublicRelease(repository, tag, expected) {
  const latest = api(`repos/${repository}/releases/latest`);
  if (latest.tag_name !== tag) throw new Error(`Expected ${tag} as latest, found ${latest.tag_name}.`);
  if (checkReleaseAssets(expected, latest.assets).length) throw new Error('Public release is missing assets.');

  for (const asset of expected.filter(file => file.name.endsWith('.dmg'))) {
    const url = `https://github.com/${repository}/releases/latest/download/${encodeURIComponent(asset.name)}`;
    const taggedPath = `/${repository}/releases/download/${tag}/${encodeURIComponent(asset.name)}`;
    // GitHub can serve a cached latest-release redirect just after changing it.
    for (let attempt = 0; ; attempt++) {
      const result = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(15000) });
      const location = result.headers.get('location');
      const target = location && new URL(location, url);
      if (target?.origin === 'https://github.com' && target.pathname.toLowerCase() === taggedPath.toLowerCase()) {
        const response = await fetch(target, { method: 'HEAD', signal: AbortSignal.timeout(15000) });
        if (response.ok) break;
      }
      if (attempt === 4) throw new Error(`Download link did not resolve to ${tag}: ${url}`);
      await delay(5000);
    }
    console.log(url);
  }
}

async function publish([notesFile, ...requestedArchitectures]) {
  const repository = process.env.CHATDOCK_UPDATE_REPOSITORY?.trim();
  const targets = requestedArchitectures.length ? requestedArchitectures : ['arm64'];
  if (!notesFile || !isUpdateRepository(repository)
      || targets.some(arch => !architectures.includes(arch))
      || new Set(targets).size !== targets.length) {
    throw new Error('Set CHATDOCK_UPDATE_REPOSITORY and run npm run release:github -- <notes.md> [arm64] [x64].');
  }
  if (repository.toLowerCase() === 'pierseven/chatdock' && !targets.includes('arm64')) {
    throw new Error('Public ChatDock releases must include ChatDock-arm64.dmg.');
  }
  if (process.platform !== 'darwin') throw new Error('GitHub release verification requires macOS.');
  const notes = path.resolve(process.cwd(), notesFile);
  if (!fs.statSync(notes).isFile()) throw new Error(`Release notes must be a file: ${notes}`);

  if (run('git', ['status', '--porcelain', '--untracked-files=no'])) {
    throw new Error('Commit tracked changes before publishing a release.');
  }
  const tag = `v${version}`;
  const commit = run('git', ['rev-parse', 'HEAD']);
  const verifyTag = () => {
    if (api(`repos/${repository}/commits/${tag}`).sha !== commit) {
      throw new Error(`The remote tag ${tag} does not match this checkout.`);
    }
  };
  verifyTag();

  const expected = [];
  for (const arch of targets) expected.push(...await verifyLocalAssets(repository, arch));

  const releases = `repos/${repository}/releases`;
  let release = api(`${releases}?per_page=100`, '--paginate', '--slurp')
    .flat()
    .find(candidate => candidate.tag_name === tag);
  if (!release) {
    release = api(releases, '--method', 'POST',
      '-f', `tag_name=${tag}`, '-f', `name=${productName} ${version}`,
      '-f', `body=${fs.readFileSync(notes, 'utf8')}`, '-F', 'draft=true');
  }

  if (release.draft) {
    if (release.prerelease) throw new Error(`${tag} is configured as a prerelease.`);
    const missing = checkReleaseAssets(expected, release.assets);
    if (missing.length) {
      run('gh', ['release', 'upload', tag, ...missing.map(asset => asset.file), '--repo', `github.com/${repository}`]);
    }
    const draft = api(`${releases}/${release.id}`);
    if (!draft.draft || draft.prerelease || checkReleaseAssets(expected, draft.assets).length) {
      throw new Error('Release draft changed or is missing assets.');
    }
    verifyTag();
    api(`${releases}/${release.id}`, '--method', 'PATCH', '-F', 'draft=false', '-f', 'make_latest=true');
  }

  await verifyPublicRelease(repository, tag, expected);
  console.log(`Verified ${tag} and its public download links.`);
}

module.exports = { githubReleaseAssets, checkReleaseAssets };

if (require.main === module) {
  publish(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
