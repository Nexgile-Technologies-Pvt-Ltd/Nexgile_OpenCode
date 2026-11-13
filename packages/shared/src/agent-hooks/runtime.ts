/**
 * Agent-event hooks (E7-2): hooks whose trigger is an agent event run their
 * actions, and some can block the step.
 *
 * | Trigger       | When                                      | Can block | Output goes to                      |
 * |---------------|-------------------------------------------|-----------|-------------------------------------|
 * | promptSubmit  | the user sends a message                  | yes       | the message's context               |
 * | sessionStart  | the first message of a new session        | no        | the message's context               |
 * | preToolUse    | before a tool runs (matcher: tool pattern)| yes       | the tool's result / block reason    |
 * | postToolUse   | after a tool ran (matcher: tool pattern)  | no*       | the agent, right after the tool     |
 * | agentStop     | the agent finished its turn               | no*       | a follow-up turn                    |
 * | preCompact    | before the conversation is compacted      | no        | the context after compaction        |
 * | postCompact   | after the conversation was compacted      | no        | the context after compaction        |
 *
 * Actions: `shell` runs a command (its output is added to the agent's context;
 * a non-zero exit blocks the step where the trigger can block, and is reported
 * to the agent as feedback otherwise; *postToolUse/agentStop feedback asks the
 * agent to fix the problem); `agent` adds the hook's prompt to the context (or
 * starts a follow-up turn with it, for agentStop).
 *
 * Hooks come from the hook files (`.nexgile/hooks`, `<config>/hooks`; see
 * ../hooks) and from the selected custom agent (sources.ts). Matchers follow the
 * hook-file rules (../hooks/matcher.ts): tool categories, `@mcp`, `@mcp.<server>`
 * or a tool-name regex.
 *
 * Agent Stop hooks with `confirm` (E7-5, KR-90) do not run when the turn ends:
 * the outcome lists them in `confirms`, the chat asks the user, and the hook
 * runs later with the chosen option (`event.confirmChoice`).
 *
 * This module decides what runs and what the outcome is; running a shell
 * command is injected (`HookShellRunner`) so backends and tests share it.
 */

import { matchesHookMatcher } from '../hooks/matcher.ts';
import { matchesHookToolEntry } from '../hooks/engine.ts';
import { canHookTriggerConfirm, resolveHookConfirm, type HookConfirm, type HookConfirmOption, type HookFileScope } from '../hooks/types.ts';

export type AgentHookTrigger =
  | 'promptSubmit'
  | 'sessionStart'
  | 'preToolUse'
  | 'postToolUse'
  | 'agentStop'
  | 'preCompact'
  | 'postCompact';

export const AGENT_HOOK_TRIGGERS: readonly AgentHookTrigger[] = [
  'promptSubmit', 'sessionStart', 'preToolUse', 'postToolUse', 'agentStop', 'preCompact', 'postCompact',
];

/** Triggers whose shell hooks block the step on a non-zero exit. */
export const BLOCKING_TRIGGERS: ReadonlySet<AgentHookTrigger> = new Set(['promptSubmit', 'preToolUse']);

export type AgentHookAction =
  | { type: 'shell'; command: string; cwd?: string }
  | { type: 'agent'; prompt: string };

/** The fields of a hook this runtime needs (a subset of the hook file format). */
export interface RunnableAgentHook {
  id: string;
  name: string;
  trigger: string;
  /** Tool matcher(s) for pre/postToolUse: `read`, `write`, `shell`, `web`, `spec`, `*`, `@mcp`, `@mcp.<server>` or a regex. */
  matcher?: string | string[];
  action: AgentHookAction;
  /** Seconds (default 60). */
  timeout?: number;
  enabled?: boolean;
  /** Where the hook came from (project, global, or an agent's id), for messages. */
  origin?: string;
  /** The hook file it was loaded from (runs of hook files go to the run history). */
  file?: { scope: HookFileScope; id: string };
  /** Ask the user first (Agent Stop hooks only). */
  confirm?: HookConfirm;
  /** A hooks.json hook's `matcher.tools` (MSH-20): matched the hooks.json way instead of `matcher`. */
  toolEntries?: string[];
  /** The hooks.json entry (MSH-20): its command runs as hooks.json says, with its own `env`. */
  entry?: import('../hooks/hooks-file.ts').HooksJsonHook;
}

export interface AgentHookEvent {
  trigger: AgentHookTrigger;
  sessionId: string;
  projectRoot: string;
  prompt?: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  toolOutput?: string;
  toolIsError?: boolean;
  /** The option the user picked for a hook that asks first (runs it instead of asking again). */
  confirmChoice?: HookConfirmOption;
}

