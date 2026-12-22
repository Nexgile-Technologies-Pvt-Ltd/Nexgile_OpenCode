/**
 * The code graph tools (`nxgraph_*`): the host answers them from the repository's code graph
 * (packages/server-core/src/services/code-graph). A graph that is not ready is an answer too, so nothing here is an
 * error but a host without the feature.
 */

import type { CodeGraphToolName, SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export function handleCodeGraph(tool: CodeGraphToolName) {
  return async (ctx: SessionToolContext, args: Record<string, unknown>): Promise<ToolResult> => {
    if (!ctx.codeGraph) return errorResponse(`${tool} is not available in this context.`);
    try {
      return successResponse(await ctx.codeGraph(tool, args ?? {}));
    } catch (error) {
      return errorResponse(`${tool} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
}
