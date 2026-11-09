import type { SessionToolContext, UpdateFolderInstructionsInput } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { successResponse, errorResponse } from '../response.ts';

export type UpdateFolderInstructionsArgs = UpdateFolderInstructionsInput;

/**
 * update_folder_instructions — keep the folder's instructions current (CW-42).
 * Writes `<projectRoot>/.nexgile/steering/folder-instructions.md`, an `always`
 * steering file every session in the folder receives: appends to or replaces
 * one `## section`. The file write lives behind ctx.updateFolderInstructions
 * (steering storage in @nexgile/shared), which knows the session's project root.
 */
export async function handleUpdateFolderInstructions(
  ctx: SessionToolContext,
  args: UpdateFolderInstructionsArgs
): Promise<ToolResult> {
  if (!ctx.updateFolderInstructions) {
    return errorResponse('update_folder_instructions is not available in this context.');
  }
  const mode = args.mode ?? 'append';
  if (mode !== 'append' && mode !== 'replace') {
    return errorResponse('mode must be "append" or "replace".');
  }
  if (mode === 'append' && !args.content?.trim()) {
    return errorResponse('content is required.');
  }

  try {
    const result = await ctx.updateFolderInstructions({ ...args, mode, content: args.content ?? '' });
    const verb = result.action === 'removed'
      ? 'Removed'
      : result.action === 'replaced'
        ? 'Replaced'
        : result.action === 'created'
          ? 'Created the folder instructions with'
          : 'Added to';
    return successResponse(`${verb} "## ${result.section}" in ${result.path}. Every session in this folder receives it.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return errorResponse(`Failed to update the folder instructions: ${message}`);
  }
}
