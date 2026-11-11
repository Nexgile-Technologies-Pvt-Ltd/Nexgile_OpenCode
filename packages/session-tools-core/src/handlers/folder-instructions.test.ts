import { describe, it, expect } from 'bun:test';
import { handleUpdateFolderInstructions } from './folder-instructions.ts';
import type { SessionToolContext, UpdateFolderInstructionsInput, UpdateFolderInstructionsResult } from '../context.ts';

function createCtx(update?: (input: UpdateFolderInstructionsInput) => Promise<UpdateFolderInstructionsResult>): {
  ctx: SessionToolContext;
  calls: UpdateFolderInstructionsInput[];
} {
  const calls: UpdateFolderInstructionsInput[] = [];
  const ctx = {
    updateFolderInstructions: async (input: UpdateFolderInstructionsInput) => {
      calls.push(input);
      return update
        ? update(input)
        : { path: '/repo/.nexgile/steering/folder-instructions.md', section: input.section ?? 'Learned facts', action: 'appended' as const };
    },
  } as unknown as SessionToolContext;
  return { ctx, calls };
}

describe('handleUpdateFolderInstructions', () => {
  it('appends by default and names the file and section', async () => {
    const { ctx, calls } = createCtx();
    const result = await handleUpdateFolderInstructions(ctx, { content: '- Tests run with `bun test`.' });

    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([{ content: '- Tests run with `bun test`.', mode: 'append' }]);
    expect(result.content[0].text).toBe('Added to "## Learned facts" in /repo/.nexgile/steering/folder-instructions.md. Every session in this folder receives it.');
  });

  it('replaces a section', async () => {
    const { ctx, calls } = createCtx(async input => ({ path: '/r/f.md', section: input.section!, action: 'replaced' }));
    const result = await handleUpdateFolderInstructions(ctx, { section: 'Build', content: 'bun run build', mode: 'replace' });

    expect(calls[0]).toEqual({ section: 'Build', content: 'bun run build', mode: 'replace' });
    expect(result.content[0].text).toStartWith('Replaced "## Build"');
  });

  it('allows an empty replace (removes the section)', async () => {
    const { ctx } = createCtx(async input => ({ path: '/r/f.md', section: input.section!, action: 'removed' }));
    const result = await handleUpdateFolderInstructions(ctx, { section: 'Old', content: '', mode: 'replace' });
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toStartWith('Removed "## Old"');
  });

  it('rejects an empty append without writing', async () => {
    const { ctx, calls } = createCtx();
    const result = await handleUpdateFolderInstructions(ctx, { content: '  ' });
    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('reports write failures', async () => {
    const { ctx } = createCtx(async () => { throw new Error('EACCES'); });
    const result = await handleUpdateFolderInstructions(ctx, { content: 'x' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Failed to update the folder instructions: EACCES');
  });

  it('errors when the host does not provide the callback', async () => {
    const result = await handleUpdateFolderInstructions({} as SessionToolContext, { content: 'x' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('not available');
  });
});
