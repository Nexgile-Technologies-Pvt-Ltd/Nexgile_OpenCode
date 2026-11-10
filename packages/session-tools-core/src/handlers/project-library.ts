import type { SessionToolContext, ProjectLibrarySaveInput } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { successResponse, errorResponse } from '../response.ts';

export type ProjectLibrarySaveArgs = ProjectLibrarySaveInput;

/**
 * project_library_save — copy a file the session made into its project's Library
 * (PRJ-05), where it is listed with the session's name. The copy lives behind
 * ctx.saveToProjectLibrary (projects/library.ts in @nexgile/shared).
 */
export async function handleProjectLibrarySave(
  ctx: SessionToolContext,
  args: ProjectLibrarySaveArgs,
): Promise<ToolResult> {
  if (!ctx.saveToProjectLibrary) {
    return errorResponse('project_library_save is not available in this context.');
  }
  if (!args?.path?.trim()) {
    return errorResponse('path is required.');
  }
  try {
    const result = await ctx.saveToProjectLibrary({ path: args.path.trim() });
    return successResponse(
      result.replaced
        ? `Replaced "${result.name}" in the project Library with the new version (${result.path}).`
        : `Saved "${result.name}" to the project Library (${result.path}). It is listed under Context → Files with this session's name.`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return errorResponse(`Failed to save the file to the project Library: ${message}`);
  }
}
