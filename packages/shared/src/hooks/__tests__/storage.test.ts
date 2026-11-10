import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getGlobalHooksDir, getProjectHooksDir } from '../../nexgile-project/paths.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { findHooksForTrigger } from '../runner.ts';
import {
  appendHookRunRecord,
  approveAllProjectHooks,
  createHookId,
  deleteHookFile,
  loadAllHooks,
  loadHook,
  loadRunnableHooks,
  readHookRunRecords,
  saveHookFile,
  setHookFileEnabled,
} from '../storage.ts';
import type { HookRunRecord } from '../types.ts';

const dirs: string[] = [];
const globalFiles: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-hooks-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  for (const file of globalFiles.splice(0)) rmSync(file, { force: true });
});

function writeProjectHook(root: string, id: string, content: unknown): string {
  const dir = getProjectHooksDir(root);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.json`);
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

const manual = { version: 1, name: 'Say hi', trigger: 'manual', action: { type: 'shell', command: 'echo hi' } };

describe('folder trust (issue #15, KR-130)', () => {
  it('lists project hooks of an untrusted folder but never runs them; trusting the folder and approving them turns them on', () => {
    const root = tmp();
    writeProjectHook(root, 'say-hi', manual);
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
    const globalPath = join(getGlobalHooksDir(), 'global-hi-trust.json');
    mkdirSync(getGlobalHooksDir(), { recursive: true });
    writeFileSync(globalPath, JSON.stringify({ ...manual, name: 'Global hi' }));
    globalFiles.push(globalPath);
    expect(loadRunnableHooks(root).map(h => [h.scope, h.id])).toEqual([['global', 'global-hi-trust']]);
  });
});

describe('loading', () => {
  it('loads valid files and reports invalid ones (lenient)', () => {
    const root = tmp();
    writeProjectHook(root, 'say-hi', manual);
    writeProjectHook(root, 'broken', '{ not json');
    writeProjectHook(root, 'bad-trigger', { ...manual, name: 'Bad', trigger: 'nope' });
    writeFileSync(join(getProjectHooksDir(root), 'notes.txt'), 'ignored');

    const { hooks, issues } = loadAllHooks(root);
    const project = hooks.filter(h => h.scope === 'project');
    expect(project.map(h => h.id)).toEqual(['say-hi']);
    expect(project[0]!.hook.enabled).toBe(true);
    const projectIssues = issues.filter(i => i.scope === 'project');
    expect(projectIssues.map(i => i.id).sort()).toEqual(['bad-trigger', 'broken']);
    expect(projectIssues.find(i => i.id === 'broken')!.messages[0]).toContain('Not valid JSON');
    expect(projectIssues.find(i => i.id === 'bad-trigger')!.name).toBe('Bad');
  });

  // Writes into the config dir: only when the run has a throwaway one (the root bunfig preload sets it).
  it.skipIf(!process.env.NEXGILE_CONFIG_DIR)('loads global hooks after project hooks', () => {
    const root = tmp();
    writeProjectHook(root, 'say-hi', manual);
    const globalPath = join(getGlobalHooksDir(), 'test-global-hook.json');
    mkdirSync(getGlobalHooksDir(), { recursive: true });
    writeFileSync(globalPath, JSON.stringify({ ...manual, name: 'Global hi' }));
    globalFiles.push(globalPath);
    const { hooks } = loadAllHooks(root);
    expect(hooks.map(h => `${h.scope}:${h.id}`)).toEqual(['project:say-hi', 'global:test-global-hook']);
  });

  it('loads nothing without a hooks folder', () => {
    const root = tmp();
    expect(loadAllHooks(root).hooks.filter(h => h.scope === 'project')).toEqual([]);
    expect(loadHook(root, 'project', 'missing')).toBeNull();
  });
});

describe('writing', () => {
  it('saves a valid hook, picks free ids, toggles and deletes', () => {
    const root = tmp();
    expect(createHookId(root, 'project', 'Say hi')).toBe('say-hi');
    const saved = saveHookFile(root, 'project', 'say-hi', { name: 'Say hi', trigger: 'manual', action: { type: 'shell', command: 'echo hi' } });
    expect(saved.filePath).toBe(join(getProjectHooksDir(root), 'say-hi.json'));
    const json = JSON.parse(readFileSync(saved.filePath, 'utf-8'));
    expect(json).toEqual({ version: 1, name: 'Say hi', enabled: true, trigger: 'manual', action: { type: 'shell', command: 'echo hi' }, timeout: 60 });
    expect(createHookId(root, 'project', 'Say hi')).toBe('say-hi-2');

    // setEnabled keeps keys it does not know
    writeFileSync(saved.filePath, JSON.stringify({ ...json, custom: 'kept' }));
    setHookFileEnabled(root, 'project', 'say-hi', false);
    const toggled = JSON.parse(readFileSync(saved.filePath, 'utf-8'));
    expect(toggled.enabled).toBe(false);
    expect(toggled.custom).toBe('kept');
    expect(loadHook(root, 'project', 'say-hi')!.hook!.hook.enabled).toBe(false);

    expect(deleteHookFile(root, 'project', 'say-hi')).toBe(true);
    expect(existsSync(saved.filePath)).toBe(false);
    expect(deleteHookFile(root, 'project', 'say-hi')).toBe(false);
  });

  it('refuses to save invalid hooks or ids', () => {
    const root = tmp();
    expect(() => saveHookFile(root, 'project', 'x', { name: 'X', trigger: 'nope' as never, action: { type: 'shell', command: 'x' } })).toThrow('Unknown trigger');
    expect(() => saveHookFile(root, 'project', '../x', { name: 'X', trigger: 'manual', action: { type: 'shell', command: 'x' } })).toThrow('Invalid hook id');
    expect(existsSync(getProjectHooksDir(root))).toBe(false);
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
