import { afterEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { FileHookDispatcher, fileHookAgentPrompt, hasFileHooks, type FileHookAgentRequest } from '../file-hook-dispatcher.ts';
import type { HookRunRecord } from '../../hooks/types.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { approveAllProjectHooks } from '../../hooks/storage.ts';

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function project(hooks: Record<string, unknown>) {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-file-hooks-'));
  const workspace = mkdtempSync(join(tmpdir(), 'nexgile-file-hooks-ws-'));
  mkdirSync(join(root, '.nexgile', 'hooks'), { recursive: true });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'a.ts'), 'a');
  for (const [id, hook] of Object.entries(hooks)) {
    writeFileSync(join(root, '.nexgile', 'hooks', `${id}.json`), JSON.stringify({ version: 1, ...hook as object }));
  }
  approveAllProjectHooks(root); // MSH-15: project hooks run once approved
  cleanups.push(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(workspace, { recursive: true, force: true });
  });
  return { root, workspace };
}

async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 25));
  }
}

const log = (name: string) => `node -e "require('fs').appendFileSync('${name}', process.env.NEXGILE_HOOK_TRIGGER + ' ' + require('path').relative(process.env.NEXGILE_PROJECT_ROOT, process.env.NEXGILE_FILE_PATH).split(require('path').sep).join('/') + '\\n')"`;

describe('FileHookDispatcher (E7-3, KR-86)', () => {
  it('runs File Create / Save / Delete hooks whose glob matches, with the file in NEXGILE_FILE_PATH', async () => {
    const { root, workspace } = project({
      'ts-created': { name: 'TS created', trigger: 'fileCreate', matcher: 'src/**/*.ts', action: { type: 'shell', command: log('events.log') } },
      'ts-saved': { name: 'TS saved', trigger: 'fileSave', matcher: ['**/*.ts'], action: { type: 'shell', command: log('events.log') } },
      'md-deleted': { name: 'MD deleted', trigger: 'fileDelete', matcher: '*.md', action: { type: 'shell', command: log('events.log') } },
      off: { name: 'Off', enabled: false, trigger: 'fileSave', action: { type: 'shell', command: log('off.log') } },
    });
    writeFileSync(join(root, 'README.md'), 'x');
    // MSH-20: file hooks fire on the agent's edits in the hooks.json engine; the app starts no disk watcher for them
    expect(hasFileHooks(root)).toBe(false);
    const runs: HookRunRecord[] = [];
    const dispatcher = new FileHookDispatcher({ projectRoot: root, workspaceRootPath: workspace, debounceMs: 50, onRun: r => runs.push(r) });
    dispatcher.start();
    cleanups.push(() => dispatcher.stop());
    // As in project-file-watcher.test.ts: let the macOS watch start before the first write. A file made at once was
    // never reported there once in four runs (Tests run 48772606866, DSK-12), where it otherwise takes ~0.5 s
    await new Promise(r => setTimeout(r, 200));
    expect(runs).toEqual([]);

    writeFileSync(join(root, 'src', 'b.ts'), 'b'); // create (matches src/**/*.ts)
    await waitFor(() => runs.length >= 1, 10_000);
    writeFileSync(join(root, 'src', 'a.ts'), 'changed'); // save
    await waitFor(() => runs.length >= 2, 10_000);
    writeFileSync(join(root, 'notes.txt'), 'x'); // no hook
    unlinkSync(join(root, 'README.md')); // delete (*.md at any depth)
    await waitFor(() => runs.length >= 3, 10_000);
    await dispatcher.idle();

    expect(readFileSync(join(root, 'events.log'), 'utf-8')).toBe('fileCreate src/b.ts\nfileSave src/a.ts\nfileDelete README.md\n');
    expect(runs.map(r => [r.hookId, r.trigger, r.filePath, r.ok, r.source])).toEqual([
      ['ts-created', 'fileCreate', 'src/b.ts', true, 'event'],
      ['ts-saved', 'fileSave', 'src/a.ts', true, 'event'],
      ['md-deleted', 'fileDelete', 'README.md', true, 'event'],
    ]);
    // Recorded in the run history the Hooks panel shows
    const history = readFileSync(join(workspace, 'hooks-history.jsonl'), 'utf-8').trim().split('\n');
    expect(history).toHaveLength(3);
  }, 40_000);

  it('starts an agent session for agent actions, and does not loop while it works on the file', async () => {
    const { root, workspace } = project({
      review: { name: 'Review', trigger: 'fileSave', matcher: 'src/*.ts', action: { type: 'agent', prompt: 'Review this change.' } },
    });
    const requests: FileHookAgentRequest[] = [];
    let busy = true;
    const dispatcher = new FileHookDispatcher({
      projectRoot: root,
      workspaceRootPath: workspace,
      debounceMs: 50,
      startAgent: async (request) => {
        requests.push(request);
        return { sessionId: `s${requests.length}` };
      },
      isSessionBusy: () => busy,
    });
    dispatcher.start();
    cleanups.push(() => dispatcher.stop());
    // Let the macOS watch start before the first write, as in the test above (the Intel Mac runner never reported this
    // save within bun's 5 s, run 48818417211)
    await new Promise(r => setTimeout(r, 200));

    writeFileSync(join(root, 'src', 'a.ts'), 'one');
    await waitFor(() => requests.length === 1, 10_000);
    expect(requests[0]!.prompt).toBe(fileHookAgentPrompt('Review this change.', 'fileSave', 'src/a.ts'));
    expect(requests[0]!.prompt).toContain('The file `src/a.ts` was saved');

    // The session it started edits the file: no new session while it is busy
    await new Promise(r => setTimeout(r, 2100));
    writeFileSync(join(root, 'src', 'a.ts'), 'two');
    await new Promise(r => setTimeout(r, 300));
    await dispatcher.idle();
    expect(requests).toHaveLength(1);

    busy = false;
    writeFileSync(join(root, 'src', 'a.ts'), 'three');
    await waitFor(() => requests.length === 2, 10_000);
  }, 40_000);

  it('skips ignored files', async () => {
    const { root, workspace } = project({
      any: { name: 'Any', trigger: 'fileCreate', action: { type: 'shell', command: 'exit 0' } },
    });
    const runs: HookRunRecord[] = [];
    const dispatcher = new FileHookDispatcher({ projectRoot: root, workspaceRootPath: workspace, debounceMs: 50, isIgnored: rel => rel.startsWith('secret'), onRun: r => runs.push(r) });
    dispatcher.start();
    cleanups.push(() => dispatcher.stop());
    writeFileSync(join(root, 'secret.txt'), 'x');
    writeFileSync(join(root, 'public.txt'), 'x');
    await waitFor(() => runs.length >= 1);
    await new Promise(r => setTimeout(r, 200));
    expect(runs.map(r => r.filePath)).toEqual(['public.txt']);
  });
});
