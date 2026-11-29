/**
 * Hook events of `hooks.json` (MSH-12): the Coding Agent's 39 events, with
 * when each may block, what it is about (`matcher.subjects`) and the key its
 * payload adds. See docs/HOOKS.md of the Coding Agent ("The events") and
 * packages/agent-resources/resources/docs/hooks.md here.
 *
 * OpenCode's older trigger names (`sessionStart`, `promptSubmit`, `agentStop`,
 * …) and Claude Code's names (`SessionStart`, `TaskCreated`, …) are accepted as
 * aliases: `resolveHookEventName` turns any of them into the event name shown
 * everywhere. The OpenCode-only events (`preTaskExecution`,
 * `postTaskExecution`, `manual`) stay valid in `hooks.json` as extensions.
 */

export const HOOK_EVENT_NAMES = [
  'TaskStart',
  'UserPromptSubmit',
  'BeforeTaskComplete',
  'TaskComplete',
  'TaskAbort',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'WorktreeCreate',
  'WorktreeRemove',
  'PreCompact',
  'PostCompact',
  'SubagentStart',
  'SubagentStop',
  'Notification',
  'PermissionRequest',
  'SessionEnd',
  'PostFileCreate',
  'PostFileSave',
  'PostFileDelete',
  'TeammateIdle',
  'TeamTaskCreated',
  'TeamTaskCompleted',
  'Stop',
  'PostToolBatch',
  'StopFailure',
  'PermissionDenied',
  'UserPromptExpansion',
  'InstructionsLoaded',
  'MessageDisplay',
  'ConfigChange',
  'CwdChanged',
  'DirectoryAdded',
  'FileChanged',
  'Elicitation',
  'ElicitationResult',
  'Setup',
  'ThreadCreated',
  'ThreadReported',
] as const;

export type CodingAgentHookEvent = typeof HOOK_EVENT_NAMES[number];

/** OpenCode-only events kept in `hooks.json` (➕): spec task runs and the Run button. */
export const OPENCODE_HOOK_EVENT_EXTENSIONS = ['preTaskExecution', 'postTaskExecution', 'manual'] as const;
export type OpenCodeHookEventExtension = typeof OPENCODE_HOOK_EVENT_EXTENSIONS[number];

export type HookEventName = CodingAgentHookEvent | OpenCodeHookEventExtension;

/** Every event a `hooks.json` entry may name, after alias resolution. */
export const ALL_HOOK_EVENT_NAMES: readonly HookEventName[] = [...HOOK_EVENT_NAMES, ...OPENCODE_HOOK_EVENT_EXTENSIONS];

/**
 * Older names accepted in `event`: OpenCode's hook triggers (table 1.3.1 of the
 * parity analysis) and Claude Code's names for the same events.
 */
export const HOOK_EVENT_ALIASES: Readonly<Record<string, HookEventName>> = {
  // OpenCode triggers
  sessionStart: 'TaskStart',
  promptSubmit: 'UserPromptSubmit',
  preToolUse: 'PreToolUse',
  postToolUse: 'PostToolUse',
  preCompact: 'PreCompact',
  postCompact: 'PostCompact',
  agentStop: 'Stop',
  fileCreate: 'PostFileCreate',
  fileSave: 'PostFileSave',
  fileDelete: 'PostFileDelete',
  // Claude Code
  SessionStart: 'TaskStart',
  TaskCreated: 'TeamTaskCreated',
  TaskCompleted: 'TeamTaskCompleted',
};

export function isHookEventName(value: unknown): value is HookEventName {
  return typeof value === 'string' && (ALL_HOOK_EVENT_NAMES as readonly string[]).includes(value);
}

/** The event a name stands for (an event name or an alias), or null. */
export function resolveHookEventName(value: unknown): HookEventName | null {
  if (typeof value !== 'string') return null;
  if (isHookEventName(value)) return value;
  return HOOK_EVENT_ALIASES[value] ?? null;
}

/** Events whose hooks may refuse what is about to happen. */
export const BLOCKING_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'TaskStart',
  'UserPromptSubmit',
  'UserPromptExpansion',
  'PreToolUse',
  'PermissionRequest',
  'PostToolBatch',
  'PreCompact',
  'BeforeTaskComplete',
  'SubagentStop',
  'TeammateIdle',
  'Stop',
  'TeamTaskCreated',
  'TeamTaskCompleted',
  'ConfigChange',
  'Elicitation',
  'ElicitationResult',
  'preTaskExecution',
]);

