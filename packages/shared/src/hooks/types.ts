/**
 * Hooks in the Hooks panel's form (E7). Since MSH-20 they live in hooks.json
 * (hooks-file.ts; storage.ts reads and writes them in this shape); the older
 * Kiro-style `.nexgile/hooks/<id>.json` files described below are migrated
 * into hooks.json once (migration.ts) and no longer read.
 *
 * A hook says WHEN (a trigger plus an optional matcher) to run WHAT (a shell
 * command or an agent prompt). Hooks live in two places:
 *
 *   <projectRoot>/.nexgile/hooks/<id>.json   (scope "project", shown as "Workspace")
 *   <config dir>/hooks/<id>.json             (scope "global")
 *
 * The id is the file's basename. Entries of the workspace's `automations.json`
 * whose event is an agent event are listed alongside (scope "automation") and
 * can be converted into hook files; automations.json itself keeps working
 * unchanged.
 */

// ============================================================================
// Triggers
// ============================================================================

/**
 * Every hook trigger. Firing is implemented per trigger (E7-2 … E7-4); `manual`
 * runs from the Hooks panel. `preTaskExecution` / `postTaskExecution` fire
 * around each task of a spec run (Run Task / Run all Tasks): before the task's
 * session starts (a failing command stops the task; output and agent prompts
 * are added to the task's prompt) and after it finishes (done or failed; an
 * agent prompt goes to the task's session).
 */
export const HOOK_TRIGGERS = [
  'promptSubmit',
  'agentStop',
  'sessionStart',
  'preCompact',
  'postCompact',
  'preToolUse',
  'postToolUse',
  'fileCreate',
  'fileSave',
  'fileDelete',
  'preTaskExecution',
  'postTaskExecution',
  'manual',
] as const;

export type HookTrigger = typeof HOOK_TRIGGERS[number];

/** English display labels (the renderer translates `hooks.trigger.<trigger>`). */
export const HOOK_TRIGGER_LABELS: Record<HookTrigger, string> = {
  promptSubmit: 'Prompt Submit',
  agentStop: 'Agent Stop',
  sessionStart: 'Session Start',
  preCompact: 'Pre Compaction',
  postCompact: 'Post Compaction',
  preToolUse: 'Pre Tool Use',
  postToolUse: 'Post Tool Use',
  fileCreate: 'File Create',
  fileSave: 'File Save',
  fileDelete: 'File Delete',
  preTaskExecution: 'Pre Task Execution',
  postTaskExecution: 'Post Task Execution',
  manual: 'Manual',
};

/** Triggers whose hooks can stop what is about to happen (a non-zero shell exit blocks it). */
export const BLOCKING_HOOK_TRIGGERS: readonly HookTrigger[] = ['promptSubmit', 'preToolUse', 'preTaskExecution'];

/** Triggers whose matcher is a list of file globs (relative to the project root). */
export const FILE_HOOK_TRIGGERS: readonly HookTrigger[] = ['fileCreate', 'fileSave', 'fileDelete'];

/** Triggers whose matcher is a list of tool matchers (categories, `@mcp…` or tool-name regexes). */
export const TOOL_HOOK_TRIGGERS: readonly HookTrigger[] = ['preToolUse', 'postToolUse'];

/** Triggers that fire around spec tasks; their matcher is a list of spec name globs. */
/**
 * The hooks.json event each trigger of the Hooks panel's form is (NAM-03,
 * MSH-20): the reference names, and the OpenCode extensions under their own.
 * Browser-safe, so the panel shows these names.
 */
export const HOOK_TRIGGER_EVENT_NAMES: Readonly<Record<HookTrigger, string>> = {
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
  preTaskExecution: 'preTaskExecution',
  postTaskExecution: 'postTaskExecution',
  manual: 'manual',
};

export const TASK_HOOK_TRIGGERS: readonly HookTrigger[] = ['preTaskExecution', 'postTaskExecution'];

export function isHookTrigger(value: unknown): value is HookTrigger {
  return typeof value === 'string' && (HOOK_TRIGGERS as readonly string[]).includes(value);
}

export function canHookTriggerBlock(trigger: HookTrigger): boolean {
  return BLOCKING_HOOK_TRIGGERS.includes(trigger);
}

export function isFileHookTrigger(trigger: HookTrigger): boolean {
  return FILE_HOOK_TRIGGERS.includes(trigger);
}

