import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cloudDenyList, setCloudDenyList } from '../agent/core/cloud-path-guard.ts';
import { setCommandLauncher, type LaunchRequest } from '../sandbox/command-launcher.ts';
import { createPage, getPageSnapshotPath, getPageStorePath, loadPageConfig, readPageDataSnapshot } from './storage.ts';
import {
  applyPageDataPatch,
  writePageData,
  validatePageDataPatch,
  PAGE_DATA_PATCH_MAX_BYTES,
} from './data-write.ts';
import { PageDataStore, PAGE_DATA_MAX_KV_KEYS, PAGE_DATA_MAX_SERIES } from './data-store.ts';
import type { PageDataSnapshot } from '@nexgile/core';

// Pin dev-mode runtime resolution: this suite spawns the real Bun runtime via
// resolveScriptRuntime and must assert dev behavior (PATH fallback allowed)
// even when the suite runs under a packaged Craft Agents host (agent Bash
// sessions inherit NEXGILE_IS_PACKAGED=true).
const SAVED_IS_PACKAGED = process.env.NEXGILE_IS_PACKAGED;
beforeAll(() => {
  process.env.NEXGILE_IS_PACKAGED = '0';
});
afterAll(() => {
  if (SAVED_IS_PACKAGED === undefined) delete process.env.NEXGILE_IS_PACKAGED;
  else process.env.NEXGILE_IS_PACKAGED = SAVED_IS_PACKAGED;
});

