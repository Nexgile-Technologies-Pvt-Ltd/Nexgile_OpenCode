import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { applyGuardedModeCheck, getGuardedModeCall, needsGuardedModeCheck, type GuardedModeCheck, type GuardedModeCall } from '../guarded-mode.ts';
import type { PreToolUseCheckResult, PreToolUseInput } from '../pre-tool-use.ts';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';

const SESSION = 'guarded-mode-test';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'guard-config-'));
  workspaceRootPath = mkdtempSync(join(tmpdir(), 'guard-workspace-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
    version: '2026-09-27',
    allowedBashPatterns: [{ pattern: '^ls\\b', comment: 'list' }],
    allowedMcpPatterns: ['get', 'list'],
    allowedApiEndpoints: [],
    allowedWritePaths: [],
  }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  addTrustedFolder('/repo'); // untrusted folders ask before every command (#15)
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  initializeModeState(SESSION, 'guarded');
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  rmSync(configDir, { recursive: true, force: true });
  rmSync(workspaceRootPath, { recursive: true, force: true });
});

function ctx(toolName: string, input: Record<string, unknown>): PreToolUseInput {
  return {
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: 'guarded',
    workspaceRootPath,
    workspaceId: 'ws',
    workingDirectory: '/repo',
    activeSourceSlugs: ['github'],
    allSourceSlugs: ['github'],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false } as never,
    prerequisiteManager: { checkPrerequisites: () => ({ allowed: true }), checkBashPrerequisites: () => ({ allowed: true }) } as never,
  } as PreToolUseInput;
}

describe('getGuardedModeCall', () => {
  it('skips read-only calls and built-in session tools', () => {
    expect(getGuardedModeCall('Bash', { command: 'ls -la' }, ctx('Bash', {}))).toBeNull();
    expect(getGuardedModeCall('mcp__github__get_issue', { number: 1 }, ctx('mcp__github__get_issue', {}))).toBeNull();
    expect(getGuardedModeCall('mcp__session__set_session_status', {}, ctx('mcp__session__set_session_status', {}))).toBeNull();
    expect(getGuardedModeCall('api_github', { method: 'GET', path: '/repos' }, ctx('api_github', {}))).toBeNull();
    expect(getGuardedModeCall('Read', { file_path: '/x' }, ctx('Read', {}))).toBeNull();
  });

  it('asks, without the model, before a file write outside the project and its session folders', () => {
    const plans = join(workspaceRootPath, 'plans');
    const withFolders = { ...ctx('Write', {}), plansFolderPath: plans };
    expect(getGuardedModeCall('Write', { file_path: '/repo/src/a.ts' }, withFolders)).toBeNull();
    expect(getGuardedModeCall('Edit', { file_path: 'src/a.ts' }, withFolders)).toBeNull();
    expect(getGuardedModeCall('Write', { file_path: join(plans, 'p.md') }, withFolders)).toBeNull();
    expect(getGuardedModeCall('Write', { file_path: '~/.ssh/config' }, withFolders)).toMatchObject({ promptType: 'file_write', alwaysAsk: 'outside_workspace' });
    // resolve(): on Windows the absolute path is on the current drive (C:\other\x.ts)
    expect(getGuardedModeCall('MultiEdit', { file_path: '/repo/../other/x.ts' }, withFolders)).toMatchObject({ command: resolve('/other/x.ts') });
  });

  it('judges session tools that Explore blocks, but not session bookkeeping', () => {
    expect(getGuardedModeCall('mcp__session__delete_page', { slug: 'p' }, ctx('mcp__session__delete_page', {}))).toMatchObject({ promptType: 'mcp_mutation' });
    expect(getGuardedModeCall('mcp__session__set_session_labels', {}, ctx('mcp__session__set_session_labels', {}))).toBeNull();
  });

  it('leaves computer use to its own per-app prompt', () => {
    const input = { action: 'click', app: 'TextEdit', x: 1, y: 2 };
    expect(getGuardedModeCall('mcp__session__computer_use', input, ctx('mcp__session__computer_use', input))).toBeNull();
    expect(getGuardedModeCall('computer_use', input, ctx('computer_use', input))).toBeNull();
  });

  it('describes writes, MCP mutations and non-GET API calls', () => {
    expect(getGuardedModeCall('Bash', { command: 'git push --force' }, ctx('Bash', {}))).toMatchObject({
      promptType: 'bash', command: 'git push --force', workingDirectory: '/repo',
    });
    expect(getGuardedModeCall('mcp__github__create_issue', { title: 't' }, ctx('mcp__github__create_issue', {}))).toMatchObject({
      promptType: 'mcp_mutation', command: 'mcp__github__create_issue', arguments: { title: 't' },
    });
    expect(getGuardedModeCall('api_github', { method: 'DELETE', path: '/repos/o/r' }, ctx('api_github', {}))).toMatchObject({
      promptType: 'api_mutation',
    });
  });
});

