/**
 * hooks.json per-turn budgets (MSH-12, docs/HOOKS.md "Limits"): the tool events and
 * the file events may each run 32 hooks and spend 60 s per turn; past that their
 * hooks are skipped until the next turn with one warning, except PreToolUse guards.
 */

import { describe, expect, it } from 'bun:test';
import {
  HOOK_FILE_BUDGET_EXHAUSTED_WARNING,
  HOOK_FILE_EVENTS_MAX_PER_TURN,
  HOOK_MAX_PER_TURN,
  HOOK_TOOL_BUDGET_EXHAUSTED_WARNING,
} from '../events.ts';
import type { HookCommandResult, HookCommandSpec } from '../engine.ts';
import { parseHooksJsonHook, type LoadedHooksJsonHook } from '../hooks-file.ts';
import { HookSession, isGuardHook, type HookEmitInput } from '../session.ts';

const ROOT = '/tmp/hooks-turn-budget-project';

function hook(id: string, event: string, extra: Record<string, unknown> = {}): LoadedHooksJsonHook {
  const parsed = parseHooksJsonHook({ id, event, command: 'check', ...extra }, 'global');
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return { scope: 'global', filePath: `${ROOT}/hooks.json`, hook: parsed.hook, origin: { format: 'nexgile' } };
}

function sessionWith(hooks: LoadedHooksJsonHook[], durationMs = 1) {
  const ran: string[] = [];
  const notices: string[] = [];
  const session = new HookSession({
    sessionId: 'budget-session',
    projectRoot: ROOT,
    loadSnapshot: () => ({ hooks, issues: [], takenAt: Date.now() }),
    runCommand: async (spec: HookCommandSpec): Promise<HookCommandResult> => {
      ran.push(spec.env?.NEXGILE_HOOK_ID ?? '?');
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs };
    },
    isProjectTrusted: () => true,
    isHookApproved: () => true,
    onRun: () => {},
    onNotice: notice => notices.push(notice),
  });
  return { session, ran, notices };
}

const bash: HookEmitInput = { tool: { name: 'Bash', input: { command: 'ls' } }, fields: { tool: { kind: 'tool_use', name: 'Bash', toolUseId: 't', arguments: { command: 'ls' } } } };
const save: HookEmitInput = { tool: { name: 'Edit' }, filePath: `${ROOT}/a.ts`, fields: { file: { path: 'a.ts', absolutePath: `${ROOT}/a.ts`, change: 'save' }, tool: { name: 'Edit', toolUseId: 't' } } };

