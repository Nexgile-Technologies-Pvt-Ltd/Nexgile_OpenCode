/**
 * The `/goal` judge at each completion (MSH-09), shared by both backends through BaseAgent.chat,
 * modelled on Claude Code's `/goal` evaluator.
 *
 * `GoalTurnRecorder` keeps the evidence of the turn (the agent's top-level reply and tool calls);
 * `runGoalCheck` asks the judge (a separate, tool-less model call) whether the condition holds,
 * with the turn and the conversation so far, and turns the answer into what the chat loop does next.
 */

import type { AgentEvent } from '@nexgile/core/types';
import type { LLMQueryRequest, LLMQueryResult } from './llm-tool.ts';
import {
  GOAL_JUDGE_SYSTEM_PROMPT,
  GOAL_JUDGE_TRANSIENT_RETRIES,
  GOAL_STALL_LIMIT,
  MAX_GOAL_CONTINUATIONS,
  buildGoalFollowUp,
  buildGoalJudgePrompt,
  parseGoalVerdict,
  type GoalTurnEvidence,
  type GoalVerdict,
} from '../slash-commands/goal.ts';

/** How a goal check ended the loop without a met/impossible verdict. */
export type GoalStopReason = 'stalled' | 'exhausted';

/** What the session (server-core) gives the agent: the goal and where verdicts go. */
export interface SessionGoalHandler {
  /** The condition of the session's active goal, or null when there is none (or it is paused or over). */
  getActiveCondition(): string | null;
  /** `/goal <condition>` in a message: set the goal, replacing one already set. */
  setGoal?(condition: string): void;
  /** The user wrote again: a paused goal is checked again. Returns true when one was resumed. */
  resumeIfPaused?(): boolean;
  /** The conversation so far as plain text for the judge, or null. */
  conversation?(): string | null;
  /**
   * The judge answered (null verdict: it could not be asked, or its answer was unreadable).
   * `stop`: a "not met" that ends the loop with the goal still set (paused).
   * `judge`: with a null verdict, whether the goal is paused (worth retrying later) or cleared.
   */
  recordVerdict(verdict: GoalVerdict | null, info: { error?: string; stop?: GoalStopReason; judge?: 'paused' | 'cleared' }): void;
  /** The agent's own turn failed: clear the goal (an error only the user can fix) or pause it. */
  turnFailed?(action: 'cleared' | 'paused', error: string): void;
}

/** Collects one turn's evidence from the agent's events (sub-agent events are left out). */
export class GoalTurnRecorder {
  private reply = '';
  private tools = new Map<string, GoalTurnEvidence['tools'][number]>();

  observe(event: AgentEvent): void {
    if (event.type === 'text_complete' && !event.parentToolUseId) {
      if (!event.isIntermediate) this.reply = event.text;
      else this.reply = this.reply ? `${this.reply}\n${event.text}` : event.text;
    } else if (event.type === 'tool_start' && !event.parentToolUseId) {
      let input = '';
      try { input = JSON.stringify(event.input); } catch { input = ''; }
      this.tools.set(event.toolUseId, { name: event.toolName, input });
    } else if (event.type === 'tool_result' && !event.parentToolUseId) {
      const tool = this.tools.get(event.toolUseId) ?? { name: event.toolName ?? 'tool' };
      this.tools.set(event.toolUseId, { ...tool, result: event.result, isError: event.isError });
    }
  }

  evidence(): GoalTurnEvidence {
    return { reply: this.reply, tools: [...this.tools.values()] };
  }

  reset(): void {
    this.reply = '';
    this.tools.clear();
  }
}

export type GoalCheckOutcome =
  /** No goal (or a paused one): the turn ends normally */
  | { kind: 'none' }
  | { kind: 'met'; reason: string }
  /** The judge ruled the condition can never be satisfied: recorded as failed */
  | { kind: 'impossible'; reason: string }
  /** Not met: the agent keeps working with `followUp`; `idleRounds` is the no-tool streak so far */
  | { kind: 'continue'; reason: string; attempt: number; followUp: string; idleRounds: number }
  /** Not met, and the loop stops with the goal still set (paused until the user's next message) */
  | { kind: 'stopped'; stop: GoalStopReason; reason: string; rounds: number }
  /** The judge could not answer: the goal is paused (worth retrying) or cleared */
  | { kind: 'judge_error'; error: string; action: 'paused' | 'cleared' };

