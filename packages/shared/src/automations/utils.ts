/**
 * Shared Utilities for Automations System
 *
 * Common helper functions used by both the legacy functional API (index.ts)
 * and the new Event Bus handlers (command-handler.ts, prompt-handler.ts).
 */

import { join } from 'node:path';
import { getPagePath } from '../pages/storage.ts';
import type { BaseEventPayload } from './event-bus.ts';
import type { AutomationEvent, AutomationMatcher, PromptReferences, AgentEvent, SdkAutomationInput } from './types.ts';
import { matchesCron } from './cron-matcher.ts';
import { isRunAtMinute } from './project-schedules.ts';
import { evaluateConditions } from './conditions.ts';

// ============================================================================
// String Utilities
// ============================================================================

/**
 * Convert camelCase to SNAKE_CASE.
 *
 * @example
 * toSnakeCase('newStatus') // 'new_status'
 * toSnakeCase('toolName')  // 'tool_name'
 */
export function toSnakeCase(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/** A variable in a text: `${NAME}` (first group) or `$NAME` (second). */
export const ENV_VAR_PATTERN = /\$\{([^}]+)\}|\$([A-Z_][A-Z0-9_]*)/gi;

/**
 * Expand environment variables in a string.
 * Supports both $VAR and ${VAR} syntax; unknown variables become ''.
 *
 * One pass: an inserted value is never expanded again, so a session named
 * `$NEXGILE_WH_SLACK_URL` stays that text instead of pulling in a webhook secret,
 * and values containing `$` arrive intact.
 *
 * @example
 * expandEnvVars('Hello $NAME', { NAME: 'World' }) // 'Hello World'
 * expandEnvVars('${GREETING} World', { GREETING: 'Hi' }) // 'Hi World'
 */
export function expandEnvVars(str: string, env: Record<string, string>): string {
  return str.replace(
    ENV_VAR_PATTERN,
    (_, braced: string | undefined, bare: string | undefined) => env[(braced ?? bare)!] ?? '',
  );
}

/**
 * Expand environment variables in every string of a JSON value (object keys
 * included). Never expand serialized JSON: a value with a quote or a newline
 * would break it, or add fields.
 */
export function expandEnvVarsInJson(value: unknown, env: Record<string, string>): unknown {
  if (typeof value === 'string') return expandEnvVars(value, env);
  if (Array.isArray(value)) return value.map(item => expandEnvVarsInJson(item, env));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [expandEnvVars(key, env), expandEnvVarsInJson(item, env)]),
    );
  }
  return value;
}

// ============================================================================
// Prompt Utilities
// ============================================================================

/**
 * Parse @mentions from a prompt (sources and skills both use @name syntax).
 *
 * Syntax:
 * - @name - references a source or skill (e.g., @linear, @github, @commit, @review-pr)
 *
 * References are case-insensitive and support hyphens (e.g., @my-source, @my-skill).
 * The caller should resolve which mentions are sources vs skills based on available configurations.
 */
