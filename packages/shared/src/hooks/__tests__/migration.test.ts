/**
 * MSH-20: OpenCode's per-hook files (`.nexgile/hooks/<id>.json` and the global
 * ones) move into hooks.json once: every trigger maps to its event, comments
 * of an existing hooks.json stay, untrusted folders wait, a restart does not
 * migrate again, a failed write leaves the originals (not run) with Retry, and
 * run history follows renamed ids.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { getGlobalHooksJsonPath, getProjectHooksJsonPath, HOOKS_JSON_MAX_HOOKS, parseHooksJsonText } from '../hooks-file.ts';
import { HookSession, loadHooksJsonSnapshot } from '../session.ts';
import { loadAllHooks, approveAllProjectHooks } from '../storage.ts';
import { getHooksJsonApprovalState, getHookApprovalState, approveProjectHooks } from '../trust.ts';
import { getHooksDir, loadHooksFromDir } from '../legacy-files.ts';
import {
  ensureHooksMigrated,
  getHooksMigratedDir,
  HOOK_MIGRATION_REPORT_FILE,
  migrateHookFiles,
  readHookMigrationReport,
  rekeyHookRunHistory,
  resetHookMigrationStateForTests,
  setHooksJsonWriterForTests,
} from '../migration.ts';
import type { HookCommandSpec } from '../engine.ts';

const dirs: string[] = [];
function tmp(prefix = 'nexgile-hook-migration-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
// The project folders below live under the temp folder, trusted here unless a test says otherwise
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });
afterEach(() => {
  setHooksJsonWriterForTests(null);
  resetHookMigrationStateForTests();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  rmSync(getGlobalHooksJsonPath(), { force: true });
  rmSync(getHooksDir('global', ''), { recursive: true, force: true });
  rmSync(getHooksMigratedDir('global', ''), { recursive: true, force: true });
});

function writeHookFiles(root: string, files: Record<string, unknown>): void {
  const dir = join(root, '.nexgile', 'hooks');
  mkdirSync(dir, { recursive: true });
  for (const [id, hook] of Object.entries(files)) writeFileSync(join(dir, `${id}.json`), typeof hook === 'string' ? hook : JSON.stringify({ version: 1, ...hook as object }));
}

function hooksJsonEntries(root: string): Array<Record<string, any>> {
  return (parseHooksJsonText(readFileSync(getProjectHooksJsonPath(root), 'utf-8')) as { hooks: Array<Record<string, any>> }).hooks;
}

const shell = (command: string) => ({ type: 'shell', command });

describe('one hook per trigger', () => {
  it('maps every trigger to its hooks.json event, and each fires there', async () => {
    const root = tmp();
    writeHookFiles(root, {
      start: { name: 'Start', trigger: 'sessionStart', action: shell('echo start') },
      prompt: { name: 'Prompt', trigger: 'promptSubmit', action: shell('echo prompt') },
      pre: { name: 'Pre', trigger: 'preToolUse', matcher: 'shell', action: shell('echo pre') },
      post: { name: 'Post', trigger: 'postToolUse', matcher: ['read', '@mcp.github'], action: shell('echo post') },
      'pre-compact': { name: 'Pre compact', trigger: 'preCompact', action: shell('echo pc') },
      'post-compact': { name: 'Post compact', trigger: 'postCompact', action: shell('echo pc2') },
      stop: { name: 'Stop', trigger: 'agentStop', action: shell('echo stop') },
      created: { name: 'Created', trigger: 'fileCreate', matcher: 'src/**', action: shell('echo c') },
      saved: { name: 'Saved', trigger: 'fileSave', matcher: 'src/**/*.ts', action: shell('eslint $NEXGILE_FILE_PATH') },
      deleted: { name: 'Deleted', trigger: 'fileDelete', action: shell('echo d') },
      'pre-task': { name: 'Pre task', trigger: 'preTaskExecution', matcher: 'checkout*', action: shell('echo pt') },
      'post-task': { name: 'Post task', trigger: 'postTaskExecution', action: { type: 'agent', prompt: 'Run the tests.' } },
      manual: { name: 'Manual', trigger: 'manual', action: shell('echo hi') },
    });
    const report = migrateHookFiles('project', root, { platform: 'linux' })!;
    expect(report.status).toBe('migrated');
    const byId = Object.fromEntries(report.items.map(i => [i.oldId, [i.oldTrigger, i.newEvent, i.status]]));
    expect(byId).toEqual({
      start: ['sessionStart', 'TaskStart', 'migrated'],
      prompt: ['promptSubmit', 'UserPromptSubmit', 'migrated'],
      pre: ['preToolUse', 'PreToolUse', 'migrated'],
      post: ['postToolUse', 'PostToolUse', 'migrated'],
      'pre-compact': ['preCompact', 'PreCompact', 'migrated'],
      'post-compact': ['postCompact', 'PostCompact', 'migrated'],
      stop: ['agentStop', 'Stop', 'migrated'],
      created: ['fileCreate', 'PostFileCreate', 'migrated'],
      saved: ['fileSave', 'PostFileSave', 'migrated'],
      deleted: ['fileDelete', 'PostFileDelete', 'migrated'],
      'pre-task': ['preTaskExecution', 'preTaskExecution', 'migrated'],
      'post-task': ['postTaskExecution', 'postTaskExecution', 'migrated'],
      manual: ['manual', 'manual', 'migrated'],
    });

    const entries = Object.fromEntries(hooksJsonEntries(root).map(e => [e.id, e]));
    // Session Start ran for new sessions only
    expect(entries.start).toMatchObject({ event: 'TaskStart', matcher: { subjects: ['new'] }, type: 'command', command: 'echo', args: ['start'], failureMode: 'block', timeoutMs: 60000 });
    // Categories and @mcp become explicit tool lists, in both backends' spellings
    expect(entries.pre.matcher.tools).toEqual(expect.arrayContaining(['Bash', 'bash']));
    expect(entries.post.matcher.tools).toEqual(expect.arrayContaining(['Read', 'read', 'mcp:github/*']));
    expect(entries['pre-task']).toMatchObject({ event: 'preTaskExecution', matcher: { subjects: ['checkout*'] } });
    // An agent action on a file event started a new chat: newChat
    expect(entries['post-task']).toMatchObject({ type: 'agent', prompt: 'Run the tests.' });

    // Each fires on its event in the hooks.json engine
    approveAllProjectHooks(root);
    const ran: string[] = [];
    const session = new HookSession({
      sessionId: 's', projectRoot: root, onRun: () => {},
      runCommand: async (spec: HookCommandSpec) => { ran.push(spec.env.NEXGILE_HOOK_ID!); return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 }; },
    });
    await session.emit('TaskStart', { subject: 'new', fields: { start: { source: 'new' } } });
    await session.emit('UserPromptSubmit', { fields: { prompt: 'hi' } });
    await session.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } }, fields: { tool: { name: 'Bash' } } });
    await session.emit('PostToolUse', { tool: { name: 'mcp__github__list_issues', input: {} }, fields: { tool: { name: 'mcp__github__list_issues' } } });
    await session.emit('PreCompact', { subject: 'manual' });
    await session.emit('PostCompact', { subject: 'manual' });
    await session.emit('Stop', { fields: { completion: { result: 'done', stopHookActive: false } } });
    await session.emit('PostFileCreate', { tool: { name: 'Write' }, filePath: join(root, 'src', 'new.ts'), fields: { file: { path: 'src/new.ts', change: 'create' } } });
    await session.emit('PostFileSave', { tool: { name: 'Edit' }, filePath: join(root, 'src', 'a', 'b.ts'), fields: { file: { path: 'src/a/b.ts', change: 'save' } } });
    await session.emit('PostFileDelete', { tool: { name: 'Bash' }, filePath: join(root, 'old.md'), fields: { file: { path: 'old.md', change: 'delete' } } });
    session.dispose();
    expect(ran).toEqual(['start', 'prompt', 'pre', 'post', 'pre-compact', 'post-compact', 'stop', 'created', 'saved', 'deleted']);
    // The OpenCode events (Run button, spec tasks) read the same entries through the Hooks panel's storage
    expect(loadAllHooks(root).hooks.filter(h => h.scope === 'project' && h.hook.trigger.endsWith('TaskExecution')).map(h => h.id).sort()).toEqual(['post-task', 'pre-task']);
    expect(loadAllHooks(root).hooks.find(h => h.id === 'manual')?.hook).toMatchObject({ trigger: 'manual', action: { type: 'shell', command: 'echo hi' } });
  });

  it('turns fileSave src/**/*.ts into PostFileSave with an "agent edits only" note', () => {
    const root = tmp();
    writeHookFiles(root, { lint: { name: 'Lint', trigger: 'fileSave', matcher: 'src/**/*.ts', action: shell('eslint --fix "$NEXGILE_FILE_PATH"'), timeout: 30 } });
    const report = migrateHookFiles('project', root, { platform: 'linux' })!;
    const [entry] = hooksJsonEntries(root);
    expect(entry).toEqual({
      id: 'lint', event: 'PostFileSave', name: 'Lint', matcher: { paths: ['src/**/*.ts'] }, timeoutMs: 30000,
      type: 'command', command: 'sh', args: ['-c', 'eslint --fix "$1"', 'sh', '{{filePath}}'], failureMode: 'block',
    });
    const codes = report.items[0]!.changes.map(c => c.code);
    expect(codes).toContain('agentEditsOnly');
    expect(codes).toContain('shellForm');
    expect(report.items[0]!.changes.find(c => c.code === 'agentEditsOnly')!.message).toContain('FileChanged');
  });

  it('keeps OpenCode extensions: an Agent Stop question, and a new chat for a file event\'s agent', () => {
    const root = tmp();
    writeHookFiles(root, {
      deploy: { name: 'Deploy', trigger: 'agentStop', confirm: { message: 'Deploy?', options: [{ label: 'Staging', value: 'staging' }] }, action: shell('./deploy.sh') },
      review: { name: 'Review', trigger: 'fileSave', matcher: '*.ts', action: { type: 'agent', prompt: 'Review {{filePath}}' } },
    });
    const report = migrateHookFiles('project', root)!;
    const entries = Object.fromEntries(hooksJsonEntries(root).map(e => [e.id, e]));
    expect(entries.deploy).toMatchObject({ event: 'Stop', confirm: { message: 'Deploy?' }, command: './deploy.sh' });
    expect(entries.review).toMatchObject({ event: 'PostFileSave', type: 'agent', newChat: true });
    expect(report.items.flatMap(i => i.changes.filter(c => c.code === 'extension').map(c => c.params?.extension)).sort()).toEqual(['confirm', 'newChat']);
  });

  it('keeps a regular expression it can write as tool names, and writes the hook disabled when it cannot', () => {
    const root = tmp();
    writeHookFiles(root, {
      names: { name: 'Names', trigger: 'preToolUse', matcher: '^(Read)$', action: shell('true') },
      edits: { name: 'Edits', trigger: 'preToolUse', matcher: '^Write$|^Edit$', action: shell('true') },
    });
    const report = migrateHookFiles('project', root)!;
    const entries = Object.fromEntries(hooksJsonEntries(root).map(e => [e.id, e]));
    expect(entries.edits.matcher.tools).toEqual(['Write', 'Edit']);
    expect(entries.edits.enabled).toBeUndefined();
    expect(entries.names.enabled).toBe(false);
    const names = report.items.find(i => i.oldId === 'names')!;
    expect(names.enabled).toBe(false);
    expect(names.changes.map(c => c.code)).toContain('matcherNotMigrated');
  });

  it('reports a file that does not load and leaves it out', () => {
    const root = tmp();
    writeHookFiles(root, { ok: { name: 'Ok', trigger: 'manual', action: shell('true') }, broken: '{ nope' });
    const report = migrateHookFiles('project', root)!;
    expect(report.items.map(i => [i.oldId, i.status])).toEqual([['broken', 'invalid'], ['ok', 'migrated']]);
    expect(hooksJsonEntries(root).map(e => e.id)).toEqual(['ok']);
    // Both originals are kept in hooks.migrated/
    expect(readdirSync(getHooksMigratedDir('project', root)).sort()).toEqual(['broken.json', HOOK_MIGRATION_REPORT_FILE, 'ok.json'].sort());
  });
});

