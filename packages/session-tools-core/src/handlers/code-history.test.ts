import { describe, expect, it } from 'bun:test';
import type { SessionToolContext } from '../context.ts';
import { getSessionSafeAllowedToolNames, getSessionToolDefs, getSessionToolRegistry, getToolDefsAsJsonSchema } from '../tool-defs.ts';

const offered = (options?: Parameters<typeof getSessionToolDefs>[0]) => getSessionToolDefs(options).some(def => def.name === 'code_history');
const tool = getSessionToolRegistry({ includeCodeHistory: true }).get('code_history')!;

describe('code_history', () => {
  it('is offered only where the host answers it, in both profiles', () => {
    expect([offered(), offered({ profile: 'coding' }), offered({ includeCodeGraph: true })]).toEqual([false, false, false]);
    expect([offered({ includeCodeHistory: true }), offered({ profile: 'coding', includeCodeHistory: true })]).toEqual([true, true]);
  });

  it('only reads, so Explore mode allows it', () => {
    expect(getSessionSafeAllowedToolNames({ includeCodeHistory: true }).has('code_history')).toBe(true);
    expect(tool.readOnly).toBe(true);
  });

  it('needs a file and a line', () => {
    const schema = getToolDefsAsJsonSchema({ includeCodeHistory: true }).find(def => def.name === 'code_history')!.inputSchema;
    expect(schema).toMatchObject({ required: ['file', 'from'] });
    expect(Object.keys((schema as { properties: object }).properties)).toEqual(['file', 'from', 'to', 'repository']);
  });

  it('hands the question to the host and its text to the model', async () => {
    const asked: unknown[] = [];
    const ctx = { codeHistory: async (args: unknown) => { asked.push(args); return 'the answer'; } } as unknown as SessionToolContext;
    expect(await tool.handler!(ctx, { file: 'a.ts', from: 1 })).toMatchObject({ content: [{ type: 'text', text: 'the answer' }], isError: false });
    expect(asked).toEqual([{ file: 'a.ts', from: 1 }]);
  });

  it('says so when the host has none or fails', async () => {
    expect(await tool.handler!({} as SessionToolContext, {})).toMatchObject({ isError: true });
    const failing = { codeHistory: async () => { throw new Error('gone'); } } as unknown as SessionToolContext;
    expect(await tool.handler!(failing, {})).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('code_history failed: gone') }] });
  });
});
