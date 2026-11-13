/**
 * Which hooks apply to a session's agent events (E7-2): the hook files of the
 * project and the user (`.nexgile/hooks`, `<config dir>/hooks`; E7-1) plus the
 * hooks of the selected custom agent (E9-7). Also the shell runner the
 * runtime uses: the hook files' own (`runShellHookAction`), so a hook command
 * behaves the same whether it runs from the panel or from an event.
 */

import type { CustomAgentDefinition } from '../custom-agents/types.ts';
import { appendHookRunRecord, loadRunnableHooks } from '../hooks/storage.ts';
import { isOpenCodeRuntimeHook } from '../hooks/hooks-file.ts';
import {
  approveHookFingerprints,
  computeHookFingerprint,
  computeHooksJsonFingerprint,
  describeHookCommand,
  getHookApprovalState,
  hooksJsonApprovalId,
} from '../hooks/trust.ts';
import { loadHooksJsonSnapshot } from '../hooks/session.ts';
import type { HooksJsonHook } from '../hooks/hooks-file.ts';
import { loadProjectSkillHooks } from '../hooks/skill-hooks.ts';
import { loadCustomAgentsFromDir } from '../custom-agents/storage.ts';
import { getProjectAgentsDir } from '../nexgile-project/paths.ts';
import { createAgentHookRunRecord, createShellHookRunRecord, runShellHookAction } from '../hooks/runner.ts';
import { clampHookTimeout } from '../hooks/schema.ts';
import { appendOutputLog } from '../output-logs/store.ts';
import { areHooksEnabled, areProjectHooksAllowedByPolicy, HOOK_OUTPUT_NOT_LOGGED_NOTE, isHookVerboseLogging } from '../hooks/settings.ts';
import { HOOK_TRIGGER_EVENT_NAMES, type HookConfirmOption, type HookDefinition, type HookFileScope, type HookTrigger, type LoadedHook } from '../hooks/types.ts';
import {
  AGENT_HOOK_TRIGGERS,
  agentHookExtraEnv,
  agentHookPayloadFields,
  runAgentHooks,
  type AgentHookAction,
  type AgentHookOutcome,
  type AgentHookRun,
  type AgentHookTrigger,
  type HookShellRunner,
  type RunnableAgentHook,
} from './runtime.ts';

function isAgentHookTrigger(trigger: string): trigger is AgentHookTrigger {
  return (AGENT_HOOK_TRIGGERS as readonly string[]).includes(trigger);
}

function toAction(value: unknown): AgentHookAction | null {
  if (!value || typeof value !== 'object') return null;
  const action = value as Record<string, unknown>;
  if (action.type === 'shell' || action.type === 'runCommand' || action.type === 'command') {
    const command = action.command;
    if (typeof command !== 'string' || !command.trim()) return null;
    return { type: 'shell', command, ...(typeof action.cwd === 'string' ? { cwd: action.cwd } : {}) };
  }
  if (action.type === 'agent' || action.type === 'askAgent' || action.type === 'prompt') {
    const prompt = action.prompt;
    return typeof prompt === 'string' && prompt.trim() ? { type: 'agent', prompt } : null;
  }
  return null;
}

/** A loaded hook as a runnable agent-event hook (null for other triggers). */
export function hookFromHookFile(loaded: LoadedHook): RunnableAgentHook | null {
  const { hook } = loaded;
  if (!isAgentHookTrigger(hook.trigger)) return null;
  // A hooks.json hook matches tools the hooks.json way (names, wildcards, mcp:server/tool)
  const toolEntries = loaded.entry?.matcher.tools;
  return {
    ...(toolEntries?.length ? { toolEntries } : {}),
    id: loaded.id,
    name: hook.name,
    trigger: hook.trigger,
    action: hook.action.type === 'shell'
      ? { type: 'shell', command: hook.action.command, ...(hook.action.cwd ? { cwd: hook.action.cwd } : {}) }
      : { type: 'agent', prompt: hook.action.prompt },
    ...(hook.matcher !== undefined ? { matcher: hook.matcher } : {}),
    timeout: hook.timeout,
    enabled: hook.enabled,
    origin: loaded.scope,
    file: { scope: loaded.scope, id: loaded.id },
    ...(hook.confirm !== undefined ? { confirm: hook.confirm } : {}),
    ...(loaded.entry ? { entry: loaded.entry } : {}),
  };
}

/**
 * The hooks.json hooks this runtime runs (MSH-20): the OpenCode extensions the
 * hooks.json engine leaves to it, a Stop hook that asks first and an agent hook
 * whose prompt goes into the conversation. Every other hooks.json hook runs in
 * the engine (agent/core/hooks-json-runtime.ts), so none runs twice.
 */