describe('folders, restarts and existing files', () => {
  it('migrates nothing, and runs nothing, in a folder that is not trusted', () => {
    // Beside the checkout it would be trusted when the checkout itself lies under the temp folder
    removeTrustedFolder(tmpdir());
    const outside = tmp();
    try {
      writeHookFiles(outside, { hi: { name: 'Hi', trigger: 'manual', action: shell('echo hi') } });
      expect(migrateHookFiles('project', outside)).toBeNull();
      ensureHooksMigrated(outside);
      expect(existsSync(getProjectHooksJsonPath(outside))).toBe(false);
      expect(existsSync(join(outside, '.nexgile', 'hooks', 'hi.json'))).toBe(true);
      expect(loadAllHooks(outside).hooks.filter(h => h.scope === 'project')).toEqual([]);

      // Trusting the folder migrates it at the next load
      addTrustedFolder(outside);
      expect(loadAllHooks(outside).hooks.filter(h => h.scope === 'project').map(h => h.id)).toEqual(['hi']);
      expect(existsSync(join(outside, '.nexgile', 'hooks', 'hi.json'))).toBe(false);
    } finally {
      removeTrustedFolder(outside);
      addTrustedFolder(tmpdir());
    }
  });

  it('does not migrate again on restart', () => {
    const root = tmp();
    writeHookFiles(root, { hi: { name: 'Hi', trigger: 'manual', action: shell('echo hi') } });
    ensureHooksMigrated(root);
    const first = readFileSync(getProjectHooksJsonPath(root), 'utf-8');
    // A restart: nothing in hooks/ any more, so nothing happens
    resetHookMigrationStateForTests();
    ensureHooksMigrated(root);
    expect(migrateHookFiles('project', root)).toBeNull();
    expect(readFileSync(getProjectHooksJsonPath(root), 'utf-8')).toBe(first);
    expect(hooksJsonEntries(root).map(e => e.id)).toEqual(['hi']);

    // An original a failed clean-up left behind is recognised and only removed
    writeFileSync(join(root, '.nexgile', 'hooks', 'hi.json'), readFileSync(join(getHooksMigratedDir('project', root), 'hi.json')));
    const again = migrateHookFiles('project', root)!;
    expect(again.items.map(i => [i.oldId, i.newId])).toEqual([['hi', 'hi']]);
    expect(hooksJsonEntries(root).map(e => e.id)).toEqual(['hi']);
    expect(existsSync(join(root, '.nexgile', 'hooks', 'hi.json'))).toBe(false);
  });

  it('merges into an existing hooks.json, keeping its comments, and renames a taken id', () => {
    const root = tmp();
    mkdirSync(join(root, '.nexgile'), { recursive: true });
    writeFileSync(getProjectHooksJsonPath(root), '{\n  // Team hooks: ask before changing\n  "version": 1,\n  "hooks": [\n    { "id": "lint", "event": "Stop", "command": "true" }, // keep\n  ],\n}\n');
    writeHookFiles(root, { lint: { name: 'Lint', trigger: 'manual', action: shell('pnpm lint') } });
    const report = migrateHookFiles('project', root)!;
    const text = readFileSync(getProjectHooksJsonPath(root), 'utf-8');
    expect(text).toContain('// Team hooks: ask before changing');
    expect(text).toContain('// keep');
    expect(hooksJsonEntries(root).map(e => e.id)).toEqual(['lint', 'lint-migrated']);
    expect(report.items[0]!.changes[0]).toMatchObject({ code: 'renamed', params: { id: 'lint-migrated' } });
  });

  it('writes the hooks past 64 disabled', () => {
    const root = tmp();
    mkdirSync(join(root, '.nexgile'), { recursive: true });
    const existing = Array.from({ length: HOOKS_JSON_MAX_HOOKS - 1 }, (_, i) => ({ id: `h${i}`, event: 'Stop', command: 'true' }));
    writeFileSync(getProjectHooksJsonPath(root), JSON.stringify({ version: 1, hooks: existing }));
    writeHookFiles(root, { a: { name: 'A', trigger: 'manual', action: shell('true') }, b: { name: 'B', trigger: 'manual', action: shell('true') } });
    const report = migrateHookFiles('project', root)!;
    expect(report.items.map(i => [i.oldId, i.enabled, i.changes.some(c => c.code === 'overLimit')])).toEqual([['a', true, false], ['b', false, true]]);
    const entries = hooksJsonEntries(root);
    expect(entries).toHaveLength(HOOKS_JSON_MAX_HOOKS + 1);
    expect(entries.at(-1)).toMatchObject({ id: 'b', enabled: false });
  });

  it('carries an approval over to the new entry', () => {
    const root = tmp();
    writeHookFiles(root, { hi: { name: 'Hi', trigger: 'manual', action: shell('echo hi') } });
    const [old] = loadHooksFromDir(join(root, '.nexgile', 'hooks'), 'project').hooks;
    approveProjectHooks(root, [old!]);
    expect(getHookApprovalState(root, old!)).toBe('approved');
    migrateHookFiles('project', root);
    const loaded = loadHooksJsonSnapshot(root).hooks.find(h => h.hook.id === 'hi')!;
    expect(getHooksJsonApprovalState(root, loaded)).toBe('approved');
  });

  it('migrates the global hook files into the global hooks.json', () => {
    const dir = getHooksDir('global', '');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'Global-Hi.json'), JSON.stringify({ version: 1, name: 'Global hi', trigger: 'promptSubmit', action: shell('echo hi') }));
    ensureHooksMigrated(tmp());
    const hooks = (parseHooksJsonText(readFileSync(getGlobalHooksJsonPath(), 'utf-8')) as { hooks: Array<Record<string, unknown>> }).hooks;
    expect(hooks.map(h => [h.id, h.event])).toEqual([['global-hi', 'UserPromptSubmit']]);
    // Ids are lowercase in hooks.json: the file's name changed case
    expect(readHookMigrationReport('global', '')!.items[0]).toMatchObject({ oldId: 'Global-Hi', newId: 'global-hi' });
  });
});

