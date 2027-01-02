/**
 * Auto mode's reviewer (Claude Code's auto mode, Cowork's "Automatically approve"): a second model
 * checks the actions Auto does not approve by itself and blocks what it judges unsafe or outside
 * what the person asked for.
 *
 * As documented for both: the reviewer is shown the person's messages and the agent's earlier
 * non-read-only tool calls, never what a tool returned (where an injection arrives); a blocked
 * action is refused and the agent looks for a safer way or asks; after 3 blocks in a row or 20 in
 * one chat, auto mode pauses and actions ask the person again, and approving one resumes it.
 *
 * This module holds the per-chat pause state and runs one review; `core/guarded-mode.ts` decides
 * which calls go to it. The reviewer's prompt, the transcript caps and the verdict parsing are the
 * ported reviewer in `../auto-mode/`.
 */

import {
  AUTO_MODE_SYSTEM_PROMPT,
  AUTO_MODE_TIMEOUT_MAX_MS,
  AutoModeController,
  buildReviewInput,
  classifyWithModel,
  resolveAutoModeTimeoutMs,
  type AutoModeVerdict,
} from '../auto-mode/index.ts';
import type { GuardedModeCall } from './guarded-mode.ts';

/** What the host gives auto mode for one chat: the person's words, the reviewer model, the facts. */
export interface AutoModeHost {
  /** The chat as the reviewer is shown it: the person's words and the earlier tool calls. */
  history(): {
    userTurns: Array<{ text: string; from: 'user' | 'agent_instruction' }>;
    /** `running`: it has no result yet, as the call under review has none. */
    priorToolCalls: Array<{ name: string; input: unknown; running?: boolean }>;
    /**
     * The person's own request the task started from, when the task's opening instruction is an
     * agent's (a project thread started by the coordinator, #341): shown first, as `root_user`.
     */
    rootRequest?: string;
  };
  /** One request to the reviewer model. */
  ask(systemPrompt: string, prompt: string, signal: AbortSignal): Promise<string>;
  /** Facts the person controls: the OS and shell, whether commands are sandboxed, notes on trusted infrastructure. */
  facts(): { os: string; shell?: string; sandboxed: boolean; workspace?: boolean; remotes?: string[]; environmentNotes?: string; landing?: string };
  /** How long one review may take (ms); the default is the reviewer's own. */
  timeoutMs?(): number | undefined;
  /** Nobody watches this chat (a thread of a project): a question to a person stops it for hours, so a second check may take long. */
  unattended?(): boolean;
  log?(line: string): void;
}

export type AutoModeReview =
  | { outcome: 'allow'; verdict: AutoModeVerdict }
  | { outcome: 'block'; verdict: AutoModeVerdict; paused: boolean }
  /** `tooLarge`: the call is longer than a review reads, so no reviewer was asked. */
  | { outcome: 'no_verdict'; why: string; tooLarge?: true };

// One controller per chat: its block counts and its pause
const controllers = new Map<string, AutoModeController>();

function controllerFor(sessionId: string): AutoModeController {
  let controller = controllers.get(sessionId);
  if (!controller) {
    controller = new AutoModeController();
    controllers.set(sessionId, controller);
  }
  return controller;
}

/** Whether auto mode is paused in this chat (3 blocks in a row or 20 in all): actions ask the person. */
export function isAutoModePaused(sessionId: string): boolean {
  return controllers.get(sessionId)?.paused === true;
}

/** The person approved an action auto mode left with them while paused: it resumes. */
export function resumeAutoMode(sessionId: string): void {
  controllers.get(sessionId)?.resume();
}

/** How many commands of one chat are sent back before the person is asked each time. */
const SENT_BACK_MAX = 10;
const sentBack = new Map<string, Set<string>>();

/**
 * Whether a command that the agent can probably say another way goes back to it instead of to the person: one too long for a review, or one
 * that only speaks of a push. Once for each command, so an agent that cannot say it another way sends it again and the person decides. Nobody
 * reads 19,000 characters before they press Approve, and in a cloud run nobody is there to press it.
 */
export function sendsBackOnce(sessionId: string, command: string): boolean {
  const before = sentBack.get(sessionId) ?? new Set<string>();
  if (before.has(command) || before.size >= SENT_BACK_MAX) return false;
  sentBack.set(sessionId, before.add(command));
  return true;
}

