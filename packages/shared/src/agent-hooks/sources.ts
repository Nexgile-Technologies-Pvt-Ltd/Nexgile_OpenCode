/**
 * Which hooks apply to a session's agent events (E7-2): the hook files of the
 * project and the user (`.nexgile/hooks`, `<config dir>/hooks`; E7-1) plus the
 * hooks of the selected custom agent (E9-7). Also the shell runner the
 * runtime uses: the hook files' own (`runShellHookAction`), so a hook command
 * behaves the same whether it runs from the panel or from an event.
 */

import type { CustomAgentDefinition } from '../custom-agents/types.ts';
import { appendHookRunRecord, loadRunnableHooks } from '../hooks/storage.ts';
import { createAgentHookRunRecord, createShellHookRunRecord, runShellHookAction } from '../hooks/runner.ts';
import { clampHookTimeout } from '../hooks/schema.ts';
import { appendOutputLog } from '../output-logs/store.ts';
import type { HookConfirmOption, HookDefinition, HookFileScope, HookTrigger, LoadedHook } from '../hooks/types.ts';
import {
  AGENT_HOOK_TRIGGERS,
  agentHookExtraEnv,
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

/** A loaded hook file as a runnable agent-event hook (null for other triggers). */
export function hookFromHookFile(loaded: LoadedHook): RunnableAgentHook | null {
  const { hook } = loaded;
  if (!isAgentHookTrigger(hook.trigger)) return null;
  return {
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
  };
}

/** The agent-event hooks among the project's and the user's hook files (invalid files are skipped). */
export function loadAgentEventHookFiles(projectRoot: string): RunnableAgentHook[] {
  try {
    return loadRunnableHooks(projectRoot)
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

/** Every hook for a session: hook files first (project, then global), then the selected agent's. */
export function loadSessionAgentHooks(projectRoot: string, agent?: CustomAgentDefinition | null): RunnableAgentHook[] {
  return [...loadAgentEventHookFiles(projectRoot), ...hooksFromCustomAgent(agent)];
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
      trigger: event.trigger,
      sessionId: event.sessionId,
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
          message: `${trigger} hook (${run.hook.origin ?? 'agent'}): ${run.ok ? 'ok' : `failed${run.exitCode != null ? ` (exit ${run.exitCode})` : ''}`} in ${run.durationMs} ms${run.output ? `\n${run.output}` : ''}`,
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