describe('a failed write', () => {
  it('leaves the originals in place, runs nothing, and succeeds on Retry', () => {
    const root = tmp();
    writeHookFiles(root, { hi: { name: 'Hi', trigger: 'manual', action: shell('echo hi') } });
    setHooksJsonWriterForTests(() => { throw new Error('disk full'); });
    ensureHooksMigrated(root);

    const report = readHookMigrationReport('project', root)!;
    expect(report.status).toBe('failed');
    expect(report.error).toContain('disk full');
    // The original is where it was, no copy or hooks.json was left, and nothing runs
    expect(existsSync(join(root, '.nexgile', 'hooks', 'hi.json'))).toBe(true);
    expect(existsSync(getProjectHooksJsonPath(root))).toBe(false);
    expect(existsSync(join(getHooksMigratedDir('project', root), 'hi.json'))).toBe(false);
    expect(loadAllHooks(root).hooks.filter(h => h.scope === 'project')).toEqual([]);
    // Later loads do not try again on their own
    setHooksJsonWriterForTests(null);
    ensureHooksMigrated(root);
    expect(readHookMigrationReport('project', root)!.status).toBe('failed');

    // Retry
    expect(migrateHookFiles('project', root)!.status).toBe('migrated');
    expect(readHookMigrationReport('project', root)!.status).toBe('migrated');
    expect(hooksJsonEntries(root).map(e => e.id)).toEqual(['hi']);
    expect(existsSync(join(root, '.nexgile', 'hooks', 'hi.json'))).toBe(false);
  });

  it('fails, without writing, when the existing hooks.json is not valid', () => {
    const root = tmp();
    mkdirSync(join(root, '.nexgile'), { recursive: true });
    writeFileSync(getProjectHooksJsonPath(root), '{ "version": 1, "hooks": [ { "id": ');
    writeHookFiles(root, { hi: { name: 'Hi', trigger: 'manual', action: shell('echo hi') } });
    const report = migrateHookFiles('project', root)!;
    expect(report.status).toBe('failed');
    expect(report.error).toContain('not valid JSON');
    expect(readFileSync(getProjectHooksJsonPath(root), 'utf-8')).toBe('{ "version": 1, "hooks": [ { "id": ');
    expect(existsSync(join(root, '.nexgile', 'hooks', 'hi.json'))).toBe(true);
  });
});