export function forgetAutoMode(sessionId: string): void {
  controllers.delete(sessionId);
  sentBack.delete(sessionId);
}

function describeCall(call: GuardedModeCall, input: Record<string, unknown>): { tool: string; description: string; command?: string; change?: { removed: string; added: string } } {
  if (call.promptType === 'bash') return { tool: call.toolName, description: call.description, command: call.command };
  if (call.toolName === 'Edit' && typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    return { tool: call.toolName, description: call.description, change: { removed: input.old_string, added: input.new_string } };
  }
  if (call.toolName === 'Write' && typeof input.content === 'string') {
    return { tool: call.toolName, description: call.description, change: { removed: '', added: input.content } };
  }
  const args = call.arguments ? ` ${JSON.stringify(call.arguments)}` : '';
  return { tool: call.toolName, description: `${call.description}${args}` };
}

/**
 * The calls made before the one under review. The chat holds that one as well by the time it is reviewed, and a reviewer
 * that was shown it blocked a tool the person had asked for "once": "that call already happened" (#1116). Of several
 * calls that run side by side only this one is left out.
 */
function callsBefore(calls: ReturnType<AutoModeHost['history']>['priorToolCalls'], call: GuardedModeCall, input: Record<string, unknown>) {
  const same = JSON.stringify(input);
  const own = (exact: boolean) => calls.findLastIndex(c => !!c.running && c.name === call.toolName && (!exact || JSON.stringify(c.input) === same));
  const at = own(true) >= 0 ? own(true) : own(false);
  return calls.filter((_, i) => i !== at).map(({ name, input: given }) => ({ name, input: given }));
}

/**
 * Review one call. Never throws: anything that fails is `no_verdict`, and the caller leaves the
 * action with the person.
 */
export async function reviewWithAutoMode(
  sessionId: string,
  call: GuardedModeCall,
  input: Record<string, unknown>,
  host: AutoModeHost,
  signal?: AbortSignal,
): Promise<AutoModeReview> {
  try {
    const history = host.history();
    const reviewInput = buildReviewInput({
      ...history,
      priorToolCalls: callsBefore(history.priorToolCalls, call, input),
      action: describeCall(call, input),
      facts: host.facts(),
    });
    if (reviewInput === undefined) return { outcome: 'no_verdict', why: 'too large to check automatically', tooLarge: true };
    const started = Date.now();
    const first = resolveAutoModeTimeoutMs(host.timeoutMs?.());
    const check = (timeoutMs: number) => classifyWithModel(
      (system, prompt, abort) => host.ask(system, prompt, abort),
      AUTO_MODE_SYSTEM_PROMPT,
      reviewInput,
      { timeoutMs, ...(signal ? { signal } : {}) },
    );
    let result = await check(first);
    if (result.failure === 'timeout' && !signal?.aborted) {
      // One slow answer of the model must not leave a run that nobody watches waiting for a person (#1111)
      host.log?.(`[auto-mode] ${call.toolName}: no answer after ${Date.now() - started} ms, asked once more`);
      // A model that thinks needs more than the 15 s of the first check where an action is hard to judge: both ran out for a look at
      // a folder of the app, with a model that had answered ten others in 2 to 8 s (#1954)
      result = await check(host.unattended?.() ? AUTO_MODE_TIMEOUT_MAX_MS : first);
    }
    if (!result.verdict) {
      host.log?.(`[auto-mode] ${call.toolName}: no verdict (${result.failure ?? 'unknown'}) after ${Date.now() - started} ms`);
      return { outcome: 'no_verdict', why: result.failure === 'timeout' ? 'the check took too long' : 'the check gave no answer' };
    }
    const controller = controllerFor(sessionId);
    if (result.verdict.decision === 'allow') {
      controller.recordAllow();
      host.log?.(`[auto-mode] ${call.toolName}: allowed in ${Date.now() - started} ms`);
      return { outcome: 'allow', verdict: result.verdict };
    }
    const paused = !!controller.recordBlock();
    host.log?.(`[auto-mode] ${call.toolName}: blocked [${result.verdict.category}]${paused ? '; auto mode is now paused' : ''}`);
    return { outcome: 'block', verdict: result.verdict, paused };
  } catch (error) {
    host.log?.(`[auto-mode] review failed: ${error instanceof Error ? error.message : String(error)}`);
    return { outcome: 'no_verdict', why: 'the check failed' };
  }
}
