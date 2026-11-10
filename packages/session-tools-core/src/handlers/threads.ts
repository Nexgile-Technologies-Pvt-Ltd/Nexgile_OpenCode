/**
 * Threads tool handlers (THR-03): `start_thread` and `list_threads`, the project tools of a
 * Threads coordinator; THR-04: `report_to_project`, a thread's report. The thread records live behind the injected `ctx.threads` callbacks
 * (server-core `threads/coordinator.ts`), bound to the project whose coordinator chat calls them;
 * this package stays free of @nexgile/shared, as for pages.
 */

import type {
  AskPersonToolInput,
  CardToolResult,
  PlanThreadsToolInput,
  ProposeThreadsToolInput,
  ReportToProjectToolInput,
  SessionToolContext,
  StartThreadToolInput,
} from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

const THREADS_UNAVAILABLE = 'Threads tools are only available to a project\'s coordinator.';

function toError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

export async function handleStartThread(ctx: SessionToolContext, args: StartThreadToolInput): Promise<ToolResult> {
  if (!ctx.threads) return errorResponse(THREADS_UNAVAILABLE);
  try {
    const result = await ctx.threads.startThread(args);
    return successResponse(JSON.stringify(result, null, 2));
  } catch (error) {
    return errorResponse(`start_thread refused: ${toError(error)}`);
  }
}

export async function handleListThreads(ctx: SessionToolContext, _args: Record<string, never>): Promise<ToolResult> {
  if (!ctx.threads) return errorResponse(THREADS_UNAVAILABLE);
  try {
    const threads = await ctx.threads.listThreads();
    return successResponse(JSON.stringify({ total: threads.length, threads }, null, 2));
  } catch (error) {
    return errorResponse(`Failed to list threads: ${toError(error)}`);
  }
}

export async function handleReportToProject(ctx: SessionToolContext, args: ReportToProjectToolInput): Promise<ToolResult> {
  if (!ctx.threadReport) return errorResponse('report_to_project is only available to a thread of a project.');
  try {
    const result = await ctx.threadReport.report(args);
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`report_to_project refused: ${toError(error)}`);
  }
}

async function cardTool(name: string, run: (() => Promise<CardToolResult>) | undefined): Promise<ToolResult> {
  if (!run) return errorResponse(THREADS_UNAVAILABLE);
  try {
    return successResponse(JSON.stringify(await run(), null, 2));
  } catch (error) {
    return errorResponse(`${name} refused: ${toError(error)}`);
  }
}

/** THR-08: `propose_threads`: post a Suggested threads card, or start the rows the person named in words. */
export async function handleProposeThreads(ctx: SessionToolContext, args: ProposeThreadsToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('propose_threads', tools?.proposeThreads ? () => tools.proposeThreads!(args) : undefined);
}

/** THR-08: `plan_threads`: post a Plan card, or start it when the person says go. */
export async function handlePlanThreads(ctx: SessionToolContext, args: PlanThreadsToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('plan_threads', tools?.planThreads ? () => tools.planThreads!(args) : undefined);
}

/** THR-08: `ask_person`: a Decision card. */
export async function handleAskPerson(ctx: SessionToolContext, args: AskPersonToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('ask_person', tools?.askPerson ? () => tools.askPerson!(args) : undefined);
}
