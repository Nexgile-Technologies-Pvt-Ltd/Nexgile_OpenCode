import { describe, expect, it } from 'bun:test';
import { describeHookRunRecord } from '../storage.ts';
import type { HookRunRecord } from '../types.ts';

const base: HookRunRecord = {
  runId: 'r1', hookId: 'lint', scope: 'project', name: 'Lint', trigger: 'manual', actionType: 'shell',
  ts: 1, durationMs: 12, ok: true, source: 'manual', exitCode: 0, stdout: 'all good\n', stderr: '',
};

describe('describeHookRunRecord (Output panel line)', () => {
  it('describes a successful shell run with its output', () => {
    const { level, message } = describeHookRunRecord(base);
    expect(level).toBe('info');
    expect(message).toContain('manual hook (run manually): exited 0 in 12 ms');
    expect(message).toContain('all good');
  });

  it('warns on a non-zero exit and errors on a timeout', () => {
    expect(describeHookRunRecord({ ...base, ok: false, exitCode: 2, blocked: true }).level).toBe('warn');
    const timedOut = describeHookRunRecord({ ...base, ok: false, exitCode: null, timedOut: true });
    expect(timedOut.level).toBe('error');
    expect(timedOut.message).toContain('timed out');
  });

  it('describes agent actions and the matched file or tool', () => {
    const agent = describeHookRunRecord({ ...base, actionType: 'agent', trigger: 'fileSave', source: 'event', filePath: 'src/a.ts', sessionId: 's-1' });
    expect(agent.message).toBe('PostFileSave hook on src/a.ts (event): started agent session s-1');
    expect(describeHookRunRecord({ ...base, actionType: 'agent', error: 'no model' }).level).toBe('error');
  });

  it('names the run by its hooks.json event, as the Hooks panel does (NAM-03)', () => {
    expect(describeHookRunRecord({ ...base, trigger: 'promptSubmit', source: 'event' }).message).toStartWith('UserPromptSubmit hook (event): exited 0');
    expect(describeHookRunRecord({ ...base, trigger: 'agentStop', source: 'event' }).message).toStartWith('Stop hook (event)');
  });

  it('names the spec task of task trigger runs (E7-4)', () => {
    const pre = describeHookRunRecord({ ...base, actionType: 'agent', trigger: 'preTaskExecution', source: 'event', specName: 'checkout', taskId: '2.1' });
    expect(pre.message).toBe("preTaskExecution hook for task 2.1 of spec checkout (event): added to the task's prompt");
    const post = describeHookRunRecord({ ...base, trigger: 'postTaskExecution', source: 'event', specName: 'checkout', taskId: '2' });
    expect(post.message).toContain('postTaskExecution hook for task 2 of spec checkout (event): exited 0');
  });
});
