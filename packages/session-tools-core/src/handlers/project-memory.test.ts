import { describe, it, expect } from 'bun:test';
import { handleProjectMemoryAppend, handleMemoryRead } from './project-memory.ts';
import type { SessionToolContext, ProjectMemoryAppendInput } from '../context.ts';

function createCtx(append?: (input: ProjectMemoryAppendInput) => Promise<{ path: string; heading: string; bytesAppended: number }>): {
  ctx: SessionToolContext;
  calls: ProjectMemoryAppendInput[];
} {
  const calls: ProjectMemoryAppendInput[] = [];
  const ctx = {
    appendProjectMemory: async (input: ProjectMemoryAppendInput) => {
      calls.push(input);
      return append
        ? append(input)
        : { path: '/ws/projects/liza/MEMORY.md', heading: '2026-10-11T22:00:00.000Z — Explore', bytesAppended: 64 };
    },
  } as unknown as SessionToolContext;
  return { ctx, calls };
}

describe('handleProjectMemoryAppend', () => {
  it('appends the note and names the file and heading', async () => {
    const { ctx, calls } = createCtx();
    const result = await handleProjectMemoryAppend(ctx, { note: 'The consent page needs a JS click.' });

    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([{ note: 'The consent page needs a JS click.' }]);
    expect(result.content[0].text).toBe('Added to /ws/projects/liza/MEMORY.md under "## 2026-10-11T22:00:00.000Z — Explore".');
  });

  it('rejects an empty note without writing', async () => {
    const { ctx, calls } = createCtx();
    const result = await handleProjectMemoryAppend(ctx, { note: '  \n' });

    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('reports sessions without a project', async () => {
    const { ctx } = createCtx(async () => { throw new Error('This session is not bound to a project.'); });
    const result = await handleProjectMemoryAppend(ctx, { note: 'x' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Failed to add the note: This session is not bound to a project.');
  });

  it('errors when the host does not provide the callback', async () => {
    const result = await handleProjectMemoryAppend({} as SessionToolContext, { note: 'x' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('not available');
  });
});

describe('memory policy on project_memory_append and memory_read', () => {
  const policy = (mode: 'learn' | 'read' | 'off', includeSensitive = false, reason?: 'setting' | 'session' | 'subagent') =>
    ({ mode, accountMemory: mode !== 'off', projectMemory: mode !== 'off', includeSensitive, ...(reason ? { reason } : {}) });

  it('refuses to write in Use only and for sub-agents, without calling the backend', async () => {
    for (const p of [policy('read', false, 'setting'), policy('read', false, 'subagent'), policy('off', false, 'session')]) {
      const { ctx, calls } = createCtx();
      (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => p;
      const result = await handleProjectMemoryAppend(ctx, { note: 'A decision' });
      expect(result.isError).toBe(true);
      expect(calls).toHaveLength(0);
    }
  });

  it('filters sensitive topics unless the setting allows them', async () => {
    const { ctx, calls } = createCtx();
    (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => policy('learn');
    const blocked = await handleProjectMemoryAppend(ctx, { note: 'Owner was diagnosed with diabetes' });
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0].text).toContain('sensitive topics');
    expect(calls).toHaveLength(0);

    (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => policy('learn', true);
    const allowed = await handleProjectMemoryAppend(ctx, { note: 'Owner was diagnosed with diabetes', type: 'fact' });
    expect(allowed.isError).toBeFalsy();
    expect(calls).toEqual([{ note: 'Owner was diagnosed with diabetes', type: 'fact' }]);
  });

  it('memory_read returns the backend text and refuses when memory is off', async () => {
    const reads: unknown[] = [];
    const ctx = {
      readMemory: async (input: unknown) => { reads.push(input); return { text: '## Account memory\n- Name: Ada' }; },
      getMemoryPolicy: () => policy('read'),
    } as unknown as SessionToolContext;
    const ok = await handleMemoryRead(ctx, {});
    expect(ok.isError).toBeFalsy();
    expect(ok.content[0].text).toContain('Name: Ada');
    expect(reads).toEqual([{ scope: 'all' }]);

    (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => policy('off');
    const off = await handleMemoryRead(ctx, { scope: 'project' });
    expect(off.isError).toBe(true);
  });
});
