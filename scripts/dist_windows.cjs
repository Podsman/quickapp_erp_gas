const fs = require('node:fs/promises');
const path = require('node:path');
const { build, Platform } = require('electron-builder');
const { createDesktopBuildConfig } = require('../desktop/build-config.cjs');
const { buildDesktop } = require('./build_desktop.cjs');

const projectDir = path.join(__dirname, '..');
const generatedConfigPath = path.join(projectDir, 'desktop', '.generated-app-config.json');

async function run() {
  await buildDesktop();
  const config = createDesktopBuildConfig(process.env);
  await fs.writeFile(generatedConfigPath, JSON.stringify(config, null, 2) + '\n', {
    encoding: 'utf8',
    flag: 'wx'
  });

  try {
    const useDir = process.argv.includes('--dir');
    const outArg = process.argv.find(arg => arg.startsWith('--out='));
    const outputDir = outArg ? outArg.slice('--out='.length) : undefined;
    await build({
      projectDir,
      targets: Platform.WINDOWS.createTarget(useDir ? 'dir' : 'nsis'),
      ...(outputDir ? { config: { directories: { output: outputDir } } } : {})
    });
  } finally {
    await fs.rm(generatedConfigPath, { force: true });
  }
}

run().catch(error => {
  console.error(error.message || error);
  process.exitCode = 1;
});
