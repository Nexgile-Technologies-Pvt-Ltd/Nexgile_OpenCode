/** `save_in_editor` (CLI-3): the editor that the chat is used from saves what the person typed in a file, so that the agent can edit that text. */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export async function handleSaveInEditor(ctx: SessionToolContext, args: { path: string }): Promise<ToolResult> {
  if (!ctx.saveInEditor) return errorResponse('save_in_editor is not available in this context.');
  try {
    return successResponse(await ctx.saveInEditor(args.path));
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error));
  }
}
