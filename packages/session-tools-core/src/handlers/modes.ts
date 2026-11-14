/**
 * Mode tools (MSH-02), as in the Coding Agent:
 *
 * - `switch_mode`: the agent moves its own session to another mode. Hidden modes
 *   (Explore, Coordinator, Greenfield) are refused: they are only delegated to or
 *   started by the app. The new mode's tools come with the next message, so the app
 *   continues the task in that mode once this reply ends.
 * - `plan_exit`: ends a planning turn (Plan mode only). The plan file must exist and be
 *   Markdown; the app shows it with Proceed (implement in Code) and Review (feedback and
 *   comments on the plan, keep planning), as the Coding Agent's plan review. A plan the user
 *   chose to keep planning on is refused until the file changed.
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
      `Switched to ${result.name} mode${args.reason ? ` because: ${args.reason.trim()}` : ''}. Its role, tools and instructions take effect with the next message: end this reply now, and the app continues the task in ${result.name} mode on its own. Do not ask the user to send anything; say in one short sentence that you switched and why.`,
    );
  } catch (error) {
    return errorResponse(`Failed to switch mode: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * What plan_exit says instead of asking again about a plan the user chose to keep planning on,
 * unchanged since (Coding Agent `UNCHANGED_PLAN_RESULT`).
 */
export const UNCHANGED_PLAN_RESULT =
  'The plan file has not changed since the user last chose to keep planning, so there is nothing new to review, and the question was not asked again. '
  + 'Do not call plan_exit again until the plan file has changed. Instead: if the user asked for changes, make them in the plan file first; '
  + 'if they want to review the plan themselves or to stop for now, end with attempt_completion and name the plan file; '
  + 'if they want it implemented now, use switch_mode to switch to Code; '
  + 'if you do not know what they want changed, ask them with ask_followup_question.';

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
  // The user chose to keep planning on this very plan, and it has not changed since: asking again
  // would put the same question about the same file in front of them (Coding Agent)
  if (ctx.planUnchangedSinceKept?.(path)) return errorResponse(UNCHANGED_PLAN_RESULT);
  // Shows the plan with Proceed and Review and ends the turn (like SubmitPlan); the answer comes
  // as the next message
  ctx.callbacks.onPlanSubmitted(path);
  return successResponse('The plan is shown to the user, who chooses whether to implement it (Proceed) or keep planning with their feedback and comments on the plan (Review). End your reply now.');
}

export interface SpecCheckpointArgs {
  spec?: string | null;
  phase?: string | null;
}

/**
 * `spec_checkpoint` (Spec mode), as the Coding Agent's: the app checks the phase document (on disk,
 * changed in this chat, the spec lints clean), shows the checkpoint card and waits; the answer
 * comes back in the agent's words. A failed check is a corrective error and asks nothing.
 */
export async function handleSpecCheckpoint(ctx: SessionToolContext, args: SpecCheckpointArgs): Promise<ToolResult> {
  if (!ctx.specCheckpoint) {
    return errorResponse('spec_checkpoint is not available in this window. Tell the user the spec documents are written, and stop.');
  }
  const result = await ctx.specCheckpoint({ spec: args?.spec, phase: args?.phase });
  return result.ok ? successResponse(result.text) : errorResponse(result.error);
}
