/**
 * The `/goal` judge at each completion (MSH-09), shared by both backends through BaseAgent.chat.
 *
 * `GoalTurnRecorder` keeps the evidence of the turn (the agent's top-level reply and tool calls);
 * `runGoalCheck` asks the judge (a separate, tool-less model call) whether the condition holds
 * and turns the answer into what the chat loop does next.
 */

import type { AgentEvent } from '@nexgile/core/types';
import type { LLMQueryRequest, LLMQueryResult } from './llm-tool.ts';
import {
  GOAL_JUDGE_SYSTEM_PROMPT,
  MAX_GOAL_CONTINUATIONS,
  buildGoalFollowUp,
  buildGoalJudgePrompt,
  parseGoalVerdict,
  type GoalTurnEvidence,
  type GoalVerdict,
} from '../slash-commands/goal.ts';

/** What the session (server-core) gives the agent: the goal and where verdicts go. */
export interface SessionGoalHandler {
  /** The condition of the session's active goal, or null when there is none (or it was met). */
  getActiveCondition(): string | null;
  /** The judge answered (null verdict: it could not be asked or its answer was unreadable). */
  recordVerdict(verdict: GoalVerdict | null, info: { error?: string; exhausted?: boolean }): void;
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
  /** No goal, or the check could not run: the turn ends normally */
  | { kind: 'none' }
  | { kind: 'met'; reason: string }
  /** Not met: the agent keeps working with `followUp` */
  | { kind: 'continue'; reason: string; attempt: number; followUp: string }
  /** Not met and no follow-ups left for this request */
  | { kind: 'exhausted'; reason: string }
  | { kind: 'error'; error: string };

/**
 * Ask the judge about the turn. `continuations` is how many goal follow-ups this request has had.
 * Never throws.
 */
export async function runGoalCheck(input: {
  handler: SessionGoalHandler | null;
  evidence: GoalTurnEvidence;
  continuations: number;
  query: (request: LLMQueryRequest) => Promise<LLMQueryResult>;
}): Promise<GoalCheckOutcome> {
  const condition = input.handler?.getActiveCondition();
  if (!input.handler || !condition) return { kind: 'none' };
  let verdict: GoalVerdict | null = null;
  try {
    const result = await input.query({
      prompt: buildGoalJudgePrompt(condition, input.evidence),
      systemPrompt: GOAL_JUDGE_SYSTEM_PROMPT,
    });
    verdict = parseGoalVerdict(result.text);
    if (!verdict) {
      input.handler.recordVerdict(null, { error: 'The goal check gave no readable answer' });
      return { kind: 'error', error: 'The goal check gave no readable answer' };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    input.handler.recordVerdict(null, { error: message });
    return { kind: 'error', error: message };
  }
  if (verdict.met) {
    input.handler.recordVerdict(verdict, {});
    return { kind: 'met', reason: verdict.reason };
  }
  if (input.continuations >= MAX_GOAL_CONTINUATIONS) {
    input.handler.recordVerdict(verdict, { exhausted: true });
    return { kind: 'exhausted', reason: verdict.reason };
  }
  input.handler.recordVerdict(verdict, {});
  const attempt = input.continuations + 1;
  return { kind: 'continue', reason: verdict.reason, attempt, followUp: buildGoalFollowUp(condition, verdict.reason, attempt) };
}
