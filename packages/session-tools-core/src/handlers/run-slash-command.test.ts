import { describe, expect, it } from 'bun:test';
import { handleRunSlashCommand } from './run-slash-command.ts';
import type { RunSlashCommandResult, SessionToolContext } from '../context.ts';

const text = (result: { content: Array<{ type: string; text?: string }> }) => result.content.map(c => c.text ?? '').join('');

describe('run_slash_command (MSH-10)', () => {
  function ctxWith(result: RunSlashCommandResult) {
    const calls: Array<[string, string]> = [];
    const ctx = { runSlashCommand: async (name: string, args: string) => { calls.push([name, args]); return result; } } as unknown as SessionToolContext;
    return { ctx, calls };
  }

  it('returns the expanded instructions to follow', async () => {
    const { ctx, calls } = ctxWith({ ok: true, name: 'deploy-notes', prompt: 'Write notes for 2.1', mode: 'Ask' });
    const result = await handleRunSlashCommand(ctx, { name: '/deploy-notes', arguments: ' 2.1 ' });
    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([['/deploy-notes', '2.1']]);
    expect(text(result)).toBe('/deploy-notes expanded (the session switched to Ask mode, from the next message). Follow these instructions now:\n\nWrite notes for 2.1');
  });

  it('says which mode the command is written for, where a person decides about that', async () => {
    const { ctx } = ctxWith({ ok: true, name: 'deploy-notes', prompt: 'Write notes for 2.1', wantsMode: 'ask' });
    expect(text(await handleRunSlashCommand(ctx, { name: 'deploy-notes' }))).toBe('/deploy-notes expanded (it is written for the mode "ask": call switch_mode first when you need it, and the person decides). Follow these instructions now:\n\nWrite notes for 2.1');
  });

  it('reports a refusal as an error', async () => {
    const { ctx } = ctxWith({ ok: false, error: '/lint-all has disable-model-invocation: true, so only the user can run it.' });
    const result = await handleRunSlashCommand(ctx, { name: 'lint-all' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('only the user can run it');
  });

  it('needs a name and the backend callback', async () => {
    const { ctx } = ctxWith({ ok: true, name: 'x', prompt: 'y' });
    expect((await handleRunSlashCommand(ctx, { name: ' ' })).isError).toBe(true);
    expect(text(await handleRunSlashCommand({} as SessionToolContext, { name: 'x' }))).toContain('not available');
  });
});
