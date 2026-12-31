/**
 * `read_repository_wiki` (WIS-3): the pages about the repository of this workspace, which the host reads from the platform
 * (server-core `sessions/session-manager/repository-wiki.ts`). What it cannot answer it says in words, so nothing here is an error but a
 * host without wikis.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export async function handleRepositoryWiki(ctx: SessionToolContext, args: Record<string, unknown>): Promise<ToolResult> {
  if (!ctx.repositoryWiki) return errorResponse('read_repository_wiki is not available in this context.');
  try {
    return successResponse(await ctx.repositoryWiki(args ?? {}));
  } catch (error) {
    return errorResponse(`read_repository_wiki failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
