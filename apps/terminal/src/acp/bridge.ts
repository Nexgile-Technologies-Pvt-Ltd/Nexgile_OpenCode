/**
 * Turns one chat (`chat/chat.ts`) into the Agent Client Protocol a client listens for: the agent's words and thoughts as
 * `agent_message_chunk` / `agent_thought_chunk`, each step as a `tool_call` with its changes as a diff, a plan as a
 * `plan`, and a step that waits for a yes as `session/request_permission`. It holds what it has already told, so each
 * change of the chat sends only what is new. It shows nothing and keeps no screen (`docs/terminal/acp.md`).
 */
import type { Message } from '@nexgile/core/types'
import type { ActivityItem } from '@nexgile/ui/chat/TurnCard'
import type { AssistantTurn, Turn } from '@nexgile/ui/chat/turn-utils'
import { filePathOf, stepKind, type StepKind } from '@nexgile/ui/chat/work-log-summary'
import type { Ask, Chat } from '../chat/chat'
import type { Peer } from './json-rpc'
import type {
  ContentBlock, PermissionOption, PlanEntry, RequestPermissionResult, SessionUpdate, ToolCallContent, ToolCallLocation, ToolKind, ToolStatus,
} from './protocol'

const KIND: Record<StepKind, ToolKind> = {
  read: 'read', edit: 'edit', write: 'edit', changed: 'edit', command: 'execute',
  search: 'search', list: 'search', webSearch: 'fetch', fetch: 'fetch', subtask: 'other', todo: 'other', other: 'other',
}

