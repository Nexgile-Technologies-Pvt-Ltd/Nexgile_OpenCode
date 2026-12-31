/**
 * `database_list`, `database_describe`, `database_estimate` and `database_ask` (WIS-4): the databases of the organisation, which the host asks through the
 * platform (server-core `sessions/session-manager/databases.ts`). What it cannot answer it says in words, so nothing here is an error but a host without them.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export type DatabaseToolName = 'database_list' | 'database_describe' | 'database_estimate' | 'database_ask';

export const handleDatabases = (tool: DatabaseToolName) => async (ctx: SessionToolContext, args: Record<string, unknown>): Promise<ToolResult> => {
  if (!ctx.databases) return errorResponse(`${tool} is not available in this context.`);
  try {
    return successResponse(await ctx.databases(tool, args ?? {}));
  } catch (error) {
    return errorResponse(`${tool} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
};