describe('run history', () => {
  it('re-keys the runs of renamed hooks, once per workspace', () => {
    const root = tmp();
    const ws = tmp('nexgile-hook-migration-ws-');
    mkdirSync(join(root, '.nexgile'), { recursive: true });
    writeFileSync(getProjectHooksJsonPath(root), JSON.stringify({ version: 1, hooks: [{ id: 'lint', event: 'Stop', command: 'true' }] }));
    writeHookFiles(root, { lint: { name: 'Lint', trigger: 'manual', action: shell('pnpm lint') } });
    const line = (hookId: string, scope: string) => JSON.stringify({ runId: hookId + scope, hookId, scope, name: hookId, trigger: 'manual', actionType: 'shell', ts: 1, durationMs: 1, ok: true, source: 'manual' });
    writeFileSync(join(ws, 'hooks-history.jsonl'), `${line('lint', 'project')}\n${line('lint', 'global')}\n`);
    ensureHooksMigrated(root, { workspaceRootPath: ws });
    const records = readFileSync(join(ws, 'hooks-history.jsonl'), 'utf-8').trim().split('\n').map(l => JSON.parse(l));
    expect(records.map(r => [r.hookId, r.scope])).toEqual([['lint-migrated', 'project'], ['lint', 'global']]);
    expect(readHookMigrationReport('project', root)!.historyRekeyed).toEqual([ws]);
    // Idempotent
    expect(rekeyHookRunHistory(ws, 'project', new Map([['lint', 'lint-migrated']]))).toBe(false);
  });
});
