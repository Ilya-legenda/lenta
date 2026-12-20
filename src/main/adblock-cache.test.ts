import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import { ADBLOCK_DIR, EngineCache, REFRESH_AFTER_MS, RETRY_AFTER_MS, type EngineCacheDeps } from './adblock-cache.ts';

const LISTS = ['https://lists.example/easylist.txt', 'https://lists.example/easyprivacy.txt'];
const HOUR = 60 * 60 * 1000;

/** A fake engine: the serialized form is just its name. Never touches the network. */
function setup(overrides: Partial<EngineCacheDeps<string>> & { dir?: string } = {}) {
  const dir = overrides.dir ?? mkdtempSync(path.join(os.tmpdir(), 'lenta-adblock-cache-'));
  const clock = { now: 1_000_000 };
  const calls = { build: 0 };
  const warnings: string[] = [];
  let next = 'engine-1';
  const deps: EngineCacheDeps<string> = {
    dir,
    lists: LISTS,
    build: async () => {
      calls.build++;
      return new TextEncoder().encode(next);
    },
    load: (bytes) => {
      const text = new TextDecoder().decode(bytes);
      if (!text.startsWith('engine-')) throw new Error('corrupt engine');
      return text;
    },
    now: () => clock.now,
    warn: (message) => warnings.push(message),
    ...overrides,
  };
  const make = (): EngineCache<string> => new EngineCache(deps);
  return { dir, clock, calls, warnings, make, setNext: (name: string) => (next = name) };
}

describe('EngineCache', () => {
  it('starts without an engine on a fresh profile, then downloads and caches one', async () => {
    const { calls, make } = setup();
    const cache = make();
    assert.equal(cache.loadCached(), undefined);
    assert.equal(cache.engine, undefined);
    assert.equal(cache.isStale(), true);
    assert.equal(await cache.refresh(), true);
    assert.equal(cache.engine, 'engine-1');
    assert.equal(calls.build, 1);
    // The next launch loads it from disk without downloading.
    const next = make();
    assert.equal(next.loadCached(), 'engine-1');
    assert.equal(next.isStale(), false);
    assert.equal(await next.refresh(), false);
    assert.equal(calls.build, 1);
  });

  it('refreshes at most once a day, swapping the new engine in', async () => {
    const { clock, calls, make, setNext } = setup();
    const cache = make();
    const swapped: string[] = [];
    cache.onEngine = (engine) => swapped.push(engine);
    await cache.refresh();
    clock.now += REFRESH_AFTER_MS - 1;
    assert.equal(await cache.refresh(), false);
    assert.equal(calls.build, 1);
    clock.now += 1;
    setNext('engine-2');
    assert.equal(await cache.refresh(), true);
    assert.equal(cache.engine, 'engine-2');
    assert.deepEqual(swapped, ['engine-1', 'engine-2']);
    assert.equal(make().loadCached(), 'engine-2');
  });

  it('keeps the cached engine when a refresh fails, and waits an hour before retrying', async () => {
    const { dir, clock, warnings, make } = setup();
    await make().refresh();
    clock.now += REFRESH_AFTER_MS;
    let failing = true;
    const { make: makeFlaky, calls } = setup({
      dir,
      now: () => clock.now,
      warn: (message) => warnings.push(message),
      build: async () => {
        calls.build++;
        if (failing) throw new Error('offline');
        return new TextEncoder().encode('engine-2');
      },
    });
    const cache = makeFlaky();
    assert.equal(cache.loadCached(), 'engine-1');
    assert.equal(await cache.refresh(), false);
    assert.equal(cache.engine, 'engine-1');
    assert.match(warnings.at(-1) ?? '', /could not update the filter lists \(Error: offline\); keeping the cached filters/);
    clock.now += RETRY_AFTER_MS - 1;
    assert.equal(await cache.refresh(), false);
    assert.equal(calls.build, 1, 'no retry within the hour');
    failing = false;
    clock.now += 1;
    assert.equal(await cache.refresh(), true);
    assert.equal(cache.engine, 'engine-2');
    // The failure left the cache on disk intact.
    assert.equal(makeFlaky().loadCached(), 'engine-2');
  });

  it('stays without blocking on a first launch without network', async () => {
    const { warnings, make } = setup({ build: async () => Promise.reject(new Error('offline')) });
    const cache = make();
    assert.equal(cache.loadCached(), undefined);
    assert.equal(await cache.refresh(), false);
    assert.equal(cache.engine, undefined);
    assert.match(warnings.at(-1) ?? '', /blocking stays off until a download succeeds/);
  });

  it('runs one download at a time', async () => {
    const { calls, make } = setup();
    const cache = make();
    const [a, b] = await Promise.all([cache.refresh(), cache.refresh()]);
    assert.deepEqual([a, b], [true, true]);
    assert.equal(calls.build, 1);
  });

  it('never caches an engine that does not load', async () => {
    const { calls, make, setNext } = setup();
    setNext('garbage');
    const cache = make();
    assert.equal(await cache.refresh(), false);
    assert.equal(cache.engine, undefined);
    assert.equal(make().loadCached(), undefined);
    assert.equal(calls.build, 1);
  });

  it('ignores a corrupt cache or one built from other lists', async () => {
    const { dir, warnings, make } = setup();
    await make().refresh();
    writeFileSync(path.join(dir, ADBLOCK_DIR, 'engine.bin'), 'garbage');
    const corrupt = make();
    assert.equal(corrupt.loadCached(), undefined);
    assert.match(warnings.at(-1) ?? '', /ignoring the cached filters/);
    assert.equal(corrupt.isStale(), true);

    const other = setup({ dir, lists: [LISTS[0]!] });
    const cache = other.make();
    await setup({ dir }).make().refresh();
    assert.equal(cache.loadCached(), 'engine-1');
    assert.equal(cache.isStale(), true, 'the lists changed (e.g. one was dropped): refresh now');
  });

  it('round-trips a real engine, which still blocks after loading from the cache', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lenta-adblock-real-'));
    const real = new EngineCache<FiltersEngine>({
      dir,
      lists: LISTS,
      build: async () => FiltersEngine.parse('||ads.example^').serialize(),
      load: (bytes) => FiltersEngine.deserialize(bytes),
      now: () => 0,
      warn: () => {},
    });
    await real.refresh();
    const loaded = new EngineCache<FiltersEngine>({ dir, lists: LISTS, build: () => Promise.reject(new Error('unused')), load: (bytes) => FiltersEngine.deserialize(bytes), now: () => HOUR, warn: () => {} }).loadCached();
    assert.ok(loaded);
    const request = (url: string) => Request.fromRawDetails({ url, sourceUrl: 'https://news.example.org/', type: 'script' });
    assert.equal(loaded.match(request('https://ads.example/track.js')).match, true);
    assert.equal(loaded.match(request('https://cdn.example.org/app.js')).match, false);
  });
});
