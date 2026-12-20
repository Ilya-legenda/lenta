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

// @ghostery/adblocker-electron finds its cosmetic-filtering preload with require.resolve, which
// can't work from a bundle (node_modules isn't packaged). Point it at the copy in dist/ instead.
const adblockPreloadPath = {
  name: 'adblock-preload-path',
  setup(build) {
    build.onResolve({ filter: /^\.\/preload_path\.js$/ }, (args) =>
      args.importer.includes('@ghostery/adblocker-electron/') ? { path: 'adblock-preload-path', namespace: 'lenta' } : undefined,
    );
    build.onLoad({ filter: /.*/, namespace: 'lenta' }, () => ({
      contents: "exports.PRELOAD_PATH = require('node:path').join(__dirname, 'adblock-preload.cjs');",
      loader: 'js',
    }));
  },
};

const builds = [
  { ...common, platform: 'node', format: 'cjs', external: ['electron'], plugins: [adblockPreloadPath], entryPoints: ['src/main/main.ts'], outfile: `${outdir}/main.cjs` },
  // Compiles the ad blocker's filter lists in a utility process (see src/main/adblock.ts).
  { ...common, platform: 'node', format: 'cjs', external: ['electron'], entryPoints: ['src/main/adblock-compile.ts'], outfile: `${outdir}/adblock-compile.cjs` },
  // Sandboxed preloads must be a single CommonJS file.
  { ...common, platform: 'node', format: 'cjs', external: ['electron'], entryPoints: ['src/preload/preload.ts'], outfile: `${outdir}/preload.cjs` },
  { ...common, platform: 'node', format: 'cjs', external: ['electron'], entryPoints: ['src/preload/tab-preload.ts'], outfile: `${outdir}/tab-preload.cjs` },
  { ...common, platform: 'browser', format: 'iife', entryPoints: ['src/renderer/renderer.ts'], outfile: `${outdir}/renderer/renderer.js` },
];

async function copyStatic() {
  await Promise.all(staticFiles.map(([from, to]) => copyFile(from, to)));
  // The ad blocker's cosmetic-filtering preload, used as is (MPL-2.0, like the rest of it).
  await copyFile('node_modules/@ghostery/adblocker-electron-preload/dist/index.cjs', `${outdir}/adblock-preload.cjs`);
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

  const contexts = await Promise.all(builds.map((options) => esbuild.context({ ...options, plugins: [...(options.plugins ?? []), restartPlugin] })));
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