export function parsePromptReferences(prompt: string): PromptReferences {
  const mentions: string[] = [];

  // Match @name (word characters and hyphens)
  // Avoid matching email addresses by requiring whitespace or start of string before @
  const matches = prompt.matchAll(/(?:^|[\s(])@([a-zA-Z][a-zA-Z0-9-]*)/g);
  for (const match of matches) {
    const captured = match[1];
    if (captured) {
      const mention = captured.toLowerCase();
      if (!mentions.includes(mention)) {
        mentions.push(mention);
      }
    }
  }

  return { mentions };
}

// ============================================================================
// Event Matching Utilities
// ============================================================================

/**
 * Get the match value for regex matching based on event type.
 * Uses the most complete version with data.data?.tool_name fallback for tool events.
 *
 * Accepts both plain data objects (legacy API) and BaseEventPayload (handler API).
 */
export function getMatchValue(event: AutomationEvent, data: Record<string, unknown>): string {
  switch (event) {
    case 'LabelAdd':
    case 'LabelRemove':
      return String(data.label ?? '');
    case 'LabelConfigChange':
      return ''; // Always matches
    case 'PermissionModeChange':
      return String(data.newMode ?? '');
    case 'FlagChange':
      return String(data.isFlagged ?? false);
    case 'SessionStatusChange':
      return String(data.newStatus ?? data.newState ?? '');
    case 'PreToolUse':
    case 'PostToolUse':
      return String(data.toolName ?? (data.data as Record<string, unknown>)?.tool_name ?? '');
    case 'SchedulerTick':
      // SchedulerTick uses cron matching, not regex
      return '';
    default:
      return JSON.stringify(data);
  }
}

/**
 * Get the match value for SDK agent events.
 * Mirrors the Claude SDK's `fieldToMatch` per event — each event type matches
 * against a specific field from the input.
 */
export function getMatchValueForSdkInput(event: AgentEvent, input: SdkAutomationInput): string {
  switch (event) {
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'PermissionRequest':
      return input.tool_name ?? '';
    case 'Notification':
      return input.message ?? '';
    case 'SessionStart':
      return input.source ?? '';
    case 'SubagentStart':
    case 'SubagentStop':
      return input.agent_type ?? '';
    default:
      // UserPromptSubmit, Stop, SessionEnd — no meaningful match field
      return '';
  }
}

export interface MatcherContext {
  /** Precomputed value used for regex matching */
  matchValue: string;
  /** Payload used for condition evaluation */
  payload: Record<string, unknown>;
  /** Fallback timezone source for time conditions */
  matcherTimezone?: string;
}

/** The moment a SchedulerTick stands for: a minute that was passed over, or a run that starts late, is asked about as if it were then. */
function tickTime(payload: Record<string, unknown>): Date {
  const at = typeof payload.utcTime === 'string' ? Date.parse(payload.utcTime) : NaN;
  return new Date(Number.isNaN(at) ? Date.now() : at);
}

/**
 * Base matcher predicate (enabled flag + regex/cron). Intentionally internal.
 *
 * Do not call directly from feature code. Use matcherMatchesWithContext()/adapters
 * so condition gating is never bypassed.
 */
function matchesBasePredicate(matcher: AutomationMatcher, event: AutomationEvent, { matchValue, payload }: MatcherContext): boolean {
  const late = event === 'SchedulerTick' && Array.isArray(payload.lateFor) ? payload.lateFor : undefined;
  // A Once task is off as soon as its time has come, also when a tick came between that and its late run
  if (matcher.enabled === false && !(late && matcher.runAt)) return false;
  if (event === 'SchedulerTick') {
    // Runs that start late: these tasks and no other, which may have had the same minute
    if (late && !(matcher.id && late.includes(matcher.id))) return false;
    const at = tickTime(payload);
    // A Once task runs in its own minute only (its cron has no year).
    if (matcher.runAt) return isRunAtMinute(matcher.runAt, at.getTime());
    return !!matcher.cron && matchesCron(matcher.cron, matcher.timezone, at);
  }
  if (!matcher.matcher) return true; // No matcher means match all
  try {
    return new RegExp(matcher.matcher).test(matchValue);
  } catch {
    return false; // Invalid regex — skip
  }
}

/**
 * Canonical matcher evaluation pipeline used by all automation entry points.
 */
export function matcherMatchesWithContext(
  matcher: AutomationMatcher,
  event: AutomationEvent,
  context: MatcherContext,
): boolean {
  if (!matchesBasePredicate(matcher, event, context)) return false;

  if (matcher.conditions?.length) {
    return evaluateConditions(matcher.conditions, {
      payload: context.payload,
      matcherTimezone: context.matcherTimezone ?? matcher.timezone,
      ...(event === 'SchedulerTick' ? { now: tickTime(context.payload) } : {}),
    });
  }

  return true;
}

/**
 * App-event adapter for canonical matcher evaluation.
 */
export function matcherMatches(matcher: AutomationMatcher, event: AutomationEvent, data: Record<string, unknown>): boolean {
  return matcherMatchesWithContext(matcher, event, {
    matchValue: getMatchValue(event, data),
    payload: data,
    matcherTimezone: matcher.timezone,
  });
}

/**
 * SDK agent-event adapter for canonical matcher evaluation.
 */
export function matcherMatchesSdk(matcher: AutomationMatcher, event: AgentEvent, input: SdkAutomationInput): boolean {
  return matcherMatchesWithContext(matcher, event, {
    matchValue: getMatchValueForSdkInput(event, input),
    payload: input as unknown as Record<string, unknown>,
    matcherTimezone: matcher.timezone,
  });
}

// ============================================================================
// Environment Variable Utilities
// ============================================================================

/** Keys skipped when iterating payload fields for env vars */
const PAYLOAD_SKIP_KEYS = new Set(['sessionId', 'sessionName', 'workspaceId', 'timestamp', 'lateFor']);

/**
 * The event's NEXGILE_* variables, shared by prompt, webhook and script actions:
 * event info, session metadata, scheduler time and payload fields, as raw text.
 */
function buildBaseEventEnv(event: AutomationEvent, payload: BaseEventPayload, timezone?: string): Record<string, string> {
  const env: Record<string, string> = {
    NEXGILE_EVENT: event,
    NEXGILE_EVENT_DATA: JSON.stringify(payload),
  };

  if (payload.sessionId) env.NEXGILE_SESSION_ID = payload.sessionId;
  if (payload.sessionName) env.NEXGILE_SESSION_NAME = payload.sessionName;
  if (payload.workspaceId) env.NEXGILE_WORKSPACE_ID = payload.workspaceId;

  // Session metadata as JSON
  const sessionMetadata: Record<string, string> = {};
  if (payload.sessionId) sessionMetadata.id = payload.sessionId;
  if (payload.sessionName) sessionMetadata.name = payload.sessionName;
  if (Object.keys(sessionMetadata).length > 0) {
    env.NEXGILE_SESSION_METADATA = JSON.stringify(sessionMetadata);
  }

  // Payload fields as NEXGILE_ vars
  for (const [key, value] of Object.entries(payload)) {
    if (PAYLOAD_SKIP_KEYS.has(key)) continue;
    const envKey = `NEXGILE_${toSnakeCase(key).toUpperCase()}`;
    env[envKey] = typeof value === 'string' ? value : String(value);
  }

  // The time by the clock that the schedule follows; last, because the payload has the one of this computer
  if (event === 'SchedulerTick') Object.assign(env, localTimeEnv(tickTime(payload as unknown as Record<string, unknown>), timezone));

  return env;
}

/** The date and the time that a clock in `timezone` shows, or this computer's without one or for a name that is no zone. */
function localTimeEnv(at: Date, timezone: string | undefined): Record<string, string> {
  const shown = (timeZone?: string) => new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(at);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = shown(timezone);
  } catch {
    parts = shown();
  }
  const of = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { NEXGILE_LOCAL_TIME: `${of.hour}:${of.minute}`, NEXGILE_LOCAL_DATE: `${of.year}-${of.month}-${of.day}` };
}

