/**
 * One session's `hooks.json` hooks (MSH-12).
 *
 * - **Snapshot.** The session reads the global and the project hooks.json once,
 *   when it starts, and keeps them to the end: an edit applies to the next
 *   session (or to this one when it is reopened). Taking trust away is the
 *   exception: a project hook checks that its folder is still trusted at
 *   every run, so revoking trust stops it at its next hook. Trusting the folder
 *   and approving are the others: a project hook approved while the session
 *   runs joins it.
 * - **Payload.** Every hook gets the event's envelope (`version`, `event`,
 *   `hook_event_name`, `session`, `workspace`) plus the event's own key.
 * - **Completion budget.** BeforeTaskComplete, SubagentStop, TeammateIdle and
 *   Stop blocks are honoured three times in a row, counted together; the
 *   fourth is bypassed with a warning.
 * - **FileChanged.** Files a FileChanged hook names in `matcher.subjects` are
 *   watched for the session's life, whoever changes them.
 * - **Per-turn budgets.** The tool events and the file events each may run 32
 *   hooks and spend 60 s per turn (one model response and its tool calls); past
 *   that their hooks are skipped until the next turn with one warning, except
 *   PreToolUse guards. The backends call {@link HookSession.resetTurnBudgets}.
 * - **Hook actions (MSH-13).** `prompt` and `verifier` hooks ask the session's
 *   model (`askModel`), `http` hooks post with the global file's `security`
 *   rules, `mcp_tool` hooks call an enabled source (`callMcpTool`). Model
 *   requests have a per-turn budget and agent-hook instructions a per-message
 *   one ({@link HookSession.resetMessageBudgets}).
 */

import { statSync, unwatchFile, watchFile, type Stats } from '../utils/guarded-fs.ts';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isFolderTrusted, isPathInside } from '../config/trusted-folders.ts';
import { getHookApprovalsPath, getHooksJsonApprovalState } from './trust.ts';
import { areHooksEnabled, areProjectHooksAllowedByPolicy } from './settings.ts';
import {
  BARE_PAYLOAD_HOOK_EVENTS,
  BUDGETED_TOOL_HOOK_EVENTS,
  COMPLETION_HOOK_EVENTS,
  FILE_HOOK_EVENTS,
  HOOK_COMPLETION_BLOCK_BUDGET,
  HOOK_COMPLETION_BYPASS_WARNING,
  HOOK_FILE_BUDGET_EXHAUSTED_WARNING,
  HOOK_FILE_EVENTS_MAX_PER_TURN,
  HOOK_FILE_EVENTS_WALL_CLOCK_BUDGET_MS,
  HOOK_MAX_PER_TURN,
  HOOK_TOOL_BUDGET_EXHAUSTED_WARNING,
  HOOK_TURN_WALL_CLOCK_BUDGET_MS,
  HOOK_AGENT_ACTIONS_EXHAUSTED_WARNING,
  HOOK_AGENT_ACTIONS_MAX_PER_MESSAGE,
  HOOK_MODEL_CALLS_MAX_PER_TURN,
  HOOK_MODEL_CALLS_RESERVED_FOR_GATES,
  PROMPT_HOOK_EVENTS_WITH_OWN_BUDGET,
  type HookEventName,
} from './events.ts';
import {
  emptyHookOutcome,
  logHookRun,
  runHooksJsonHooks,
  selectHooksForEvent,
  serializeHookPayload,
  type HookActionRequest,
  type HookAnswerInterpreter,
  type HookCommandResult,
  type HookCommandRunner,
  type HookEventContext,
  type HookEventOutcomeWithExtras,
  type HookRunReport,
  type HookToolContext,
} from './engine.ts';
import {
  getGlobalHooksJsonPath,
  getProjectHooksJsonPath,
  loadHooksJsonFile,
  type HooksJsonIssue,
  type HooksJsonSecurity,
  type LoadedHooksJsonHook,
} from './hooks-file.ts';
import { buildHookEnv, interpretHookAnswer, isGatingForHook, type HookAnswerExtra } from './contract.ts';
import { hookRelativePath } from './matcher.ts';
import { runPromptHook, runVerifierHook, type HookModelAsk } from './model-actions.ts';
import { failedHookResult, runHttpHook, runMcpToolHook, type HookMcpToolCaller } from './network-actions.ts';
import { buildClaudeHookDocument, loadClaudeSettingsHookSource } from './claude-format.ts';
import { loadPluginHooks } from '../plugins/hooks.ts';
import { getWorkspacePluginsPath } from '../plugins/paths.ts';
import { pluginRulesState } from '../plugins/roots.ts';
import { forChat } from '../rule-sets/in-force.ts';
import { envFileForHookEvent } from './env-file.ts';
import { ensureHooksMigrated } from './migration.ts';
import { appendHookRunRecord } from './storage.ts';
import { hookTriggerForEvent } from './legacy-convert.ts';
import type { HookRunRecord } from './types.ts';

/** The hooks a session runs, and why some did not load. */
export interface HooksJsonSnapshot {
  hooks: LoadedHooksJsonHook[];
  issues: HooksJsonIssue[];
  /** The global hooks.json's `security` settings (MSH-13). */
  security?: HooksJsonSecurity;
  takenAt: number;
}

/** Extra hook sources (Claude Code settings, skills, plugins: MSH-16, COW-01) register here. */
export type HookSourceLoader = (projectRoot: string, options: { projectTrusted: boolean; workspaceRoot?: string }) => { hooks: LoadedHooksJsonHook[]; issues: HooksJsonIssue[] };
const extraSources: Array<{ name: string; load: HookSourceLoader }> = [];

/** Add a source of hooks to every snapshot (idempotent by name). */
export function registerHookSource(name: string, load: HookSourceLoader): void {
  const existing = extraSources.findIndex(source => source.name === name);
  if (existing >= 0) extraSources[existing] = { name, load };
  else extraSources.push({ name, load });
}

