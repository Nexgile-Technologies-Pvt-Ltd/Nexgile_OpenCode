import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { isConflictMarkerSearch } from '@nexgile/core/utils';
export { isConflictMarkerSearch };

/** Preserve the actual exit code and output, but don't call an empty marker search a failure.
 * This wraps execution before hooks/events so the model, mistake counter and UI agree.
 * Permissions and mode checks still run outside this wrapper, before execution.
 */
export function withConflictMarkerResult(tool: ToolDefinition<any, any>): ToolDefinition<any, any> {
  if (tool.name !== 'bash') return tool;
  return {
    ...tool,
    execute: async (id, params, signal, onUpdate, ctx) => {
      const result = await tool.execute(id, params, signal, onUpdate, ctx);
      const structured = (result as { structuredContent?: { exit_code?: number; output?: string; truncated?: boolean } }).structuredContent;
      if (!isConflictMarkerSearch((params as Record<string, unknown>).command)
          || !result.isError || structured?.exit_code !== 1
          || structured.output !== '' || structured.truncated !== false) return result;
      return {
        ...result,
        isError: false,
        content: [...result.content, { type: 'text' as const, text: 'No conflict markers found (exit code 1 means no matches for this search).' }],
      };
    },
  };
}
