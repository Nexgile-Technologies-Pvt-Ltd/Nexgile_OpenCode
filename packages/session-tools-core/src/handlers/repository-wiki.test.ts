import { describe, expect, it } from 'bun:test';
import type { SessionToolContext } from '../context.ts';
import { getSessionSafeAllowedToolNames, getSessionToolDefs, getSessionToolRegistry, getToolDefsAsJsonSchema } from '../tool-defs.ts';

const NAME = 'read_repository_wiki';
const offered = (options?: Parameters<typeof getSessionToolDefs>[0]) => getSessionToolDefs(options).some(def => def.name === NAME);
const tool = getSessionToolRegistry({ includeRepositoryWiki: true }).get(NAME)!;

describe('read_repository_wiki', () => {
  it('is offered only where the host has a wiki, in both profiles', () => {
    expect([offered(), offered({ profile: 'coding' }), offered({ includeCodeHistory: true })]).toEqual([false, false, false]);
    expect([offered({ includeRepositoryWiki: true }), offered({ profile: 'coding', includeRepositoryWiki: true })]).toEqual([true, true]);
  });

  it('only reads, so Explore mode allows it', () => {
    expect(getSessionSafeAllowedToolNames({ includeRepositoryWiki: true }).has(NAME)).toBe(true);
    expect(tool.readOnly).toBe(true);
  });

  it('needs nothing: without words it gives the first page', () => {
    const schema = getToolDefsAsJsonSchema({ includeRepositoryWiki: true }).find(def => def.name === NAME)!.inputSchema as { properties: object; required?: string[] };
    expect(Object.keys(schema.properties)).toEqual(['page', 'query', 'repository']);
    expect(schema.required ?? []).toEqual([]);
  });

  it('hands the question to the host and its text to the model', async () => {
    const asked: unknown[] = [];
    const ctx = { repositoryWiki: async (args: unknown) => { asked.push(args); return 'the page'; } } as unknown as SessionToolContext;
    expect(await tool.handler!(ctx, { page: 'data' })).toMatchObject({ content: [{ type: 'text', text: 'the page' }], isError: false });
    expect(asked).toEqual([{ page: 'data' }]);
  });

  it('says so when the host has none or fails', async () => {
    expect(await tool.handler!({} as SessionToolContext, {})).toMatchObject({ isError: true });
    const failing = { repositoryWiki: async () => { throw new Error('gone'); } } as unknown as SessionToolContext;
    expect(await tool.handler!(failing, {})).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('read_repository_wiki failed: gone') }] });
  });
});