export function loadAgentEventHookFiles(projectRoot: string): RunnableAgentHook[] {
  try {
    return loadRunnableHooks(projectRoot)
      .filter(loaded => loaded.entry !== undefined && isOpenCodeRuntimeHook(loaded.entry))
      .map(hookFromHookFile)
      .filter((hook): hook is RunnableAgentHook => hook !== null);
  } catch {
    return [];
  }
}

/** A custom agent's `hooks` entries, as runnable agent-event hooks (invalid entries are skipped). */
export function hooksFromCustomAgent(agent: CustomAgentDefinition | null | undefined): RunnableAgentHook[] {
  if (!agent?.hooks?.length) return [];
  const hooks: RunnableAgentHook[] = [];
  agent.hooks.forEach((raw, index) => {
    const trigger = typeof raw.trigger === 'string' ? raw.trigger : null;
    const action = toAction(raw.action ?? (typeof raw.command === 'string' ? { type: 'shell', command: raw.command } : undefined));
    if (!trigger || !action || !isAgentHookTrigger(trigger)) return;
    const matcher = typeof raw.matcher === 'string' || Array.isArray(raw.matcher) ? raw.matcher as string | string[] : undefined;
    hooks.push({
      id: typeof raw.id === 'string' ? raw.id : `${agent.id}-${index + 1}`,
      name: typeof raw.name === 'string' ? raw.name : `${agent.name} ${trigger} hook`,
      trigger,
      action,
      ...(matcher ? { matcher } : {}),
      ...(typeof raw.timeout === 'number' ? { timeout: raw.timeout } : {}),
      ...(raw.enabled === false ? { enabled: false } : {}),
      origin: `agent:${agent.id}`,
    });
  });
  return hooks;
}

/** Approval id of a workspace agent's hook (MSH-15): next to hook-file ids, which never contain ":". */
export function agentHookApprovalId(agentId: string, hookId: string): string {
  return `agent:${agentId}/${hookId}`;
}

/** A workspace agent's hook as a project hook to approve (MSH-15). */
function agentHookForApproval(agent: CustomAgentDefinition, hook: RunnableAgentHook): Pick<LoadedHook, 'id' | 'scope' | 'hook' | 'filePath'> & { scope: 'project' } {
  return { id: agentHookApprovalId(agent.id, hook.id), scope: 'project', hook: toHookDefinition(hook), filePath: agent.filePath ?? '' };
}

/**
 * A custom agent's hooks that may run: a workspace agent comes with the
 * project, so its hooks need the user's approval like the project's hook files
 * (MSH-15); user and built-in agents are the user's own.
 */
export function runnableCustomAgentHooks(projectRoot: string, agent: CustomAgentDefinition | null | undefined): RunnableAgentHook[] {
  if (!areHooksEnabled()) return [];
  const hooks = hooksFromCustomAgent(agent);
  if (!agent || agent.scope !== 'workspace') return hooks;
  // A workspace agent's hooks are project hooks: the machine-wide policy can stop them (MSH-17)
  if (!areProjectHooksAllowedByPolicy()) return [];
  return hooks.filter(hook => getHookApprovalState(projectRoot, agentHookForApproval(agent, hook)) === 'approved');
}

/** Every hook for a session: hook files first (project, then global), then the selected agent's. */
export function loadSessionAgentHooks(projectRoot: string, agent?: CustomAgentDefinition | null): RunnableAgentHook[] {
  return [...loadAgentEventHookFiles(projectRoot), ...runnableCustomAgentHooks(projectRoot, agent)];
}

/** Something in a project folder that runs only once the user approved it (MSH-15), for the review list. */
export interface ApprovableProjectHook {
  /** Approval id: the hook file id, `agent:<agent>/<hook>` or `hooks.json:<id>`. */
  id: string;
  name: string;
  /** Hook files and agent hooks. */
  trigger?: HookTrigger;
  /** hooks.json hooks: the event name (`PreToolUse`, …). */
  event?: string;
  filePath: string;
  enabled: boolean;
  agentName?: string;
  actionType: 'shell' | 'agent' | 'prompt' | 'verifier' | 'http' | 'mcp_tool';
  /** Shell hooks: the exact executable and arguments it runs. */
  executable?: string;
  args?: string[];
  cwd?: string;
  prompt?: string;
  /** http hooks (MSH-13): where it posts and the names of the headers it sets. */
  url?: string;
  headerNames?: string[];
  /** mcp_tool hooks (MSH-13): what it calls, its arguments as JSON. */
  server?: string;
  tool?: string;
  input?: string;
  /** What the approval is bound to, as the hook is now. */
  fingerprint: string;
}

