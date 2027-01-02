/**
 * PR tool handlers — pr_status / pr_bind / pr_unbind / pr_set_auto_merge (Coding mode), and failed_checks (Coding mode and a
 * project's threads, PRQ-8), and review_comments / answer_review (the same, where a host other than GitHub is connected, #2305).
 *
 * All credential resolution and GitHub access happen behind the injected ctx.prWatch callbacks on the
 * workspace server (where the token chain + `gh` live) — this package stays dependency-free of
 * @nexgile/shared (same rule as pages). The agent never sees a token.
 */

import type { AnswerReviewToolInput, FailedChecksToolInput, ReviewCommentsToolInput, ReviewToolCallbacks, SessionToolContext, PrToolMergeMethod } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { successResponse, errorResponse } from '../response.ts';

const PR_UNAVAILABLE =
  'PR tools are unavailable here — they need Coding mode on the workspace server. If this is a coding session, there is nothing to do.';

function toError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

// ============================================================
// pr_status
// ============================================================

export interface PrStatusArgs {
  session_id?: string;
}

export async function handlePrStatus(ctx: SessionToolContext, args: PrStatusArgs): Promise<ToolResult> {
  if (!ctx.prWatch) return errorResponse(PR_UNAVAILABLE);
  try {
    const result = await ctx.prWatch.status({ sessionId: args.session_id });
    return successResponse(JSON.stringify(result, null, 2));
  } catch (error) {
    return errorResponse(`Failed to get PR status: ${toError(error)}`);
  }
}

// ============================================================
// pr_bind
// ============================================================

export interface PrBindArgs {
  pr: string;
}

export async function handlePrBind(ctx: SessionToolContext, args: PrBindArgs): Promise<ToolResult> {
  if (!ctx.prWatch) return errorResponse(PR_UNAVAILABLE);
  if (!args.pr?.trim()) return errorResponse('pr is required — a PR URL, owner/repo#123, or a number for this repo.');
  try {
    const result = await ctx.prWatch.bind({ ref: args.pr.trim() });
    if (!result.ok) return errorResponse(result.error ?? 'Failed to bind the PR.');
    return successResponse(JSON.stringify(result, null, 2));
  } catch (error) {
    return errorResponse(`Failed to bind the PR: ${toError(error)}`);
  }
}

// ============================================================
// pr_unbind
// ============================================================

export interface PrUnbindArgs {
  pr: string;
}

export async function handlePrUnbind(ctx: SessionToolContext, args: PrUnbindArgs): Promise<ToolResult> {
  if (!ctx.prWatch) return errorResponse(PR_UNAVAILABLE);
  if (!args.pr?.trim()) return errorResponse('pr is required — the PR URL, owner/repo#123, or number to unbind.');
  try {
    const result = await ctx.prWatch.unbind({ ref: args.pr.trim() });
    if (!result.ok) return errorResponse(result.error ?? 'Failed to unbind the PR.');
    if (!result.removed) return successResponse(`That PR wasn't bound to this session. ${result.boundCount ?? 0} PR(s) remain bound.`);
    return successResponse(JSON.stringify(result, null, 2));
  } catch (error) {
    return errorResponse(`Failed to unbind the PR: ${toError(error)}`);
  }
}

// ============================================================
// pr_set_auto_merge
// ============================================================

export interface PrSetAutoMergeArgs {
  pr: string;
  enabled: boolean;
  method?: PrToolMergeMethod;
}

export async function handlePrSetAutoMerge(ctx: SessionToolContext, args: PrSetAutoMergeArgs): Promise<ToolResult> {
  if (!ctx.prWatch) return errorResponse(PR_UNAVAILABLE);
  if (!args.pr?.trim()) return errorResponse('pr is required — a PR URL, owner/repo#123, or a number for this repo.');
  if (typeof args.enabled !== 'boolean') return errorResponse('enabled is required (true to turn auto-merge on, false to turn it off).');
  try {
    const result = await ctx.prWatch.setAutoMerge({ ref: args.pr.trim(), enabled: args.enabled, method: args.method });
    if (!result.ok) return errorResponse(result.error ?? 'Failed to change auto-merge.');
    return successResponse(JSON.stringify(result, null, 2));
  } catch (error) {
    return errorResponse(`Failed to change auto-merge: ${toError(error)}`);
  }
}

// ============================================================
// failed_checks (PRQ-8)
// ============================================================

