#!/usr/bin/env node
/**
 * One-command Production GAS Build + Push + In-Place Deployment Updater.
 * Always updates the SAME Web App Deployment ID so every workstation keeps one
 * fixed WebID URL and auto-detects new versions via getClientBuildVersion().
 *
 * Usage:
 *   npm run deploy:gas
 *   npm run deploy:gas -- "Release note here"
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { build } = require('./build_gas.cjs');

const PROD_DEPLOYMENT_ID =
  process.env.QUICKAPP_GAS_DEPLOYMENT_ID ||
  'AKfycbzGWtnP7oD0EZJCAVClCiV4AH26pKeu5Pk_LvT-_AvKQZ1yQn5VhdELaCZui2zTpyjz';

function runClasp(args) {
  const isWin = process.platform === 'win32';
  const cmd = isWin ? 'cmd.exe' : 'clasp';
  const finalArgs = isWin ? ['/c', 'clasp', ...args] : args;
  execFileSync(cmd, finalArgs, {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
  });
}

async function main() {
  const note = process.argv.slice(2).join(' ').trim() || 'Production update';
  const { lazySig } = await build();
  console.log(`[deploy:gas] Pushing dist-gas/ (sig: ${lazySig})...`);
  runClasp(['push', '--force']);
  console.log(`[deploy:gas] Updating live deployment ${PROD_DEPLOYMENT_ID}...`);
  runClasp(['deploy', '-i', PROD_DEPLOYMENT_ID, '-d', `${note} - ${lazySig}`]);
  console.log(`[deploy:gas] Done! All workstations will detect build ${lazySig} automatically.`);
}

main().catch((err) => {
  console.error('[deploy:gas] Failed:', err && err.message ? err.message : err);
  process.exit(1);
});