function fromHookDefinition(projectRoot: string, entry: Pick<LoadedHook, 'id' | 'hook' | 'filePath'>, agentName?: string): ApprovableProjectHook {
  const { hook } = entry;
  const base = {
    id: entry.id,
    name: hook.name,
    trigger: hook.trigger,
    filePath: entry.filePath,
    enabled: hook.enabled,
    ...(agentName ? { agentName } : {}),
    fingerprint: computeHookFingerprint(hook, projectRoot),
  };
  if (hook.action.type === 'shell') {
    const { executable, args } = describeHookCommand(hook.action.command);
    return { ...base, actionType: 'shell', executable, args, ...(hook.action.cwd ? { cwd: hook.action.cwd } : {}) };
  }
  return { ...base, actionType: 'agent', prompt: hook.action.prompt };
}

/** What a hooks.json hook does, as the review list shows it before it may run (MSH-13: every action type). */
function hooksJsonReviewAction(hook: HooksJsonHook): Pick<ApprovableProjectHook, 'actionType' | 'executable' | 'args' | 'cwd' | 'prompt' | 'url' | 'headerNames' | 'server' | 'tool' | 'input'> {
  switch (hook.type) {
    case 'agent':
    case 'prompt':
    case 'verifier':
      return { actionType: hook.type, prompt: hook.prompt ?? '' };
    case 'http':
      return { actionType: 'http', url: hook.url ?? '', ...(hook.headers && Object.keys(hook.headers).length ? { headerNames: Object.keys(hook.headers) } : {}) };
    case 'mcp_tool':
      return { actionType: 'mcp_tool', server: hook.server ?? '', tool: hook.tool ?? '', ...(hook.input ? { input: JSON.stringify(hook.input) } : {}) };
    default:
      return { actionType: 'shell', executable: hook.command ?? '', args: hook.args, ...(hook.cwd ? { cwd: hook.cwd } : {}) };
  }
}

/**
 * Everything in a project folder that needs the user's approval before it
 * runs (MSH-15): its hook files, the hooks of its workspace agents and its
 * hooks.json hooks. Read whatever the folder's trust, for the review list.
 */
export function listApprovableProjectHooks(projectRoot: string): ApprovableProjectHook[] {
  // The project's hook files moved into hooks.json (MSH-20): they are listed with its hooks below
  const items: ApprovableProjectHook[] = [];
  try {
    for (const agent of loadCustomAgentsFromDir(getProjectAgentsDir(projectRoot), 'workspace').agents) {
      for (const hook of hooksFromCustomAgent(agent)) items.push(fromHookDefinition(projectRoot, agentHookForApproval(agent, hook), agent.name));
    }
  } catch {
    // No agents folder, or unreadable: nothing to approve there
  }
  try {
    // hooks.json, Claude Code's .claude/settings*.json and the project skills' hooks (MSH-16)
    const loadedHooks = [...loadHooksJsonSnapshot(projectRoot, { projectTrusted: true }).hooks, ...loadProjectSkillHooks(projectRoot).hooks];
    for (const loaded of loadedHooks) {
      if (loaded.scope !== 'project') continue;
      const { hook } = loaded;
      items.push({
        id: hooksJsonApprovalId(hook.id),
        name: hook.description || hook.id,
        event: hook.event,
        filePath: loaded.filePath,
        enabled: hook.enabled,
        fingerprint: computeHooksJsonFingerprint(hook, projectRoot),
        ...hooksJsonReviewAction(hook),
      });
    }
  } catch {
    // An unreadable hooks.json lists nothing (its issues show in the Hooks panel)
  }
  return items;
}

/** Approve the folder's project hooks as they are now: the listed approval ids, or all of them. */
export function approveListedProjectHooks(projectRoot: string, ids?: readonly string[]): number {
  const wanted = ids ? new Set(ids) : null;
  const hooks = listApprovableProjectHooks(projectRoot).filter(h => !wanted || wanted.has(h.id));
  approveHookFingerprints(projectRoot, hooks);
  return hooks.length;
}

/** The hook as a hook-file definition, for the shared shell runner. */
function toHookDefinition(hook: RunnableAgentHook): HookDefinition {
  return {
    version: 1,
    name: hook.name,
    enabled: hook.enabled !== false,
    trigger: hook.trigger as HookTrigger,
    ...(hook.matcher !== undefined ? { matcher: hook.matcher } : {}),
    action: hook.action.type === 'shell'
      ? { type: 'shell', command: hook.action.command, ...(hook.action.cwd ? { cwd: hook.action.cwd } : {}) }
      : { type: 'agent', prompt: hook.action.prompt },
    timeout: clampHookTimeout(hook.timeout),
  };
}