describe('hooks.json per-turn budgets (MSH-12 limits)', () => {
  it('the reference limits', () => {
    expect(HOOK_MAX_PER_TURN).toBe(32);
    expect(HOOK_FILE_EVENTS_MAX_PER_TURN).toBe(32);
  });

  it('tool hooks stop after 32 runs in a turn, with one warning, and run again next turn', async () => {
    const { session, ran, notices } = sessionWith([hook('post', 'PostToolUse')]);
    for (let i = 0; i < HOOK_MAX_PER_TURN; i++) await session.emit('PostToolUse', bash);
    expect(ran.length).toBe(32);

    const skipped = await session.emit('PostToolUse', bash);
    expect(ran.length).toBe(32);
    expect(skipped.notices).toEqual([HOOK_TOOL_BUDGET_EXHAUSTED_WARNING]);
    expect((await session.emit('PostToolUse', bash)).notices).toEqual([]);
    expect(notices).toEqual([HOOK_TOOL_BUDGET_EXHAUSTED_WARNING]);

    session.resetTurnBudgets();
    await session.emit('PostToolUse', bash);
    expect(ran.length).toBe(33);
  });

  it('60 s of hook time also spends the budget', async () => {
    const { session, ran } = sessionWith([hook('slow', 'PreToolUse')], 30_000);
    await session.emit('PreToolUse', bash);
    await session.emit('PreToolUse', bash);
    await session.emit('PreToolUse', bash);
    expect(ran.length).toBe(2);
  });

  it('PreToolUse guards ("enforcement": "security" or "failureMode": "block") run on every call', async () => {
    const guard = hook('guard', 'PreToolUse', { failureMode: 'block' });
    const advisory = hook('advisory', 'PreToolUse');
    expect(isGuardHook(guard, 'PreToolUse')).toBe(true);
    expect(isGuardHook(advisory, 'PreToolUse')).toBe(false);
    expect(isGuardHook(hook('security', 'PreToolUse', { enforcement: 'security' }), 'PreToolUse')).toBe(true);
    expect(isGuardHook(hook('post-block', 'PostToolUse', { failureMode: 'block' }), 'PostToolUse')).toBe(false);

    const { session, ran } = sessionWith([guard, advisory]);
    for (let i = 0; i < 16; i++) await session.emit('PreToolUse', bash);
    expect(ran.length).toBe(32);
    await session.emit('PreToolUse', bash);
    await session.emit('PreToolUse', bash);
    expect(ran.slice(32)).toEqual(['guard', 'guard']);
  });

  it('the file events have a budget of their own, so many writes do not stop the tool hooks', async () => {
    const { session, ran, notices } = sessionWith([hook('fmt', 'PostFileSave'), hook('pre', 'PreToolUse')]);
    for (let i = 0; i < HOOK_FILE_EVENTS_MAX_PER_TURN + 3; i++) await session.emit('PostFileSave', save);
    expect(ran.filter(id => id === 'fmt').length).toBe(32);
    expect(notices).toEqual([HOOK_FILE_BUDGET_EXHAUSTED_WARNING]);
    await session.emit('PreToolUse', bash);
    expect(ran.at(-1)).toBe('pre');
  });

  it('tool calls that run at the same time share the 32 runs (40 parallel calls: 32 run, one warning)', async () => {
    const notices: string[] = [];
    let ran = 0;
    let running = 0;
    let maxRunning = 0;
    const session = new HookSession({
      sessionId: 'budget-parallel',
      projectRoot: ROOT,
      loadSnapshot: () => ({ hooks: [hook('slow', 'PreToolUse')], issues: [], takenAt: Date.now() }),
      runCommand: async (): Promise<HookCommandResult> => {
        ran++;
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise(r => setTimeout(r, 50));
        running--;
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 50 };
      },
      isProjectTrusted: () => true,
      isHookApproved: () => true,
      onRun: () => {},
      onNotice: notice => notices.push(notice),
    });
    const outcomes = await Promise.all(Array.from({ length: 40 }, () => session.emit('PreToolUse', bash)));
    expect(maxRunning).toBeGreaterThan(1);
    expect(ran).toBe(HOOK_MAX_PER_TURN);
    expect(notices).toEqual([HOOK_TOOL_BUDGET_EXHAUSTED_WARNING]);
    expect(outcomes.filter(o => o.notices.includes(HOOK_TOOL_BUDGET_EXHAUSTED_WARNING)).length).toBe(1);
    expect(outcomes.filter(o => o.runs.length === 0).length).toBe(40 - HOOK_MAX_PER_TURN);
    // The next turn runs them again
    session.resetTurnBudgets();
    await session.emit('PreToolUse', bash);
    expect(ran).toBe(HOOK_MAX_PER_TURN + 1);
  });

  it('parallel calls past the budget still run the guards', async () => {
    const { session, ran } = sessionWith([hook('guard', 'PreToolUse', { enforcement: 'security' }), hook('advisory', 'PreToolUse')]);
    await Promise.all(Array.from({ length: 30 }, () => session.emit('PreToolUse', bash)));
    expect(ran.filter(id => id === 'guard').length).toBe(30);
    // The guards take their places too: 30 guard runs leave 2 for the advisory hook
    expect(ran.filter(id => id === 'advisory').length).toBe(2);
  });

  it('a hook that does not run (not approved) takes no place in the budget', async () => {
    const project = { ...hook('unapproved', 'PreToolUse'), scope: 'project' as const };
    const notices: string[] = [];
    let ran = 0;
    const session = new HookSession({
      sessionId: 'budget-unapproved',
      projectRoot: ROOT,
      loadSnapshot: () => ({ hooks: [project, hook('global-one', 'PreToolUse')], issues: [], takenAt: Date.now() }),
      runCommand: async (): Promise<HookCommandResult> => { ran++; return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 }; },
      isProjectTrusted: () => true,
      isHookApproved: () => false,
      onRun: () => {},
      onNotice: notice => notices.push(notice),
    });
    for (let i = 0; i < HOOK_MAX_PER_TURN; i++) await session.emit('PreToolUse', bash);
    expect(ran).toBe(HOOK_MAX_PER_TURN);
    expect(notices).toEqual([]);
  });

  it('other events are never budgeted', async () => {
    const { session, ran } = sessionWith([hook('note', 'Notification')]);
    for (let i = 0; i < 40; i++) await session.emit('Notification', { subject: 'permission', fields: { notification: { reason: 'permission' } } });
    expect(ran.length).toBe(40);
  });
});