export interface HookShellResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

/** Runs a shell hook for an event (sources.ts: through the hook files' runner, `runShellHookAction`). */
export type HookShellRunner = (
  hook: RunnableAgentHook & { action: { type: 'shell'; command: string; cwd?: string } },
  event: AgentHookEvent,
  signal?: AbortSignal,
) => Promise<HookShellResult>;

export interface AgentHookRun {
  hook: RunnableAgentHook;
  ok: boolean;
  output: string;
  exitCode?: number | null;
  timedOut?: boolean;
  durationMs: number;
}

export interface AgentHookOutcome {
  /** A blocking trigger's hook failed: stop the prompt / tool call. */
  blocked: boolean;
  /** Why (the failing hook's output), for the user and the agent. */
  blockReason?: string;
  /** Text to add to the agent's context (hook outputs and agent-action prompts). */
  context: string | null;
  /** For agentStop / postToolUse: the agent should act on this (failed check, or an agent action). */
  followUp: string | null;
  runs: AgentHookRun[];
  /** Agent Stop hooks that ask first: not run, waiting for the user's choice. */
  confirms: AgentHookConfirmRequest[];
}

/** An Agent Stop hook waiting for the user to pick an option. */
export interface AgentHookConfirmRequest {
  hook: RunnableAgentHook;
  message: string;
  options: HookConfirmOption[];
}

/** The question an Agent Stop hook asks before it runs, or null when it runs straight away. */
export function agentHookConfirmRequest(hook: RunnableAgentHook, trigger: AgentHookTrigger): AgentHookConfirmRequest | null {
  if (!canHookTriggerConfirm(trigger)) return null;
  const resolved = resolveHookConfirm(hook.confirm, hook.name);
  return resolved ? { hook, ...resolved } : null;
}

/**
 * An agent prompt with the user's choice filled in: `{{confirm.value}}` and
 * `{{confirm.label}}` are replaced; a prompt with neither gets a line naming it.
 */
export function applyConfirmChoiceToPrompt(prompt: string, choice: HookConfirmOption | undefined): string {
  if (!choice) return prompt;
  if (/\{\{\s*confirm\.(value|label)\s*\}\}/.test(prompt)) {
    return prompt.replace(/\{\{\s*confirm\.(value|label)\s*\}\}/g, (_match, key: string) => (key === 'label' ? choice.label : choice.value));
  }
  return `${prompt}\n\nThe user chose: ${choice.label} (${choice.value})`;
}

const MAX_OUTPUT = 10_000;
const DEFAULT_TIMEOUT_SECONDS = 60;

/** True when a hook applies to an event (enabled, same trigger, matcher matches the tool). */
export function hookMatchesEvent(hook: RunnableAgentHook, event: AgentHookEvent): boolean {
  if (hook.enabled === false) return false;
  if (hook.trigger !== event.trigger) return false;
  if (event.trigger === 'preToolUse' || event.trigger === 'postToolUse') {
    if (hook.toolEntries?.length) return !!event.toolName && hook.toolEntries.some(entry => matchesHookToolEntry(entry, event.toolName!));
    return matchesHookMatcher({ trigger: event.trigger, matcher: hook.matcher }, { toolName: event.toolName });
  }
  return true;
}

function cap(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_OUTPUT ? `${trimmed.slice(0, MAX_OUTPUT)}\n… (output truncated)` : trimmed;
}

function stringify(value: unknown): string {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return '';
  }
}

/**
 * NEXGILE_* variables an agent-event shell hook gets on top of the hook-file
 * ones (NEXGILE_HOOK_*, NEXGILE_PROJECT_ROOT, NEXGILE_SESSION_ID, NEXGILE_PROMPT,
 * NEXGILE_TOOL_NAME, NEXGILE_TOOL_INPUT): the tool's result for postToolUse.
 */
export function agentHookExtraEnv(event: AgentHookEvent): Record<string, string> {
  const env: Record<string, string> = {};
  if (event.toolOutput !== undefined) env.NEXGILE_TOOL_OUTPUT = event.toolOutput.slice(0, 32_000);
  if (event.toolIsError !== undefined) env.NEXGILE_TOOL_IS_ERROR = event.toolIsError ? '1' : '0';
  if (event.confirmChoice) {
    env.NEXGILE_CONFIRM_VALUE = event.confirmChoice.value;
    env.NEXGILE_CONFIRM_LABEL = event.confirmChoice.label;
  }
  return env;
}