export function isToolHookTrigger(trigger: HookTrigger): boolean {
  return TOOL_HOOK_TRIGGERS.includes(trigger);
}

export function isTaskHookTrigger(trigger: HookTrigger): boolean {
  return TASK_HOOK_TRIGGERS.includes(trigger);
}

// ============================================================================
// Tool categories (matchers of preToolUse / postToolUse)
// ============================================================================

/** Built-in tool categories a tool matcher can name (plus `@mcp`, `@mcp.<server>` and regexes). */
export const HOOK_TOOL_CATEGORIES = ['read', 'write', 'shell', 'web', 'spec', '*'] as const;
export type HookToolCategory = typeof HOOK_TOOL_CATEGORIES[number];

// ============================================================================
// Actions
// ============================================================================

/** Run a command through the user's shell, in the project root (or `cwd`). */
export interface HookShellAction {
  type: 'shell';
  command: string;
  /** Working directory: absolute, or relative to the project root. */
  cwd?: string;
}

/** Ask the agent: start a chat with this prompt (or add it to the conversation, per trigger). */
export interface HookAgentAction {
  type: 'agent';
  prompt: string;
}

export type HookAction = HookShellAction | HookAgentAction;
export type HookActionType = HookAction['type'];

// ============================================================================
// Confirm
// ============================================================================

export interface HookConfirmOption {
  label: string;
  value: string;
}

/**
 * Ask before running (E7-5, KR-90). Agent Stop hooks only: when the agent
 * finishes its turn, the chat shows `message` with one button per option (and
 * Skip); the hook runs only once the user picks one. The chosen option reaches
 * the action: `NEXGILE_CONFIRM_VALUE` / `NEXGILE_CONFIRM_LABEL` for a shell
 * command, `{{confirm.value}}` / `{{confirm.label}}` in an agent prompt (or a
 * line naming the choice, when the prompt has neither). `true` asks
 * "Run <hook name>?" with a single Run option.
 */
export interface HookConfirmConfig {
  message?: string;
  options?: HookConfirmOption[];
}

export type HookConfirm = boolean | HookConfirmConfig;

/** Triggers whose hooks honour `confirm` (others run without asking). */
export const CONFIRM_HOOK_TRIGGERS: readonly HookTrigger[] = ['agentStop'];

export function canHookTriggerConfirm(trigger: HookTrigger): boolean {
  return CONFIRM_HOOK_TRIGGERS.includes(trigger);
}

/** The question and options a hook asks, or null when it does not ask first. */
export function resolveHookConfirm(
  confirm: HookConfirm | undefined,
  hookName: string,
): { message: string; options: HookConfirmOption[] } | null {
  if (confirm === undefined || confirm === false) return null;
  const config: HookConfirmConfig = confirm === true ? {} : confirm;
  const options = (config.options ?? [])
    .map(option => ({ label: option.label.trim(), value: option.value.trim() }))
    .filter(option => option.label && option.value);
  return {
    message: config.message?.trim() || `Run "${hookName}"?`,
    options: options.length > 0 ? options : [{ label: 'Run', value: 'run' }],
  };
}

// ============================================================================
// Hook file
// ============================================================================

/** Current hook file format version. */
export const HOOK_FILE_VERSION = 1;

/** Timeout in seconds: default, and the window it is clamped into. */
export const DEFAULT_HOOK_TIMEOUT_SECONDS = 60;
export const MIN_HOOK_TIMEOUT_SECONDS = 1;
export const MAX_HOOK_TIMEOUT_SECONDS = 900;
/** The longest a hook of hooks.json may take: a project's file arrives with a clone, the global one is the person's own. */
export const HOOK_TIMEOUT_MAX_PROJECT_MS = 120_000;
export const HOOK_TIMEOUT_MAX_GLOBAL_MS = 600_000;

export function maxHookTimeoutMs(scope: HookFileScope): number {
  return scope === 'global' ? HOOK_TIMEOUT_MAX_GLOBAL_MS : HOOK_TIMEOUT_MAX_PROJECT_MS;
}

/** The part of a hooks.json `matcher` that the form writes for this trigger; undefined when its field is hidden. */
export function hookFormMatcherPart(trigger: HookTrigger): 'paths' | 'tools' | 'subjects' | undefined {
  if (isFileHookTrigger(trigger)) return 'paths';
  if (isToolHookTrigger(trigger)) return 'tools';
  // Session Start has no field; its `new` is always written
  return isTaskHookTrigger(trigger) || trigger === 'sessionStart' ? 'subjects' : undefined;
}

