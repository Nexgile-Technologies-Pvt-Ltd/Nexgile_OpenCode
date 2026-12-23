/**
 * `fetch_large_file` (RPO-11): the host puts the content of a file kept in Git LFS in the place of its pointer. A file
 * that is not fetched is an answer with the reason, so nothing here is an error but a host without the feature.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export async function handleFetchLargeFile(ctx: SessionToolContext, args: { path: string }): Promise<ToolResult> {
  if (!ctx.fetchLargeFile) return errorResponse('fetch_large_file is not available in this context.');
  try {
    return successResponse(await ctx.fetchLargeFile(args.path));
  } catch (error) {
    return errorResponse(`fetch_large_file failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
