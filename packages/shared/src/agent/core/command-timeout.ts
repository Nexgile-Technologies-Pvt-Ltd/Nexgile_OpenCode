/**
 * Terminal command timeout (KR-44): how long one agent shell command may run.
 *
 * The limit is an app setting (config.json `terminalCommandTimeoutSeconds`, Settings → AI →
 * Terminal commands). Both backends read it on every tool call (so a change applies to running
 * sessions) and pass it to `runPreToolUseChecks`, which writes it into the Bash call's own
 * `timeout` argument when the agent asked for none or for more. Each backend's shell tool then
 * enforces it itself:
 * - Claude `Bash`: `timeout` in milliseconds. On timeout the CLI kills the command, or, for a
 *   command it is allowed to auto-background, moves it to the background instead; Claude's
 *   PostToolUse hook stops that background task, so the command is stopped either way. (A shorter
 *   timeout the agent chose itself, then auto-backgrounded, counts as a background command.)
 * - Pi `bash`: `timeout` in seconds. On timeout Pi kills the process tree and fails the call with
 *   "Command timed out after N seconds"; the Pi subprocess appends `commandTimeoutNote`.
 *
 * Not limited: commands the agent starts with `run_in_background` (Claude). They are meant to
 * outlive a turn (dev servers, watchers, long builds) and the CLI already bounds them (30 min
 * default, 2 h max). Claude's Monitor tool is a separate tool with its own timeout and is left
 * alone too.
 *
 * Pure module (no config or node imports): the Pi subprocess and the renderer import it.
 */

/** Limit used while the setting is unset. Matches the Claude CLI's own Bash default (2 min). */
export const DEFAULT_COMMAND_TIMEOUT_SECONDS = 120;

/** Largest limit: the Claude CLI's maximum for a foreground Bash command (600000 ms). */
export const MAX_COMMAND_TIMEOUT_SECONDS = 600;

/** How a backend's shell tool reads `timeout`: Claude `Bash` in ms, Pi `bash` in seconds. */
export type CommandTimeoutUnit = 'ms' | 'seconds';

/** Passed to `runPreToolUseChecks`; undefined when the limit is off. */
export interface CommandTimeoutContext {
  /** The limit, 1–MAX_COMMAND_TIMEOUT_SECONDS seconds. */
  limitSeconds: number;
  unit: CommandTimeoutUnit;
}

/** The context for a backend, from the setting's value (`null` = off). */
export function commandTimeoutContext(limitSeconds: number | null, unit: CommandTimeoutUnit): CommandTimeoutContext | undefined {
  return limitSeconds === null ? undefined : { limitSeconds, unit };
}

/** True for a whole number of seconds the setting accepts (0 means off and is not a limit). */
export function isValidCommandTimeoutSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_COMMAND_TIMEOUT_SECONDS;
}

/**
 * The limit a stored setting stands for: seconds, `null` when switched off (stored as 0), and the
 * default when unset or not a value the setting accepts.
 */
export function resolveCommandTimeoutSeconds(stored: unknown): number | null {
  if (stored === 0) return null;
  return isValidCommandTimeoutSeconds(stored) ? stored : DEFAULT_COMMAND_TIMEOUT_SECONDS;
}

export interface CommandTimeoutResult {
  modified: boolean;
  input: Record<string, unknown>;
}

/**
 * Cap a Bash call's `timeout` at the limit: set it when the agent asked for none (or for something
 * that is not a positive number) or for more than the limit; keep a shorter one. Background
 * commands are left alone (see the module comment).
 */
export function applyCommandTimeout(
  toolName: string,
  input: Record<string, unknown>,
  ctx: CommandTimeoutContext | undefined,
  onDebug?: (message: string) => void,
): CommandTimeoutResult {
  if (toolName !== 'Bash' || !ctx || !isValidCommandTimeoutSeconds(ctx.limitSeconds)) return { modified: false, input };
  if (input.run_in_background === true) return { modified: false, input };

  const limit = ctx.unit === 'ms' ? ctx.limitSeconds * 1000 : ctx.limitSeconds;
  const requested = input.timeout;
  if (typeof requested === 'number' && Number.isFinite(requested) && requested > 0 && requested <= limit) {
    return { modified: false, input };
  }
  onDebug?.(`Command timeout: Bash timeout ${requested === undefined ? '(none)' : String(requested)} → ${limit} ${ctx.unit}`);
  return { modified: true, input: { ...input, timeout: limit } };
}

/** "3 seconds", "1 minute", "2 minutes", "90 seconds". */
export function formatCommandTimeout(seconds: number): string {
  if (seconds >= 60 && seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

/** The shell tool's own timeout message, on both backends ("Command timed out after …"). */
const TIMED_OUT_PATTERN = /Command timed out after/i;

/** True when a shell tool's output or error says the command hit its timeout. */
export function isCommandTimeoutMessage(text: string): boolean {
  return TIMED_OUT_PATTERN.test(text);
}

/**
 * What the agent is told when a command is stopped at the limit. It says the command is no longer
 * running (Claude's own message on an auto-background says it is) and how to get more time.
 */
export function commandTimeoutNote(
  seconds: number,
  options: { stoppedBackgroundTaskId?: string; canRunInBackground?: boolean } = {},
): string {
  const stopped = options.stoppedBackgroundTaskId
    ? ` Nexgile Code stopped it (background task ${options.stoppedBackgroundTaskId}); it is no longer running and no completion notice will follow, so do not wait for it.`
    : ' It was stopped and is no longer running.';
  const more = options.canRunInBackground
    ? ' If the command legitimately needs longer, start it with run_in_background and check on it, or ask the user to raise the timeout.'
    : ' If the command legitimately needs longer, such as a first build, start it with the dev_server tool and read its output until it ends, or ask the user to raise the timeout.';
  return `The command timed out: it ran past the terminal command timeout of ${formatCommandTimeout(seconds)} set in Nexgile Code (Settings > AI > Terminal commands).${stopped}${more}`;
}

/**
 * Pi: the timeout (seconds) the app set or lowered on a bash call, from the input the agent sent
 * and the one that runs; undefined when the agent's own timeout was kept (or it is not bash).
 */
export function appliedCommandTimeout(
  toolName: string,
  requested: Record<string, unknown>,
  running: Record<string, unknown>,
): number | undefined {
  if (toolName !== 'Bash' || typeof running.timeout !== 'number') return undefined;
  return running.timeout !== requested.timeout ? running.timeout : undefined;
}

/** Pi: append the note to the bash tool's "Command timed out" error, when the app's limit caused it. */
export function addCommandTimeoutNote(error: unknown, appliedSeconds: number | undefined): unknown {
  if (appliedSeconds !== undefined && error instanceof Error && isCommandTimeoutMessage(error.message)) {
    error.message = `${error.message}\n\n${commandTimeoutNote(appliedSeconds)}`;
  }
  return error;
}
