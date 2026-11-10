/**
 * The Hooks panel's hooks live in hooks.json (MSH-20): loading, trust and
 * approval, writing through the form's shape (comments kept), run history.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getProjectHooksDir } from '../../nexgile-project/paths.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { getGlobalHooksJsonPath, getProjectHooksJsonPath } from '../hooks-file.ts';
import { findHooksForTrigger } from '../runner.ts';
import {
  appendHookRunRecord,
  approveAllProjectHooks,
  createHookId,
  deleteHookFile,
  hookIdExists,
  loadAllHooks,
  loadHook,
  loadRunnableHooks,
  readHookRunRecords,
  saveHookFile,
  setHookFileEnabled,
} from '../storage.ts';
import type { HookRunRecord } from '../types.ts';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-hooks-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  rmSync(getGlobalHooksJsonPath(), { force: true });
});

function writeProjectHooksJson(root: string, text: string): string {
  const path = getProjectHooksJsonPath(root);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const sayHi = { id: 'say-hi', event: 'manual', name: 'Say hi', command: 'echo', args: ['hi'] };

describe('folder trust (issue #15, KR-130)', () => {
  it('lists project hooks of an untrusted folder but never runs them; trusting the folder and approving them turns them on', () => {
    const root = tmp();
    writeProjectHooksJson(root, JSON.stringify({ version: 1, hooks: [sayHi] }));
    const listed = loadAllHooks(root);
    expect(listed.hooks.map(h => [h.id, h.untrusted])).toEqual([['say-hi', true]]);
    expect(loadRunnableHooks(root)).toEqual([]);
    expect(findHooksForTrigger(root, 'manual')).toEqual([]);

    addTrustedFolder(root);
    try {
      expect(loadAllHooks(root).hooks[0]!.untrusted).toBeUndefined();
      // Trusting the folder is not enough: each project hook needs approval (MSH-15)
      expect(loadAllHooks(root).hooks[0]!.approval).toBe('pending');
      expect(loadRunnableHooks(root)).toEqual([]);
      approveAllProjectHooks(root);
      expect(loadRunnableHooks(root).map(h => h.id)).toEqual(['say-hi']);
      expect(findHooksForTrigger(root, 'manual').map(h => h.id)).toEqual(['say-hi']);
    } finally {
      removeTrustedFolder(root);
    }
  });

  it('runs global hooks whatever the project folder', () => {
    const root = tmp();
    writeFileSync(getGlobalHooksJsonPath(), JSON.stringify({ version: 1, hooks: [{ ...sayHi, id: 'global-hi', name: 'Global hi' }] }));
    expect(loadRunnableHooks(root).map(h => [h.scope, h.id])).toEqual([['global', 'global-hi']]);
  });
});

describe('loading', () => {
  it('shows the form\'s kind of hooks in the older shape, and reports the ones that do not load', () => {
    const root = tmp();
    writeProjectHooksJson(root, `{
      // a comment
      "version": 1,
      "hooks": [
        { "id": "say-hi", "event": "manual", "name": "Say hi", "command": "echo", "args": ["hi"] },
        { "id": "lint", "event": "PostFileSave", "matcher": { "paths": ["src/**/*.ts"] }, "command": "sh", "args": ["-c", "eslint $1", "sh", "{{filePath}}"], "timeoutMs": 30000 },
        { "id": "guard", "event": "PreToolUse", "matcher": { "tools": ["Bash", "bash", "BashOutput", "KillShell", "KillBash", "PowerShell"] }, "type": "agent", "prompt": "Careful" },
        { "id": "asker", "event": "Stop", "type": "prompt", "prompt": "Done?" },
        { "id": "broken", "event": "Nope", "command": "x" },
      ],
    }`);
    const { hooks, issues } = loadAllHooks(root, { projectTrusted: true });
    const project = hooks.filter(h => h.scope === 'project');
    // A prompt hook is not the form's kind: the panel lists it with the other hooks.json hooks
    expect(project.map(h => h.id)).toEqual(['say-hi', 'lint', 'guard']);
    expect(project[0]!.hook).toEqual({ version: 1, name: 'Say hi', enabled: true, trigger: 'manual', action: { type: 'shell', command: 'echo hi' }, timeout: 10 });
    expect(project[1]!.hook).toMatchObject({ trigger: 'fileSave', matcher: 'src/**/*.ts', action: { type: 'shell', command: 'eslint $NEXGILE_FILE_PATH' }, timeout: 30 });
    // An explicit tool list that is a whole category shows as the category
    expect(project[2]!.hook).toMatchObject({ trigger: 'preToolUse', matcher: 'shell', action: { type: 'agent', prompt: 'Careful' } });
    expect(project[0]!.entry?.event).toBe('manual');
    expect(issues.filter(i => i.scope === 'project').map(i => [i.id, i.messages[0]])).toEqual([['broken', 'Unknown event "Nope"']]);
  });

  it('loads nothing without a hooks.json', () => {
    const root = tmp();
    expect(loadAllHooks(root).hooks.filter(h => h.scope === 'project')).toEqual([]);
    expect(loadHook(root, 'project', 'missing')).toBeNull();
  });
});

describe('writing', () => {
  it('saves into hooks.json, picks free ids, toggles and deletes, keeping comments and other hooks', () => {
    const root = tmp();
    const path = writeProjectHooksJson(root, '{\n  // Team hooks\n  "version": 1,\n  "hooks": [\n    { "id": "theirs", "event": "PreToolUse", "command": "true", "env": { "A": "1" } } // keep me\n  ]\n}\n');
    expect(createHookId(root, 'project', 'Say hi')).toBe('say-hi');
    const saved = saveHookFile(root, 'project', 'say-hi', { name: 'Say hi', trigger: 'manual', action: { type: 'shell', command: 'echo hi' } });
    expect(saved.filePath).toBe(path);
    expect(existsSync(getProjectHooksDir(root))).toBe(false);
    let text = readFileSync(path, 'utf-8');
    expect(text).toContain('// Team hooks');
    expect(text).toContain('// keep me');
    expect(loadHook(root, 'project', 'say-hi')!.raw).toBe(JSON.stringify({
      id: 'say-hi', event: 'manual', name: 'Say hi', timeoutMs: 60000, type: 'command', command: 'echo', args: ['hi'], failureMode: 'block',
    }, null, 2) + '\n');
    expect(createHookId(root, 'project', 'Say hi')).toBe('say-hi-2');
    expect(hookIdExists(root, 'project', 'say-hi')).toBe(true);

    // Editing keeps the fields the form does not edit
    saveHookFile(root, 'project', 'theirs', { name: 'Theirs', trigger: 'preToolUse', matcher: 'shell', action: { type: 'shell', command: 'true --check' } });
    const theirs = JSON.parse(loadHook(root, 'project', 'theirs')!.raw);
    expect(theirs).toMatchObject({ env: { A: '1' }, command: 'true', args: ['--check'], name: 'Theirs' });
    expect(theirs.matcher.tools).toContain('Bash');

    setHookFileEnabled(root, 'project', 'say-hi', false);
    expect(loadHook(root, 'project', 'say-hi')!.hook!.hook.enabled).toBe(false);
    setHookFileEnabled(root, 'project', 'say-hi', true);
    expect(JSON.parse(loadHook(root, 'project', 'say-hi')!.raw).enabled).toBeUndefined();

    expect(deleteHookFile(root, 'project', 'say-hi')).toBe(true);
    expect(deleteHookFile(root, 'project', 'say-hi')).toBe(false);
    text = readFileSync(path, 'utf-8');
    expect(text).toContain('// Team hooks');
    expect(loadAllHooks(root, { projectTrusted: true }).hooks.filter(h => h.scope === 'project').map(h => h.id)).toEqual(['theirs']);
  });

  it('refuses to save invalid hooks or ids', () => {
    const root = tmp();
    expect(() => saveHookFile(root, 'project', 'x', { name: 'X', trigger: 'nope' as never, action: { type: 'shell', command: 'x' } })).toThrow();
    expect(() => saveHookFile(root, 'project', '../x', { name: 'X', trigger: 'manual', action: { type: 'shell', command: 'x' } })).toThrow('Invalid hook id');
    expect(() => saveHookFile(root, 'project', 'Upper', { name: 'X', trigger: 'manual', action: { type: 'shell', command: 'x' } })).toThrow('Invalid hook id');
    // A regular expression the Coding Agent's matcher cannot express
    expect(() => saveHookFile(root, 'project', 're', { name: 'Re', trigger: 'preToolUse', matcher: '^(Read|Grep)+$', action: { type: 'shell', command: 'x' } })).toThrow('regular expression');
    expect(existsSync(getProjectHooksJsonPath(root))).toBe(false);
  });
});

describe('run history', () => {
  it('appends runs and reads them back per hook, newest first', () => {
    const ws = tmp();
    const run = (hookId: string, ts: number): HookRunRecord => ({
      runId: `r${ts}`, hookId, scope: 'project', name: hookId, trigger: 'manual', actionType: 'shell',
      ts, durationMs: 1, ok: true, source: 'manual', exitCode: 0, stdout: 'x'.repeat(10_000),
    });
    appendHookRunRecord(ws, run('a', 1));
    appendHookRunRecord(ws, run('b', 2));
    appendHookRunRecord(ws, run('a', 3));
    const runs = readHookRunRecords(ws, { scope: 'project', hookId: 'a' });
    expect(runs.map(r => r.ts)).toEqual([3, 1]);
    expect(runs[0]!.stdout!.length).toBe(4000);
    expect(readHookRunRecords(ws, { scope: 'global', hookId: 'a' })).toEqual([]);
  });
});