export function canHookEventBlock(event: HookEventName): boolean {
  return BLOCKING_HOOK_EVENTS.has(event);
}

/**
 * Completion events: a block sends the agent back to work. They share one
 * budget: three blocks in a row are honoured, the fourth is bypassed with a
 * warning, so a broken check cannot trap a session.
 */
export const COMPLETION_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'BeforeTaskComplete',
  'SubagentStop',
  'TeammateIdle',
  'Stop',
]);
export const HOOK_COMPLETION_BLOCK_BUDGET = 3;
export const HOOK_COMPLETION_BYPASS_WARNING = 'Final-validation hooks blocked completion {count} times and were bypassed. Verify the result manually.';

/**
 * Per-turn budgets (the reference's `HOOK_MAX_PER_TURN`, `HOOK_TURN_WALL_CLOCK_BUDGET_MS`,
 * `HOOK_FILE_EVENTS_MAX_PER_TURN`, `HOOK_FILE_EVENTS_WALL_CLOCK_BUDGET_MS`). A turn is one
 * model response and its tool calls. The tool events (PreToolUse, PostToolUse,
 * PostToolUseFailure) and the file events each have their own budget, so a write that
 * changes many files cannot spend the one PreToolUse runs on. Past a budget, that kind's
 * hooks are skipped for the rest of the turn with one warning, except PreToolUse guards
 * (`"enforcement": "security"` or `"failureMode": "block"`), which run on every call.
 */
export const HOOK_MAX_PER_TURN = 32;
export const HOOK_TURN_WALL_CLOCK_BUDGET_MS = 60_000;
export const HOOK_FILE_EVENTS_MAX_PER_TURN = 32;
export const HOOK_FILE_EVENTS_WALL_CLOCK_BUDGET_MS = 60_000;
export const BUDGETED_TOOL_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
]);
export const HOOK_TOOL_BUDGET_EXHAUSTED_WARNING =
  'Tool hooks are skipped for the rest of this turn: they used up the per-turn budget. PreToolUse hooks with "enforcement": "security" or "failureMode": "block" still run on every call.';
export const HOOK_FILE_BUDGET_EXHAUSTED_WARNING =
  'File-event hooks are skipped for the rest of this turn: they used up their per-turn budget. Tool hooks have a budget of their own and keep running.';

/**
 * Model requests of prompt and verifier hooks (MSH-13): 8 per turn, the last 2
 * kept for hooks whose "no" refuses, so advisory hooks stop at 6 (with one
 * warning). UserPromptSubmit and UserPromptExpansion have their own 8 per user
 * message. Past the budget a refusing hook is skipped with a warning each time,
 * and one whose `failureMode` is `block` (or a security hook) refuses instead.
 */
export const HOOK_MODEL_CALLS_MAX_PER_TURN = 8;
export const HOOK_MODEL_CALLS_RESERVED_FOR_GATES = 2;
export const PROMPT_HOOK_EVENTS_WITH_OWN_BUDGET: ReadonlySet<HookEventName> = new Set<HookEventName>(['UserPromptSubmit', 'UserPromptExpansion']);
/** Instructions agent hooks may hand the agent per user message; each hook once per file. */
export const HOOK_AGENT_ACTIONS_MAX_PER_MESSAGE = 5;
export const HOOK_AGENT_ACTIONS_EXHAUSTED_WARNING =
  'Agent hooks are skipped until your next message: they handed the agent 5 instructions for this one.';

/** Events about one tool call: `tools`, `excludeTools` and `paths` match the call. */
export const TOOL_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied',
]);

/** File events: fired once per file the agent's own file tools changed. */
export const FILE_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'PostFileCreate',
  'PostFileSave',
  'PostFileDelete',
]);

/** Post-tool events: exit 2 hands the hook's stderr to the agent as context. */
export const POST_TOOL_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'PostToolUse',
  'PostToolUseFailure',
]);

/**
 * What each event is about, for `matcher.subjects`. An empty list is an
 * open-ended subject (a mode, a `/name`, a server name, a file). An event
 * missing here has no subject: a hook naming `subjects` never runs on it.
 */
