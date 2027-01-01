/**
 * `database_list`, `database_describe`, `database_estimate` and `database_ask` (WIS-4), `database_notes`, `database_propose_note` and `database_answer` (WIS-5), `company_map_search`,
 * `company_map_read` and `data_ask` (ACR-3), `company_map_ask` (USE-2, on somebody's own computer): the databases of the organisation, which the host asks through the
 * platform (server-core `sessions/session-manager/databases.ts`). What it cannot answer it says in words, so nothing here is an error but a host without them.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export type DatabaseToolName = 'database_list' | 'database_describe' | 'database_estimate' | 'database_ask' | 'database_notes' | 'database_propose_note' | 'database_answer' | 'company_map_search' | 'company_map_read' | 'data_ask' | 'company_map_ask';

export const handleDatabases = (tool: DatabaseToolName) => async (ctx: SessionToolContext, args: Record<string, unknown>): Promise<ToolResult> => {
  if (!ctx.databases) return errorResponse(`${tool} is not available in this context.`);
  try {
    return successResponse(await ctx.databases(tool, args ?? {}));
  } catch (error) {
    return errorResponse(`${tool} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
};