describe('applyGuardedModeCheck', () => {
  const allow: PreToolUseCheckResult = { type: 'allow' };
  // Built per test: the temp workspace only exists after beforeEach.
  // `make release` is not read-only, and the built-in rules let it through: it reaches the AI model.
  const buildCtx = () => ctx('Bash', { command: 'make release' });
  // `git push --force` is flagged by the built-in rules themselves.
  const pushCtx = () => ctx('Bash', { command: 'git push --force' });
  const guardOf = (check: GuardedModeCheck['check'], active = true, attended = true): GuardedModeCheck => ({ isActive: () => active, check, isAttended: () => attended });
  const flagging = guardOf(async () => ({ risks: ['external'] }));

  it('leaves the result alone outside Guarded mode, or for non-allow results', async () => {
    const block: PreToolUseCheckResult = { type: 'block', reason: 'no' };
    expect(await applyGuardedModeCheck(block, pushCtx(), flagging)).toBe(block);
    initializeModeState(SESSION, 'ask');
    expect(await applyGuardedModeCheck(allow, pushCtx(), flagging)).toBe(allow);
  });

  it('screens without the AI model: the built-in rules flag unsafe calls with no host check at all (#14)', async () => {
    const result = await applyGuardedModeCheck(allow, pushCtx(), undefined);
    expect(result).toMatchObject({ type: 'prompt', promptType: 'bash', command: 'git push --force' });
    expect((result as { description: string }).description).toContain('Guarded (hard to undo, reaches other people or services)');
    expect((result as { remember?: unknown }).remember).toBeUndefined();
    // Safe calls the rules let through run as in Execute.
    expect(await applyGuardedModeCheck(allow, buildCtx(), undefined)).toBe(allow);
    expect(needsGuardedModeCheck(allow, { sessionId: SESSION, toolName: 'Bash' }, null)).toBe(true);
  });

  it('screens through the full pipeline without the decision feature: Guarded is no longer Ask in disguise', async () => {
    // runPreToolUseChecks itself lets Guarded-mode calls through (no Ask prompts) ...
    expect(runPreToolUseChecks(buildCtx())).toEqual({ type: 'allow' });
    expect(runPreToolUseChecks(pushCtx())).toEqual({ type: 'allow' });
    // ... and the screen then stops only the unsafe one.
    expect((await applyGuardedModeCheck(runPreToolUseChecks(pushCtx()), pushCtx(), null)).type).toBe('prompt');
    expect((await applyGuardedModeCheck(runPreToolUseChecks(buildCtx()), buildCtx(), null)).type).toBe('allow');
  });

  it('blocks a flagged call instead of prompting when nobody can answer (automations, task runs)', async () => {
    const unattended = guardOf(async () => ({ risks: [] }), false, false);
    const result = await applyGuardedModeCheck(allow, pushCtx(), unattended);
    expect(result.type).toBe('block');
    expect((result as { reason: string }).reason).toContain('The Guarded permission level blocked this action');
    expect(await applyGuardedModeCheck(allow, buildCtx(), unattended)).toBe(allow);
  });

  it('does not ask the model about calls the rules already flagged', async () => {
    let calls = 0;
    const counting = guardOf(async () => { calls++; return { risks: [] }; });
    expect((await applyGuardedModeCheck(allow, pushCtx(), counting)).type).toBe('prompt');
    expect(calls).toBe(0);
  });

  it('prompts for an outside write without calling the model', async () => {
    let calls = 0;
    const counting = guardOf(async () => { calls++; return { risks: [] }; });
    const result = await applyGuardedModeCheck(allow, ctx('Write', { file_path: '/etc/hosts', content: 'x' }), counting);
    expect(result).toMatchObject({ type: 'prompt', promptType: 'file_write', command: resolve('/etc/hosts') });
    expect(calls).toBe(0);
  });

  it('never screens in Execute mode', async () => {
    initializeModeState(SESSION, 'allow-all');
    let calls = 0;
    const counting = guardOf(async () => { calls++; return { risks: ['irreversible'] }; });
    expect(needsGuardedModeCheck(allow, { sessionId: SESSION, toolName: 'Bash' }, counting)).toBe(false);
    expect(await applyGuardedModeCheck(allow, pushCtx(), counting)).toBe(allow);
    expect(calls).toBe(0);
  });

  it('does not call the model while it is inactive (toggle off or nobody watching); the rules still run', async () => {
    let calls = 0;
    const inactive = guardOf(async () => { calls++; return { risks: ['external'] }; }, false);
    expect(await applyGuardedModeCheck(allow, buildCtx(), inactive)).toBe(allow);
    expect((await applyGuardedModeCheck(allow, pushCtx(), inactive)).type).toBe('prompt');
    expect(calls).toBe(0);
  });

  it('turns a call the model flags into a prompt that cannot be remembered', async () => {
    const seen: GuardedModeCall[] = [];
    const result = await applyGuardedModeCheck(allow, buildCtx(), guardOf(async (call) => {
      seen.push(call);
      return { risks: ['irreversible', 'external'] };
    }));
    expect(seen[0]?.command).toBe('make release');
    expect(result).toMatchObject({ type: 'prompt', promptType: 'bash', command: 'make release' });
    expect((result as { description: string }).description).toContain('Guarded (hard to undo, reaches other people or services)');
    expect((result as { remember?: unknown }).remember).toBeUndefined();
  });

  it('judges the command the agent asked for and keeps the rewrite for execution', async () => {
    // A read-only command rewritten by rtk is still read-only: no check.
    let calls = 0;
    const counting = guardOf(async () => { calls++; return { risks: ['external'] }; });
    const rewrittenLs: PreToolUseCheckResult = { type: 'modify', input: { command: 'rtk ls -la' } };
    expect(await applyGuardedModeCheck(rewrittenLs, ctx('Bash', { command: 'ls -la' }), counting)).toBe(rewrittenLs);
    expect(calls).toBe(0);

    const rewrittenPush: PreToolUseCheckResult = { type: 'modify', input: { command: 'rtk git push --force' } };
    const result = await applyGuardedModeCheck(rewrittenPush, pushCtx(), flagging);
    expect(result).toMatchObject({ type: 'prompt', command: 'git push --force', modifiedInput: { command: 'rtk git push --force' } });
  });

  it('re-decides under the current mode when the mode changes while the check thinks', async () => {
    const toExplore = guardOf(async () => {
      initializeModeState(SESSION, 'safe');
      return { risks: [] };
    });
    expect(await applyGuardedModeCheck(allow, buildCtx(), toExplore)).toMatchObject({ type: 'block' });

    // Switching to Execute drops the flag: Execute never prompts.
    initializeModeState(SESSION, 'guarded');
    const toExecute = guardOf(async () => {
      initializeModeState(SESSION, 'allow-all');
      return { risks: ['irreversible'] };
    });
    expect((await applyGuardedModeCheck(allow, buildCtx(), toExecute)).type).not.toBe('prompt');
  });

  it('blocks instead of prompting when the turn stops while the check thinks', async () => {
    const turn = new AbortController();
    const stopping = guardOf(async () => {
      turn.abort();
      return { risks: ['external'] };
    });
    expect(await applyGuardedModeCheck(allow, buildCtx(), stopping, { signal: turn.signal })).toEqual({ type: 'block', reason: 'The turn was stopped.' });
  });

  it('never asks for read-only calls, and runs calls the check answered without a known risk', async () => {
    let calls = 0;
    const counting = guardOf(async () => { calls++; return { risks: [] }; });
    expect(await applyGuardedModeCheck(allow, ctx('Bash', { command: 'ls' }), counting)).toBe(allow);
    expect(calls).toBe(0);
    expect(await applyGuardedModeCheck(allow, buildCtx(), counting)).toBe(allow);
    expect(await applyGuardedModeCheck(allow, buildCtx(), guardOf(async () => ({ risks: ['unknown_risk'] }) as never))).toBe(allow);
  });

  it('asks when the check gives no answer, fails or answers without a risk list', async () => {
    for (const check of [async () => null, async () => { throw new Error('down'); }, async () => ({ risks: 'external' }) as never]) {
      const result = await applyGuardedModeCheck(allow, buildCtx(), guardOf(check));
      expect(result).toMatchObject({ type: 'prompt', promptType: 'bash', command: 'make release' });
      expect((result as { description: string }).description).toBe('Guarded (could not be checked) · Execute: make release');
      expect((result as { remember?: unknown }).remember).toBeUndefined();
    }
  });

  it('still blocks rather than asks when the turn stops and the check gives no answer', async () => {
    const turn = new AbortController();
    const stopped = guardOf(async () => { turn.abort(); return null; });
    expect(await applyGuardedModeCheck(allow, buildCtx(), stopped, { signal: turn.signal })).toEqual({ type: 'block', reason: 'The turn was stopped.' });
  });
});