/** A hook file after validation, with defaults applied. */
export interface HookDefinition {
  version: number;
  name: string;
  description?: string;
  /** Defaults to true. */
  enabled: boolean;
  trigger: HookTrigger;
  /** File globs (file triggers), tool matchers (tool triggers) or spec name globs (task triggers). Absent = match everything. */
  matcher?: string | string[];
  action: HookAction;
  /** Seconds, clamped into [MIN_HOOK_TIMEOUT_SECONDS, MAX_HOOK_TIMEOUT_SECONDS]. Defaults to 60. */
  timeout: number;
  confirm?: HookConfirm;
}

/** What a writer passes (defaults may be left out). */
export type HookDefinitionInput = Omit<HookDefinition, 'version' | 'enabled' | 'timeout'> & {
  version?: number;
  enabled?: boolean;
  timeout?: number;
};

/** Where a hook comes from. */
export type HookScope = 'project' | 'global' | 'automation';
/** Scopes backed by a hook file (the ones that can be created, edited and deleted). */
export type HookFileScope = Exclude<HookScope, 'automation'>;

export function isHookFileScope(value: unknown): value is HookFileScope {
  return value === 'project' || value === 'global';
}

/** A hook file that loaded. */
export interface LoadedHook {
  id: string;
  scope: HookFileScope;
  /** Absolute path of the file. */
  filePath: string;
  hook: HookDefinition;
  /**
   * A project hook in a folder the user has not trusted (issue #15, KR-130): it is
   * listed in the Hooks panel but never runs until the folder is trusted.
   */
  untrusted?: boolean;
  /**
   * Project hooks of a trusted folder (MSH-15): `approved` runs; `pending` waits for
   * the user to review it (new, or changed since it was approved); `never` stays off.
   * Absent for global hooks, which need no approval.
   */
  approval?: 'approved' | 'pending' | 'never';
  /** The hooks.json entry this hook is (MSH-20: hooks live in hooks.json). */
  entry?: import('./hooks-file.ts').HooksJsonHook;
}

/** A hook file that did not load, and why. */
export interface HookLoadIssue {
  id: string;
  scope: HookFileScope;
  filePath: string;
  /** Name from the file when it could be read, for display. */
  name?: string;
  messages: string[];
}

export interface HooksLoadResult {
  hooks: LoadedHook[];
  issues: HookLoadIssue[];
}

// ============================================================================
// Matching
// ============================================================================

/** What happened, for matcher evaluation. */
export interface HookMatchContext {
  /** File path (absolute or project-relative) for file triggers. */
  filePath?: string;
  /** Project root, to make an absolute `filePath` relative for glob matching. */
  projectRoot?: string;
  /** Tool name for tool triggers (either backend's spelling). */
  toolName?: string;
  /** Spec name (the folder under `.nexgile/specs`) for task triggers. */
  specName?: string;
}

// ============================================================================
// Runs
// ============================================================================

/** Event context passed to a run (becomes NEXGILE_* env for shell actions). */
export interface HookRunContext extends HookMatchContext {
  projectRoot: string;
  hookId?: string;
  trigger?: HookTrigger;
  sessionId?: string;
  workspaceId?: string;
  workspaceRootPath?: string;
  /** Prompt text (promptSubmit). */
  prompt?: string;
  /** Tool input (tool triggers), passed as JSON. */
  toolInput?: unknown;
  /** Extra NEXGILE_* variables. */
  extraEnv?: Record<string, string>;
  /** Cooperative cancellation (kills the process). */
  signal?: AbortSignal;
  /**
   * The hooks.json entry the hook is (MSH-20). Its command runs as hooks.json
   * says (`command` + `args`, no shell), with its own `env` and `passStdin`.
   */
  entry?: import('./hooks-file.ts').HooksJsonHook;
  /** Where the hook comes from (`NEXGILE_HOOK_SCOPE`). */
  scope?: HookFileScope;
  /** The hooks.json event of the run (default: the trigger's, `agentStop` → `Stop`). */
  event?: string;
  /** The event's own payload keys (`specTask`, `confirm`, …), added to the JSON on stdin. */
  fields?: Record<string, unknown>;
}

