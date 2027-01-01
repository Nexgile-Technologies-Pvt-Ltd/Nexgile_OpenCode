/**
 * Threads tool handlers (THR-03): `start_thread` and `list_threads`, the project tools of a
 * Threads coordinator; THR-04: `report_to_project`, a thread's report. The thread records live behind the injected `ctx.threads` callbacks
 * (server-core `threads/coordinator.ts`), bound to the project whose coordinator chat calls them;
 * THR-10: `message_project`, a thread's message to the coordinator or a linked thread;
 * this package stays free of @nexgile/shared, as for pages.
 */

import type {
  AskPersonToolInput,
  RecommendSetupToolInput,
  CardToolResult,
  ChangeInstructionsToolInput,
  DoneWhenProgressToolInput,
  FolderToolInput,
  ListThreadsToolInput,
  MessageProjectToolInput,
  MessageThreadToolInput,
  PlanThreadsToolInput,
  StackThreadsToolInput,
  ProposeThreadsToolInput,
  ReportStepToolInput,
  ReportToProjectToolInput,
  RequestFolderToolInput,
  ResolveThreadToolInput,
  RunAppToolInput,
  TryItOutToolInput,
  TryResultToolInput,
  ScheduleTaskToolInput,
  SessionToolContext,
  StartAttemptsToolInput,
  StartThreadToolInput,
  StopThreadToolInput,
  ThreadActionToolResult,
} from '../context.ts';
import type { ReportIncidentToolInput } from '../incident-report.ts';
import type { MeasureToolInput } from '../measure.ts';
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

export async function handleListThreads(ctx: SessionToolContext, args: ListThreadsToolInput): Promise<ToolResult> {
  if (!ctx.threads) return errorResponse(THREADS_UNAVAILABLE);
  try {
    const threads = await ctx.threads.listThreads(args?.detail ? { detail: true } : {});
    return successResponse(JSON.stringify({ total: threads.length, threads }, null, 2));
  } catch (error) {
    return errorResponse(`Failed to list threads: ${toError(error)}`);
  }
}

async function threadAction(name: string, run: (() => Promise<ThreadActionToolResult>) | undefined): Promise<ToolResult> {
  if (!run) return errorResponse(THREADS_UNAVAILABLE);
  try {
    return successResponse(JSON.stringify(await run(), null, 2));
  } catch (error) {
    return errorResponse(`${name} refused: ${toError(error)}`);
  }
}

/** `message_thread`: the coordinator's follow-up to one of its threads. */
export async function handleMessageThread(ctx: SessionToolContext, args: MessageThreadToolInput): Promise<ToolResult> {
  const send = ctx.threads?.messageThread;
  return threadAction('message_thread', send ? () => send.call(ctx.threads, args) : undefined);
}

/** `stop_thread`: the coordinator stops a thread whose work is wrong, duplicated or no longer needed. */
export async function handleStopThread(ctx: SessionToolContext, args: StopThreadToolInput): Promise<ToolResult> {
  const stop = ctx.threads?.stopThread;
  return threadAction('stop_thread', stop ? () => stop.call(ctx.threads, args) : undefined);
}

/** `resolve_thread`: the coordinator resolves a thread with nothing left for it or the person. */
export async function handleResolveThread(ctx: SessionToolContext, args: ResolveThreadToolInput): Promise<ToolResult> {
  const resolve = ctx.threads?.resolveThread;
  return threadAction('resolve_thread', resolve ? () => resolve.call(ctx.threads, args) : undefined);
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

/** `done_when_progress`: a thread says which "Done when" line it works on and which it has met; its checklist shows it live. */
export async function handleDoneWhenProgress(ctx: SessionToolContext, args: DoneWhenProgressToolInput): Promise<ToolResult> {
  const progress = ctx.threadReport?.progress;
  if (!progress) return errorResponse('done_when_progress is only available to a thread of a project.');
  try {
    const result = await progress.call(ctx.threadReport, args);
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`done_when_progress refused: ${toError(error)}`);
  }
}

/** CWK-2: `report_step`: a thread says that a step of its cloud run is over; the answer says what is missing when the app did not see it. */
export async function handleReportStep(ctx: SessionToolContext, args: ReportStepToolInput): Promise<ToolResult> {
  const step = ctx.threadReport?.step;
  if (!step) return errorResponse('report_step is only available to a thread of a cloud run with steps.');
  try {
    const result = await step.call(ctx.threadReport, args);
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`report_step refused: ${toError(error)}`);
  }
}

/** AUT-6: `report_incident`: a thread says what it found out about its alarm; the answer says what to change when it cannot be taken. */
export async function handleReportIncident(ctx: SessionToolContext, args: ReportIncidentToolInput): Promise<ToolResult> {
  const incident = ctx.threadReport?.incident;
  if (!incident) return errorResponse('report_incident is only available to a thread that looks into an alarm.');
  try {
    const result = await incident.call(ctx.threadReport, args);
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`report_incident refused: ${toError(error)}`);
  }
}

/** SCN-5: `measure`: a thread has a number of its repair kept, which the app read from what a program said; the answer says what to do when there is none. */
export async function handleMeasure(ctx: SessionToolContext, args: MeasureToolInput): Promise<ToolResult> {
  const measure = ctx.threadReport?.measure;
  if (!measure) return errorResponse('measure is only available to a thread that repairs a finding of a search for speed, tests, unused code or accessibility.');
  try {
    const result = await measure.call(ctx.threadReport, args);
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`measure refused: ${toError(error)}`);
  }
}