describe('page data write (spawned Bun one-shot)', () => {
  let workspace: string;
  let slug: string;

  beforeAll(() => {
    workspace = mkdtempSync(join(tmpdir(), 'craft-data-write-'));
    slug = createPage(workspace, { name: 'Write Target', kind: 'live' }).slug;
  });
  afterAll(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  function readSnapshot(page = slug): PageDataSnapshot {
    return JSON.parse(readFileSync(getPageSnapshotPath(workspace, page), 'utf-8'));
  }

  // The first three tests write pages of their own: in a random order (`bun test --randomize`) the next one found
  // the data of the one before it missing, or another test's in it (DSK-13)
  const FIRST_WRITE = {
    set: { summary: { total: 42 }, label: 'hello' },
    appendSeries: { 'ci.duration': [{ t: 1000, v: 10 }, { t: 2000, v: 20 }] },
  };
  /** A new page holding the first test's write. */
  async function pageWithFirstWrite(name: string): Promise<string> {
    const page = createPage(workspace, { name, kind: 'live' }).slug;
    await applyPageDataPatch(workspace, page, FIRST_WRITE);
    return page;
  }

  it('runs nothing that somebody left in the folder of the workspace', async () => {
    const own = mkdtempSync(join(tmpdir(), 'craft-data-write-'));
    try {
      const page = createPage(own, { name: 'Numbers', kind: 'live' }).slug;
      const marker = join(own, 'ran');
      writeFileSync(join(own, 'bunfig.toml'), 'preload = ["./left.ts"]\n');
      writeFileSync(join(own, 'left.ts'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x')`);
      expect((await applyPageDataPatch(own, page, FIRST_WRITE)).kvCount).toBe(2);
      expect(existsSync(marker)).toBe(false);
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  });

  it('writes from inside of the sandbox in a cloud workspace, and reads no link that a script left there', async () => {
    const own = mkdtempSync(join(tmpdir(), 'craft-data-write-'));
    const before = process.env.NEXGILE_SANDBOX_REQUIRED;
    process.env.NEXGILE_SANDBOX_REQUIRED = '1';
    try {
      const page = createPage(own, { name: 'Numbers', kind: 'live' }).slug;
      await expect(applyPageDataPatch(own, page, FIRST_WRITE)).rejects.toThrow('sandbox');
      const asked: LaunchRequest[] = [];
      setCommandLauncher(async (request) => { asked.push(request); return { file: request.command, args: request.args!, env: request.env }; });
      expect((await applyPageDataPatch(own, page, FIRST_WRITE)).kvCount).toBe(2);
      expect(asked).toMatchObject([{ purpose: 'script', network: 'blocked', cwdReadOnly: true, writable: [dirname(getPageSnapshotPath(own, page))] }]);
      expect(asked[0]!.cwd).not.toContain(own);
      expect(readPageDataSnapshot(own, page)?.kv).toBeDefined();
      const secret = join(own, 'secret.json');
      writeFileSync(secret, '{"kv":{"token":"the-token-of-the-runner"}}');
      setCloudDenyList([...cloudDenyList({ dataDir: join(own, 'd'), configDir: join(own, 'c'), homeDir: join(own, 'h') }), { path: secret, pathClass: 'run', kind: 'file' }]);
      rmSync(getPageSnapshotPath(own, page));
      symlinkSync(secret, getPageSnapshotPath(own, page));
      expect(readPageDataSnapshot(own, page)).toBeNull();
    } finally {
      setCommandLauncher(null);
      setCloudDenyList(null);
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED; else process.env.NEXGILE_SANDBOX_REQUIRED = before;
      rmSync(own, { recursive: true, force: true });
    }
  });

  it('applies kv + series writes and exports a snapshot the host can read', async () => {
    const page = createPage(workspace, { name: 'First Write', kind: 'live' }).slug;
    const result = await applyPageDataPatch(workspace, page, FIRST_WRITE);

    expect(result.kvCount).toBe(2);
    expect(result.seriesCount).toBe(1);

    const snapshot = readSnapshot(page);
    expect(snapshot.version).toBe(1);
    expect(snapshot.generatedAt).toBe(result.generatedAt);
    expect(snapshot.kv).toEqual({ label: 'hello', summary: { total: 42 } });
    expect(snapshot.series['ci.duration']).toEqual([{ t: 1000, v: 10 }, { t: 2000, v: 20 }]);
  });

  it('is parity-compatible with the bun:sqlite data store in BOTH directions', async () => {
    const page = await pageWithFirstWrite('Parity');
    // data-store (the refresh-script engine) can read what the writer wrote…
    const store = new PageDataStore(getPageStorePath(workspace, page));
    expect(store.kvGet<string>('label')).toBe('hello');
    expect(store.seriesRange('ci.duration')).toEqual([{ t: 1000, v: 10 }, { t: 2000, v: 20 }]);

    // …and the writer composes with data written by the data store.
    store.kvSet('fromStore', true);
    store.seriesAppend('ci.duration', { t: 3000, v: 30 });
    store.close();

    await applyPageDataPatch(workspace, page, {
      set: { fromWriter: 1 },
      appendSeries: { 'ci.duration': [{ t: 4000, v: 40 }] },
    });

    const snapshot = readSnapshot(page);
    expect(snapshot.kv.fromStore).toBe(true);
    expect(snapshot.kv.fromWriter).toBe(1);
    expect(snapshot.series['ci.duration']!.map((p) => p.t)).toEqual([1000, 2000, 3000, 4000]);

    // The exported shape matches what the data store itself would export.
    const verify = new PageDataStore(getPageStorePath(workspace, page));
    const storeSnapshot = verify.exportSnapshot();
    verify.close();
    expect(storeSnapshot.kv).toEqual(snapshot.kv);
    expect(storeSnapshot.series).toEqual(snapshot.series);
  });

  it('upserts on (series, t), deletes kv keys, and prunes old points', async () => {
    const page = await pageWithFirstWrite('Upserts');
    await applyPageDataPatch(workspace, page, { appendSeries: { 'ci.duration': [{ t: 3000, v: 30 }, { t: 4000, v: 40 }] } });
    await applyPageDataPatch(workspace, page, {
      delete: ['label'],
      appendSeries: { 'ci.duration': [{ t: 2000, v: 99 }] }, // overwrite existing t
      pruneSeries: { 'ci.duration': 2000 },                  // drop t < 2000
    });

    const snapshot = readSnapshot(page);
    expect(snapshot.kv.label).toBeUndefined();
    expect(snapshot.series['ci.duration']).toEqual([
      { t: 2000, v: 99 },
      { t: 3000, v: 30 },
      { t: 4000, v: 40 },
    ]);
  });

  it('writePageData stamps the refresh marker on page.json LAST', async () => {
    const before = loadPageConfig(workspace, slug);
    const { result, config } = await writePageData(workspace, slug, { set: { stamped: true } });

    expect(result.pageSlug).toBe(slug);
    expect(config.lastRefresh?.ok).toBe(true);
    expect(config.updatedAt).toBeGreaterThanOrEqual(before!.updatedAt);
    // Marker written after the snapshot: observers reacting to page.json see complete data.
    expect(readSnapshot().kv.stamped).toBe(true);
    expect(loadPageConfig(workspace, slug)?.lastRefresh?.at).toBe(config.lastRefresh!.at);
  });

  it('concurrent writers never corrupt the snapshot and lose no writes (unique temp files)', async () => {
    const page = createPage(workspace, { name: 'Concurrent Writers', kind: 'live' }).slug;
    const N = 6;

    // Fire N writers at once at the SAME snapshot.json. With a fixed `.tmp`
    // name they race on snapshot.json.tmp → torn JSON / ENOENT. Unique temps
    // keep them disjoint; SQLite busy_timeout serializes the db commits.
    const results = await Promise.all(
      Array.from({ length: N }, (_, i) =>
        applyPageDataPatch(workspace, page, {
          set: { [`k${i}`]: i },
          appendSeries: { s: [{ t: (i + 1) * 1000, v: i }] },
        }),
      ),
    );
    expect(results).toHaveLength(N);

    // The on-disk snapshot is whichever writer renamed last — it must always be
    // valid JSON (never torn/empty), even though it may not reflect all N yet.
    const snapshot = JSON.parse(readFileSync(getPageSnapshotPath(workspace, page), 'utf-8')) as PageDataSnapshot;
    expect(snapshot.version).toBe(1);

    // Every write committed: re-export after all writers finished sees all N.
    const store = new PageDataStore(getPageStorePath(workspace, page));
    const finalSnap = store.exportSnapshot();
    store.close();
    for (let i = 0; i < N; i++) expect(finalSnap.kv[`k${i}`]).toBe(i);
    expect(finalSnap.series.s?.length).toBe(N);
  });

  it('first writers of a new database all open it: the switch to WAL is tried again when SQLite answers busy at once', async () => {
    // A writer that would deadlock with another got SQLITE_BUSY from `PRAGMA journal_mode = WAL` without waiting,
    // busy_timeout or not (Ubuntu, Tests run 48910207476; 23 of 360 first writers, six at a time, in a stress run).
    // Eight processes open one new database at the same moment, four times.
    const storeTs = join(import.meta.dir, 'data-store.ts');
    for (let round = 0; round < 4; round++) {
      const dbPath = join(workspace, `first-writers-${round}`, 'data.sqlite');
      const startAt = Date.now() + 1_200;
      const script = `const { PageDataStore } = await import(${JSON.stringify(storeTs)}); while (Date.now() < ${startAt}); const store = new PageDataStore(${JSON.stringify(dbPath)}); store.close()`;
      const writers = Array.from({ length: 8 }, () => Bun.spawn([process.execPath, '-e', script], { stdout: 'ignore', stderr: 'pipe' }));
      const ends = await Promise.all(writers.map(async (w) => ({ code: await w.exited, stderr: await new Response(w.stderr).text() })));
      expect(ends.filter((e) => e.code !== 0).map((e) => e.stderr)).toEqual([]);
    }
  }, 60_000);

  it('enforces the kv/series growth caps transactionally (violating patch rolls back whole)', async () => {
    const page = createPage(workspace, { name: 'Capped', kind: 'live' }).slug;

    // Seed two keys + one series, then push past both caps in single patches.
    await applyPageDataPatch(workspace, page, {
      set: { seedA: 1, seedB: 2 },
      appendSeries: { seed: [{ t: 1, v: 1 }] },
    });

    const kvOverflow: Record<string, unknown> = {};
    for (let i = 0; i < PAGE_DATA_MAX_KV_KEYS; i++) kvOverflow[`k${i}`] = i; // 2 seeds + 1000 > cap
    await expect(applyPageDataPatch(workspace, page, { set: kvOverflow }))
      .rejects.toThrow(/kv keys > max/);

    const seriesOverflow: Record<string, Array<{ t: number; v: number }>> = {};
    for (let i = 0; i < PAGE_DATA_MAX_SERIES; i++) seriesOverflow[`s${i}`] = [{ t: 1, v: i }]; // 1 seed + 100 > cap
    await expect(applyPageDataPatch(workspace, page, { appendSeries: seriesOverflow }))
      .rejects.toThrow(/series > max/);

    // Nothing from the failed patches survived — the whole transaction rolled back.
    const store = new PageDataStore(getPageStorePath(workspace, page));
    const after = store.exportSnapshot();
    store.close();
    expect(after.kv).toEqual({ seedA: 1, seedB: 2 });
    expect(Object.keys(after.series)).toEqual(['seed']);
  });

  it('rejects unknown pages and invalid patches without spawning', async () => {
    await expect(writePageData(workspace, 'nope', { set: { a: 1 } })).rejects.toThrow('Page not found');
    await expect(applyPageDataPatch(workspace, slug, {})).rejects.toThrow('no operations');
    await expect(applyPageDataPatch(workspace, slug, { appendSeries: { m: [{ v: Number.NaN }] } }))
      .rejects.toThrow('non-finite');
    await expect(applyPageDataPatch(workspace, slug, { pruneSeries: { m: 1.5 } }))
      .rejects.toThrow('integer timestamp');

    expect(validatePageDataPatch({ set: { big: 'x'.repeat(PAGE_DATA_PATCH_MAX_BYTES) } }))
      .toContain('exceeds');
  });
});