export const HOOK_EVENT_SUBJECTS: Readonly<Partial<Record<HookEventName, readonly string[]>>> = {
  TaskStart: ['new', 'resume'],
  PreCompact: ['manual', 'auto'],
  PostCompact: ['manual', 'auto'],
  SubagentStart: [],
  SubagentStop: [],
  Stop: ['completion', 'question'],
  Notification: ['question', 'permission', 'error', 'done', 'subagentDone'],
  SessionEnd: ['other'],
  StopFailure: ['rate_limit', 'overloaded', 'authentication_failed', 'billing_error', 'invalid_request', 'model_not_found', 'server_error', 'max_output_tokens', 'unknown'],
  UserPromptExpansion: [],
  InstructionsLoaded: ['session_start', 'nested_traversal', 'path_glob_match', 'include', 'compact'],
  ConfigChange: ['user_settings', 'project_settings', 'skills'],
  DirectoryAdded: ['workspace_folder'],
  FileChanged: [],
  Elicitation: [],
  ElicitationResult: [],
  Setup: ['init', 'maintenance'],
  ThreadCreated: ['worktree', 'folder'],
  ThreadReported: ['finished', 'blocked', 'failed', 'stopped'],
  preTaskExecution: [],
  postTaskExecution: [],
};

export function hookEventHasSubject(event: HookEventName): boolean {
  return HOOK_EVENT_SUBJECTS[event] !== undefined;
}

/**
 * The key each event adds to the payload envelope (docs "Reading the payload").
 * `tool` is shared by the tool events; the file events add `file` and `tool`.
 */
export const HOOK_EVENT_PAYLOAD_KEYS: Readonly<Record<HookEventName, readonly string[]>> = {
  TaskStart: ['start'],
  UserPromptSubmit: ['prompt'],
  UserPromptExpansion: ['expansion'],
  InstructionsLoaded: ['instructions'],
  MessageDisplay: ['display'],
  PreToolUse: ['tool'],
  PostToolUse: ['tool', 'result'],
  PostToolUseFailure: ['tool', 'result'],
  PostFileCreate: ['file', 'tool'],
  PostFileSave: ['file', 'tool'],
  PostFileDelete: ['file', 'tool'],
  PermissionRequest: ['permission'],
  Notification: ['notification'],
  PreCompact: ['compact'],
  PostCompact: ['compact'],
  SubagentStart: ['subagent'],
  SubagentStop: ['subagent'],
  TeammateIdle: ['teammate'],
  Stop: ['stop'],
  TeamTaskCreated: ['teamTask'],
  TeamTaskCompleted: ['teamTask'],
  BeforeTaskComplete: ['completion'],
  TaskComplete: ['completion'],
  TaskAbort: ['abort'],
  PostToolBatch: ['toolBatch'],
  PermissionDenied: ['permissionDenied'],
  StopFailure: ['stopFailure'],
  SessionEnd: ['sessionEnd'],
  ConfigChange: ['config'],
  CwdChanged: ['cwdChange'],
  DirectoryAdded: ['directoryAdded'],
  FileChanged: ['file'],
  Elicitation: ['elicitation'],
  ElicitationResult: ['elicitationResult'],
  Setup: ['setup'],
  ThreadCreated: ['thread'],
  ThreadReported: ['thread', 'report'],
  WorktreeCreate: ['name', 'cwd'],
  WorktreeRemove: ['path', 'cwd'],
  preTaskExecution: ['specTask'],
  postTaskExecution: ['specTask'],
  manual: [],
};

/** Events whose payload is not the session envelope (docs: "Not this envelope"). */
export const BARE_PAYLOAD_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>(['WorktreeCreate', 'WorktreeRemove']);

/**
 * Events whose context reaches the agent with its next request. Context from
 * the others is not passed on (they observe, or run when no request follows).
 */
export const CONTEXT_FORWARDING_HOOK_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'TaskStart',
  'UserPromptSubmit',
  'UserPromptExpansion',
  'SubagentStart',
  'PostCompact',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PostFileCreate',
  'PostFileSave',
  'PostFileDelete',
  'PostToolBatch',
  'PermissionDenied',
  'BeforeTaskComplete',
  'SubagentStop',
  'TeammateIdle',
  'Stop',
  'TeamTaskCreated',
  'TeamTaskCompleted',
  'ThreadCreated',
  'ThreadReported',
  'preTaskExecution',
]);

/** Display labels: the Coding Agent's event names, and OpenCode's for its extensions. */
export const HOOK_EVENT_LABELS: Readonly<Record<HookEventName, string>> = {
  ...Object.fromEntries(HOOK_EVENT_NAMES.map(name => [name, name])) as Record<CodingAgentHookEvent, string>,
  preTaskExecution: 'Pre Task Execution',
  postTaskExecution: 'Post Task Execution',
  manual: 'Manual',
};
