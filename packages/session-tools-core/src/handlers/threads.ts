/**
 * Threads tool handlers (THR-03): `start_thread` and `list_threads`, the project tools of a
 * Threads coordinator; THR-04: `report_to_project`, a thread's report. The thread records live behind the injected `ctx.threads` callbacks
 * (server-core `threads/coordinator.ts`), bound to the project whose coordinator chat calls them;
 * this package stays free of @nexgile/shared, as for pages.
 */

import type { ReportToProjectToolInput, SessionToolContext, StartThreadToolInput } from '../context.ts';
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