/** Shell runner for agent-event hooks: the hook files' runner, with the event as NEXGILE_* variables. */
export function createAgentHookShellRunner(context: { workspaceId?: string; workspaceRootPath?: string } = {}): HookShellRunner {
  return async (hook, event, signal) => {
    const result = await runShellHookAction(toHookDefinition(hook), {
      projectRoot: event.projectRoot,
      hookId: hook.id,
      ...(hook.file ? { scope: hook.file.scope } : {}),
      ...(hook.entry ? { entry: hook.entry } : {}),
      trigger: event.trigger,
      sessionId: event.sessionId,
      fields: agentHookPayloadFields(event),
      ...(context.workspaceId ? { workspaceId: context.workspaceId } : {}),
      ...(context.workspaceRootPath ? { workspaceRootPath: context.workspaceRootPath } : {}),
      ...(event.prompt !== undefined ? { prompt: event.prompt } : {}),
      ...(event.toolName ? { toolName: event.toolName } : {}),
      ...(event.toolInput !== undefined ? { toolInput: event.toolInput } : {}),
      extraEnv: agentHookExtraEnv(event),
      ...(signal ? { signal } : {}),
    });
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, timedOut: result.timedOut };
  };
}

/**
 * Record agent-event runs: hook-file runs go to the run history (shown in the
 * Hooks panel and the Output panel's Hooks channel); a custom agent's hooks
 * go to the Output panel only. Never throws.
 */
export function recordAgentHookRuns(
  workspaceRootPath: string,
  trigger: AgentHookTrigger,
  runs: readonly AgentHookRun[],
  extra: { sessionId?: string; toolName?: string } = {},
): void {
  for (const run of runs) {
    try {
      const startedAt = Date.now() - run.durationMs;
      if (run.hook.file) {
        const loaded: LoadedHook = {
          id: run.hook.file.id,
          scope: run.hook.file.scope,
          filePath: '',
          hook: toHookDefinition(run.hook),
        };
        if (run.hook.action.type === 'shell') {
          const record = createShellHookRunRecord(loaded, {
            exitCode: run.exitCode ?? null,
            stdout: run.ok ? run.output : '',
            stderr: run.ok ? '' : run.output,
            timedOut: !!run.timedOut,
            durationMs: run.durationMs,
            blocked: !run.ok,
          }, { source: 'event', startedAt, trigger, ...(extra.toolName ? { toolName: extra.toolName } : {}) });
          appendHookRunRecord(workspaceRootPath, { ...record, ...(extra.sessionId ? { sessionId: extra.sessionId } : {}) });
        } else {
          appendHookRunRecord(workspaceRootPath, createAgentHookRunRecord(loaded, extra.sessionId ? { sessionId: extra.sessionId } : {}, { source: 'event', startedAt, trigger }));
        }
      } else {
        appendOutputLog({
          channel: 'hooks',
          level: run.ok ? 'info' : 'warn',
          source: run.hook.name,
          message: `${HOOK_TRIGGER_EVENT_NAMES[trigger as HookTrigger] ?? trigger} hook (${run.hook.origin ?? 'agent'}): ${run.ok ? 'ok' : `failed${run.exitCode != null ? ` (exit ${run.exitCode})` : ''}`} in ${run.durationMs} ms${!run.output ? '' : isHookVerboseLogging() ? `\n${run.output}` : ` — ${HOOK_OUTPUT_NOT_LOGGED_NOTE}`}`,
        });
      }
    } catch {
      // Recording is best-effort
    }
  }
}

/** Where a confirmed Agent Stop hook runs, and for which session. */
export interface ConfirmedStopHookContext {
  projectRoot: string;
  sessionId: string;
  workspaceId?: string;
  workspaceRootPath: string;
}

/**
 * Run an Agent Stop hook that asked first (E7-5, KR-90), now that the user
 * picked `choice`: the hook file as it is now (null when it is gone or
 * disabled), run once with the choice, recorded like any other run. The
 * outcome's `followUp` is what the agent should act on (an agent action's
 * prompt, or what a failing command reports).
 */
export async function runConfirmedAgentStopHook(
  file: { scope: HookFileScope; id: string },
  choice: HookConfirmOption,
  context: ConfirmedStopHookContext,
  signal?: AbortSignal,
): Promise<AgentHookOutcome | null> {
  const hook = loadSessionAgentHooks(context.projectRoot)
    .find(h => h.file?.scope === file.scope && h.file.id === file.id && h.trigger === 'agentStop' && h.enabled !== false);
  if (!hook) return null;
  const runShell = createAgentHookShellRunner({
    ...(context.workspaceId ? { workspaceId: context.workspaceId } : {}),
    workspaceRootPath: context.workspaceRootPath,
  });
  const outcome = await runAgentHooks(
    [hook],
    { trigger: 'agentStop', sessionId: context.sessionId, projectRoot: context.projectRoot, confirmChoice: choice },
    runShell,
    signal,
  );
  recordAgentHookRuns(context.workspaceRootPath, 'agentStop', outcome.runs, { sessionId: context.sessionId });
  return outcome;
}
