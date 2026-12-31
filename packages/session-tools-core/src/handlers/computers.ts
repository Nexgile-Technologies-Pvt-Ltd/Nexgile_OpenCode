/**
 * The tools `computer_*` (CLI-7): folders of the person's own computer, which the host asks through the platform (server-core
 * `sessions/session-manager/computers.ts`). What it cannot do it says in words, so nothing here is an error but a host without them.
 */
import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export type ComputerToolName = 'computer_folders' | 'computer_list' | 'computer_read' | 'computer_search' | 'computer_write' | 'computer_run';

export const handleComputers = (tool: ComputerToolName) => async (ctx: SessionToolContext, args: Record<string, unknown>): Promise<ToolResult> => {
  if (!ctx.computers) return errorResponse(`${tool} is not available in this context.`);
  try {
    return successResponse(await ctx.computers(tool, args ?? {}));
  } catch (error) {
    return errorResponse(`${tool} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
};
