#!/usr/bin/env node
/**
 * One-command Full Release Pipeline:
 * 1. Bump version in package.json / package-lock.json (default: patch; pass --minor, --major, or --keep-version)
 * 2. Build & deploy Google Apps Script to the fixed production Deployment ID (npm run deploy:gas)
 * 3. Commit version bump, create git tag v<version>, and push main + tag to GitHub
 *    -> Triggers .github/workflows/release-desktop.yml to build & publish (.exe, .blockmap, latest.yml) to GitHub Releases
 *    -> If --local-publish is passed (and GH_TOKEN is set), also builds & publishes locally.
 *
 * Usage:
 *   npm run release:all
 *   npm run release:all -- --minor "Release note"
 *   npm run release:all -- --keep-version "Initial release"
 *   npm run release:all -- --skip-gas
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

function runCmd(command, args) {
  const cmd = IS_WIN ? 'cmd.exe' : command;
  const finalArgs = IS_WIN ? ['/c', command, ...args] : args;
  execFileSync(cmd, finalArgs, {
    cwd: ROOT_DIR,
    stdio: 'inherit'
  });
}

function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  return String(pkg.version || '').trim();
}

function parseArgs(argv) {
  let bump = 'patch';
  let skipGas = false;
  let localPublish = false;
  const noteParts = [];

  for (const arg of argv) {
    if (arg === '--minor') bump = 'minor';
    else if (arg === '--major') bump = 'major';
    else if (arg === '--patch') bump = 'patch';
    else if (arg === '--keep-version') bump = 'none';
    else if (arg === '--skip-gas') skipGas = true;
    else if (arg === '--local-publish') localPublish = true;
    else noteParts.push(arg);
  }

  return {
    bump,
    skipGas,
    localPublish,
    note: noteParts.join(' ').trim()
  };
}

function main() {
  const { bump, skipGas, localPublish, note } = parseArgs(process.argv.slice(2));

  if (bump !== 'none') {
    console.log(`[release:all] Bumping version (${bump})...`);
    runCmd('npm', ['version', bump, '--no-git-tag-version']);
  }

  const version = readPackageVersion();
  const tag = `v${version}`;
  const releaseNote = note || `Release ${tag}`;

  if (!skipGas) {
    console.log(`[release:all] Building & deploying Google Apps Script (${releaseNote})...`);
    runCmd('npm', ['run', 'deploy:gas', '--', releaseNote]);
  }

  console.log(`[release:all] Committing & pushing ${tag} to GitHub...`);
  runCmd('git', ['add', '-A']);
  try {
    runCmd('git', ['commit', '-m', `release: ${tag} - ${releaseNote}`]);
  } catch {
    console.log('[release:all] No new file changes to commit, continuing to tag...');
  }

  runCmd('git', ['tag', '-a', tag, '-m', releaseNote]);
  runCmd('git', ['push', 'origin', 'main']);
  runCmd('git', ['push', 'origin', tag]);

  if (localPublish) {
    console.log(`[release:all] Running local Windows build & GitHub Release publish for ${tag}...`);
    runCmd('npm', ['run', 'release:windows']);
  } else {
    console.log(
      `[release:all] Done! Tag ${tag} pushed -> GitHub Actions will build & publish (.exe, .blockmap, latest.yml) to GitHub Releases automatically.`
    );
  }
}

try {
  main();
} catch (err) {
  console.error('[release:all] Failed:', err && err.message ? err.message : err);
  process.exit(1);
}