/** Outcome of a shell action. A non-zero exit (or a timeout) blocks blocking triggers. */
export interface HookShellResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
  blocked: boolean;
}

/** One run, as recorded in the run history (`hooks-history.jsonl` in the workspace folder). */
export interface HookRunRecord {
  runId: string;
  hookId: string;
  scope: HookFileScope;
  name: string;
  trigger: HookTrigger;
  actionType: HookActionType;
  /** Start time (ms since epoch). */
  ts: number;
  durationMs: number;
  ok: boolean;
  /** How the run started: from the panel's Run button, or from its trigger firing. */
  source: 'manual' | 'event';
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  /** The hook refused what was about to happen, on purpose (not a failure). */
  blocked?: boolean;
  /** The hook was skipped on purpose (e.g. an agent hook's instruction already given), not a failure. */
  skipped?: boolean;
  /** Session the agent action started (or ran in). */
  sessionId?: string;
  /** Why the hook failed (a real failure only: never set for a block or a skip). */
  error?: string;
  /** What became of the run, in words: a block's reason, why it was skipped, what it handed over. */
  note?: string;
  /** Matched file or tool, when an event fired it. */
  filePath?: string;
  toolName?: string;
  /** Spec task the run was for (task triggers). */
  specName?: string;
  taskId?: string;
}

/** What a run came to, as the Output panel and the run history label it (hooks finding 13). */
export type HookRunOutcome = 'ok' | 'blocked' | 'skipped' | 'failed' | 'timed_out';

/**
 * A run's outcome: a block or a skip the hook made on purpose is its own outcome, never
 * "failed"; only a run that could not do its job (error, non-zero exit where nothing can be
 * blocked, timeout) is.
 */
export function hookRunRecordOutcome(record: Pick<HookRunRecord, 'ok' | 'timedOut' | 'blocked' | 'skipped' | 'error'>): HookRunOutcome {
  if (record.timedOut) return 'timed_out';
  if (record.skipped) return 'skipped';
  if (record.ok) return 'ok';
  if (record.blocked && !record.error) return 'blocked';
  return 'failed';
}

// ============================================================================
// automations.json compatibility
// ============================================================================

/** An automations.json entry with an agent event, as the Hooks panel lists it. */
export interface AutomationHookEntry {
  /** Stable id: the matcher's id, or `<event>-<index>` when it has none. */
  id: string;
  event: string;
  /** Index in the raw file's list for `event`. */
  index: number;
  name: string;
  enabled: boolean;
  /** Hook trigger this event maps to (null: no equivalent trigger). */
  trigger: HookTrigger | null;
  matcher?: string;
  /** Action types of the automation (prompt, webhook, script). */
  actionTypes: string[];
  /**
   * Equivalent hooks ("Convert to hook"), one per convertible action: the
   * form's shape, and the hooks.json entry converting adds (MSH-20).
   */
  conversions: Array<{ id: string; hook: HookDefinition; entry?: Record<string, unknown> }>;
  /** Why some or all of it cannot be converted. */
  notes: string[];
  /** True when every conversion's hook already exists in the project's hooks.json. */
  converted: boolean;
}

/**
 * A hooks.json hook as the Hooks panel lists it (MSH-16): the project's and the
 * global hooks.json, Claude Code's settings files and plugins' hooks. Read-only
 * rows; Claude Code hooks carry the "Claude format" badge.
 */
export interface HooksJsonListEntry {
  /** `<scope>/<id>`, unique in the list. */
  key: string;
  id: string;
  scope: 'global' | 'project';
  event: string;
  /** The hook's `name`, when it has one: the list shows it in place of the id. */
  name?: string;
  description?: string;
  filePath: string;
  enabled: boolean;
  format: 'nexgile' | 'claude';
  /** Its action type (MSH-13). */
  type?: 'command' | 'prompt' | 'agent' | 'verifier' | 'http' | 'mcp_tool';
  /** The Claude Code event a Claude-format hook was written for. */
  claudeEvent?: string;
  /** Plugin the hook belongs to. */
  plugin?: string;
  /** What it matches, in words (tools, subjects, paths). */
  matcherText?: string;
  /** What runs, as one line. */
  commandText?: string;
  untrusted?: boolean;
  /** Project hooks of a trusted folder (MSH-15). */
  approval?: 'approved' | 'pending' | 'never';
}
