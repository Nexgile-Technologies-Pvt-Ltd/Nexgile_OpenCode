/**
 * `code_history` (DBR-3): the host answers it from the repository's own history
 * (packages/server-core/src/services/code-history). What it cannot answer it says in words, so nothing here is an error
 * but a host without the feature.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export async function handleCodeHistory(ctx: SessionToolContext, args: Record<string, unknown>): Promise<ToolResult> {
  if (!ctx.codeHistory) return errorResponse('code_history is not available in this context.');
  try {
    return successResponse(await ctx.codeHistory(args ?? {}));
  } catch (error) {
    return errorResponse(`code_history failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
