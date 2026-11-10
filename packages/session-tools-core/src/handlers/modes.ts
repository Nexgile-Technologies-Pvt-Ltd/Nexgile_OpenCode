/**
 * Mode tools (MSH-02), as in the Coding Agent:
 *
 * - `switch_mode`: the agent moves its own session to another mode. Hidden modes
 *   (Explore, Coordinator, Greenfield) are refused: they are only delegated to or
 *   started by the app. The new mode's tools come with the next message, so the app
 *   continues the task in that mode once this reply ends.
 * - `plan_exit`: ends a planning turn (Plan mode only). The plan file must exist and be
 *   Markdown; the app shows it and asks the user to implement it here (in Code), keep
 *   refining it, or start fresh in a new session.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface SwitchModeArgs {
  mode_slug: string;
  reason?: string;
}

export interface PlanExitArgs {
  path: string;
}

/** The plan file spellings `plan_exit` accepts (Coding Agent `PLAN_FILE_EXTENSIONS`). */
export const PLAN_FILE_EXTENSIONS = ['.md', '.markdown', '.mdx'] as const;

export async function handleSwitchMode(ctx: SessionToolContext, args: SwitchModeArgs): Promise<ToolResult> {
  if (!ctx.switchMode) return errorResponse('switch_mode is not available in this context.');
  const slug = typeof args.mode_slug === 'string' ? args.mode_slug.trim() : '';
  if (!slug) return errorResponse('Name the mode to switch to (mode_slug).');
  try {
    const result = await ctx.switchMode(slug, args.reason?.trim() || undefined);
    if (!result.ok) return errorResponse(result.error);
    if (result.unchanged) return successResponse(`Already in ${result.name} mode.`);
    return successResponse(
      `Switched to ${result.name} mode${args.reason ? ` because: ${args.reason.trim()}` : ''}. Its role, tools and instructions take effect with the next message: end this reply now, and the app continues the task in ${result.name} mode.`,
    );
  } catch (error) {
    return errorResponse(`Failed to switch mode: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function handlePlanExit(ctx: SessionToolContext, args: PlanExitArgs): Promise<ToolResult> {
  const path = typeof args.path === 'string' ? args.path.trim() : '';
  if (!path || path === 'null') {
    return errorResponse('Write the complete plan to a Markdown file first, then call plan_exit with its path.');
  }
  if (!PLAN_FILE_EXTENSIONS.some(ext => path.toLowerCase().endsWith(ext))) {
    return errorResponse(`A plan file is Markdown (${PLAN_FILE_EXTENSIONS.join(', ')}). Got: ${path}`);
  }
  if (!ctx.fs.exists(path)) {
    return errorResponse(`Plan file not found at ${path}. Write the complete plan there first, then call plan_exit again.`);
  }
  try {
    if (!ctx.fs.readFile(path).trim()) {
      return errorResponse(`The plan file ${path} is empty. Write the complete plan, then call plan_exit again.`);
    }
  } catch (error) {
    return errorResponse(`Failed to read the plan file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
  // Shows the plan with its three choices and ends the turn (like SubmitPlan)
  ctx.callbacks.onPlanSubmitted(path);
  return successResponse('The plan is shown to the user, who chooses whether to implement it here, keep refining it, or start fresh. End your reply now.');
}
