/**
 * `ask_helpers` (LIV-3): the Specs agent gives parts of its work to helpers that only read. The host checks the tasks, runs
 * the helpers and gives the text for the model; a call that starts none is an error with the reason.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export async function handleAskHelpers(ctx: SessionToolContext, args: { tasks: unknown }): Promise<ToolResult> {
  if (!ctx.askHelpers) return errorResponse('There are no helpers for this answer: do the work yourself.');
  try {
    const answer = await ctx.askHelpers(args.tasks);
    return answer.ok ? successResponse(answer.text) : errorResponse(answer.text);
  } catch (error) {
    return errorResponse(`ask_helpers failed: ${error instanceof Error ? error.message : String(error)}. Do the work yourself.`);
  }
}
