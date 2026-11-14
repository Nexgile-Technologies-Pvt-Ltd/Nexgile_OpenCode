import { describe, expect, it } from 'bun:test';
import { UNCHANGED_PLAN_RESULT, handlePlanExit, handleSwitchMode } from './modes.ts';
import type { SessionToolContext, SwitchModeResult } from '../context.ts';

const text = (result: { content: Array<{ type: string; text?: string }> }) => result.content.map(c => c.text ?? '').join('');

describe('switch_mode (MSH-02)', () => {
  function ctxWith(result: SwitchModeResult) {
    const calls: string[] = [];
    const ctx = { switchMode: async (slug: string) => { calls.push(slug); return result; } } as unknown as SessionToolContext;
    return { ctx, calls };
  }

  it('switches and tells the agent to end its reply', async () => {
    const { ctx, calls } = ctxWith({ ok: true, slug: 'code', name: 'Code' });
    const result = await handleSwitchMode(ctx, { mode_slug: 'code', reason: 'the user asked for a change' });
    expect(result.isError).toBeFalsy();
    expect(calls).toEqual(['code']);
    expect(text(result)).toContain('Switched to Code mode because: the user asked for a change');
    expect(text(result)).toContain('end this reply now');
    // The app carries on by itself: a "please send your next message" left the person waiting on nothing
    expect(text(result)).toContain('Do not ask the user to send anything');
  });

  it('reports a refusal (a hidden mode) as an error', async () => {
    const { ctx } = ctxWith({ ok: false, error: 'The Explore mode ("explore") is hidden and cannot be switched to.' });
    const result = await handleSwitchMode(ctx, { mode_slug: 'explore' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('hidden and cannot be switched to');
  });

  it('needs a slug and the backend callback', async () => {
    expect((await handleSwitchMode(ctxWith({ ok: true, slug: 'x', name: 'X' }).ctx, { mode_slug: ' ' })).isError).toBe(true);
    expect((await handleSwitchMode({} as SessionToolContext, { mode_slug: 'code' })).isError).toBe(true);
  });
});

describe('plan_exit (MSH-02)', () => {
  function ctxWith(files: Record<string, string>) {
    const submitted: string[] = [];
    const ctx = {
      fs: { exists: (p: string) => p in files, readFile: (p: string) => files[p] ?? '' },
      callbacks: { onPlanSubmitted: (p: string) => submitted.push(p) },
    } as unknown as SessionToolContext;
    return { ctx, submitted };
  }

  it('shows an existing Markdown plan', async () => {
    const { ctx, submitted } = ctxWith({ '/plans/login.md': '# Login plan' });
    const result = await handlePlanExit(ctx, { path: '/plans/login.md' });
    expect(result.isError).toBeFalsy();
    expect(submitted).toEqual(['/plans/login.md']);
  });

  it('refuses a missing, empty or non-Markdown plan without asking anything', async () => {
    const { ctx, submitted } = ctxWith({ '/plans/empty.md': '  ', '/plans/plan.txt': 'x' });
    expect(text(await handlePlanExit(ctx, { path: '/plans/none.md' }))).toContain('Plan file not found');
    expect(text(await handlePlanExit(ctx, { path: '/plans/empty.md' }))).toContain('is empty');
    expect(text(await handlePlanExit(ctx, { path: '/plans/plan.txt' }))).toContain('A plan file is Markdown');
    expect(text(await handlePlanExit(ctx, { path: 'null' }))).toContain('Write the complete plan');
    expect(submitted).toEqual([]);
  });

  it('refuses the plan the user chose to keep planning on while the file is unchanged', async () => {
    const { ctx, submitted } = ctxWith({ '/plans/login.md': '# Login plan' });
    let unchanged = true;
    (ctx as { planUnchangedSinceKept?: (p: string) => boolean }).planUnchangedSinceKept = () => unchanged;
    const refused = await handlePlanExit(ctx, { path: '/plans/login.md' });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toBe(`[ERROR] ${UNCHANGED_PLAN_RESULT}`);
    expect(submitted).toEqual([]);
    unchanged = false;
    expect((await handlePlanExit(ctx, { path: '/plans/login.md' })).isError).toBeFalsy();
    expect(submitted).toEqual(['/plans/login.md']);
  });
});
