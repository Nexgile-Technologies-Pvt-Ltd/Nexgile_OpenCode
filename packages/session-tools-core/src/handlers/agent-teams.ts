/**
 * Agent Teams (the Coding Agent's TeamMessageTool and TeamTasksTool): a member of a team messages
 * its teammates and works on the team's shared task list. The team registry lives behind
 * `ctx.team` (SessionManager), which re-checks this session's membership at every call: the tools
 * may be offered to a chat that is not (yet) on a team.
 */

import type { SessionToolContext, TeamMessageInput, TeamTasksInput } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export async function handleTeamMessage(ctx: SessionToolContext, args: TeamMessageInput): Promise<ToolResult> {
  if (!ctx.team) return errorResponse('team_message only works inside an active agent team, and this task is not a member of one. Report to your parent task through attempt_completion instead.');
  try {
    const outcome = await ctx.team.message(args ?? {});
    return outcome.ok ? successResponse(outcome.text) : errorResponse(outcome.error);
  } catch (error) {
    return errorResponse(`Failed sending a team message: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function handleTeamTasks(ctx: SessionToolContext, args: TeamTasksInput): Promise<ToolResult> {
  if (!ctx.team) return errorResponse('team_tasks only works inside an active agent team, and this task is not a member of one. Use update_todo_list for your own checklist.');
  try {
    const outcome = await ctx.team.tasks(args ?? {});
    return outcome.ok ? successResponse(outcome.text) : errorResponse(outcome.error);
  } catch (error) {
    return errorResponse(`Failed updating the team task list: ${error instanceof Error ? error.message : String(error)}`);
  }
}
