/**
 * hooks.json events the Claude Agent SDK reports itself (MSH-12): sub-agents,
 * a reply's tool batch, auto mode's refusals, agent teams, MCP requests for
 * input, and an automatic condense. Each SDK callback runs the session's
 * hooks.json hooks of the matching event and answers the SDK with what they
 * decided. The other events are fired by BaseAgent for both backends.
 */

import type { SdkAutomationCallback, SdkAutomationCallbackMatcher } from '../../automations/index.ts'
import type { HookEmitInput } from '../../hooks/session.ts'
import type { HookEventName } from '../../hooks/events.ts'
import type { HookEventOutcomeWithExtras } from '../../hooks/engine.ts'

export interface HooksJsonSdkHost {
  emitHookEvent(event: HookEventName, input?: HookEmitInput): Promise<HookEventOutcomeWithExtras>
  /** True when the session has a hook of this event (no SDK callback is registered otherwise). */
  hasHookEvent(event: HookEventName): boolean
  sessionId: string
  /** The summary a condense produced (the SDK's PostCompact `compact_summary`), for BaseAgent's PostCompact hooks. */
  noteCompactSummary?(summary: string): void
}

type Input = Record<string, unknown>
type Answer = Record<string, unknown> & { continue: boolean }

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
const context = (outcome: HookEventOutcomeWithExtras): string | undefined =>
  outcome.agentContext.length ? outcome.agentContext.join('\n') : undefined

/** An Elicitation hook's answer to the MCP server: a refusal declines; `action` (MSH-14) answers for the user. */
function elicitationAnswer(hookEventName: 'Elicitation' | 'ElicitationResult', outcome: HookEventOutcomeWithExtras): Answer {
  if (outcome.blocked) return { continue: true, hookSpecificOutput: { hookEventName, action: 'decline' } }
  const answer = outcome.extras.map(entry => entry.extra as { action?: string; content?: unknown }).find(extra => extra.action)
  if (!answer) return { continue: true }
  return { continue: true, hookSpecificOutput: { hookEventName, action: answer.action, ...(answer.content !== undefined ? { content: answer.content } : {}) } }
}

function callback(handle: (input: Input, signal?: AbortSignal) => Promise<Answer>): SdkAutomationCallback {
  return (async (input: unknown, _toolUseId: string, options: { signal?: AbortSignal }) => {
    try {
      return await handle(input as Input, options?.signal)
    } catch {
      return { continue: true }
    }
  }) as unknown as SdkAutomationCallback
}

/**
 * The SDK callbacks to add, keyed by SDK event. Only events the session has
 * hooks for are registered (WorktreeCreate in particular: a registered
 * callback replaces the SDK's own worktree creation).
 */
