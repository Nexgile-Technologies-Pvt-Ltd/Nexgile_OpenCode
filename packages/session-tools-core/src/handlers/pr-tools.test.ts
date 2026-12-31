import { describe, expect, it } from 'bun:test';
import type { SessionToolContext, PrWatchToolCallbacks, PrToolStatusResult } from '../context.ts';
import { handleFailedChecks, handlePrStatus, handlePrBind, handlePrUnbind, handlePrSetAutoMerge } from './pr-tools.ts';

function ctxWith(prWatch?: Partial<PrWatchToolCallbacks>): SessionToolContext {
  return { prWatch } as unknown as SessionToolContext;
}

const text = (r: { content: Array<{ text: string }> }) => r.content.map(c => c.text).join('');

describe('pr tools: unavailable when ctx.prWatch is missing', () => {
  it('each tool returns a clean error', async () => {
    const ctx = ctxWith(undefined);
    for (const result of [
      await handlePrStatus(ctx, {}),
      await handlePrBind(ctx, { pr: '123' }),
      await handlePrUnbind(ctx, { pr: '123' }),
      await handlePrSetAutoMerge(ctx, { pr: '123', enabled: true }),
      await handleFailedChecks(ctx, {}),
    ]) {
      expect(result.isError).toBe(true);
      expect(text(result)).toContain('unavailable');
    }
  });
});

describe('pr_status', () => {
  it('passes session_id through and returns the status JSON', async () => {
    let seen: { sessionId?: string } | undefined;
    const status: PrToolStatusResult = { kind: 'ready', sessionId: 's2', prs: [], cached: true };
    const ctx = ctxWith({ status: async (input) => { seen = input; return status; } });
    const result = await handlePrStatus(ctx, { session_id: 's2' });
    expect(result.isError).toBe(false);
    expect(seen).toEqual({ sessionId: 's2' });
    expect(JSON.parse(text(result))).toMatchObject({ kind: 'ready', sessionId: 's2', cached: true });
  });
});

describe('pr_bind', () => {
  it('requires a pr argument', async () => {
    const ctx = ctxWith({ bind: async () => ({ ok: true }) });
    const result = await handlePrBind(ctx, { pr: '  ' });
    expect(result.isError).toBe(true);
  });

  it('surfaces a verify failure as an error', async () => {
    const ctx = ctxWith({ bind: async () => ({ ok: false, error: 'PR #9 not found in acme/app.' }) });
    const result = await handlePrBind(ctx, { pr: '9' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('not found');
  });

  it('returns the bound PR on success', async () => {
    const ctx = ctxWith({ bind: async ({ ref }) => ({ ok: true, boundCount: 2, pr: { id: `x#${ref}` } as never }) });
    const result = await handlePrBind(ctx, { pr: 'https://github.com/o/r/pull/5' });
    expect(result.isError).toBe(false);
    expect(JSON.parse(text(result))).toMatchObject({ ok: true, boundCount: 2 });
  });
});

describe('pr_unbind', () => {
  it('reports when the PR was not bound', async () => {
    const ctx = ctxWith({ unbind: async () => ({ ok: true, removed: false, boundCount: 1 }) });
    const result = await handlePrUnbind(ctx, { pr: '7' });
    expect(result.isError).toBe(false);
    expect(text(result)).toContain("wasn't bound");
  });
});

describe('pr_set_auto_merge', () => {
  it('requires the enabled flag', async () => {
    const ctx = ctxWith({ setAutoMerge: async () => ({ ok: true, enabled: true }) });
    const result = await handlePrSetAutoMerge(ctx, { pr: '7' } as never);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('enabled is required');
  });

  it('passes the method through and returns the new state', async () => {
    let seen: unknown;
    const ctx = ctxWith({ setAutoMerge: async (input) => { seen = input; return { ok: true, enabled: true, method: 'squash' }; } });
    const result = await handlePrSetAutoMerge(ctx, { pr: '7', enabled: true, method: 'squash' });
    expect(result.isError).toBe(false);
    expect(seen).toEqual({ ref: '7', enabled: true, method: 'squash' });
    expect(JSON.parse(text(result))).toMatchObject({ ok: true, enabled: true, method: 'squash' });
  });
});

describe('failed_checks (PRQ-8)', () => {
  const session = (message: string) => ({ failedChecks: async (input: unknown) => { seen.push(input); return { message }; } });
  const seen: unknown[] = [];

  it('asks the thread for its own requests, any other session for those of its carousel', async () => {
    const both = { prWatch: session('of the chat'), threadReport: session('of the thread') } as unknown as SessionToolContext;
    expect(text(await handleFailedChecks(both, {}))).toBe('of the thread');
    expect(text(await handleFailedChecks({ prWatch: session('of the chat') } as unknown as SessionToolContext, { pr: 3, job: '41', from_line: 5, to_line: 9 }))).toBe('of the chat');
    expect(seen).toEqual([{}, { pr: 3, job: '41', from_line: 5, to_line: 9 }]);
  });

  it('refuses numbers that are none, and lines without a job, before anything is read', async () => {
    const before = seen.length;
    const ctx = ctxWith(session('') as never);
    for (const [input, said] of [[{ pr: 0 }, 'pr'], [{ pr: 1.5 }, 'pr'], [{ job: ' ' }, 'job'], [{ job: '4', from_line: -1 }, 'from_line'], [{ job: '4', to_line: Number.NaN }, 'to_line'], [{ from_line: 3 }, 'name the job']] as const) {
      const result = await handleFailedChecks(ctx, input);
      expect(result.isError).toBe(true);
      expect(text(result)).toContain(said);
    }
    expect(seen).toHaveLength(before);
  });

  it('gives the host\'s refusal as an error', async () => {
    const result = await handleFailedChecks(ctxWith({ failedChecks: async () => { throw new Error('There is no job "9" in the newest checks of !12.'); } }), { job: '9' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('There is no job "9"');
  });
});