// Claude Code's settings files (MSH-16): ~/.claude/settings.json, .claude/settings.json and .claude/settings.local.json
registerHookSource('claude-settings', loadClaudeSettingsHookSource);
// Installed, enabled plugins of the workspace (COW-01)
registerHookSource('plugins', (_projectRoot, { workspaceRoot }) => (workspaceRoot ? loadPluginHooks(workspaceRoot) : { hooks: [], issues: [] }));

/**
 * The global then the project hooks.json, plus the registered sources. Project
 * hooks of a folder the user has not trusted are listed with `untrusted`, and
 * never run.
 */
export function loadHooksJsonSnapshot(projectRoot: string, options: { projectTrusted?: boolean; workspaceRoot?: string } = {}): HooksJsonSnapshot {
  // OpenCode's older hook files move into hooks.json first (MSH-20; a trusted folder's only)
  ensureHooksMigrated(projectRoot, options.workspaceRoot ? { workspaceRootPath: options.workspaceRoot } : {});
  const projectTrusted = options.projectTrusted ?? isFolderTrusted(projectRoot);
  const globalPath = getGlobalHooksJsonPath();
  const projectPath = getProjectHooksJsonPath(projectRoot);
  const global = loadHooksJsonFile(globalPath, 'global');
  const project = resolve(projectPath) === resolve(globalPath) ? { hooks: [], issues: [] } : loadHooksJsonFile(projectPath, 'project');
  const hooks = [
    ...global.hooks,
    ...project.hooks.map(h => (projectTrusted ? h : { ...h, untrusted: true })),
  ];
  const issues = [...global.issues, ...project.issues];
  for (const source of extraSources) {
    try {
      const extra = source.load(projectRoot, { projectTrusted, ...(options.workspaceRoot ? { workspaceRoot: options.workspaceRoot } : {}) });
      hooks.push(...extra.hooks);
      issues.push(...extra.issues);
    } catch (error) {
      issues.push({ scope: 'global', filePath: source.name, level: 'error', message: `Could not load hooks from ${source.name}: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return { hooks, issues, ...(global.security ? { security: global.security } : {}), takenAt: Date.now() };
}

// ============================================================================
// Payload and environment
// ============================================================================

export interface HookSessionIdentity {
  sessionId: string;
  /** The session this one was spawned from (a sub-agent or a spawned session). */
  parentSessionId?: string;
  rootSessionId?: string;
  isSubtask?: boolean;
  mode?: string;
}

/** The envelope every hook reads, plus the event's own fields. */
export function buildHookPayload(
  event: HookEventName,
  loaded: LoadedHooksJsonHook,
  identity: HookSessionIdentity & { instanceId: string },
  workspace: { root: string; trusted: boolean },
  fields: Record<string, unknown> = {},
): Record<string, unknown> {
  const hookEventName = loaded.origin.claudeEvent ?? event;
  if (BARE_PAYLOAD_HOOK_EVENTS.has(event)) return { event, hook_event_name: hookEventName, ...fields };
  const payload = {
    version: 1,
    event,
    hook_event_name: hookEventName,
    session: {
      taskId: identity.sessionId,
      instanceId: identity.instanceId,
      rootTaskId: identity.rootSessionId ?? identity.parentSessionId ?? identity.sessionId,
      ...(identity.parentSessionId ? { parentTaskId: identity.parentSessionId } : {}),
      isSubtask: !!identity.isSubtask,
      mode: identity.mode ?? 'default',
    },
    workspace: { root: workspace.root, scopeTrust: workspace.trusted ? 'trusted' : 'untrusted' },
    ...fields,
  };
  // A hook read from Claude Code config reads Claude Code's document, with this one under `nexgile` (MSH-16)
  if (loaded.origin.claudeEvent) {
    return buildClaudeHookDocument(loaded.origin.claudeEvent, payload, { sessionId: identity.sessionId, cwd: workspace.root });
  }
  return payload;
}

/** The NEXGILE_HOOK_* variables of one run. */
export function hookIdentityEnv(
  event: HookEventName,
  loaded: LoadedHooksJsonHook,
  identity: HookSessionIdentity,
  projectRoot: string,
): Record<string, string> {
  return {
    NEXGILE_HOOK_EVENT: event,
    NEXGILE_HOOK_ID: loaded.hook.id,
    NEXGILE_HOOK_SCOPE: loaded.scope,
    NEXGILE_HOOK_TASK_ID: identity.sessionId,
    // The hook's nesting depth: a process started by a hook runs no hooks of its own
    NEXGILE_HOOK_DEPTH: '1',
    NEXGILE_WORKSPACE_ROOT: projectRoot,
    CLAUDE_PROJECT_DIR: projectRoot,
    ...(loaded.origin.pluginRoot ? { CLAUDE_PLUGIN_ROOT: loaded.origin.pluginRoot } : {}),
  };
}

/**
 * The environment a hook runs with (MSH-14): built from an allowlist, never
 * inherited, so the app's API keys and tokens never reach a hook
 * (contract.ts `buildHookEnv`).
 */
export type HookEnvBuilder = (base: Record<string, string>, loaded: LoadedHooksJsonHook) => Record<string, string>;

const defaultEnvBuilder: HookEnvBuilder = (base, loaded) =>
  buildHookEnv(base, loaded, { projectRoot: base.NEXGILE_WORKSPACE_ROOT ?? process.cwd() });

let envBuilder: HookEnvBuilder = defaultEnvBuilder;
let answerInterpreter: HookAnswerInterpreter = interpretHookAnswer;

/** Replace the hook contract (tests, hosts): environment and the reading of answers. */
export function installHookContract(contract: { env?: HookEnvBuilder; interpret?: HookAnswerInterpreter }): void {
  if (contract.env) envBuilder = contract.env;
  if (contract.interpret) answerInterpreter = contract.interpret;
}

// ============================================================================
// Session
// ============================================================================

export interface HookEmitInput {
  subject?: string;
  tool?: HookToolContext;
  /** The file of a file event or FileChanged (absolute). */
  filePath?: string;
  /** The event's own payload keys (`start`, `prompt`, `tool`, …). */
  fields?: Record<string, unknown>;
  signal?: AbortSignal;
  /**
   * A completion event that another completion event follows in the same
   * attempt (BeforeTaskComplete, then Stop): when it passes, the attempt is
   * not over yet, so its blocks in a row keep counting.
   */
  completionContinues?: boolean;
  /**
   * Takes a hook for this run: false leaves it out. An event several sessions are told
   * about (ConfigChange) passes one claim to all of them, so each hook runs once per change
   * whatever the number of open chats (hooks finding 9).
   */
  claimHook?: (loaded: LoadedHooksJsonHook) => boolean;
}

/**
 * A claim for an event several sessions run (ConfigChange): the first session to take a hook
 * runs it, the others leave it out. A hook is its file and id, so a global hook and each
 * project's own hooks are told once.
 */
export function createHookClaim(): (loaded: LoadedHooksJsonHook) => boolean {
  const taken = new Set<string>();
  return loaded => {
    const key = `${loaded.filePath}\u0000${loaded.hook.id}`;
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  };
}

export interface HookSessionOptions extends HookSessionIdentity {
  projectRoot: string;
  /** The workspace (its plugins' hooks, COW-01). */
  workspaceRoot?: string;
  /** The session's mode at the time of an event (its agent). */
  getMode?: () => string | undefined;
  /** Test seams. */
  loadSnapshot?: (projectRoot: string) => HooksJsonSnapshot;
  runCommand?: HookCommandRunner;
  isProjectTrusted?: (projectRoot: string) => boolean;
  /** Test seam: whether a project hook was approved (MSH-15; default: the approvals file). */
  isHookApproved?: (loaded: LoadedHooksJsonHook) => boolean;
  /** Called with each run (default: the Output panel's Hooks channel). */
  onRun?: (report: HookRunReport) => void;
  /** Notices raised outside a turn (FileChanged hooks). */
  onNotice?: (notice: string) => void;
  /** Interval of the FileChanged watcher (ms). */
  fileWatchIntervalMs?: number;
  /**
   * The session's folder for the variables hooks keep for the agent's commands
   * (`NEXGILE_ENV_FILE` / `CLAUDE_ENV_FILE`, env-file.ts). Without one, hooks get no file.
   */
  envFileDir?: string;
  /** Asks the session's model for a prompt or verifier hook (MSH-13). Without it those hooks fail. */
  askModel?: HookModelAsk;
  /** The model prompt and verifier hooks ask (Settings → AI); undefined: the session's. */
  getHookModel?: () => string | undefined;
  /** Calls a tool of an enabled source for an mcp_tool hook (MSH-13). */
  callMcpTool?: HookMcpToolCaller;
  /** Test seam: the fetch of http hooks. */
  fetch?: typeof globalThis.fetch;
  /** Test seam: the environment http hook headers read. */
  httpEnv?: NodeJS.ProcessEnv;
  /**
   * Starts a new chat for an agent hook with `newChat` (OpenCode extension, MSH-20).
   * Without it such hooks are skipped.
   */
  startChat?: HookChatStarter;
  /**
   * The workspace folder whose run history (`hooks-history.jsonl`) gets the runs
   * of the Hooks panel's hooks, so the panel shows them (MSH-20).
   */
  historyRoot?: string;
}

/** Starts a new chat with an agent hook's prompt (OpenCode extension `newChat`). */
export type HookChatStarter = (request: { loaded: LoadedHooksJsonHook; event: HookEventName; prompt: string; filePath?: string }) => Promise<{ sessionId?: string } | void>;

/** A run of a hooks.json hook as the Hooks panel's history records it (null: not one of the panel's hooks). */
export function hookRunRecordFromReport(report: HookRunReport, loaded: LoadedHooksJsonHook | undefined): HookRunRecord | null {
  if (!loaded || loaded.origin.format !== 'nexgile' || loaded.origin.plugin || loaded.origin.skill) return null;
  if (loaded.hook.type !== 'command' && loaded.hook.type !== 'agent') return null;
  const trigger = hookTriggerForEvent(report.event);
  if (!trigger) return null;
  const ok = report.status === 'ok';
  return {
    runId: randomUUID(),
    hookId: report.hookId,
    scope: loaded.scope,
    name: loaded.hook.name ?? loaded.hook.description ?? loaded.hook.id,
    trigger,
    actionType: loaded.hook.type === 'command' ? 'shell' : 'agent',
    ts: Date.now() - report.durationMs,
    durationMs: report.durationMs,
    ok,
    source: 'event',
    ...(loaded.hook.type === 'command' ? { exitCode: report.exitCode, stdout: report.stdout, stderr: report.stderr } : {}),
    ...(report.status === 'timed_out' ? { timedOut: true } : {}),
    // A block or a skip is the hook doing its job: kept as such, never as an error (hooks finding 13)
    ...(report.status === 'blocked' ? { blocked: true } : {}),
    ...(report.status === 'skipped' ? { skipped: true } : {}),
    ...(report.note ? { note: report.note } : {}),
    ...(!ok && report.status !== 'blocked' && report.status !== 'skipped' ? { error: report.note ?? hookRunFailure(report) } : {}),
    ...(report.sessionId ? { sessionId: report.sessionId } : {}),
  };
}

/** Words for a failed run that left no note. */
function hookRunFailure(report: HookRunReport): string {
  if (report.status === 'timed_out') return `timed out after ${report.durationMs} ms`;
  if (report.status === 'cancelled') return 'was cancelled';
  return report.exitCode !== null ? `exited ${report.exitCode}` : 'failed';
}

function isStillActive(loaded: LoadedHooksJsonHook): boolean {
  try {
    return loaded.isActive?.() !== false;
  } catch {
    return false;
  }
}

export class HookSession {
  private snapshot: HooksJsonSnapshot | null = null;
  private readonly instanceId = randomUUID().slice(0, 8);
  private completionBlocks = 0;
  /** Past the completion budget: the rest of this attempt's blocks are bypassed. */
  private completionBypassing = false;
  private readonly toolEventBudget = new TurnBudget(HOOK_MAX_PER_TURN, HOOK_TURN_WALL_CLOCK_BUDGET_MS, HOOK_TOOL_BUDGET_EXHAUSTED_WARNING);
  private readonly fileEventBudget = new TurnBudget(HOOK_FILE_EVENTS_MAX_PER_TURN, HOOK_FILE_EVENTS_WALL_CLOCK_BUDGET_MS, HOOK_FILE_BUDGET_EXHAUSTED_WARNING);
  private readonly modelBudget = new ModelRequestBudget();
  private readonly promptModelBudget = new ModelRequestBudget();
  private readonly agentInstructions = new AgentInstructionBudget();
  private readonly watched = new Map<string, (curr: Stats, prev: Stats) => void>();
  private readonly fileQueues = new Map<string, Promise<void>>();
  private disposed = false;
  /** The chat's folder while it lies inside the project and has no hooks of its own (`changeProject`). */
  private folderWithoutHooks: string | null = null;

  constructor(private options: HookSessionOptions) {}

  get projectRoot(): string {
    return this.options.projectRoot;
  }

  /**
   * The person picked another folder for the chat: from now on that folder's project hooks run, and those of the
   * folder it left do not. Global hooks stay as the session read them at its start. The hooks of a run that is under
   * way finish with the folder they started in. A folder inside the project that has no hooks of its own keeps the
   * project's (going into `src/` takes no guard away) until it gets some.
   */
  changeProject(projectRoot: string): void {
    this.folderWithoutHooks = null;
    if (this.disposed || resolve(projectRoot) === resolve(this.options.projectRoot)) return;
    const before = this.getSnapshot();
    const fresh = this.readSnapshot(projectRoot);
    const ofFolder = fresh.hooks.filter(h => h.scope === 'project');
    if (ofFolder.length === 0 && isPathInside(resolve(this.options.projectRoot), resolve(projectRoot))) {
      this.folderWithoutHooks = projectRoot;
      return;
    }
    this.options = { ...this.options, projectRoot };
    this.snapshot = {
      ...before,
      hooks: [...before.hooks.filter(h => h.scope !== 'project'), ...ofFolder],
      issues: [...before.issues.filter(i => i.scope !== 'project'), ...fresh.issues.filter(i => i.scope === 'project')],
      takenAt: fresh.takenAt,
    };
    // A project skill's hooks went with the folder; used again, they register again
    this.addedSources.clear();
    this.approvalsStamp = this.readApprovalsStamp();
    this.syncFileWatches();
  }

  /** The hooks this session runs (read on first use, then kept). */
  getSnapshot(): HooksJsonSnapshot {
    if (!this.snapshot) {
      this.pluginRules = this.options.workspaceRoot ? forChat(this.options.sessionId, () => pluginRulesState(this.options.workspaceRoot!)) : '';
      this.snapshot = this.readSnapshot(this.options.projectRoot);
      this.approvalsStamp = this.readApprovalsStamp();
      this.syncFileWatches();
    } else {
      this.liftUntrusted();
      this.pickUpNewlyApprovedProjectHooks();
      this.followPluginRules();
    }
    return this.snapshot;
  }

  /** What an organisation said about the plugins of the workspace when the snapshot was last brought up to date. */
  private pluginRules = '';

  /**
   * The plugins that an organisation gives out (CTL-14) are not the chat's: a hook of theirs that came, or has another version now, counts from its next event
   * on, so that what a company asks for at each step does not wait for a new chat. One that went is inactive already (plugins/hooks.ts).
   */
  private followPluginRules(): void {
    const { workspaceRoot, sessionId } = this.options;
    if (!this.snapshot || !workspaceRoot || this.options.loadSnapshot) return;
    try {
      const now = forChat(sessionId, () => pluginRulesState(workspaceRoot));
      if (now === this.pluginRules) return;
      this.pluginRules = now;
      const given = forChat(sessionId, () => loadPluginHooks(workspaceRoot, { onlyListed: true })).hooks;
      const own = `${resolve(getWorkspacePluginsPath(workspaceRoot))}${sep}`;
      const kept = this.snapshot.hooks.filter(h => !h.origin.plugin || !h.origin.pluginRoot || resolve(h.origin.pluginRoot).startsWith(own));
      this.snapshot = { ...this.snapshot, hooks: [...kept, ...given] };
      this.syncFileWatches();
    } catch {
      // Keep the snapshot as it was
    }
  }

  private readSnapshot(projectRoot: string): HooksJsonSnapshot {
    if (this.options.loadSnapshot) return this.options.loadSnapshot(projectRoot);
    const { workspaceRoot } = this.options;
    return forChat(this.options.sessionId, () => loadHooksJsonSnapshot(projectRoot, { projectTrusted: this.isTrusted(projectRoot), ...(workspaceRoot ? { workspaceRoot } : {}) }));
  }

  /** The folder was trusted while the chat is open: its hooks count from now on (each run still asks for the approval). */
  private liftUntrusted(): void {
    if (!this.snapshot?.hooks.some(h => h.untrusted) || !this.isTrusted()) return;
    this.snapshot = { ...this.snapshot, hooks: this.snapshot.hooks.map(({ untrusted: _, ...loaded }) => loaded) };
    this.syncFileWatches();
  }

  /** When hook-approvals.json last changed, as seen when the snapshot was last brought up to date. */
  private approvalsStamp: number | null = null;

  private readApprovalsStamp(): number {
    try {
      return statSync(getHookApprovalsPath()).mtimeMs;
    } catch {
      return 0;
    }
  }

  /**
   * The snapshot stays what the session started with, with one exception: a
   * project hook the person approves while the chat is open (Review hooks →
   * Approve) runs in that chat from then on. Only hooks of the folder's
   * hooks.json that are approved as they are now are added, and one that was
   * changed and approved again takes the place of its earlier version; a hook
   * that was not approved, or changed since, is still left out, so an edit to
   * the file alone never reaches a running session.
   */
  private pickUpNewlyApprovedProjectHooks(): void {
    if (!this.snapshot || this.options.loadSnapshot || this.disposed) return;
    const stamp = this.readApprovalsStamp();
    if (stamp === this.approvalsStamp) return;
    this.approvalsStamp = stamp;
    if (this.folderWithoutHooks) this.changeProject(this.folderWithoutHooks);
    if (!this.isTrusted()) return;
    try {
      const projectPath = getProjectHooksJsonPath(this.options.projectRoot);
      if (resolve(projectPath) === resolve(getGlobalHooksJsonPath())) return;
      const key = (h: LoadedHooksJsonHook) => `${h.scope}/${h.hook.id}`;
      const approved = new Map(loadHooksJsonFile(projectPath, 'project').hooks.filter(h => this.isApproved(h)).map(h => [key(h), h]));
      const kept = this.snapshot.hooks.map((h) => {
        const now = approved.get(key(h));
        approved.delete(key(h));
        // The version this chat started with is no longer the approved one: it would never run again
        return now && !this.isApproved(h) ? now : h;
      });
      this.snapshot = { ...this.snapshot, hooks: [...kept, ...approved.values()] };
      this.syncFileWatches();
    } catch {
      // Keep the snapshot as it was
    }
  }

  /** Read the hook files again (a reopened session). Hooks added later (a skill's) register again on their next use. */
  reload(): void {
    this.snapshot = null;
    this.addedSources.clear();
    this.getSnapshot();
  }

  private readonly addedSources = new Set<string>();

  /**
   * Hooks the session gains while it runs: a skill's front-matter hooks, once
   * the skill is used (MSH-16). They run from then until the session ends.
   * Adding the same source again does nothing; returns whether it was added.
   */
  addSessionHooks(source: string, hooks: readonly LoadedHooksJsonHook[], issues: readonly HooksJsonIssue[] = []): boolean {
    if (this.disposed || this.addedSources.has(source)) return false;
    this.addedSources.add(source);
    const snapshot = this.getSnapshot();
    const present = new Set(snapshot.hooks.map(h => `${h.scope}/${h.hook.id}`));
    for (const loaded of hooks) {
      if (present.has(`${loaded.scope}/${loaded.hook.id}`)) continue;
      snapshot.hooks.push(loaded.scope === 'project' && !this.isTrusted() ? { ...loaded, untrusted: true } : loaded);
    }
    snapshot.issues.push(...issues);
    this.syncFileWatches();
    return true;
  }

  /** Whether hooks of this source were added (tests, callers that add once). */
  hasSessionHookSource(source: string): boolean {
    return this.addedSources.has(source);
  }

  /** `once: true`: the hook is gone after its first successful run. */
  private dropOnceHook(loaded: LoadedHooksJsonHook): void {
    if (!this.snapshot) return;
    this.snapshot = { ...this.snapshot, hooks: this.snapshot.hooks.filter(h => h !== loaded) };
  }

  private isApproved(loaded: LoadedHooksJsonHook, projectRoot = this.options.projectRoot): boolean {
    if (this.options.isHookApproved) return this.options.isHookApproved(loaded);
    try {
      return getHooksJsonApprovalState(projectRoot, loaded) === 'approved';
    } catch {
      return false;
    }
  }

  private isTrusted(projectRoot = this.options.projectRoot): boolean {
    try {
      return (this.options.isProjectTrusted ?? isFolderTrusted)(projectRoot);
    } catch {
      return false;
    }
  }

  private context(event: HookEventName, input: HookEmitInput): HookEventContext {
    const mode = this.options.getMode?.() ?? this.options.mode;
    return {
      event,
      ...(input.subject !== undefined ? { subject: input.subject } : {}),
      ...(input.tool ? { tool: input.tool } : {}),
      ...(input.filePath ? { filePath: input.filePath } : {}),
      ...(mode ? { mode } : {}),
    };
  }

  /** The hooks an event would run (cheap: nothing runs). */
  hooksFor(event: HookEventName, input: HookEmitInput = {}): LoadedHooksJsonHook[] {
    // Settings → Hooks → Enable hooks off: no hook runs (MSH-17)
    if (!areHooksEnabled()) return [];
    return selectHooksForEvent(this.getSnapshot().hooks, this.context(event, input), this.options.projectRoot);
  }

  /** True when some hook of the event exists at all (matcher not checked). */
  hasHooksForEvent(event: HookEventName): boolean {
    if (!areHooksEnabled()) return false;
    return this.getSnapshot().hooks.some(h => h.hook.event === event && h.hook.enabled && !h.untrusted);
  }

  /** Run an event's hooks. Never throws. */
  async emit(event: HookEventName, input: HookEmitInput = {}): Promise<HookEventOutcomeWithExtras> {
    if (this.disposed) return { ...emptyHookOutcome(event), extras: [] };
    // A hook never starts hooks: an app run from inside a hook (NEXGILE_HOOK_DEPTH set) runs none
    if (Number(process.env.NEXGILE_HOOK_DEPTH ?? 0) >= 1) return { ...emptyHookOutcome(event), extras: [] };
    // TaskStart and CwdChanged empty their file first, hooks or not: what was kept
    // from before stops reaching the agent's commands
    const envFile = envFileForHookEvent(this.options.envFileDir, event);
    let hooks: LoadedHooksJsonHook[];
    try {
      hooks = this.hooksFor(event, input);
      if (input.claimHook) hooks = hooks.filter(input.claimHook);
    } catch {
      return { ...emptyHookOutcome(event), extras: [] };
    }
    if (hooks.length === 0) {
      if (COMPLETION_HOOK_EVENTS.has(event) && !input.completionContinues) this.resetCompletionBudget();
      return { ...emptyHookOutcome(event), extras: [] };
    }
    // Past its per-turn budget an event kind's hooks are skipped for the rest of the
    // turn, all but the guards: a PreToolUse hook that must not be bypassed runs on every call.
    // A run takes its place in the budget as it starts (`mayRun` below), so tool calls that run
    // at the same time cannot all pass the check before any of them is counted.
    const budget = this.budgetFor(event);
    const budgetNotices: string[] = [];
    const noteBudgetSpent = () => {
      const warning = budget?.takeWarning();
      if (warning) {
        budgetNotices.push(warning);
        this.options.onNotice?.(warning);
      }
    };
    if (budget?.exhausted) {
      noteBudgetSpent();
      hooks = hooks.filter(loaded => isGuardHook(loaded, event));
      if (hooks.length === 0) return { ...emptyHookOutcome(event), notices: budgetNotices, extras: [] };
    }
    const takeBudget = (loaded: LoadedHooksJsonHook): boolean => {
      if (!budget) return true;
      if (budget.exhausted && !isGuardHook(loaded, event)) {
        noteBudgetSpent();
        return false;
      }
      budget.begin();
      return true;
    };
    const ctx = this.context(event, input);
    const identity = { ...this.options, instanceId: this.instanceId, mode: ctx.mode };
    const projectRoot = this.options.projectRoot;
    const trusted = this.isTrusted();
    let outcome: HookEventOutcomeWithExtras;
    try {
      outcome = await runHooksJsonHooks(hooks, ctx, {
        projectRoot,
        payloadFor: loaded => buildHookPayload(event, loaded, identity, { root: projectRoot, trusted }, input.fields),
        envFor: loaded => {
          const base = hookIdentityEnv(event, loaded, identity, projectRoot);
          if (envFile) Object.assign(base, { NEXGILE_ENV_FILE: envFile, CLAUDE_ENV_FILE: envFile });
          return envBuilder(base, loaded);
        },
        ...(input.filePath ? { filePathArg: isAbsolute(input.filePath) ? input.filePath : resolve(projectRoot, input.filePath) } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
        ...(this.options.runCommand ? { runCommand: this.options.runCommand } : {}),
        interpret: answerInterpreter,
        // Trust is read at each run: revoking it stops project hooks at their next run
        // and so is approval (MSH-15): a project hook runs only as the user approved it
        // and a plugin's hook only while the plugin is enabled (COW-01)
        // and the machine-wide policy (global hooks.json security.allowProjectHooks, MSH-17) can stop every project hook
        mayRun: loaded => forChat(this.options.sessionId, () => isStillActive(loaded))
          && (loaded.scope !== 'project' || (this.isTrusted(projectRoot) && this.isApproved(loaded, projectRoot) && this.projectModelHooksAllowed(loaded) && this.projectHooksAllowed()))
          && takeBudget(loaded),
        runAction: request => this.runAction(request, projectRoot),
        takeAgentInstruction: (loaded, files) => this.agentInstructions.take(loaded, files),
        onRun: (report, loaded) => {
          budget?.addTime(report.durationMs);
          if (loaded?.hook.once && report.status === 'ok') this.dropOnceHook(loaded);
          try {
            // The Hooks panel's hooks go to its run history (which mirrors them into the Output panel)
            const record = this.options.historyRoot && !this.options.onRun ? hookRunRecordFromReport(report, loaded) : null;
            if (record) {
              // The file or tool it ran for, as the panel's history lists them
              const filePath = input.filePath ? relative(projectRoot, isAbsolute(input.filePath) ? input.filePath : resolve(projectRoot, input.filePath)).split(sep).join('/') : undefined;
              appendHookRunRecord(this.options.historyRoot!, {
                ...record,
                sessionId: record.sessionId ?? this.options.sessionId,
                ...(filePath ? { filePath } : {}),
                ...(input.tool?.name ? { toolName: input.tool.name } : {}),
              });
            }
            else (this.options.onRun ?? logHookRun)(report);
          } catch {
            // Recording never breaks a run
          }
        },
        ...(this.options.startChat ? { startChat: this.options.startChat } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ...emptyHookOutcome(event), notices: [`${event} hooks failed: ${message}`], extras: [] };
    }

    if (budgetNotices.length > 0) outcome = { ...outcome, notices: [...budgetNotices, ...outcome.notices] };

    // hookSpecificOutput.watchPaths: the latest list replaces the one before (an empty one clears it)
    const watch = [...outcome.extras].reverse().find(entry => Array.isArray((entry.extra as HookAnswerExtra).watchPaths));
    if (watch) this.setExtraWatchPaths((watch.extra as HookAnswerExtra).watchPaths!);

    if (COMPLETION_HOOK_EVENTS.has(event)) {
      // Blocks in a row are counted across the completion events of one attempt and of the
      // attempts that follow it; the count starts again only once an attempt is let through
      // (or with the user's next message). Once over the budget, every block of the attempt
      // is bypassed, so two hooks that each block cannot keep the agent working forever.
      if (outcome.blocked) {
        if (!this.completionBypassing && this.completionBlocks < HOOK_COMPLETION_BLOCK_BUDGET) {
          this.completionBlocks++;
          return outcome;
        }
        const notices = [...outcome.notices];
        if (!this.completionBypassing) {
          this.completionBypassing = true;
          notices.push(HOOK_COMPLETION_BYPASS_WARNING.replace('{count}', String(this.completionBlocks + 1)));
        }
        outcome = { ...outcome, blocked: false, reason: undefined, blockedBy: undefined, notices };
      }
      if (!input.completionContinues) this.resetCompletionBudget();
    }
    return outcome;
  }

  /** `security.allowProjectHooks: false` in the global file stops every project hook (read at each run). */
  private projectHooksAllowed(): boolean {
    if (this.snapshot?.security?.allowProjectHooks === false) return false;
    return areProjectHooksAllowedByPolicy();
  }

  /** `security.allowProjectModelHooks: false` in the global file stops project prompt, verifier and agent hooks. */
  private projectModelHooksAllowed(loaded: LoadedHooksJsonHook): boolean {
    if (loaded.scope !== 'project') return true;
    if (loaded.hook.type !== 'prompt' && loaded.hook.type !== 'verifier' && loaded.hook.type !== 'agent') return true;
    return this.snapshot?.security?.allowProjectModelHooks !== false;
  }

  /** Run a `prompt`, `verifier`, `http` or `mcp_tool` hook (MSH-13). Never throws. */
  private async runAction(request: HookActionRequest, projectRoot: string): Promise<HookCommandResult> {
    const { loaded, event } = request;
    const { hook } = loaded;
    const signalOpt = request.signal ? { signal: request.signal } : {};
    try {
      if (hook.type === 'http') {
        return await runHttpHook({
          hook,
          scope: loaded.scope,
          body: serializeHookPayload(request.payload),
          timeoutMs: request.timeoutMs,
          ...signalOpt,
          ...(this.snapshot?.security ? { security: this.snapshot.security } : {}),
          env: this.options.httpEnv ?? process.env,
          ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
        });
      }
      if (hook.type === 'mcp_tool') {
        return await runMcpToolHook({ hook, document: request.payload, timeoutMs: request.timeoutMs, ...signalOpt, ...(this.options.callMcpTool ? { callMcpTool: this.options.callMcpTool } : {}) });
      }
      if (hook.type === 'prompt' || hook.type === 'verifier') {
        const budget = PROMPT_HOOK_EVENTS_WITH_OWN_BUDGET.has(event) ? this.promptModelBudget : this.modelBudget;
        const refusing = isGatingForHook(loaded, event);
        if (!budget.take(refusing)) {
          const scope = budget === this.promptModelBudget ? 'this message' : 'this turn';
          return {
            exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 0,
            skipped: {
              reason: refusing
                ? `${scope} has used all ${HOOK_MODEL_CALLS_MAX_PER_TURN} of its hook model requests`
                : `${scope} has used the ${HOOK_MODEL_CALLS_MAX_PER_TURN - HOOK_MODEL_CALLS_RESERVED_FOR_GATES} hook model requests advisory hooks may make`,
              // A hook that can refuse warns every time; advisory ones once, with the budget's warning
              warn: refusing || budget.takeWarning(),
            },
          };
        }
        const files = request.filePathArg ? [hookRelativePath(request.filePathArg, projectRoot)] : [];
        const model = hook.model ?? this.options.getHookModel?.();
        const run = {
          loaded,
          event,
          payload: request.payload,
          files,
          timeoutMs: request.timeoutMs,
          ...signalOpt,
          ...(model ? { model } : {}),
          ...(this.options.askModel ? { ask: this.options.askModel } : {}),
          takeExtraRequest: () => budget.take(refusing),
        };
        return hook.type === 'prompt'
          ? await runPromptHook(run)
          : await runVerifierHook({ ...run, tools: { projectRoot } });
      }
      return failedHookResult(`${hook.type} hooks cannot run here`, 0);
    } catch (error) {
      return failedHookResult(error instanceof Error ? error.message : String(error), 0);
    }
  }

  /** Completion blocks in a row so far (tests). */
  getCompletionBlockCount(): number {
    return this.completionBlocks;
  }

  /** A new user message (or an attempt let through) starts a new run of completion blocks. */
  resetCompletionBudget(): void {
    this.completionBlocks = 0;
    this.completionBypassing = false;
  }

  /**
   * A new turn (model response) starts: the tool and file events' per-turn budgets
   * start again. Called by the backends on each model response, and on each user message.
   */
  resetTurnBudgets(): void {
    this.toolEventBudget.reset();
    this.fileEventBudget.reset();
    this.modelBudget.reset();
  }

  /**
   * A new user message: UserPromptSubmit and UserPromptExpansion hooks get their 8
   * model requests again, and agent hooks their 5 instructions (MSH-13).
   */
  resetMessageBudgets(): void {
    this.promptModelBudget.reset();
    this.agentInstructions.reset();
  }

  /** The budget an event's hooks spend and are skipped by: the file events their own, the tool events theirs, the rest none. */
  private budgetFor(event: HookEventName): TurnBudget | undefined {
    if (FILE_HOOK_EVENTS.has(event)) return this.fileEventBudget;
    if (BUDGETED_TOOL_HOOK_EVENTS.has(event)) return this.toolEventBudget;
    return undefined;
  }

  // ==========================================================================
  // FileChanged
  // ==========================================================================

  /** The files FileChanged hooks watch (absolute). */
  watchedFiles(): string[] {
    return [...this.watched.keys()];
  }

  private wantedWatches(): Set<string> {
    const wanted = new Set<string>();
    for (const loaded of this.snapshot?.hooks ?? []) {
      if (loaded.hook.event !== 'FileChanged' || !loaded.hook.enabled || loaded.untrusted) continue;
      for (const subject of loaded.hook.matcher.subjects ?? []) {
        wanted.add(isAbsolute(subject) ? subject : join(this.options.projectRoot, subject));
      }
    }
    for (const extra of this.extraWatches) wanted.add(extra);
    return wanted;
  }

  private extraWatches = new Set<string>();

  /** Files hooks asked to watch (`hookSpecificOutput.watchPaths`, MSH-14): each list replaces the one before. */
  setExtraWatchPaths(paths: readonly string[], baseDir = this.options.projectRoot): void {
    this.extraWatches = new Set(paths.map(p => (isAbsolute(p) ? p : resolve(baseDir, p))));
    this.syncFileWatches();
  }

  private syncFileWatches(): void {
    if (this.disposed) return;
    const wanted = this.wantedWatches();
    for (const [path, listener] of this.watched) {
      if (!wanted.has(path)) {
        unwatchFile(path, listener);
        this.watched.delete(path);
      }
    }
    for (const path of wanted) {
      if (this.watched.has(path)) continue;
      const listener = (curr: Stats, prev: Stats) => {
        if (curr.mtimeMs === prev.mtimeMs && curr.size === prev.size && curr.ino === prev.ino) return;
        const change = prev.mtimeMs === 0 && curr.mtimeMs !== 0 ? 'add' : curr.mtimeMs === 0 ? 'unlink' : 'change';
        this.queueFileChanged(path, change);
      };
      // Polling follows the path, not the inode: an editor's atomic save (write + rename) is seen
      watchFile(path, { interval: this.options.fileWatchIntervalMs ?? 500, persistent: false }, listener);
      this.watched.set(path, listener);
    }
  }

  /** One run at a time per file; a change during a run makes one more run after it. */
  private queueFileChanged(absolutePath: string, change: 'add' | 'change' | 'unlink'): void {
    const previous = this.fileQueues.get(absolutePath) ?? Promise.resolve();
    const next = previous.then(async () => {
      if (this.disposed) return;
      const outcome = await this.emitFileChanged(absolutePath, change);
      for (const notice of outcome.notices) this.options.onNotice?.(notice);
    });
    this.fileQueues.set(absolutePath, next.catch(() => {}));
  }

  /** Fire FileChanged for a file (the watcher calls this; exported for tests). */
  emitFileChanged(absolutePath: string, change: 'add' | 'change' | 'unlink'): Promise<HookEventOutcomeWithExtras> {
    const relative = hookRelativePathOrAbsolute(absolutePath, this.options.projectRoot);
    return this.emit('FileChanged', {
      filePath: absolutePath,
      subject: basename(absolutePath),
      fields: { file: { path: relative, absolutePath, change } },
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const [path, listener] of this.watched) unwatchFile(path, listener);
    this.watched.clear();
  }
}

function hookRelativePathOrAbsolute(absolutePath: string, projectRoot: string): string {
  const root = resolve(projectRoot);
  const path = resolve(absolutePath);
  if (path === root) return '.';
  if (path.startsWith(root + '/') || path.startsWith(root + '\\')) return path.slice(root.length + 1).replace(/\\/g, '/');
  return path;
}

/** A guard: a PreToolUse hook that is never skipped for budget reasons. */
export function isGuardHook(loaded: LoadedHooksJsonHook, event: HookEventName): boolean {
  return event === 'PreToolUse' && (loaded.hook.enforcement === 'security' || loaded.hook.failureMode === 'block');
}

/** Model requests of prompt and verifier hooks (MSH-13): the last ones kept for hooks that can refuse. */
class ModelRequestBudget {
  private used = 0;
  private warned = false;

  /** One more request; false when none is left for this kind of hook. */
  take(refusing: boolean): boolean {
    const limit = refusing ? HOOK_MODEL_CALLS_MAX_PER_TURN : HOOK_MODEL_CALLS_MAX_PER_TURN - HOOK_MODEL_CALLS_RESERVED_FOR_GATES;
    if (this.used >= limit) return false;
    this.used += 1;
    return true;
  }

  /** True the first time it is asked after the budget ran out. */
  takeWarning(): boolean {
    if (this.warned) return false;
    this.warned = true;
    return true;
  }

  get spent(): number {
    return this.used;
  }

  reset(): void {
    this.used = 0;
    this.warned = false;
  }
}

/** Agent-hook instructions of one user message: 5 at most, each hook once per file (MSH-13). */
class AgentInstructionBudget {
  private readonly given = new Set<string>();
  private warned = false;

  take(loaded: LoadedHooksJsonHook, files: string): { ok: boolean; warning?: string } {
    const key = `${loaded.scope}\0${loaded.hook.id}\0${files}`;
    if (this.given.has(key)) return { ok: false };
    if (this.given.size >= HOOK_AGENT_ACTIONS_MAX_PER_MESSAGE) {
      if (this.warned) return { ok: false };
      this.warned = true;
      return { ok: false, warning: HOOK_AGENT_ACTIONS_EXHAUSTED_WARNING };
    }
    this.given.add(key);
    return { ok: true };
  }

  reset(): void {
    this.given.clear();
    this.warned = false;
  }
}

/** Invocations and wall clock one kind of event may spend in a turn. */
class TurnBudget {
  private invocations = 0;
  private wallClockMs = 0;
  private warned = false;

  constructor(
    private readonly maxInvocations: number,
    private readonly maxWallClockMs: number,
    private readonly exhaustedMessage: string,
  ) {}

  get exhausted(): boolean {
    return this.invocations >= this.maxInvocations || this.wallClockMs >= this.maxWallClockMs;
  }

  /** A run starts: it takes one of the turn's runs (before it ends, so runs at the same time are counted). */
  begin(): void {
    this.invocations += 1;
  }

  /** A run ended: its time counts against the turn's wall clock. */
  addTime(durationMs: number): void {
    if (Number.isFinite(durationMs) && durationMs > 0) this.wallClockMs += durationMs;
  }

  /** The warning, the first time it is asked for in a turn; after that, none. */
  takeWarning(): string | undefined {
    if (this.warned) return undefined;
    this.warned = true;
    return this.exhaustedMessage;
  }

  reset(): void {
    this.invocations = 0;
    this.wallClockMs = 0;
    this.warned = false;
  }
}
