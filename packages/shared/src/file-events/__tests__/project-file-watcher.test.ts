import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ProjectFileWatcher, isInSkippedDir, type ProjectFileEvent } from '../project-file-watcher.ts';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function setup(opts: { isIgnored?: (rel: string) => boolean; debounceMs?: number } = {}) {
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
  // macOS can report the folder and file made just above, before the watch started (DSK-12): not the test's events
  await new Promise(r => setTimeout(r, (opts.debounceMs ?? 50) + 150));
  events.length = 0;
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
  it('reports create, save and delete', async () => {
    const { root, events } = await setup();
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
      const run = await setup({ debounceMs: 300 });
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

  it('skips node_modules and ignored paths', async () => {
    const { root, events } = await setup({ isIgnored: rel => rel.endsWith('.log') });
    writeFileSync(join(root, 'node_modules', 'x.js'), 'x');
    writeFileSync(join(root, 'debug.log'), 'x');
    writeFileSync(join(root, 'kept.md'), 'x');
    await waitFor(() => events.length >= 1);
    await new Promise(r => setTimeout(r, 150));
    expect(summary(events)).toEqual(['create:kept.md']);
    expect(isInSkippedDir('a/node_modules/b.js')).toBe(true);
    expect(isInSkippedDir('src/a.ts')).toBe(false);
  });

  it('reports a file in a new folder once, as created', async () => {
    // The folder's event reports the file; its own event found it unchanged and reported a Save as well
    const { root, events } = await setup();
    mkdirSync(join(root, 'feature'));
    writeFileSync(join(root, 'feature', 'a.ts'), 'x');
    await waitFor(() => events.length >= 1);
    await new Promise(r => setTimeout(r, 200));
    expect(summary(events)).toEqual(['create:feature/a.ts']);
  });

  it('reports nothing for an event that finds the file as it was reported, and a Save once it changes', async () => {
    const { root, events, watcher } = await setup();
    writeFileSync(join(root, 'src', 'new.ts'), 'x');
    await waitFor(() => events.length >= 1);
    watcher.notify('src/new.ts');
    await new Promise(r => setTimeout(r, 200));
    expect(summary(events)).toEqual(['create:src/new.ts']);
    writeFileSync(join(root, 'src', 'new.ts'), 'y');
    await waitFor(() => events.length >= 2);
    expect(summary(events)).toEqual(['create:src/new.ts', 'save:src/new.ts']);
  });

  it('accepts explicit notifications for paths fs.watch missed', async () => {
    const { root, events, watcher } = await setup();
    mkdirSync(join(root, 'deep', 'er'), { recursive: true });
    writeFileSync(join(root, 'deep', 'er', 'f.ts'), 'x');
    watcher.notify('deep/er/f.ts');
    await waitFor(() => events.some(e => e.relativePath === 'deep/er/f.ts'));
    expect(events.find(e => e.relativePath === 'deep/er/f.ts')?.type).toBe('create');
  });
});
