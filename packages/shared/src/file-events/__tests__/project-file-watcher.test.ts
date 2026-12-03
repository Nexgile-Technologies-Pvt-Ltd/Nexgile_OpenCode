import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ProjectFileWatcher, isInSkippedDir, type ProjectFileEvent } from '../project-file-watcher.ts';

/**
 * fs.watch in Bun before 1.3.14 drops events that arrive close together, so the file written last
 * in "skips node_modules and ignored paths" is never reported there, and in about one run in five
 * it misses the first file written in a subfolder just after the watch starts ("reports create,
 * save and delete" then sees no event at all) (docs/ci.md). The app watches in Electron's Node.
 */
const BUN_DROPS_WATCH_EVENTS = Bun.semver.order(Bun.version, '1.3.14') < 0;
if (BUN_DROPS_WATCH_EVENTS) {
  console.warn(`project-file-watcher.test.ts: skipping "reports create, save and delete" and "skips node_modules and ignored paths": fs.watch in Bun ${Bun.version} drops events that arrive close together or just after a watch starts (fixed in 1.3.14)`);
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function setup(opts: { isIgnored?: (rel: string) => boolean; debounceMs?: number } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-watch-'));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'node_modules'));
  writeFileSync(join(root, 'src', 'existing.ts'), 'a');
  const events: ProjectFileEvent[] = [];
  const watcher = new ProjectFileWatcher({ projectRoot: root, onEvent: e => events.push(e), debounceMs: 50, ...opts });
  watcher.start();
  cleanups.push(() => {
    watcher.stop();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, events, watcher };
}

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 25));
  }
}

const summary = (events: ProjectFileEvent[]) => events.map(e => `${e.type}:${e.relativePath}`);

describe('ProjectFileWatcher (KR-86)', () => {
  it.skipIf(BUN_DROPS_WATCH_EVENTS)('reports create, save and delete', async () => {
    const { root, events } = setup();
    writeFileSync(join(root, 'src', 'new.ts'), 'x');
    await waitFor(() => events.length >= 1);
    writeFileSync(join(root, 'src', 'existing.ts'), 'b');
    await waitFor(() => events.length >= 2);
    unlinkSync(join(root, 'src', 'existing.ts'));
    await waitFor(() => events.length >= 3);
    expect(summary(events)).toEqual(['create:src/new.ts', 'save:src/existing.ts', 'delete:src/existing.ts']);
  });

  it('treats an atomic rename-over save as a save, and debounces bursts', async () => {
    // Bun before 1.4.0 now and then reports nothing from a subfolder of a recursive watch (docs/ci.md), about one
    // run in twenty here: such a watcher is replaced by a new one, at most twice. The app's own 300 ms debounce: a
    // busy macOS runner once reported this burst in two parts more than 50 ms apart (DSK-12)
    let events: ProjectFileEvent[] = [];
    for (let attempt = 0; ; attempt++) {
      const run = setup({ debounceMs: 300 });
      events = run.events;
      writeFileSync(join(run.root, 'src', 'existing.ts.tmp~'), 'c');
      renameSync(join(run.root, 'src', 'existing.ts.tmp~'), join(run.root, 'src', 'existing.ts'));
      for (let i = 0; i < 5; i++) writeFileSync(join(run.root, 'src', 'existing.ts'), `burst ${i}`);
      const reported = await waitFor(() => events.some(e => e.relativePath === 'src/existing.ts'), attempt < 2 ? 1500 : 3000).then(() => true, error => {
        if (attempt < 2 && events.length === 0) return false;
        throw error;
      });
      if (reported) break;
    }
    await new Promise(r => setTimeout(r, 150));
    expect(events.filter(e => e.relativePath === 'src/existing.ts').map(e => e.type)).toEqual(['save']);
  });

  it.skipIf(BUN_DROPS_WATCH_EVENTS)('skips node_modules and ignored paths', async () => {
    const { root, events } = setup({ isIgnored: rel => rel.endsWith('.log') });
    writeFileSync(join(root, 'node_modules', 'x.js'), 'x');
    writeFileSync(join(root, 'debug.log'), 'x');
    writeFileSync(join(root, 'kept.md'), 'x');
    await waitFor(() => events.length >= 1);
    await new Promise(r => setTimeout(r, 150));
    expect(summary(events)).toEqual(['create:kept.md']);
    expect(isInSkippedDir('a/node_modules/b.js')).toBe(true);
    expect(isInSkippedDir('src/a.ts')).toBe(false);
  });

  it('accepts explicit notifications for paths fs.watch missed', async () => {
    const { root, events, watcher } = setup();
    mkdirSync(join(root, 'deep', 'er'), { recursive: true });
    writeFileSync(join(root, 'deep', 'er', 'f.ts'), 'x');
    watcher.notify('deep/er/f.ts');
    await waitFor(() => events.some(e => e.relativePath === 'deep/er/f.ts'));
    expect(events.find(e => e.relativePath === 'deep/er/f.ts')?.type).toBe('create');
  });
});