export function buildHooksJsonSdkHooks(host: HooksJsonSdkHost): Record<string, SdkAutomationCallbackMatcher[]> {
  const hooks: Record<string, SdkAutomationCallbackMatcher[]> = {}
  const add = (sdkEvent: string, event: HookEventName, handle: (input: Input, signal?: AbortSignal) => Promise<Answer>) => {
    if (!host.hasHookEvent(event)) return
    hooks[sdkEvent] = [{ hooks: [callback(handle)] }]
  }

  add('SubagentStart', 'SubagentStart', async (input, signal) => {
    const agentType = str(input.agent_type) ?? 'general-purpose'
    const outcome = await host.emitHookEvent('SubagentStart', {
      subject: agentType,
      fields: { subagent: { agentId: str(input.agent_id) ?? '', agentType, parentTaskId: host.sessionId } },
      ...(signal ? { signal } : {}),
    })
    const extra = context(outcome)
    return extra ? { continue: true, hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: extra } } : { continue: true }
  })

  add('SubagentStop', 'SubagentStop', async (input, signal) => {
    const agentType = str(input.agent_type) ?? 'general-purpose'
    const outcome = await host.emitHookEvent('SubagentStop', {
      subject: agentType,
      fields: {
        subagent: {
          agentId: str(input.agent_id) ?? '',
          agentType,
          parentTaskId: host.sessionId,
          lastAssistantMessage: str(input.last_assistant_message) ?? '',
          stopHookActive: input.stop_hook_active === true,
        },
      },
      ...(signal ? { signal } : {}),
    })
    return outcome.blocked ? { continue: true, decision: 'block', reason: outcome.reason ?? 'A SubagentStop hook kept the sub-agent working' } : { continue: true }
  })

  add('PostToolBatch', 'PostToolBatch', async (input, signal) => {
    const calls = Array.isArray(input.tool_calls) ? (input.tool_calls as Input[]) : []
    const outcome = await host.emitHookEvent('PostToolBatch', {
      ...(calls[0] && str(calls[0].tool_name) ? { tool: { name: str(calls[0].tool_name)!, input: (calls[0].tool_input as Record<string, unknown>) ?? {} } } : {}),
      fields: {
        toolBatch: {
          calls: calls.map(call => ({
            kind: 'tool_use',
            name: str(call.tool_name) ?? '',
            toolUseId: str(call.tool_use_id) ?? '',
            arguments: call.tool_input ?? {},
            response: call.tool_response ?? null,
          })),
        },
      },
      ...(signal ? { signal } : {}),
    })
    if (outcome.blocked) {
      return { continue: false, stopReason: `A PostToolBatch hook ("${outcome.blockedBy}") stopped the agent before its next request. Continue it, or write to it, to let it go on. The hook's reason: ${outcome.reason ?? ''}` }
    }
    const extra = context(outcome)
    return extra ? { continue: true, hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: extra } } : { continue: true }
  })

  add('PermissionDenied', 'PermissionDenied', async (input, signal) => {
    const toolName = str(input.tool_name) ?? ''
    await host.emitHookEvent('PermissionDenied', {
      tool: { name: toolName, input: (input.tool_input as Record<string, unknown>) ?? {}, ...(str(input.tool_use_id) ? { toolUseId: str(input.tool_use_id)! } : {}) },
      fields: { permissionDenied: { ask: 'tool', tool: { kind: 'tool_use', name: toolName, arguments: input.tool_input ?? {} }, category: 'auto_mode', reason: str(input.reason) ?? '' } },
      ...(signal ? { signal } : {}),
    })
    return { continue: true }
  })

  add('TeammateIdle', 'TeammateIdle', async (input, signal) => {
    const outcome = await host.emitHookEvent('TeammateIdle', {
      fields: { teammate: { name: str(input.teammate_name) ?? '', teamId: str(input.team_name) ?? '', agentId: str(input.agent_id) ?? '', parentTaskId: host.sessionId, lastAssistantMessage: '', stopHookActive: false, heldTasks: [] } },
      ...(signal ? { signal } : {}),
    })
    return outcome.blocked ? { continue: true, decision: 'block', reason: outcome.reason ?? '' } : { continue: true }
  })

  for (const [sdkEvent, event] of [['TaskCreated', 'TeamTaskCreated'], ['TaskCompleted', 'TeamTaskCompleted']] as const) {
    add(sdkEvent, event, async (input, signal) => {
      const outcome = await host.emitHookEvent(event, {
        fields: {
          teamTask: {
            ...(str(input.team_name) ? { teamId: str(input.team_name) } : {}),
            id: str(input.task_id) ?? '',
            title: str(input.task_subject) ?? '',
            status: event === 'TeamTaskCompleted' ? 'completed' : 'pending',
            createdBy: str(input.teammate_name) ?? 'lead',
            ...(str(input.task_description) ? { note: str(input.task_description) } : {}),
            ...(event === 'TeamTaskCompleted' ? { owner: str(input.teammate_name) ?? '', completedBy: str(input.teammate_name) ?? '' } : {}),
          },
        },
        ...(signal ? { signal } : {}),
      })
      return outcome.blocked ? { continue: true, decision: 'block', reason: outcome.reason ?? '' } : { continue: true }
    })
  }

  add('Elicitation', 'Elicitation', async (input, signal) => {
    const server = str(input.mcp_server_name) ?? ''
    const outcome = await host.emitHookEvent('Elicitation', {
      subject: server,
      fields: {
        elicitation: {
          server,
          message: str(input.message) ?? '',
          mode: str(input.mode) ?? 'form',
          ...(str(input.url) ? { url: str(input.url) } : {}),
          ...(str(input.elicitation_id) ? { elicitationId: str(input.elicitation_id) } : {}),
          ...(input.requested_schema ? { requestedSchema: input.requested_schema } : {}),
        },
      },
      ...(signal ? { signal } : {}),
    })
    return elicitationAnswer('Elicitation', outcome)
  })

  add('ElicitationResult', 'ElicitationResult', async (input, signal) => {
    const server = str(input.mcp_server_name) ?? ''
    const outcome = await host.emitHookEvent('ElicitationResult', {
      subject: server,
      fields: {
        elicitationResult: {
          server,
          action: str(input.action) ?? 'cancel',
          ...(input.content ? { content: input.content } : {}),
          mode: str(input.mode) ?? 'form',
          ...(str(input.elicitation_id) ? { elicitationId: str(input.elicitation_id) } : {}),
        },
      },
      ...(signal ? { signal } : {}),
    })
    return elicitationAnswer('ElicitationResult', outcome)
  })

  // An automatic condense: the SDK asks before it summarizes (a manual /compact is BaseAgent's)
  add('PreCompact', 'PreCompact', async (input, signal) => {
    if (input.trigger !== 'auto') return { continue: true }
    const outcome = await host.emitHookEvent('PreCompact', { subject: 'auto', fields: { compact: { trigger: 'auto', cause: 'threshold' } }, ...(signal ? { signal } : {}) })
    return outcome.blocked ? { continue: true, decision: 'block', reason: outcome.reason ?? '' } : { continue: true }
  })

  // After a condense the SDK hands over its summary; BaseAgent runs the PostCompact hooks with it
  // when the "Compacted" line arrives (hooks finding 14), so they run once, as on Pi
  add('PostCompact', 'PostCompact', async (input) => {
    const summary = str(input.compact_summary)
    if (summary) host.noteCompactSummary?.(summary)
    return { continue: true }
  })

  add('WorktreeCreate', 'WorktreeCreate', async (input, signal) => {
    const outcome = await host.emitHookEvent('WorktreeCreate', { fields: { name: str(input.name) ?? '', cwd: str(input.cwd) ?? '' }, ...(signal ? { signal } : {}) })
    const path = outcome.runs.map(run => run.stdout.trim().split('\n').pop()?.trim()).find(Boolean)
    return path ? { continue: true, hookSpecificOutput: { hookEventName: 'WorktreeCreate', worktreePath: path } } : { continue: true }
  })

  add('WorktreeRemove', 'WorktreeRemove', async (input, signal) => {
    await host.emitHookEvent('WorktreeRemove', { fields: { path: str(input.worktree_path) ?? '', cwd: str(input.cwd) ?? '' }, ...(signal ? { signal } : {}) })
    return { continue: true }
  })

  return hooks
}

/**
 * The flag settings of every Claude query. Claude Code's settings-file hooks
 * (~/.claude/settings.json, .claude/settings*.json) run through the app's hook
 * engine (MSH-16), under folder trust and hook approval as in Pi sessions, so
 * the CLI must not run them a second time. The app's own SDK callback hooks
 * (options.hooks) keep running: checked on SDK 0.3.316, `disableAllHooks`
 * stops only the hooks of settings files and Claude Code plugins.
 */
export function claudeFlagSettings(autoCompactWindow?: number): { autoCompactWindow?: number; disableAllHooks: true } {
  // Compact earlier than the SDK default (see chat-turn.ts); subagents inherit it
  return { ...(autoCompactWindow ? { autoCompactWindow } : {}), disableAllHooks: true };
}
