import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { isStandaloneSearch } from '@nexgile/core/utils';

/** Runs before hooks/events, so model, UI and failure counter receive the same outcome. */
export function withSearchResult(tool: ToolDefinition<any, any>): ToolDefinition<any, any> {
  if (tool.name !== 'bash') return tool;
  return { ...tool, execute: async (id, params, signal, onUpdate, ctx) => {
    const result = await tool.execute(id, params, signal, onUpdate, ctx);
    const data = (result as { structuredContent?: { exit_code?: number; output?: string; truncated?: boolean } }).structuredContent;
    if (!isStandaloneSearch((params as Record<string, unknown>).command) || !result.isError || data?.exit_code !== 1
      || data.output !== '' || data.truncated !== false) return result;
    return { ...result, isError: false, content: [...result.content,
      { type: 'text' as const, text: 'No matches found. Exit code 1 is the normal empty-search result; it does not establish anything about unsearched files or branches.' }] };
  } };
}
