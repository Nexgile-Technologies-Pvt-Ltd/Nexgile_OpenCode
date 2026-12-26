/**
 * OpenTelemetry export of agent activity (issue #80, Cowork CW-72).
 *
 * Turns what sessions do into OTLP data:
 * - Log events: nexgile.session_start, nexgile.user_prompt, nexgile.tool_decision,
 *   nexgile.tool_result, nexgile.api_request (one per finished turn), nexgile.api_error
 * - Traces: one trace per turn (span `nexgile.turn`) with a child span per tool call
 *   (`nexgile.tool_call`; a subagent's calls are children of the call that started it)
 * - Metrics (delta sums): nexgile.session.count, nexgile.turn.count, nexgile.token.usage,
 *   nexgile.cost.usage, nexgile.tool_call.count
 *
 * Content (prompt and response text, tool input and output, error text from tools) is only sent
 * when `includeContent` is on, with the credentials in it redacted; it is off by default, and then only names, sizes, durations,
 * token counts and outcomes leave the machine.
 *
 * Telemetry never throws into the session: every entry point catches its own errors.
 */

import { arch, platform, release } from 'node:os'
import type { AgentEvent } from '@nexgile/shared/agent'
import { getOpenTelemetrySettings } from '@nexgile/shared/config/storage'
import { getAppVersion } from '@nexgile/shared/version'
import {
  OtlpExporter,
  SeverityNumber,
  SpanKind,
  StatusCode,
  msToNanos,
  randomHexId,
  resolveOtelConfig,
  type ExportResult,
  type ExportStatus,
  type OtlpAttributes,
  type OtlpExporterOptions,
  type ResolvedOtelConfig,
} from '@nexgile/shared/telemetry/otlp'
import { redactContent } from '@nexgile/shared/utils/redaction'

/** The longest content string exported per field when content capture is on. */
export const MAX_CONTENT_CHARS = 16_384

export const TELEMETRY_SCOPE = 'nexgile.agent'

export interface TelemetrySessionContext {
  sessionId: string
  workspaceId: string
  model?: string
  connection?: string
}

interface ToolState {
  spanId: string
  parentSpanId: string
  name: string
  startMs: number
  input?: Record<string, unknown>
  parentToolUseId?: string
}

interface TurnState {
  traceId: string
  spanId: string
  startMs: number
  promptLength: number
  tools: Map<string, ToolState>
  toolCalls: number
  toolErrors: number
  responseChars: number
  responseText: string
  error?: string
}

/** A text for the collector: its credentials redacted first, so that none is cut in two and kept, then truncated. */
function contentOf(text: string): string {
  return truncate(redactContent(text))
}

function truncate(text: string): string {
  return text.length > MAX_CONTENT_CHARS ? `${text.slice(0, MAX_CONTENT_CHARS)}…[truncated ${text.length - MAX_CONTENT_CHARS} chars]` : text
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return String(value)
  }
}

export class AgentActivityTelemetry {
  private readonly exporter: OtlpExporter | null
  private readonly turns = new Map<string, TurnState>()
  /** Tool calls seen outside a turn (background agents finishing later). */
  private readonly looseTools = new Map<string, ToolState & { traceId: string }>()
  private identity: OtlpAttributes = {}
  private lastErrorLogAt = 0

  constructor(
    readonly config: ResolvedOtelConfig,
    exporterOptions: OtlpExporterOptions = {},
    private readonly now: () => number = Date.now,
    private readonly log: (message: string) => void = (m) => console.warn(`[telemetry] ${m}`),
  ) {
    if (!config.enabled || !config.endpoints) {
      this.exporter = null
      return
    }
    const resource = {
      attributes: {
        'service.name': config.serviceName,
        'service.version': getAppVersion(),
        'os.type': platform(),
        'os.version': release(),
        'host.arch': arch(),
        ...config.resourceAttributes,
      },
    }
    this.exporter = new OtlpExporter(config, resource, { name: TELEMETRY_SCOPE, version: getAppVersion() }, {
      now,
      ...exporterOptions,
      onError: (message) => {
        exporterOptions.onError?.(message)
        // One warning a minute at most: a down collector must not flood the log
        if (this.now() - this.lastErrorLogAt > 60_000) {
          this.lastErrorLogAt = this.now()
          this.log(message)
        }
      },
    })
  }

  get enabled(): boolean {
    return this.exporter !== null
  }

  get includeContent(): boolean {
    return this.config.includeContent
  }

  get status(): ExportStatus | null {
    return this.exporter?.status ?? null
  }

