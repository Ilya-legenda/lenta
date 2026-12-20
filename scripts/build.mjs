// Bundles main, preload and renderer into dist/. `--dev` watches, rebuilds and restarts Electron.
import * as esbuild from 'esbuild';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { watch } from 'node:fs';
import { spawn } from 'node:child_process';

const dev = process.argv.includes('--dev');
const outdir = 'dist';
const staticFiles = ['index.html', 'newtab.html', 'crashed.html', 'demo-overlay.html'].map((name) => [`src/renderer/${name}`, `${outdir}/renderer/${name}`]);

const common = {
  bundle: true,
  target: 'es2023',
  sourcemap: dev ? 'linked' : false,
  logLevel: 'info',
};

const builds = [
  { ...common, platform: 'node', format: 'cjs', external: ['electron'], entryPoints: ['src/main/main.ts'], outfile: `${outdir}/main.cjs` },
  // Sandboxed preloads must be a single CommonJS file.
  { ...common, platform: 'node', format: 'cjs', external: ['electron'], entryPoints: ['src/preload/preload.ts'], outfile: `${outdir}/preload.cjs` },
  { ...common, platform: 'node', format: 'cjs', external: ['electron'], entryPoints: ['src/preload/tab-preload.ts'], outfile: `${outdir}/tab-preload.cjs` },
  { ...common, platform: 'browser', format: 'iife', entryPoints: ['src/renderer/renderer.ts'], outfile: `${outdir}/renderer/renderer.js` },
];

async function copyStatic() {
  await Promise.all(staticFiles.map(([from, to]) => copyFile(from, to)));
}

await rm(outdir, { recursive: true, force: true });
await mkdir(`${outdir}/renderer`, { recursive: true });
await copyStatic();

if (!dev) {
  await Promise.all(builds.map((options) => esbuild.build(options)));
} else {
  // Imported only here: resolving 'electron' throws when its binary isn't installed (CI skips it).
  const { default: electronPath } = await import('electron');
  let electron = null;
  let restartTimer = null;

  const startElectron = () => {
    electron = spawn(electronPath, ['.'], { stdio: 'inherit' });
    electron.on('exit', (code, signal) => {
      // Quitting the app (not a restart we triggered) ends the dev session.
      if (signal !== 'SIGTERM') process.exit(code ?? 0);
    });
  };

  const scheduleRestart = () => {
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      if (electron) {
        electron.removeAllListeners('exit');
        electron.once('exit', startElectron);
        electron.kill('SIGTERM');
      } else {
        startElectron();
      }
    }, 150);
  };

  const restartPlugin = {
    name: 'restart-electron',
    setup(build) {
      build.onEnd((result) => {
        if (result.errors.length === 0) scheduleRestart();
      });
    },
  };

  const contexts = await Promise.all(builds.map((options) => esbuild.context({ ...options, plugins: [restartPlugin] })));
  await Promise.all(contexts.map((ctx) => ctx.watch()));

  for (const [from] of staticFiles) {
    watch(from, () => copyStatic().then(scheduleRestart, console.error));
  }

  const shutdown = async () => {
    electron?.removeAllListeners('exit');
    electron?.kill('SIGTERM');
    await Promise.all(contexts.map((ctx) => ctx.dispose()));
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
