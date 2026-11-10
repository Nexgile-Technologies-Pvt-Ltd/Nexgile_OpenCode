/**
 * MSH-17 (#123): Settings → Hooks. "Enable hooks" off stops every hook, "Log
 * full hook output" decides what the Output panel gets, the global hooks.json's
 * `security.allowProjectHooks: false` stops project hooks, the starter files
 * load and are never overwritten, and the model for prompt hooks can be a
 * profile other than the task's own.
 *
 * Cases that read config.json run in a subprocess with their own config dir
 * (CONFIG_DIR is resolved at import).
 */

import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseHooksJsonDocument, parseHooksJsonHook, parseHooksJsonSecurity, parseHooksJsonText, type HooksJsonScope, type HooksJsonSecurity, type LoadedHooksJsonHook } from '../hooks-file.ts';
import { HookSession } from '../session.ts';
import { describeHookRun, type HookCommandRunner, type HookRunReport } from '../engine.ts';
import { describeHookRunRecord } from '../storage.ts';
import { HOOK_OUTPUT_NOT_LOGGED_NOTE, setHookAppSettingsOverride } from '../settings.ts';
import { ensureHooksJsonFile, starterHooksJson } from '../starter.ts';
import type { HookRunRecord } from '../types.ts';

const here = (file: string) => pathToFileURL(join(import.meta.dir, '..', file)).href;