/** CWK-4: `try_it_out`: another agent tries the change out as a user. The call waits for it; the answer says what does not hold. */
export async function handleTryItOut(ctx: SessionToolContext, args: TryItOutToolInput): Promise<ToolResult> {
  const tryOut = ctx.threadReport?.tryOut;
  if (!tryOut) return errorResponse('try_it_out is only available to a thread of a cloud run where the application can be tried.');
  try {
    const result = await tryOut.call(ctx.threadReport, args ?? {});
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`try_it_out failed: ${toError(error)}`);
  }
}

/** CWK-4: `try_result`: the agent that tries a change out records whether a line holds. */
export async function handleTryResult(ctx: SessionToolContext, args: TryResultToolInput): Promise<ToolResult> {
  if (!ctx.tryOut) return errorResponse('try_result is only available to the agent that tries a change out.');
  try {
    const result = await ctx.tryOut.result(args);
    return result.ok ? successResponse(result.message) : errorResponse(result.message);
  } catch (error) {
    return errorResponse(`try_result refused: ${toError(error)}`);
  }
}

/** CWK-4: `try_command`: the agent that tries out what has no pages runs a command of it. */
export async function handleTryCommand(ctx: SessionToolContext, args: { command: string }): Promise<ToolResult> {
  const command = ctx.tryOut?.command;
  if (!command) return errorResponse('try_command is only available to the agent that tries out what has no pages and answers no requests.');
  try {
    const result = await command.call(ctx.tryOut, args);
    return result.ok ? successResponse(result.message) : errorResponse(result.message);
  } catch (error) {
    return errorResponse(`try_command failed: ${toError(error)}`);
  }
}

/** THR-10: `message_project`: a thread writes to the coordinator, or to a thread it waits for or that waits for it. */
export async function handleMessageProject(ctx: SessionToolContext, args: MessageProjectToolInput): Promise<ToolResult> {
  const send = ctx.threadReport?.message;
  if (!send) return errorResponse('message_project is only available to a thread of a project.');
  try {
    const result = await send.call(ctx.threadReport, args);
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`message_project refused: ${toError(error)}`);
  }
}

/** THR-13: `request_folder`: a thread asks the person for another folder; only the person answers. */
export async function handleRequestFolder(ctx: SessionToolContext, args: RequestFolderToolInput): Promise<ToolResult> {
  const request = ctx.threadReport?.requestFolder;
  if (!request) return errorResponse('request_folder is only available to a thread of a project.');
  try {
    const result = await request.call(ctx.threadReport, args);
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`request_folder refused: ${toError(error)}`);
  }
}

/** THR-14: `run_app`: a thread starts the project's run command where it works, on its own port. */
export async function handleRunApp(ctx: SessionToolContext, args: RunAppToolInput): Promise<ToolResult> {
  const run = ctx.threadReport?.runApp;
  if (!run) return errorResponse('run_app is only available to a thread of a project.');
  try {
    const result = await run.call(ctx.threadReport, args ?? {});
    return successResponse(result.message);
  } catch (error) {
    return errorResponse(`run_app refused: ${toError(error)}`);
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

/** PRQ-10: `stack_threads`: look at a large branch, post the card of a stack, start it, or add a part. */
export async function handleStackThreads(ctx: SessionToolContext, args: StackThreadsToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('stack_threads', tools?.stackThreads ? () => tools.stackThreads!(args) : undefined);
}

/** THR-17: `start_attempts`: an attempts card with each attempt's expected cost, or start one when the person says go. */
export async function handleStartAttempts(ctx: SessionToolContext, args: StartAttemptsToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('start_attempts', tools?.startAttempts ? () => tools.startAttempts!(args) : undefined);
}

/** THR-08: `ask_person`: a Decision card. */
export async function handleAskPerson(ctx: SessionToolContext, args: AskPersonToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('ask_person', tools?.askPerson ? () => tools.askPerson!(args) : undefined);
}

/** THR-24: `recommend_setup`: a Setup recommendations card the person applies with Update setup. */
export async function handleRecommendSetup(ctx: SessionToolContext, args: RecommendSetupToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('recommend_setup', tools?.recommendSetup ? () => tools.recommendSetup!(args) : undefined);
}

/** THR-03: `change_instructions`: a Project instructions card the person saves or dismisses. */
export async function handleChangeInstructions(ctx: SessionToolContext, args: ChangeInstructionsToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('change_instructions', tools?.changeInstructions ? () => tools.changeInstructions!(args) : undefined);
}

/** THR-03: `add_folder`: the folder the person named in their own message becomes the project's. */
export async function handleAddFolder(ctx: SessionToolContext, args: FolderToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('add_folder', tools?.addFolder ? () => tools.addFolder!(args) : undefined);
}

/** THR-03: `remove_folder`: a card naming the threads still working there; the person removes it. */
export async function handleRemoveFolder(ctx: SessionToolContext, args: FolderToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  return cardTool('remove_folder', tools?.removeFolder ? () => tools.removeFolder!(args) : undefined);
}

/** THR-20: `schedule_task`: the project's scheduled tasks. */
export async function handleScheduleTask(ctx: SessionToolContext, args: ScheduleTaskToolInput): Promise<ToolResult> {
  const tools = ctx.threads;
  if (!tools?.scheduleTask) return errorResponse(THREADS_UNAVAILABLE);
  try {
    return successResponse(JSON.stringify(await tools.scheduleTask(args), null, 2));
  } catch (error) {
    return errorResponse(`schedule_task refused: ${toError(error)}`);
  }
}
