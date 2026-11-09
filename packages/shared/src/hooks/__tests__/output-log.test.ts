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
    expect(agent.message).toBe('fileSave hook on src/a.ts (event): started agent session s-1');
    expect(describeHookRunRecord({ ...base, actionType: 'agent', error: 'no model' }).level).toBe('error');
  });
});
