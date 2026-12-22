// Records docs/demo.gif (macOS): runs lenta in demo mode (LENTA_DEMO=1), drives a fixed scenario
// through its actions, records the screen with ffmpeg (avfoundation) and converts the window's
// region with gifski. Needs `brew install ffmpeg gifski` and Screen Recording permission for the
// app this runs from (Terminal, iTerm, …). Run: npm run demo
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'docs', 'demo.gif');
const WIDTH = 1100;
const FPS = 20;
const MAX_BYTES = 8 * 1024 * 1024;
/** Still frames kept before the first and after the last action, so the GIF loops calmly. */
const LEAD_MS = 700;
const TAIL_MS = 800;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Set if lenta saw the mouse over its window during the recording (the GIF would show it). */
let pointerEntered = false;
const fail = (message) => {
  console.error(`record-demo: ${message}`);
  process.exit(1);
};

// The scenario: [command, pause after it in ms]. Starts on the first column of five; shows
// columns, a second workspace (a column moved there with the vertical slide, a new tab opened
// next to it), stacking, the overview with both workspaces, and tab search.
const action = (name) => ({ cmd: 'action', action: name });
const key = (keyCode, label) => ({ cmd: 'key', key: keyCode, label });
const SCENARIO = [
  [action('focus-column-right'), 700],
  [action('focus-column-right'), 750],
  [action('move-column-to-workspace-down'), 1000],
  [action('new-tab'), 800],
  [{ cmd: 'type', text: 'kdl.dev' }, 650],
  [key('Return', '↵'), 1300],
  [action('focus-workspace-up'), 1000],
  [action('consume-into-column'), 900],
  [action('toggle-overview'), 1400],
  [key('J', 'j'), 700],
  [key('J', 'j'), 900], // from the stack's bottom tab on to the workspace below
  [key('Return', '↵'), 1100],
  [action('search-tabs'), 900],
  [{ cmd: 'type', text: 'niri' }, 1300],
  [key('Escape', 'esc'), 600], // clears the search
  [key('Escape', 'esc'), 1100], // and closes the overview
];

function need(tool) {
  if (spawnSync('which', [tool]).status !== 0) fail(`${tool} not found — install it with: brew install ffmpeg gifski`);
}

/** avfoundation's device index for the main screen ("Capture screen 0"). */
function screenDevice() {
  const { stderr } = spawnSync('ffmpeg', ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''], { encoding: 'utf8' });
  const match = /\[(\d+)\] Capture screen 0/.exec(stderr);
  if (!match) fail(`no "Capture screen 0" in ffmpeg's device list:\n${stderr}`);
  return match[1];
}

/** Starts lenta in demo mode; resolves with its `ready` report and a command sender. */
function startLenta() {
  const electron = path.join(ROOT, 'node_modules', '.bin', 'electron');
  const child = spawn(electron, ['.'], { cwd: ROOT, env: { ...process.env, LENTA_DEMO: '1' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const send = (command) => child.stdin.write(`${JSON.stringify(command)}\n`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('lenta did not get ready within 120 s')), 120_000);
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (!line.startsWith('LENTA_DEMO ')) return;
      const report = JSON.parse(line.slice('LENTA_DEMO '.length));
      if (report.event === 'warning' || report.event === 'error') console.warn(`lenta: ${report.message}`);
      if (report.event === 'pointer') console.log(report.message);
      if (report.event === 'pointer-entered') {
        pointerEntered = true;
        console.warn(`lenta: ${report.message}`);
      }
      if (report.event === 'ready') {
        clearTimeout(timer);
        resolve({ child, send, ready: report });
      }
    });
    child.on('exit', (code) => reject(new Error(`lenta exited early (code ${code})`)));
  });
}

