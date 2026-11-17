/**
 * `batch_start_workers` (MSH-09, as Claude Code's /batch): once the user approved a `/batch` plan,
 * the chat's agent starts one worker per unit. The backend makes a git worktree and branch for each
 * unit, starts a session in it with the agent's brief plus the worker steps, and tells this chat as
 * each worker finishes (`<batch_worker_report>`).
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface BatchStartWorkersArgs {
  units: Array<{ title?: string; branch?: string | null; brief?: string }>;
}

export async function handleBatchStartWorkers(ctx: SessionToolContext, args: BatchStartWorkersArgs): Promise<ToolResult> {
  if (!ctx.startBatchWorkers) return errorResponse('batch_start_workers is not available in this context.');
  const units = Array.isArray(args.units) ? args.units : [];
  if (units.length === 0) return errorResponse('Give the units to start: one entry per unit of the approved plan, in plan order.');
  const missing = units.flatMap((unit, index) => (!unit?.title?.trim() || !unit?.brief?.trim() ? [index + 1] : []));
  if (missing.length > 0) return errorResponse(`Every unit needs a title and a brief; unit ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} none. No worker was started.`);
  try {
    const result = await ctx.startBatchWorkers({
      units: units.map(unit => ({
        title: unit.title!.trim(),
        brief: unit.brief!.trim(),
        ...(typeof unit.branch === 'string' && unit.branch.trim() && unit.branch.trim() !== 'null' ? { branch: unit.branch.trim() } : {}),
      })),
    });
    return result.ok ? successResponse(result.text) : errorResponse(result.error);
  } catch (error) {
    return errorResponse(`The workers could not start: ${error instanceof Error ? error.message : String(error)}`);
  }
}