const STATUS: Record<ActivityItem['status'], ToolStatus> = {
  pending: 'pending', running: 'in_progress', completed: 'completed', error: 'failed', backgrounded: 'in_progress',
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** The changes a step makes, as diffs the editor shows (write, edit, multiedit); empty when it is no change to a file. */
function diffsOf(activity: ActivityItem): ToolCallContent[] {
  const input = activity.toolInput ?? {}
  const path = filePathOf(activity)
  if (!path) return []
  const out: ToolCallContent[] = []
  const content = text(input.content)
  if (content !== undefined) out.push({ type: 'diff', path, oldText: null, newText: content })
  const old = text(input.old_string)
  const now = text(input.new_string)
  if (old !== undefined || now !== undefined) out.push({ type: 'diff', path, oldText: old ?? '', newText: now ?? '' })
  for (const edit of Array.isArray(input.edits) ? input.edits : []) {
    const one = edit as { old_string?: unknown; new_string?: unknown }
    out.push({ type: 'diff', path, oldText: text(one.old_string) ?? '', newText: text(one.new_string) ?? '' })
  }
  return out
}

function locationsOf(activity: ActivityItem): ToolCallLocation[] {
  const path = filePathOf(activity)
  return path ? [{ path }] : []
}

function planEntries(message: Message): PlanEntry[] {
  // A plan message carries its content as markdown; each "- [ ] …" line is one entry, the rest is one entry of prose.
  const lines = (message.content ?? '').split('\n')
  const entries: PlanEntry[] = []
  for (const line of lines) {
    const item = /^\s*[-*]\s*\[( |x|X)\]\s*(.+)$/.exec(line)
    if (item) entries.push({ content: item[2]!.trim(), priority: 'medium', status: item[1] === ' ' ? 'pending' : 'completed' })
    else if (/^\s*[-*]\s+(.+)$/.test(line)) entries.push({ content: line.replace(/^\s*[-*]\s+/, '').trim(), priority: 'medium', status: 'pending' })
  }
  if (!entries.length && (message.content ?? '').trim()) entries.push({ content: (message.content ?? '').trim(), priority: 'medium', status: 'pending' })
  return entries
}

/** What the bridge has already told the client about one step, so it sends a `tool_call_update` only when it changed. */
interface Told { status: ToolStatus; content: string }

export interface BridgeOptions {
  /** Where to send unsupported content (films, creations, workstreams): a link that opens our app or a web page. */
  appUrl(sessionId: string): string | undefined
}

export class SessionBridge {
  private readonly steps = new Map<string, Told>()
  private readonly answers = new Map<string, number>()
  private lastPlan = ''
  /** Permission and plan asks that a request is already out for. */
  private readonly asking = new Set<string>()

  constructor(
    private readonly peer: Peer,
    private readonly sessionId: string,
    private readonly chat: Chat,
    private readonly options: BridgeOptions = { appUrl: () => undefined },
  ) {}

  private send(update: SessionUpdate): void {
    this.peer.notify('session/update', { sessionId: this.sessionId, update })
  }

  /** Reads every turn again and sends what is new since the last read; then looks at what waits for a yes. */
  sync(): void {
    for (const turn of this.chat.turns) if (turn.type === 'assistant') this.syncAssistant(turn)
    this.syncAsks()
  }

  private syncAssistant(turn: AssistantTurn): void {
    for (const activity of turn.activities) {
      if (activity.parentId) continue // a helper's step is part of its parent
      if (activity.type === 'tool') this.syncTool(activity)
      else if (activity.type === 'plan' && activity.content) this.syncPlan(activity.content)
      else if ((activity.type === 'thinking' || activity.type === 'intermediate') && activity.content?.trim()) this.syncThought(activity)
    }
    const { response } = turn
    if (response?.text && !response.isStreaming) {
      const key = response.messageId ?? `${turn.turnId}:answer`
      const already = this.answers.get(key) ?? 0
      if (response.text.length > already) {
        this.answers.set(key, response.text.length)
        this.send({ sessionUpdate: 'agent_message_chunk', ...(response.messageId ? { messageId: response.messageId } : {}), content: { type: 'text', text: response.text.slice(already) } })
      }
    }
  }

  private syncThought(activity: ActivityItem): void {
    const key = `think:${activity.id}`
    const already = this.answers.get(key) ?? 0
    const whole = activity.content!.trim()
    if (whole.length > already) {
      this.answers.set(key, whole.length)
      this.send({ sessionUpdate: 'agent_thought_chunk', messageId: activity.id, content: { type: 'text', text: whole.slice(already) } })
    }
  }

  private syncTool(activity: ActivityItem): void {
    const status = STATUS[activity.status]
    const diffs = diffsOf(activity)
    const content: ToolCallContent[] = diffs.length ? diffs
      : activity.content?.trim() ? [{ type: 'content', content: { type: 'text', text: activity.content.trim() } }]
        : activity.error?.trim() ? [{ type: 'content', content: { type: 'text', text: activity.error.trim() } }] : []
    const signature = `${status}:${content.length}:${activity.error ?? ''}:${activity.content?.length ?? 0}`
    const told = this.steps.get(activity.id)
    if (!told) {
      this.steps.set(activity.id, { status, content: signature })
      this.send({
        sessionUpdate: 'tool_call', toolCallId: activity.id, title: activity.intent || activity.displayName || activity.toolName || 'Step',
        ...(activity.toolName ? { name: activity.toolName } : {}), kind: KIND[stepKind(activity.toolName)], status,
        ...(content.length ? { content } : {}), ...(locationsOf(activity).length ? { locations: locationsOf(activity) } : {}),
        ...(activity.toolInput ? { rawInput: activity.toolInput } : {}),
      })
    } else if (told.content !== signature) {
      this.steps.set(activity.id, { status, content: signature })
      this.send({ sessionUpdate: 'tool_call_update', toolCallId: activity.id, status, ...(content.length ? { content } : {}) })
    }
  }

  private syncPlan(content: string): void {
    if (content === this.lastPlan) return
    this.lastPlan = content
    const entries = planEntries({ content } as Message)
    if (entries.length) this.send({ sessionUpdate: 'plan', entries })
  }

  /** A step or a plan that waits for a yes becomes one `session/request_permission`; its answer is given to the chat. */
  private syncAsks(): void {
    for (const ask of this.chat.asks) {
      if (this.asking.has(ask.id)) continue
      if (ask.kind === 'permission') { this.asking.add(ask.id); void this.askPermission(ask) }
      else if (ask.kind === 'plan') { this.asking.add(ask.id); void this.askPlan(ask) }
      // question, form, hook and sign-in have no baseline place in ACP v1; they are listed in docs/terminal/acp.md as not carried.
    }
  }

  private async askPermission(ask: Extract<Ask, { kind: 'permission' }>): Promise<void> {
    const request = ask.request
    const canRemember = (request as { canRemember?: boolean; alwaysAsk?: unknown }).canRemember !== false && !(request as { alwaysAsk?: unknown }).alwaysAsk
    const options: PermissionOption[] = [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      ...(canRemember ? [{ optionId: 'allow_always', name: 'Allow and do not ask again', kind: 'allow_always' as const }] : []),
      { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
    ]
    const title = describe(request)
    try {
      const result = await this.peer.request<RequestPermissionResult>('session/request_permission', {
        sessionId: this.sessionId, toolCall: { toolCallId: (request as { toolUseId?: string }).toolUseId ?? ask.id, title }, options,
      })
      const chosen = result.outcome.outcome === 'selected' ? result.outcome.optionId : 'reject'
      if (chosen === 'allow') await this.chat.allow(ask.id, true)
      else if (chosen === 'allow_always') await this.chat.allow(ask.id, true, true)
      else await this.chat.allow(ask.id, false)
    } catch {
      await this.chat.allow(ask.id, false).catch(() => {})
    }
    // The id stays in `asking` until `reset()` (the turn ends): the chat's own event removes the ask, but until it
    // arrives the ask lingers in `chat.asks`, and a `sync()` in that window must not ask a second time.
  }

  private async askPlan(ask: Extract<Ask, { kind: 'plan' }>): Promise<void> {
    const options: PermissionOption[] = [
      { optionId: 'proceed', name: 'Proceed with the plan', kind: 'allow_once' },
      { optionId: 'keep', name: 'Keep planning', kind: 'reject_once' },
    ]
    try {
      const result = await this.peer.request<RequestPermissionResult>('session/request_permission', {
        sessionId: this.sessionId, toolCall: { toolCallId: ask.id, title: 'Proceed with the plan?', kind: 'switch_mode' }, options,
      })
      const proceed = result.outcome.outcome === 'selected' && result.outcome.optionId === 'proceed'
      if (proceed) {
        if (ask.isPlanExit) await this.chat.command({ type: 'planExitChoice', messageId: ask.id, choice: 'implement' })
        else {
          if (this.chat.session.permissionMode === 'safe') await this.chat.command({ type: 'setPermissionMode', mode: 'guarded' })
          await this.chat.send('The plan is approved. Please carry it out.')
        }
      } else this.chat.leavePlan(ask.id)
    } catch {
      this.chat.leavePlan(ask.id)
    }
    // Kept in `asking` until `reset()`, as in `askPermission`: no second ask while the answered plan lingers.
  }

  /** A turn is ending or was cancelled: nothing waits for an answer any more. */
  reset(): void {
    this.asking.clear()
  }
}

/** Unsupported content (films, creations, a workstream) goes to the client as a link, not as a half-shown thing. */
export function unsupportedLink(name: string, url: string): ContentBlock {
  return { type: 'resource_link', name, uri: url, description: 'Open this in the Nexgile app or on the web.' }
}

function describe(request: { toolName?: string; command?: string; description?: string }): string {
  if (request.description) return request.description
  if (request.command && request.command !== request.toolName) return request.command
  return request.toolName ? `Allow ${request.toolName}?` : 'Allow this step?'
}