/** Starts recording the main screen; resolves once frames flow, with the capture's start time. */
function startRecording(device, file) {
  const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-y', '-f', 'avfoundation', '-capture_cursor', '0', '-framerate', '30', '-i', `${device}:none`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p', file], {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  let log = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ffmpeg produced no frames within 15 s (Screen Recording permission?):\n${log.slice(-800)}`)), 15_000);
    ffmpeg.stderr.on('data', (chunk) => {
      log += chunk;
      // "time=00:00:00.53": derive when the first frame was captured, in wall-clock time.
      const time = /time=(\d+):(\d+):(\d+\.\d+)/.exec(String(chunk));
      if (time && timer) {
        const seconds = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
        clearTimeout(timer);
        resolve({ ffmpeg, captureStart: Date.now() - seconds * 1000, log: () => log });
      }
    });
    ffmpeg.on('exit', (code) => reject(new Error(`ffmpeg exited (code ${code}):\n${log.slice(-800)}`)));
  });
}

async function main() {
  if (process.platform !== 'darwin') fail('recording uses avfoundation, so it runs on macOS only');
  need('ffmpeg');
  need('gifski');
  if (spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'ignore' }).status !== 0) fail('npm run build failed');

  const work = mkdtempSync(path.join(os.tmpdir(), 'lenta-demo-rec-'));
  const raw = path.join(work, 'raw.mp4');
  const device = screenDevice();

  console.log('starting lenta in demo mode and waiting for the tabs to load…');
  const { child, send, ready } = await startLenta();
  console.log('recording…');
  const recording = await startRecording(device, raw);
  await sleep(LEAD_MS + 500);
  const scenarioStart = Date.now();
  for (const [command, pause] of SCENARIO) {
    send(command);
    await sleep(pause);
  }
  await sleep(TAIL_MS);
  const scenarioEnd = Date.now();
  recording.ffmpeg.stdin.write('q');
  await new Promise((resolve) => recording.ffmpeg.on('exit', resolve));
  send({ cmd: 'quit' });
  child.kill();

  // The window's region on the screen, in pixels; the scenario's time span in the recording.
  const { bounds, scaleFactor, display } = ready;
  const crop = [bounds.width, bounds.height, bounds.x - display.x, bounds.y - display.y].map((v) => Math.round(v * scaleFactor));
  const start = (scenarioStart - recording.captureStart - LEAD_MS) / 1000;
  const duration = (scenarioEnd - scenarioStart + LEAD_MS) / 1000;
  console.log(`clip: ${duration.toFixed(1)} s from ${start.toFixed(2)} s, window ${crop[0]}×${crop[1]} at ${crop[2]},${crop[3]}`);

  const frames = path.join(work, 'frames');
  spawnSync('mkdir', ['-p', frames]);
  const extract = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, start)), '-t', String(duration), '-i', raw, '-vf', `crop=${crop.join(':')},scale=${WIDTH}:-2:flags=lanczos,fps=${FPS}`, path.join(frames, 'f%04d.png')],
    { encoding: 'utf8' },
  );
  if (extract.status !== 0) fail(`frame extraction failed:\n${extract.stderr}`);
  const files = readdirSync(frames).sort().map((f) => path.join(frames, f));
  if (files.length === 0) fail('no frames extracted');

  // A black recording means macOS denied Screen Recording: frames compress to almost nothing.
  const middle = statSync(files[Math.floor(files.length / 2)]).size;
  if (middle < 20_000) fail(`frames look empty (${middle} bytes) — allow Screen Recording for this terminal app in System Settings → Privacy & Security, then run again`);

  for (const quality of [90, 80, 70, 60]) {
    const gif = spawnSync('gifski', ['--quiet', '--fps', String(FPS), '--width', String(WIDTH), '--quality', String(quality), '-o', OUT, ...files], { encoding: 'utf8' });
    if (gif.status !== 0) fail(`gifski failed:\n${gif.stderr}`);
    const size = statSync(OUT).size;
    console.log(`gifski quality ${quality}: ${(size / 1024 / 1024).toFixed(2)} MB`);
    if (size <= MAX_BYTES) {
      console.log(`wrote ${path.relative(ROOT, OUT)} (${files.length} frames, ${duration.toFixed(1)} s, ${WIDTH}px, ${FPS} fps); raw recording in ${work}`);
      if (pointerEntered) console.warn('record-demo: the mouse crossed the window during the recording, so it may show; run again with it in a screen corner');
      return;
    }
  }
  console.warn(`docs/demo.gif is still over ${MAX_BYTES / 1024 / 1024} MB at quality 60`);
}

main().catch((error) => fail(error.message));