/**
 * Variables for prompt actions: the event's NEXGILE_* variables only, as raw text.
 *
 * The prompt text and labels are expanded with these, and the result goes
 * to the model and the session. So no process
 * environment — in the app it holds the connection's OAuth token or API key
 * (ClaudeAgent.postInit sets them), and `$CLAUDE_CODE_OAUTH_TOKEN` in a prompt
 * used to expand to the real token — and no NEXGILE_WH_* webhook secrets. Values are not shell-escaped: prompts are not a
 * shell (the old escaping put backslashes into session names and labels). `timezone` is the matcher's.
 */
export function buildPromptEnv(event: AutomationEvent, payload: BaseEventPayload, timezone?: string): Record<string, string> {
  return buildBaseEventEnv(event, payload, timezone);
}

/** Prefix of user-defined webhook secret env vars. */
export const WEBHOOK_SECRET_PREFIX = 'NEXGILE_WH_';
/** Pre-rename prefix of webhook secret env vars, still accepted as a fallback. */
export const LEGACY_WEBHOOK_SECRET_PREFIX = 'CRAFT_WH_';

/**
 * Build environment variables for webhook actions: the event's NEXGILE_* variables
 * plus the user's NEXGILE_WH_* variables from process.env (webhook secrets), and
 * nothing else from process.env.
 *
 * Users set webhook secrets in their shell profile:
 *   export NEXGILE_WH_SLACK_URL="https://hooks.slack.com/services/T.../B.../xxx"
 *   export NEXGILE_WH_DISCORD_TOKEN="abc123"
 *
 * Then reference them in automations.json:
 *   "url": "${NEXGILE_WH_SLACK_URL}"
 *   "headers": { "Authorization": "Bearer ${NEXGILE_WH_DISCORD_TOKEN}" }
 */
export function buildWebhookEnv(event: AutomationEvent, payload: BaseEventPayload, timezone?: string): Record<string, string> {
  const env = buildBaseEventEnv(event, payload, timezone);

  // User-defined webhook secrets: only NEXGILE_WH_* from process.env.
  // Secrets still exported under the pre-rename prefix (CRAFT_WH_*, inherited
  // from Craft Agents) are accepted under their NEXGILE_WH_* name so existing
  // shell profiles keep working; a NEXGILE_WH_* value always wins.
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith(WEBHOOK_SECRET_PREFIX)) {
      env[key] = value;
    } else if (key.startsWith(LEGACY_WEBHOOK_SECRET_PREFIX)) {
      const name = WEBHOOK_SECRET_PREFIX + key.slice(LEGACY_WEBHOOK_SECRET_PREFIX.length);
      if (process.env[name] === undefined) env[name] = value;
    }
  }

  return env;
}