/**
 * The event's own keys for the JSON on a shell hook's stdin, beyond what the
 * runner derives from the prompt and the tool call: the tool's result
 * (postToolUse) and the user's choice for a hook that asked first (`confirm`).
 */
export function agentHookPayloadFields(event: AgentHookEvent): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (event.toolIsError !== undefined || event.toolOutput !== undefined) {
    const output = (event.toolOutput ?? '').slice(0, 4000);
    fields.result = event.toolIsError ? { outcome: 'failed', error: output, output } : { outcome: 'ok' };
  }
  if (event.confirmChoice) fields.confirm = { value: event.confirmChoice.value, label: event.confirmChoice.label };
  return fields;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** `<hook_output>` block for one run. */
export function formatHookOutput(trigger: AgentHookTrigger, run: AgentHookRun): string {
  const attrs = `hook="${escapeAttr(run.hook.name)}" trigger="${trigger}"${run.ok ? '' : ` failed="true"${run.exitCode !== undefined && run.exitCode !== null ? ` exit_code="${run.exitCode}"` : ''}`}`;
  return `<hook_output ${attrs}>\n${run.output.replace(/<\/hook_output>/g, '<\\/hook_output>')}\n</hook_output>`;
}

/**
 * Run every hook matching `event`, in order. Blocking triggers stop at the
 * first failing hook.
 */
export async function runAgentHooks(
  hooks: readonly RunnableAgentHook[],
  event: AgentHookEvent,
  runShell: HookShellRunner,
  signal?: AbortSignal,
): Promise<AgentHookOutcome> {
  const matching = hooks.filter(hook => hookMatchesEvent(hook, event));
  const runs: AgentHookRun[] = [];
  const contextParts: string[] = [];
  const followUps: string[] = [];
  const confirms: AgentHookConfirmRequest[] = [];
  const canBlock = BLOCKING_TRIGGERS.has(event.trigger);

  for (const hook of matching) {
    if (signal?.aborted) break;
    const started = Date.now();

    // Asks first: the user's choice runs it later (unless this is that run)
    if (!event.confirmChoice) {
      const request = agentHookConfirmRequest(hook, event.trigger);
      if (request) {
        confirms.push(request);
        continue;
      }
    }

    if (hook.action.type === 'agent') {
      const prompt = applyConfirmChoiceToPrompt(hook.action.prompt, event.confirmChoice).trim();
      const run: AgentHookRun = { hook, ok: true, output: prompt, durationMs: 0 };
      runs.push(run);
      if (!prompt) continue;
      if (event.trigger === 'agentStop') followUps.push(prompt);
      else contextParts.push(formatHookOutput(event.trigger, run));
      continue;
    }

    let result: HookShellResult;
    try {
      result = await runShell({ ...hook, action: hook.action }, event, signal);
    } catch (error) {
      result = { exitCode: null, stdout: '', stderr: error instanceof Error ? error.message : String(error) };
    }
    const ok = result.exitCode === 0 && !result.timedOut;
    const output = cap(ok
      ? result.stdout
      : [result.stderr, result.stdout].filter(s => s.trim()).join('\n') || (result.timedOut ? `Timed out after ${hook.timeout ?? DEFAULT_TIMEOUT_SECONDS}s` : `Exited with code ${result.exitCode}`));
    const run: AgentHookRun = { hook, ok, output, exitCode: result.exitCode, timedOut: result.timedOut, durationMs: Date.now() - started };
    runs.push(run);

    if (!ok && canBlock) {
      return {
        blocked: true,
        blockReason: `Blocked by hook "${hook.name}"${result.timedOut ? ' (timed out)' : result.exitCode !== null ? ` (exit code ${result.exitCode})` : ''}${output ? `:\n${output}` : ''}`,
        context: contextParts.length ? contextParts.join('\n') : null,
        followUp: null,
        runs,
        confirms,
      };
    }
    if (!ok && (event.trigger === 'agentStop' || event.trigger === 'postToolUse')) {
      followUps.push(`The "${hook.name}" hook failed${result.exitCode !== null ? ` (exit code ${result.exitCode})` : ''}. Fix the problem it reports, then continue:\n${output}`);
      continue;
    }
    if (output) contextParts.push(formatHookOutput(event.trigger, run));
  }

  return {
    blocked: false,
    context: contextParts.length ? contextParts.join('\n') : null,
    followUp: followUps.length ? followUps.join('\n\n') : null,
    runs,
    confirms,
  };
}
