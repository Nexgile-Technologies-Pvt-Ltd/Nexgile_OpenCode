import { describe, expect, it } from 'bun:test';
import type { SessionToolContext } from '../context.ts';
import { CODE_GRAPH_TOOL_NAMES, getSessionSafeAllowedToolNames, getSessionToolDefs, getSessionToolRegistry, getToolDefsAsJsonSchema } from '../tool-defs.ts';

const names = (options?: Parameters<typeof getSessionToolDefs>[0]) => new Set(getSessionToolDefs(options).map(def => def.name));

describe('code graph tools', () => {
  it('are offered only with includeCodeGraph, in both profiles', () => {
    for (const tool of CODE_GRAPH_TOOL_NAMES) {
      expect(names().has(tool)).toBe(false);
      expect(names({ profile: 'coding' }).has(tool)).toBe(false);
      expect(names({ includeCodeGraph: true }).has(tool)).toBe(true);
      expect(names({ profile: 'coding', includeCodeGraph: true }).has(tool)).toBe(true);
    }
  });

  it('only read, so Explore mode allows them', () => {
    const allowed = getSessionSafeAllowedToolNames({ includeCodeGraph: true });
    const registry = getSessionToolRegistry({ includeCodeGraph: true });
    for (const tool of CODE_GRAPH_TOOL_NAMES) {
      expect(allowed.has(tool)).toBe(true);
      expect(registry.get(tool)!.readOnly).toBe(true);
    }
  });

  it('do not name a parameter for another project', () => {
    const defs = getToolDefsAsJsonSchema({ includeCodeGraph: true }).filter(def => CODE_GRAPH_TOOL_NAMES.has(def.name));
    expect(defs).toHaveLength(4);
    expect(JSON.stringify(defs)).not.toContain('projectPath');
    expect(defs.find(def => def.name === 'nxgraph_explore')!.inputSchema).toMatchObject({ required: ['query'] });
  });

  it('hand the question to the host and its text to the model', async () => {
    const asked: unknown[] = [];
    const ctx = { codeGraph: async (tool: string, args: unknown) => { asked.push([tool, args]); return 'the answer'; } } as unknown as SessionToolContext;
    for (const tool of CODE_GRAPH_TOOL_NAMES) {
      const result = await getSessionToolRegistry({ includeCodeGraph: true }).get(tool)!.handler!(ctx, { symbol: 'x' });
      expect(result.isError).toBeFalsy();
      expect(result.content).toEqual([{ type: 'text', text: 'the answer' }]);
    }
    expect(asked).toEqual([...CODE_GRAPH_TOOL_NAMES].map(tool => [tool, { symbol: 'x' }]));
  });

  it('say so when the host has none or fails', async () => {
    const handler = getSessionToolRegistry({ includeCodeGraph: true }).get('nxgraph_explore')!.handler!;
    expect((await handler({} as SessionToolContext, {})).isError).toBe(true);
    const failing = { codeGraph: async () => { throw new Error('gone'); } } as unknown as SessionToolContext;
    expect(await handler(failing, {})).toMatchObject({ isError: true });
  });
});