/**
 * Env vars that are not NEXGILE_* but that script runtimes cannot function
 * without. Paths and OS plumbing only — never credentials.
 * - HOME/USERPROFILE: bun/uv cache + python interpreter installs
 * - SYSTEMROOT/WINDIR/SYSTEMDRIVE/COMSPEC/PATHEXT/TEMP/TMP: Windows can't
 *   spawn or do DNS/socket work without these
 * - UV_PYTHON_INSTALL_DIR/UV_CACHE_DIR: where uv's Python and packages are. A cloud workspace has
 *   them in its image: without the first, uv took the links in HOME for its own Python and stopped
 *   at the read-only file system, so no python3 script started there
 */
const SCRIPT_ENV_PLATFORM_ESSENTIALS = [
  ...(process.platform === 'win32'
    ? ['USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP']
    : ['HOME']),
  'UV_PYTHON_INSTALL_DIR',
  'UV_CACHE_DIR',
];

export interface ScriptEnvOptions {
  /** Workspace root, exposed as NEXGILE_WORKSPACE_PATH */
  workspaceRootPath: string;
  /** Page slug when the script refreshes a page (adds NEXGILE_PAGE_* vars) */
  page?: string;
  /** The time zone of the schedule, for NEXGILE_LOCAL_TIME and NEXGILE_LOCAL_DATE */
  timezone?: string;
}

/** Platform essentials plus every NEXGILE_* var from process.env (see buildScriptEnv). */
function applyPlatformAndCraftEnv(env: Record<string, string>): void {
  for (const key of SCRIPT_ENV_PLATFORM_ESSENTIALS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }

  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('NEXGILE_') && value !== undefined) {
      env[key] = value;
    }
  }
}

/** Where the scripts of automations and pages keep what they write; in a cloud workspace beside a page's data the only place. */
export const scriptDataDir = (workspaceRootPath: string): string => join(workspaceRootPath, 'script-data');

function applyWorkspaceAndPageEnv(env: Record<string, string>, options: ScriptEnvOptions): void {
  env.NEXGILE_WORKSPACE_PATH = options.workspaceRootPath;
  env.NEXGILE_SCRIPT_DATA_DIR = scriptDataDir(options.workspaceRootPath);

  if (options.page) {
    const pageDir = getPagePath(options.workspaceRootPath, options.page);
    env.NEXGILE_PAGE_SLUG = options.page;
    env.NEXGILE_PAGE_DIR = pageDir;
    env.NEXGILE_PAGE_DATA_DIR = join(pageDir, 'data');
  }
}

/**
 * Event-independent script env: the NEXGILE_*-only base without any automation
 * event context. Used by callers that run a script outside the automations
 * pipeline (e.g. a page action a user triggers by hand) — there is no event to
 * describe, so injecting a synthetic NEXGILE_EVENT would be a lie.
 *
 * See buildScriptEnv for the full contract; this is that minus buildBaseEventEnv.
 */
export function buildBaseScriptEnv(options: ScriptEnvOptions): Record<string, string> {
  const env: Record<string, string> = {};
  applyPlatformAndCraftEnv(env);
  applyWorkspaceAndPageEnv(env, options);
  return env;
}

/**
 * Build environment variables for script actions: NEXGILE_*-only by design.
 *
 * process.env is NOT spread — a script's env is exactly:
 * - every NEXGILE_* var from process.env (runtime hints like NEXGILE_BUN/NEXGILE_UV,
 *   user-defined NEXGILE_* secrets, NEXGILE_CONFIG_DIR, ...)
 * - NEXGILE_* event context (same base as prompts and webhooks; no shell
 *   escaping — values are argv/env payloads, never interpreted by a shell)
 * - NEXGILE_WORKSPACE_PATH, NEXGILE_SCRIPT_DATA_DIR and, for page refreshes,
 *   NEXGILE_PAGE_SLUG / NEXGILE_PAGE_DIR / NEXGILE_PAGE_DATA_DIR
 * - a documented minimal set of non-secret platform essentials (HOME etc.)
 *
 * Notably absent: PATH (runtimes are spawned by absolute path) and every
 * non-CRAFT credential (ANTHROPIC_API_KEY, GITHUB_TOKEN, ...).
 */
export function buildScriptEnv(
  event: AutomationEvent,
  payload: BaseEventPayload,
  options: ScriptEnvOptions,
): Record<string, string> {
  const env: Record<string, string> = {};

  applyPlatformAndCraftEnv(env);

  // Event context wins over any same-named pass-through
  Object.assign(env, buildBaseEventEnv(event, payload, options.timezone));

  // Workspace/page context is applied last so an event payload can never
  // clobber NEXGILE_WORKSPACE_PATH / NEXGILE_PAGE_* (unchanged ordering).
  applyWorkspaceAndPageEnv(env, options);

  return env;
}