  /** Attributes added to every event, e.g. the signed-in account (set by #82 licensing sign-in). */
  setIdentity(attributes: OtlpAttributes): void {
    this.identity = { ...attributes }
  }

  private common(ctx: TelemetrySessionContext): OtlpAttributes {
    return {
      ...this.identity,
      'session.id': ctx.sessionId,
      'workspace.id': ctx.workspaceId,
      model: ctx.model,
      'llm.connection': ctx.connection,
    }
  }

  private emit(
    eventName: string,
    ctx: TelemetrySessionContext,
    attributes: OtlpAttributes,
    options: { severity?: keyof typeof SeverityNumber; traceId?: string; spanId?: string; atMs?: number } = {},
  ): void {
    if (!this.exporter) return
    const severity = options.severity ?? 'INFO'
    this.exporter.emitLog({
      timeUnixNano: msToNanos(options.atMs ?? this.now()),
      severityNumber: SeverityNumber[severity],
      severityText: severity,
      eventName,
      body: eventName,
      attributes: { ...this.common(ctx), 'event.timestamp': new Date(options.atMs ?? this.now()).toISOString(), ...attributes },
      traceId: options.traceId,
      spanId: options.spanId,
    })
  }

  private guard(what: string, fn: () => void): void {
    if (!this.exporter) return
    try {
      fn()
    } catch (error) {
      this.log(`${what} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  sessionStarted(ctx: TelemetrySessionContext, origin: string = 'user'): void {
    this.guard('sessionStarted', () => {
      this.emit('nexgile.session_start', ctx, { 'session.origin': origin })
      this.exporter!.addToSum('nexgile.session.count', 'Sessions started', '{session}', { model: ctx.model, 'session.origin': origin }, 1)
    })
  }

  /** A turn starts: the user's (or an automation's) message goes to the agent. */
  turnStarted(ctx: TelemetrySessionContext, prompt: string, details: { attachments?: number; hidden?: boolean } = {}): void {
    this.guard('turnStarted', () => {
      const open = this.turns.get(ctx.sessionId)
      if (open) this.endTurn(ctx, open, { superseded: true })
      const turn: TurnState = {
        traceId: randomHexId(16),
        spanId: randomHexId(8),
        startMs: this.now(),
        promptLength: prompt.length,
        tools: new Map(),
        toolCalls: 0,
        toolErrors: 0,
        responseChars: 0,
        responseText: '',
      }
      this.turns.set(ctx.sessionId, turn)
      this.emit('nexgile.user_prompt', ctx, {
        prompt_length: prompt.length,
        attachments: details.attachments ?? 0,
        'prompt.hidden': details.hidden ?? false,
        prompt: this.config.includeContent ? contentOf(prompt) : undefined,
      }, { traceId: turn.traceId, spanId: turn.spanId })
      this.exporter!.addToSum('nexgile.turn.count', 'Turns (messages sent to the agent)', '{turn}', { model: ctx.model }, 1)
    })
  }

  /** The user (or a remembered rule) answered a permission prompt for a tool. */
  toolDecision(ctx: TelemetrySessionContext, toolName: string | undefined, decision: 'accept' | 'reject', source: 'user' | 'user_always' | 'remembered'): void {
    this.guard('toolDecision', () => {
      const turn = this.turns.get(ctx.sessionId)
      this.emit('nexgile.tool_decision', ctx, { tool_name: toolName ?? 'unknown', decision, source }, { traceId: turn?.traceId, spanId: turn?.spanId })
    })
  }

  /** Every agent event of a session goes through here (SessionManager.processEvent). */
  observe(ctx: TelemetrySessionContext, event: AgentEvent): void {
    this.guard(`observe(${event.type})`, () => {
      const turn = this.turns.get(ctx.sessionId)
      switch (event.type) {
        case 'tool_start': {
          const parent = event.parentToolUseId
            ? (turn?.tools.get(event.parentToolUseId) ?? this.looseTools.get(event.parentToolUseId))
            : undefined
          const state: ToolState = {
            spanId: randomHexId(8),
            parentSpanId: parent?.spanId ?? turn?.spanId ?? '',
            name: event.toolName,
            startMs: this.now(),
            input: event.input,
            parentToolUseId: event.parentToolUseId,
          }
          if (turn) {
            turn.tools.set(event.toolUseId, state)
            turn.toolCalls++
          } else {
            this.looseTools.set(event.toolUseId, { ...state, traceId: randomHexId(16) })
          }
          break
        }
        case 'tool_result': {
          const fromTurn = turn?.tools.get(event.toolUseId)
          const loose = fromTurn ? undefined : this.looseTools.get(event.toolUseId)
          const state = fromTurn ?? loose
          const traceId = fromTurn ? turn!.traceId : (loose?.traceId ?? randomHexId(16))
          const name = event.toolName ?? state?.name ?? 'unknown'
          const startMs = state?.startMs ?? this.now()
          const durationMs = Math.max(0, this.now() - startMs)
          const spanId = state?.spanId ?? randomHexId(8)
          if (fromTurn) turn!.tools.delete(event.toolUseId)
          if (loose) this.looseTools.delete(event.toolUseId)
          if (turn && event.isError) turn.toolErrors++
          const input = event.input ?? state?.input
          const content = this.config.includeContent
          this.exporter!.emitSpan({
            traceId,
            spanId,
            parentSpanId: state?.parentSpanId || undefined,
            name: 'nexgile.tool_call',
            kind: SpanKind.INTERNAL,
            startTimeUnixNano: msToNanos(startMs),
            endTimeUnixNano: msToNanos(Math.max(this.now(), startMs)),
            attributes: {
              ...this.common(ctx),
              'tool.name': name,
              'tool.use_id': event.toolUseId,
              'tool.parent_use_id': event.parentToolUseId ?? state?.parentToolUseId,
              'tool.success': !event.isError,
              'tool.output_length': event.result?.length ?? 0,
            },
            status: event.isError ? { code: StatusCode.ERROR, message: content ? contentOf(event.result ?? '') : 'tool error' } : { code: StatusCode.OK },
          })
          this.emit('nexgile.tool_result', ctx, {
            tool_name: name,
            tool_use_id: event.toolUseId,
            parent_tool_use_id: event.parentToolUseId ?? state?.parentToolUseId,
            success: !event.isError,
            duration_ms: durationMs,
            tool_output_length: event.result?.length ?? 0,
            tool_input: content && input ? truncate(safeJson(redactContent(input))) : undefined,
            tool_output: content ? contentOf(event.result ?? '') : undefined,
          }, { severity: event.isError ? 'WARN' : 'INFO', traceId, spanId })
          this.exporter!.addToSum('nexgile.tool_call.count', 'Tool calls', '{call}', { tool_name: name, success: !event.isError }, 1)
          break
        }
        case 'text_complete': {
          if (turn && !event.isIntermediate && !event.parentToolUseId) {
            turn.responseChars += event.text.length
            if (this.config.includeContent) turn.responseText = truncate(turn.responseText ? `${turn.responseText}\n\n${redactContent(event.text)}` : redactContent(event.text))
          }
          break
        }
        case 'error':
        case 'typed_error': {
          const message = event.type === 'error' ? event.message : `${event.error.title}: ${event.error.message}`
          const code = event.type === 'typed_error' ? event.error.code : undefined
          if (turn) turn.error = message
          this.emit('nexgile.api_error', ctx, {
            error: message.slice(0, 2000),
            'error.code': code,
            duration_ms: turn ? Math.max(0, this.now() - turn.startMs) : undefined,
          }, { severity: 'ERROR', traceId: turn?.traceId, spanId: turn?.spanId })
          break
        }
        case 'complete': {
          if (!turn) break
          this.endTurn(ctx, turn, { usage: event.usage })
          break
        }
        default:
          break
      }
    })
  }

  private endTurn(ctx: TelemetrySessionContext, turn: TurnState, details: { usage?: Extract<AgentEvent, { type: 'complete' }>['usage']; superseded?: boolean }): void {
    this.turns.delete(ctx.sessionId)
    const endMs = Math.max(this.now(), turn.startMs)
    // Calls still open when the turn ends (stopped, or moved to the background) end with it
    for (const [toolUseId, tool] of turn.tools) {
      this.exporter!.emitSpan({
        traceId: turn.traceId,
        spanId: tool.spanId,
        parentSpanId: tool.parentSpanId || undefined,
        name: 'nexgile.tool_call',
        kind: SpanKind.INTERNAL,
        startTimeUnixNano: msToNanos(tool.startMs),
        endTimeUnixNano: msToNanos(endMs),
        attributes: { ...this.common(ctx), 'tool.name': tool.name, 'tool.use_id': toolUseId, 'tool.finished': false },
        status: { code: StatusCode.UNSET },
      })
    }
    const usage = details.usage
    const durationMs = endMs - turn.startMs
    const outcome = details.superseded ? 'superseded' : turn.error ? 'error' : 'success'
    const usageAttributes: OtlpAttributes = {
      input_tokens: usage?.inputTokens,
      output_tokens: usage?.outputTokens,
      cache_read_tokens: usage?.cacheReadTokens,
      cache_creation_tokens: usage?.cacheCreationTokens,
      cost_usd: usage?.costUsd,
    }
    this.exporter!.emitSpan({
      traceId: turn.traceId,
      spanId: turn.spanId,
      name: 'nexgile.turn',
      kind: SpanKind.CLIENT,
      startTimeUnixNano: msToNanos(turn.startMs),
      endTimeUnixNano: msToNanos(endMs),
      attributes: {
        ...this.common(ctx),
        'turn.outcome': outcome,
        'turn.tool_calls': turn.toolCalls,
        'turn.tool_errors': turn.toolErrors,
        prompt_length: turn.promptLength,
        response_length: turn.responseChars,
        ...usageAttributes,
      },
      status: turn.error ? { code: StatusCode.ERROR, message: turn.error.slice(0, 2000) } : { code: details.superseded ? StatusCode.UNSET : StatusCode.OK },
    })
    this.emit('nexgile.api_request', ctx, {
      duration_ms: durationMs,
      outcome,
      tool_calls: turn.toolCalls,
      response_length: turn.responseChars,
      response: this.config.includeContent && turn.responseText ? turn.responseText : undefined,
      ...usageAttributes,
    }, { severity: turn.error ? 'WARN' : 'INFO', traceId: turn.traceId, spanId: turn.spanId, atMs: endMs })
    if (usage) {
      const model = ctx.model
      const tokenSum = (type: string, value: number | undefined) => {
        if (value) this.exporter!.addToSum('nexgile.token.usage', 'Tokens used', '{token}', { model, type }, value)
      }
      tokenSum('input', usage.inputTokens)
      tokenSum('output', usage.outputTokens)
      tokenSum('cacheRead', usage.cacheReadTokens)
      tokenSum('cacheCreation', usage.cacheCreationTokens)
      if (usage.costUsd) this.exporter!.addToSum('nexgile.cost.usage', 'Cost of model use', 'USD', { model }, usage.costUsd)
    }
  }

  /** Emit one test event and send it now (Settings → "Send test event"). */
  async sendTestEvent(): Promise<ExportResult[]> {
    if (!this.exporter) return []
    this.emit('nexgile.test', { sessionId: 'test', workspaceId: 'test' }, { message: 'Test event from Nexgile Code settings' })
    return this.exporter.flush()
  }

  flush(): Promise<ExportResult[]> {
    return this.exporter?.flush() ?? Promise.resolve([])
  }

  async shutdown(): Promise<void> {
    await this.exporter?.shutdown()
  }
}

// ============================================================================
// Process-wide instance
// ============================================================================

let instance: AgentActivityTelemetry | null = null
let settingsLoader: () => import('@nexgile/shared/telemetry/otlp').OpenTelemetrySettings | undefined = getOpenTelemetrySettings
let identity: OtlpAttributes = {}

/** Where saved settings come from (the app passes config storage; tests pass their own). */
export function setTelemetrySettingsLoader(loader: typeof settingsLoader): void {
  settingsLoader = loader
}

/** The current telemetry instance, built from settings and environment on first use. */
export function agentTelemetry(): AgentActivityTelemetry {
  if (!instance) {
    let config: ResolvedOtelConfig
    try {
      config = resolveOtelConfig(settingsLoader())
    } catch {
      config = resolveOtelConfig(undefined, {})
    }
    instance = new AgentActivityTelemetry(config)
    instance.setIdentity(identity)
  }
  return instance
}

/** Rebuild after a settings change; what the old instance queued is sent first. */
export async function reloadAgentTelemetry(): Promise<AgentActivityTelemetry> {
  const old = instance
  instance = null
  await old?.shutdown().catch(() => {})
  return agentTelemetry()
}

/** Identity attributes for every event (e.g. the signed-in Nexgile account). */
export function setAgentTelemetryIdentity(attributes: OtlpAttributes): void {
  identity = { ...attributes }
  instance?.setIdentity(identity)
}

export async function shutdownAgentTelemetry(): Promise<void> {
  const old = instance
  instance = null
  await old?.shutdown().catch(() => {})
}

/** Tests: replace the instance. */
export function setAgentTelemetryForTests(next: AgentActivityTelemetry | null): void {
  instance = next
}

/** The telemetry context of a managed session. */
export function telemetryContext(managed: { id: string; workspace: { id: string }; model?: string; llmConnection?: string }): TelemetrySessionContext {
  return { sessionId: managed.id, workspaceId: managed.workspace.id, model: managed.model, connection: managed.llmConnection }
}