const dirs: string[] = [];
afterEach(() => {
  setHookAppSettingsOverride(null);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function loaded(raw: Record<string, unknown>, scope: HooksJsonScope = 'global'): LoadedHooksJsonHook {
  const parsed = parseHooksJsonHook(raw, scope);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return { scope, filePath: `/tmp/${scope}/hooks.json`, hook: parsed.hook, origin: { format: 'nexgile' } };
}

/** A session over fixed hooks whose commands are recorded, not run. */
function sessionWith(hooks: LoadedHooksJsonHook[], security?: HooksJsonSecurity) {
  const ran: string[] = [];
  const runCommand: HookCommandRunner = async (spec) => {
    ran.push(spec.args.join(' '));
    return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 };
  };
  const session = new HookSession({
    sessionId: 'msh17',
    projectRoot: tmpdir(),
    loadSnapshot: () => ({ hooks, issues: [], ...(security ? { security } : {}), takenAt: Date.now() }),
    isProjectTrusted: () => true,
    isHookApproved: () => true,
    runCommand,
    onRun: () => {},
  });
  return { session, ran };
}

const globalHook = loaded({ id: 'global-hello', event: 'UserPromptSubmit', command: 'node', args: ['global'] });
const projectHook = loaded({ id: 'project-hello', event: 'UserPromptSubmit', command: 'node', args: ['project'] }, 'project');

describe('Enable hooks (MSH-17)', () => {
  it('runs hooks while on and none while off', async () => {
    const on = sessionWith([globalHook, projectHook]);
    await on.session.emit('UserPromptSubmit', { fields: { prompt: 'hi' } });
    expect(on.ran).toEqual(['global', 'project']);

    setHookAppSettingsOverride({ enabled: false });
    const off = sessionWith([globalHook, projectHook]);
    const outcome = await off.session.emit('UserPromptSubmit', { fields: { prompt: 'hi' } });
    expect(off.ran).toEqual([]);
    expect(outcome.runs).toEqual([]);
    expect(off.session.hasHooksForEvent('UserPromptSubmit')).toBe(false);
    expect(off.session.hooksFor('UserPromptSubmit')).toEqual([]);
  });

  it('is read from config.json: hook files, agent hooks and the default (on)', () => {
    const configDir = tempDir('nexgile-msh17-config-');
    const project = tempDir('nexgile-msh17-project-');
    mkdirSync(join(configDir, 'hooks'), { recursive: true });
    writeFileSync(join(configDir, 'hooks', 'lint.json'), JSON.stringify({ name: 'Lint', trigger: 'promptSubmit', action: { type: 'shell', command: 'echo lint' } }));
    const script = `
      const { writeFileSync, readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const { loadRunnableHooks } = await import(${JSON.stringify(here('storage.ts'))});
      const { readHookAppSettings } = await import(${JSON.stringify(here('settings.ts'))});
      const { runnableCustomAgentHooks } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dir, '..', '..', 'agent-hooks', 'sources.ts')).href)});
      const configPath = join(process.env.NEXGILE_CONFIG_DIR, 'config.json');
      const agent = { id: 'a', name: 'A', scope: 'user', hooks: [{ trigger: 'promptSubmit', command: 'echo agent' }] };
      console.log(JSON.stringify(readHookAppSettings()), loadRunnableHooks(${JSON.stringify(project)}).length, runnableCustomAgentHooks(${JSON.stringify(project)}, agent).length);
      writeFileSync(configPath, JSON.stringify({ workspaces: [], hooksEnabled: false, hooksVerboseLogging: true }));
      await new Promise(r => setTimeout(r, 20));
      console.log(JSON.stringify(readHookAppSettings()), loadRunnableHooks(${JSON.stringify(project)}).length, runnableCustomAgentHooks(${JSON.stringify(project)}, agent).length);
    `;
    const out = runScript(configDir, script);
    expect(out[0]).toBe('{"enabled":true,"verboseLogging":false} 1 1');
    expect(out[1]).toBe('{"enabled":false,"verboseLogging":true} 0 0');
  });
});

describe('Machine-wide policy: security.allowProjectHooks (MSH-17)', () => {
  it('parses the field and refuses a non-boolean', () => {
    const problems: string[] = [];
    expect(parseHooksJsonSecurity({ allowProjectHooks: false }, m => problems.push(m))).toEqual({ allowProjectHooks: false });
    parseHooksJsonSecurity({ allowProjectHooks: 'no' }, m => problems.push(m));
    expect(problems).toEqual(['"security.allowProjectHooks" must be true or false']);
  });

  it('stops every project hook, approved or not, and leaves global hooks running', async () => {
    const { session, ran } = sessionWith([globalHook, projectHook], { allowProjectHooks: false });
    await session.emit('UserPromptSubmit', { fields: { prompt: 'hi' } });
    expect(ran).toEqual(['global']);
  });

  it('is read from the global hooks.json for hook files too', () => {
    const configDir = tempDir('nexgile-msh17-policy-');
    const project = tempDir('nexgile-msh17-policy-project-');
    const script = `
      const { writeFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const { addTrustedFolder } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dir, '..', '..', 'config', 'trusted-folders.ts')).href)});
      const { approveAllProjectHooks, loadRunnableHooks, saveHookFile } = await import(${JSON.stringify(here('storage.ts'))});
      const { areProjectHooksAllowedByPolicy } = await import(${JSON.stringify(here('settings.ts'))});
      const root = ${JSON.stringify(project)};
      addTrustedFolder(root);
      saveHookFile(root, 'project', 'check', { name: 'Check', trigger: 'promptSubmit', action: { type: 'shell', command: 'echo check' } });
      approveAllProjectHooks(root);
      console.log(areProjectHooksAllowedByPolicy(), loadRunnableHooks(root).map(h => h.id).join(','));
      writeFileSync(join(process.env.NEXGILE_CONFIG_DIR, 'hooks.json'), JSON.stringify({ version: 1, hooks: [], security: { allowProjectHooks: false } }));
      await new Promise(r => setTimeout(r, 20));
      console.log(areProjectHooksAllowedByPolicy(), loadRunnableHooks(root).map(h => h.id).join(',') || 'none');
    `;
    const out = runScript(configDir, script);
    expect(out[0]).toBe('true check');
    expect(out[1]).toBe('false none');
  });
});

describe('Log full hook output (MSH-17)', () => {
  const report: HookRunReport = {
    hookId: 'lint', scope: 'global', event: 'PostToolUse', type: 'command', status: 'ok',
    exitCode: 0, durationMs: 5, stdout: 'src/secret.ts: diff', stderr: '',
  };
  const record: HookRunRecord = {
    runId: 'r1', hookId: 'lint', scope: 'project', name: 'Lint', trigger: 'manual', actionType: 'shell',
    ts: 1, durationMs: 12, ok: true, source: 'manual', exitCode: 0, stdout: 'src/secret.ts: diff\n', stderr: '',
  };

  it('keeps the output out of the Output panel line unless it is on', () => {
    expect(describeHookRun(report, { verbose: true }).message).toContain('src/secret.ts: diff');
    const quiet = describeHookRun(report, { verbose: false }).message;
    expect(quiet).not.toContain('src/secret.ts');
    expect(quiet).toContain(HOOK_OUTPUT_NOT_LOGGED_NOTE);
    expect(describeHookRunRecord(record, { verbose: true }).message).toContain('src/secret.ts: diff');
    const quietRecord = describeHookRunRecord(record, { verbose: false }).message;
    expect(quietRecord).not.toContain('src/secret.ts');
    expect(quietRecord).toContain('exited 0 in 12 ms');
  });

  it('says nothing about output when there was none', () => {
    expect(describeHookRun({ ...report, stdout: '' }, { verbose: false }).message).not.toContain(HOOK_OUTPUT_NOT_LOGGED_NOTE);
  });
});

describe('Create global hooks / Create project hooks (MSH-17)', () => {
  it('writes starters that load: global runs nothing until uncommented, project declares one hook', () => {
    const global = parseHooksJsonDocument(parseHooksJsonText(starterHooksJson('global')), 'global', '/g/hooks.json');
    expect(global.hooks).toEqual([]);
    expect(global.issues.filter(i => i.level === 'error')).toEqual([]);
    const project = parseHooksJsonDocument(parseHooksJsonText(starterHooksJson('project')), 'project', '/p/.nexgile/hooks.json');
    expect(project.hooks.map(h => [h.hook.id, h.hook.event, h.hook.type])).toEqual([['hello', 'TaskStart', 'command']]);
    expect(project.issues.filter(i => i.level === 'error')).toEqual([]);
  });

  it('creates the project file once and never overwrites it', () => {
    const root = tempDir('nexgile-msh17-starter-');
    const first = ensureHooksJsonFile('project', root);
    expect(first.created).toBe(true);
    expect(first.path).toBe(join(root, '.nexgile', 'hooks.json'));
    writeFileSync(first.path, '{ "version": 1, "hooks": [] } // mine');
    const second = ensureHooksJsonFile('project', root);
    expect(second).toEqual({ path: first.path, created: false });
    expect(readFileSync(first.path, 'utf-8')).toBe('{ "version": 1, "hooks": [] } // mine');
  });

  it('refuses a project folder that is not an absolute path', () => {
    expect(() => ensureHooksJsonFile('project', 'relative/folder')).toThrow('not an absolute path');
    expect(existsSync(join('relative', 'folder'))).toBe(false);
  });
});

describe('Model for prompt hooks: a profile (MSH-17)', () => {
  it('asks the chosen profile, or a global hook naming one, and the task\'s own otherwise', () => {
    const configDir = tempDir('nexgile-msh17-profile-');
    const config = {
      workspaces: [],
      llmConnections: [
        { slug: 'work', name: 'Work', providerType: 'anthropic', authType: 'api_key', models: ['m1'], defaultModel: 'm1', createdAt: 1 },
        { slug: 'cheap', name: 'Cheap', providerType: 'anthropic', authType: 'api_key', models: ['m2'], defaultModel: 'm2', createdAt: 1 },
      ],
    };
    writeFileSync(join(configDir, 'config.json'), JSON.stringify(config));
    const script = `
      const { resolveHookProfile } = await import(${JSON.stringify(here('profile-asker.ts'))});
      const { setHookProfile, getHookProfile } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dir, '..', '..', 'config', 'storage.ts')).href)});
      console.log(String(resolveHookProfile(undefined, 'work')), String(resolveHookProfile('cheap', 'work')), String(resolveHookProfile('claude-haiku', 'work')));
      setHookProfile('cheap');
      console.log(getHookProfile(), String(resolveHookProfile(undefined, 'work')), String(resolveHookProfile(undefined, 'cheap')));
      setHookProfile('gone');
      console.log(String(getHookProfile()));
      setHookProfile(null);
      console.log(String(getHookProfile()));
    `;
    const out = runScript(configDir, script);
    expect(out[0]).toBe('undefined cheap undefined');
    expect(out[1]).toBe('cheap cheap undefined');
    expect(out[2]).toBe('undefined');
    expect(out[3]).toBe('undefined');
  });
});

function runScript(configDir: string, script: string): string[] {
  const result = Bun.spawnSync([process.execPath, '--eval', script], {
    env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (result.exitCode !== 0) throw new Error(`subprocess failed (exit ${result.exitCode})\n${result.stderr.toString()}`);
  return result.stdout.toString().trim().split('\n');
}
