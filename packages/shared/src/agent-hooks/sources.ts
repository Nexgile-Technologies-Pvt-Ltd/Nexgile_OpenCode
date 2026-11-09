/**
 * Which hooks apply to a session's agent events (E7-2): the hook files of the
 * project and the user (`.nexgile/hooks`, `<config dir>/hooks`; E7-1). Also the shell runner the
 * runtime uses: the hook files' own (`runShellHookAction`), so a hook command
 * behaves the same whether it runs from the panel or from an event.
 */

import { appendHookRunRecord, loadAllHooks } from '../hooks/storage.ts';
import { createAgentHookRunRecord, createShellHookRunRecord, runShellHookAction } from '../hooks/runner.ts';
import { clampHookTimeout } from '../hooks/schema.ts';
import { appendOutputLog } from '../output-logs/store.ts';
import type { HookDefinition, HookTrigger, LoadedHook } from '../hooks/types.ts';
import {
  AGENT_HOOK_TRIGGERS,
  agentHookExtraEnv,
  type AgentHookRun,
  type AgentHookTrigger,
  type HookShellRunner,
  type RunnableAgentHook,
} from './runtime.ts';

function isAgentHookTrigger(trigger: string): trigger is AgentHookTrigger {
  return (AGENT_HOOK_TRIGGERS as readonly string[]).includes(trigger);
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
  };
}

/** The agent-event hooks among the project's and the user's hook files (invalid files are skipped). */
export function loadAgentEventHookFiles(projectRoot: string): RunnableAgentHook[] {
  try {
    return loadAllHooks(projectRoot).hooks
      .map(hookFromHookFile)
      .filter((hook): hook is RunnableAgentHook => hook !== null);
  } catch {
    return [];
  }
}

/** Every hook for a session: the hook files (project, then global). */
export function loadSessionAgentHooks(projectRoot: string): RunnableAgentHook[] {
  return loadAgentEventHookFiles(projectRoot);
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