/** A whole number from 1 on, or left out; the sentence that is wrong with it otherwise. */
const lineProblem = (name: string, value: unknown): string | null =>
  value === undefined || value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 1) ? null : `${name} must be a whole number from 1 on.`;

export async function handleFailedChecks(ctx: SessionToolContext, args: FailedChecksToolInput): Promise<ToolResult> {
  // A thread's own requests; any other session's are those of its carousel
  const failedChecks = ctx.threadReport?.failedChecks ?? ctx.prWatch?.failedChecks;
  if (!failedChecks) return errorResponse(PR_UNAVAILABLE);
  const problem = lineProblem('pr', args.pr) ?? lineProblem('from_line', args.from_line) ?? lineProblem('to_line', args.to_line);
  if (problem) return errorResponse(problem);
  if (args.job !== undefined && args.job !== null && (typeof args.job !== 'string' || !args.job.trim())) return errorResponse('job must be the id of a job, as the list of failed_checks gives it.');
  if ((args.from_line ?? args.to_line ?? null) !== null && !args.job) return errorResponse('from_line and to_line are lines of a job\'s log: name the job too.');
  try {
    return successResponse((await failedChecks(args)).message);
  } catch (error) {
    return errorResponse(toError(error));
  }
}

// ============================================================
// review_comments and answer_review (#2305)
// ============================================================

const ANSWERS_MAX = 30;
const ANSWER_CHARS = 6_000;

/** A thread's own requests; any other session's are those of its carousel. */
const reviewsOf = (ctx: SessionToolContext): ReviewToolCallbacks | undefined => ctx.threadReport?.reviews ?? ctx.prWatch?.reviews;

export async function handleReviewComments(ctx: SessionToolContext, args: ReviewCommentsToolInput): Promise<ToolResult> {
  const reviews = reviewsOf(ctx);
  if (!reviews) return errorResponse(PR_UNAVAILABLE);
  const problem = lineProblem('pr', args.pr);
  if (problem) return errorResponse(problem);
  try {
    return successResponse((await reviews.comments(args)).message);
  } catch (error) {
    return errorResponse(toError(error));
  }
}

/** What is wrong with the answers, before anything is written. */
function answersProblem(answers: unknown): string | null {
  if (!Array.isArray(answers) || answers.length === 0) return 'answers is required: a list of { comment, text }, one for each comment that you answer.';
  if (answers.length > ANSWERS_MAX) return `At most ${ANSWERS_MAX} answers in one call; you gave ${answers.length}. Nothing was written.`;
  for (const [i, one] of answers.entries()) {
    const { comment, text } = (one ?? {}) as { comment?: unknown; text?: unknown };
    if (typeof text !== 'string' || !text.trim()) return `Answer ${i + 1} has no text. Nothing was written.`;
    if (text.length > ANSWER_CHARS) return `Answer ${i + 1} has ${text.length} characters, and at most ${ANSWER_CHARS} are possible. Nothing was written: say it shorter.`;
    if (comment !== undefined && comment !== null && !String(comment).trim()) return `The comment of answer ${i + 1} must be the id that the message about it or review_comments gives. Nothing was written.`;
  }
  return null;
}

/** The id alone: models write "comment 8", "note_8", "(#8)" or the comment's address, and mean 8. */
function commentId(comment: string): string {
  const given = comment.trim();
  return /^\(?(?:https?:\/\/\S*(?:#note_|#comment-|[?&](?:commentId|discussionId)=)|(?:comment|note|thread|discussion)?[\s_:#-]{0,3})(\d+(?:\.\d+)?)\)?$/i.exec(given)?.[1] ?? given;
}

export async function handleAnswerReview(ctx: SessionToolContext, args: AnswerReviewToolInput): Promise<ToolResult> {
  const reviews = reviewsOf(ctx);
  if (!reviews) return errorResponse(PR_UNAVAILABLE);
  const problem = lineProblem('pr', args.pr) ?? answersProblem(args.answers);
  if (problem) return errorResponse(problem);
  try {
    const { message, isError } = await reviews.answer({
      ...(args.pr ? { pr: args.pr } : {}),
      answers: args.answers.map(({ comment, text }) => ({ text: text.trim(), ...(comment ? { comment: commentId(String(comment)) } : {}) })),
    });
    return isError ? errorResponse(message) : successResponse(message);
  } catch (error) {
    return errorResponse(toError(error));
  }
}
