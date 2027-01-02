/**
 * `run_slash_command` (MSH-10): the model runs a slash command, as the user would from the
 * composer: a command file (`.nexgile/commands`, the other tools' folders, global ones), a
 * built-in prompt command (`/review`…) or an MCP prompt (`mcp__<source>__<prompt>`). The result
 * is the command's instructions, which the model then follows. Command files with
 * `disable-model-invocation: true` are refused, and so are the app's editor commands.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface RunSlashCommandArgs {
  name: string;
  arguments?: string;
}

export async function handleRunSlashCommand(ctx: SessionToolContext, args: RunSlashCommandArgs): Promise<ToolResult> {
  if (!ctx.runSlashCommand) return errorResponse('run_slash_command is not available in this context.');
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  if (!name) return errorResponse('Name the command to run (name), without the slash or with it.');
  try {
    const result = await ctx.runSlashCommand(name, typeof args.arguments === 'string' ? args.arguments.trim() : '');
    if (!result.ok) return errorResponse(result.error);
    const mode = result.mode
      ? ` (the session switched to ${result.mode} mode, from the next message)`
      : result.wantsMode ? ` (it is written for the mode "${result.wantsMode}": call switch_mode first when you need it, and the person decides)` : '';
    const header = `/${result.name} expanded${mode}. Follow these instructions now:`;
    return successResponse(`${header}\n\n${result.prompt}`);
  } catch (error) {
    return errorResponse(`Failed to run the command: ${error instanceof Error ? error.message : String(error)}`);
  }
}
