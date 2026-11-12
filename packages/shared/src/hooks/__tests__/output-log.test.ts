import { describe, expect, it } from 'bun:test';
import { describeHookRunRecord } from '../storage.ts';
import { describeHookRun, type HookRunReport } from '../engine.ts';
import { hookRunRecordFromReport } from '../session.ts';
import { hookRunRecordOutcome, type HookRunRecord } from '../types.ts';
import type { LoadedHooksJsonHook } from '../hooks-file.ts';

const base: HookRunRecord = {
  runId: 'r1', hookId: 'lint', scope: 'project', name: 'Lint', trigger: 'manual', actionType: 'shell',
  ts: 1, durationMs: 12, ok: true, source: 'manual', exitCode: 0, stdout: 'all good\n', stderr: '',
};

describe('describeHookRunRecord (Output panel line)', () => {
  it('describes a successful shell run with its output', () => {
    const { level, message } = describeHookRunRecord(base);
    expect(level).toBe('info');
    expect(message).toContain('manual hook "lint" (project, run manually): exited 0 in 12 ms');
    expect(message).toContain('all good');
  });

  it('warns on a block, errors on a failure or a timeout', () => {
    expect(describeHookRunRecord({ ...base, ok: false, exitCode: 2, blocked: true }).level).toBe('warn');
    expect(describeHookRunRecord({ ...base, ok: false, exitCode: 1 }).level).toBe('error');
    const timedOut = describeHookRunRecord({ ...base, ok: false, exitCode: null, timedOut: true });
    expect(timedOut.level).toBe('error');
    expect(timedOut.message).toContain('timed out');
  });

  it('describes agent actions and the matched file or tool', () => {
    const agent = describeHookRunRecord({ ...base, actionType: 'agent', trigger: 'fileSave', source: 'event', filePath: 'src/a.ts', sessionId: 's-1' });
    expect(agent.message).toBe('PostFileSave hook "lint" (project) on src/a.ts: started agent session s-1');
    expect(describeHookRunRecord({ ...base, actionType: 'agent', ok: false, error: 'no model' }).level).toBe('error');
  });

  it('names the run by its hooks.json event, as the Hooks panel does (NAM-03)', () => {
    expect(describeHookRunRecord({ ...base, trigger: 'promptSubmit', source: 'event' }).message).toStartWith('UserPromptSubmit hook "lint" (project): exited 0');
    expect(describeHookRunRecord({ ...base, trigger: 'agentStop', source: 'event' }).message).toStartWith('Stop hook "lint" (project)');
  });

  it('names the spec task of task trigger runs (E7-4)', () => {
    const pre = describeHookRunRecord({ ...base, actionType: 'agent', trigger: 'preTaskExecution', source: 'event', specName: 'checkout', taskId: '2.1' });
    expect(pre.message).toBe('preTaskExecution hook "lint" (project) for task 2.1 of spec checkout: added to the task\'s prompt');
    const post = describeHookRunRecord({ ...base, trigger: 'postTaskExecution', source: 'event', specName: 'checkout', taskId: '2' });
    expect(post.message).toContain('postTaskExecution hook "lint" (project) for task 2 of spec checkout: exited 0');
  });
});

describe('deliberate blocks and skips are not errors (hooks finding 13)', () => {
  const loaded = (type: 'command' | 'agent', scope: 'global' | 'project' = 'global'): LoadedHooksJsonHook => ({
    scope,
    filePath: '/h/hooks.json',
    origin: { format: 'nexgile' },
    hook: { id: 'gate', event: 'PreToolUse', type, enabled: true, timeoutMs: 1000, failureMode: 'warn', ...(type === 'command' ? { command: 'x' } : { prompt: 'p' }) } as unknown as LoadedHooksJsonHook['hook'],
  });
  const report = (over: Partial<HookRunReport>): HookRunReport => ({ hookId: 'gate', scope: 'global', event: 'PreToolUse', type: 'command', status: 'ok', exitCode: 0, durationMs: 4, stdout: '', stderr: '', ...over });

  it('a command hook that blocks with exit 2 is recorded as blocked, with its reason as a note and no error', () => {
    const record = hookRunRecordFromReport(report({ status: 'blocked', exitCode: 2, note: 'blocked: Use pnpm' }), loaded('command'))!;
    expect(record).toMatchObject({ ok: false, blocked: true, note: 'blocked: Use pnpm' });
    expect(record.error).toBeUndefined();
    expect(hookRunRecordOutcome(record)).toBe('blocked');
    const line = describeHookRunRecord(record);
    expect(line.level).toBe('warn');
    expect(line.message).toBe('PreToolUse hook "gate" (global): exited 2 in 4 ms — blocked: Use pnpm');
  });

  it('an agent hook skipped on purpose is recorded as skipped, and its line is information', () => {
    const record = hookRunRecordFromReport(report({ type: 'agent', status: 'skipped', exitCode: null, durationMs: 0, note: 'skipped: this message has had its agent-hook instructions' }), loaded('agent'))!;
    expect(record).toMatchObject({ skipped: true, note: 'skipped: this message has had its agent-hook instructions' });
    expect(record.error).toBeUndefined();
    expect(hookRunRecordOutcome(record)).toBe('skipped');
    const line = describeHookRunRecord(record);
    expect(line.level).toBe('info');
    expect(line.message).toBe('PreToolUse hook "gate" (global): skipped: this message has had its agent-hook instructions');
    expect(line.message).not.toContain('failed');
  });

  it('a real failure is still an error with its words', () => {
    const record = hookRunRecordFromReport(report({ status: 'failed', exitCode: 1, note: 'broken hook: the answer is not JSON' }), loaded('command'))!;
    expect(record).toMatchObject({ ok: false, error: 'broken hook: the answer is not JSON' });
    expect(hookRunRecordOutcome(record)).toBe('failed');
    expect(describeHookRunRecord(record).level).toBe('error');
    const timedOut = hookRunRecordFromReport(report({ status: 'timed_out', exitCode: null, durationMs: 1000 }), loaded('command'))!;
    expect(timedOut).toMatchObject({ timedOut: true, error: 'timed out after 1000 ms' });
  });

  it('the hooks of other files get the same line format and levels', () => {
    const blocked = describeHookRun(report({ status: 'blocked', exitCode: 2, note: 'blocked: Use pnpm' }));
    expect(blocked).toEqual({ level: 'warn', message: 'PreToolUse hook "gate" (global): exited 2 in 4 ms — blocked: Use pnpm' });
    const promptBlock = describeHookRun(report({ type: 'prompt', status: 'blocked', exitCode: null, note: 'blocked: unsafe' }));
    expect(promptBlock).toEqual({ level: 'warn', message: 'PreToolUse hook "gate" (global): answered in 4 ms — blocked: unsafe' });
    const skipped = describeHookRun(report({ type: 'agent', status: 'skipped', exitCode: null, note: 'skipped: this message has had its agent-hook instructions' }));
    expect(skipped).toEqual({ level: 'info', message: 'PreToolUse hook "gate" (global): skipped: this message has had its agent-hook instructions' });
    expect(describeHookRun(report({ status: 'ok' })).message).toBe('PreToolUse hook "gate" (global): exited 0 in 4 ms');
    expect(describeHookRun(report({ status: 'failed', exitCode: 1 })).level).toBe('error');
  });
});