/** Network trouble, rate limits and overloaded servers are worth waiting out; anything else is not. */
export function isTransientGoalJudgeError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return status === 408 || status === 409 || status === 429 || status >= 500;
  const message = error instanceof Error ? error.message : String(error);
  return /timed? ?out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|network|rate.?limit|overloaded|\b(408|409|429|5\d\d)\b/i.test(message);
}

/**
 * Ask the judge about the turn. `continuations` is how many goal follow-ups this message has had;
 * `idleRounds` how many rounds in a row before this one ended "not met" without a tool call.
 * Never throws: a judge that cannot answer must never be what traps the agent in a loop.
 */
export async function runGoalCheck(input: {
  handler: SessionGoalHandler | null;
  evidence: GoalTurnEvidence;
  continuations: number;
  idleRounds?: number;
  query: (request: LLMQueryRequest) => Promise<LLMQueryResult>;
  sleep?: (ms: number) => Promise<void>;
}): Promise<GoalCheckOutcome> {
  const condition = input.handler?.getActiveCondition();
  if (!input.handler || !condition) return { kind: 'none' };
  const handler = input.handler;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let conversation: string | null = null;
  try { conversation = handler.conversation?.() ?? null; } catch { conversation = null; }
  const request: LLMQueryRequest = {
    prompt: buildGoalJudgePrompt(condition, input.evidence, conversation),
    systemPrompt: GOAL_JUDGE_SYSTEM_PROMPT,
  };

  let verdict: GoalVerdict | null = null;
  let transientFailures = 0;
  let unreadable = 0;
  for (;;) {
    try {
      const result = await input.query(request);
      verdict = parseGoalVerdict(result.text);
      if (verdict) break;
      // One more ask: a small model sometimes wraps the answer in prose
      if (unreadable++ === 0) continue;
      const error = 'The goal check gave no readable answer';
      handler.recordVerdict(null, { error, judge: 'paused' });
      return { kind: 'judge_error', error, action: 'paused' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const transient = isTransientGoalJudgeError(error);
      if (transient && transientFailures < GOAL_JUDGE_TRANSIENT_RETRIES) {
        await sleep(1_000 * 2 ** transientFailures);
        transientFailures++;
        continue;
      }
      // Retries ran out on a network-type failure: keep the goal, stop the loop. Anything else
      // fails the same way every time, so the goal is cleared and set again once that is fixed.
      const action = transient ? 'paused' : 'cleared';
      handler.recordVerdict(null, { error: message, judge: action });
      return { kind: 'judge_error', error: message, action };
    }
  }

  if (verdict.verdict === 'met') {
    handler.recordVerdict(verdict, {});
    return { kind: 'met', reason: verdict.reason };
  }
  if (verdict.verdict === 'impossible') {
    handler.recordVerdict(verdict, {});
    return { kind: 'impossible', reason: verdict.reason };
  }
  // Not met. The loop stops, the goal still set, when the agent keeps finishing without using a
  // tool (no progress), or at the runaway backstop.
  const idleRounds = input.evidence.tools.length === 0 ? (input.idleRounds ?? 0) + 1 : 0;
  if (idleRounds >= GOAL_STALL_LIMIT) {
    handler.recordVerdict(verdict, { stop: 'stalled' });
    return { kind: 'stopped', stop: 'stalled', reason: verdict.reason, rounds: idleRounds };
  }
  if (input.continuations >= MAX_GOAL_CONTINUATIONS) {
    handler.recordVerdict(verdict, { stop: 'exhausted' });
    return { kind: 'stopped', stop: 'exhausted', reason: verdict.reason, rounds: input.continuations };
  }
  handler.recordVerdict(verdict, {});
  const attempt = input.continuations + 1;
  return { kind: 'continue', reason: verdict.reason, attempt, followUp: buildGoalFollowUp(condition, verdict.reason, attempt), idleRounds };
}

/** Errors only the user can fix (sign-in, credits, an unknown model, a request too large): they clear a goal. */
export function isUnrecoverableTurnError(kind: string): boolean {
  return kind === 'authentication_failed' || kind === 'billing_error' || kind === 'model_not_found' || kind === 'invalid_request';
}
