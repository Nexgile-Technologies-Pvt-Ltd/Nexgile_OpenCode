/**
 * `tool_search` for a model with a small context window (#1258).
 *
 * Pi's `tool_search` loads the eight best matches of each search and never unloads one. Nexgile's own tools take about 400
 * tokens each and some 1,500, so two searches filled a window of 32,000 tokens and the model had room for one token of
 * answer. In a small window a search loads fewer, all found tools together keep to a share of the window, and the ones
 * found first give way. A larger window is searched as Pi does it.
 */
import { createToolSearchExtension, type ExtensionAPI, type ExtensionFactory } from '@earendil-works/pi-coding-agent';
import { estimateTokens } from '../../shared/src/utils/large-response.ts';
import { SMALL_CONTEXT_WINDOW } from './session-settings.ts';

/** The most tools one search loads into a small window. */
export const SMALL_WINDOW_SEARCH_LIMIT = 3;
/** The share of a small window that the tools found by searches may take together. */
export const FOUND_TOOLS_WINDOW_SHARE = 1 / 8;

interface FoundTool { name: string; tokens: number }

/**
 * Which found tools are declared next: the best new match always, the other new ones and then the ones found earlier
 * (newest first) while they fit into `room` tokens. `earlier` is in the order they were found, `matches` best first.
 */
export function toolsThatFit(matches: readonly FoundTool[], earlier: readonly FoundTool[], room: number): { loaded: string[]; kept: string[]; unloaded: string[] } {
  let left = room;
  const take = (tool: FoundTool, always: boolean) => {
    if (!always && tool.tokens > left) return false;
    left -= tool.tokens;
    return true;
  };
  const loaded = matches.filter((tool, index) => take(tool, index === 0)).map(tool => tool.name);
  const kept = new Set([...earlier].reverse().filter(tool => take(tool, false)).map(tool => tool.name));
  return {
    loaded,
    kept: earlier.filter(tool => kept.has(tool.name)).map(tool => tool.name),
    unloaded: earlier.filter(tool => !kept.has(tool.name)).map(tool => tool.name),
  };
}

type ToolSearchDefinition = Parameters<ExtensionAPI['registerTool']>[0];

function sized(pi: ExtensionAPI, definition: ToolSearchDefinition): ToolSearchDefinition {
  return {
    ...definition,
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const contextWindow = ctx.model?.contextWindow;
      if (!contextWindow || contextWindow >= SMALL_CONTEXT_WINDOW) return definition.execute(toolCallId, params, signal, onUpdate, ctx);

      const before = pi.getActiveTools();
      const asked = (params as { limit?: number }).limit ?? SMALL_WINDOW_SEARCH_LIMIT;
      const result = await definition.execute(toolCallId, { ...(params as object), limit: Math.min(asked, SMALL_WINDOW_SEARCH_LIMIT) }, signal, onUpdate, ctx);
      const matches = (result.details as { loaded?: string[] } | undefined)?.loaded ?? [];
      if (matches.length === 0) return result;

      const tools = new Map(pi.getAllTools().map(tool => [tool.name, tool]));
      const found = (name: string): FoundTool => {
        const tool = tools.get(name);
        return { name, tokens: estimateTokens(JSON.stringify([name, tool?.description, tool?.parameters])) };
      };
      const earlier = before.filter(name => tools.get(name)?.exposure === 'deferred');
      const { loaded, unloaded } = toolsThatFit(matches.map(found), earlier.map(found), Math.floor(contextWindow * FOUND_TOOLS_WINDOW_SHARE));
      pi.setActiveTools([...before.filter(name => !unloaded.includes(name)), ...loaded]);

      const lines = loaded.map(name => `- ${name}: ${(tools.get(name)?.description ?? '').trim().split(/\r?\n/)[0]}`);
      const text = [
        `Loaded ${loaded.length} tool${loaded.length === 1 ? '' : 's'}. They are available from your next call:`,
        ...lines,
        ...(unloaded.length > 0 ? [`Unloaded to make room (search again when you need one): ${unloaded.join(', ')}`] : []),
      ].join('\n');
      return { ...result, content: [{ type: 'text', text }], details: { loaded } };
    },
  };
}

/** Pi's `tool_search` extension, which keeps a small window's room (see above). */
export function createSizedToolSearchExtension(): ExtensionFactory {
  return pi => createToolSearchExtension()(Object.assign(Object.create(pi) as ExtensionAPI, {
    registerTool: ((definition: ToolSearchDefinition) => pi.registerTool(sized(pi, definition))) as ExtensionAPI['registerTool'],
  }));
}
