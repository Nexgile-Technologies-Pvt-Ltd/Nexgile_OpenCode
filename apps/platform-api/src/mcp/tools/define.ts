/**
 * How a tool of the Specs MCP server is written and run (HND-01 step 4). A tool module is `{ name, register(server,
 * deps, ctx) }`; `defineSpecsTool(name, handler)` makes one from a handler that gets the parsed input and answers the
 * structured result and a short Markdown text.
 *
 * Every call goes through `runTool`, not the SDK's own `tools/call` handler (`installToolCalls` replaces it), so that:
 * - input that does not match the tool's strict schema answers the tool error `invalid_input` with the issues (the
 *   SDK answers a text-only error);
 * - a tool the client's allow-list leaves out (client-tools.ts) answers `forbidden`, an unknown tool a JSON-RPC error;
 *   GRN-7: a write tool of the chat's client called in a Plan first turn (a token that reads only) `insufficient_scope`;
 * - in an automation's turn (AUTO-1), a tool its run does not allow now answers `forbidden` with the reason, and a call
 *   of a tool set to Confirm is kept for a person (`holdCall`, AUTO-1.2) and answers `needs_person`;
 * - a call that takes longer than 15 seconds answers `timeout`;
 * - SPC refusals become tool errors (errors.ts), and anything else a JSON-RPC internal error with the request id, logged;
 * - each call runs with its own `scope` (where it acted) and ends in one `recordCall` (audit.ts: the `mcp.tool_called`
 *   event, the metrics and the `mcp.tool_failed` log line).
 * The schemas, names and descriptions come from `SPECS_MCP_TOOLS` (`@nexgile/platform-client/mcp-tools`).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError, type CallToolResult, type ListToolsResult } from '@modelcontextprotocol/sdk/types.js'
import { SPECS_MCP_TOOLS, type SpecsMcpToolInput, type SpecsMcpToolName, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { asReader, forModel, isDbUnavailable, UNKNOWN_MODEL, withoutFiles, withoutPrivateArea, withPrivateArea, type ModelReader } from '@nexgile/db'
import type { z } from 'zod'
import type { CoworkCall } from '../../cowork/access.ts'
import type { CoworkCaller } from '../cowork/access.ts'
import type { MapCaller } from '../company-map/access.ts'
import { COWORK_CLIENT_ID } from '../../modules/oauth/cowork-client.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsRequestMeta } from '../../specs/activity.ts'
import type { SpecsActor } from '../../specs/authz.ts'
import { withRestricted } from '../../specs/restricted/carry.ts'
import type { RestrictedFile } from '../../specs/restricted/files.ts'
import type { IdName } from '../../specs/restricted/held.ts'
import { callerKeyOf, tokenOrgOf, type McpClientInfo, type McpPrincipal } from '../actor.ts'
import { automationHoldsCall, automationRefusalScope, confirmUnavailable, turnCallerKey, turnToolRefusal, type AgentTurnRef } from '../agent-turn.ts'
import { AREA_TOOLS } from '../area-tools.ts'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { newCallScope, type McpCallScope, type ToolCallRecorder } from '../audit.ts'
import { toolError, toolErrorOf } from '../errors.ts'
import { withRealLineBreaks } from '../line-breaks.ts'
import { withQuestionsInPlace } from '../questions-in-place.ts'
import { withRequestId } from '../idempotency.ts'
import { keptByLabel, noteGiven, saidPrivate } from '../kept-files.ts'
import type { McpStore } from '../store.ts'
import { programTurnKeyOf, type ProgramTurnRef } from '../program-turn.ts'
import type { StudioTurnRef } from '../studio-turn.ts'
import { testTurnKeyOf, type TestTurnRef } from '../test-turn.ts'
import { withWholeCharacters } from '../whole-characters.ts'
import { tryOut } from './trial.ts'

/** A call that takes longer answers the tool error `timeout` (step 7). */
export const TOOL_TIMEOUT_MS = 15_000

/** What the tools use: the app's dependencies and the endpoint's own reads. */
export interface McpToolDeps {
  app: AppDeps
  store: McpStore
}

/** The request a tool runs in: who calls, through which client, and the request's log and signal. */
export interface McpToolContext {
  principal: McpPrincipal
  actor: SpecsActor
  /** The client as its last `initialize` named itself (kept on the grant), or null. */
  client: McpClientInfo | null
  requestId: string
  /** The request's id, address and user agent, for the audit rows of the changes a tool makes. */
  meta: SpecsRequestMeta
  log: Logger
  signal: AbortSignal
  /** Where the call acted (the organisation and project its lookups found): each call gets its own. */
  scope: McpCallScope
  /** The Ask the agent turn of a `nexgile-specs-agent` token bound to one (AGT-2, agent-turn.ts); absent otherwise. */
  agentTurn?: AgentTurnRef | null
  /** TST-4: the test agent turn of a `nexgile-specs-agent` token bound to one (test-turn.ts); absent otherwise. */
  testTurn?: TestTurnRef | null
  /** DBR-10: the session of a `nexgile-specs-agent` token bound to one (program-turn.ts); absent otherwise. */
  programTurn?: ProgramTurnRef | null
  /** STU-3: the answer of Studio's assistant that a `nexgile-specs-agent` token is bound to (studio-turn.ts); absent otherwise. */
  studioTurn?: StudioTurnRef | null
  /** TRC-8: the agent job of a `nexgile-specs-agent` token bound to one; absent otherwise. */
  agentJob?: AgentJobRef | null
  /** CWK-1: the Cowork workspace of a `nexgile-cowork` token (cowork/access.ts); absent otherwise. */
  cowork?: CoworkCall | null
  /** DOR-3: what the endpoint knows of a caller whose sign-in has a scope of Cowork (mcp/cowork/access.ts); absent for every other one. */
  codeThreads?: CoworkCaller
  /** USE-8: the same for a caller whose sign-in has a scope of the company map (mcp/company-map/access.ts). */
  companyMap?: MapCaller
  /** WIS-3: whether the tool for the wikis of repositories is there for the caller (read-repository-wiki.ts `hasWikis`). */
  hasWikis?: boolean
  /** Records each finished call (audit event, metrics, log); absent in tests that need none. */
  recordCall?: ToolCallRecorder
  /**
   * AUTO-1.2: keeps an automation turn's call of a Confirm tool (its input checked) as a pending call of the run
   * (automations/pending-calls.ts); absent for every other caller, where such a call is refused.
   */
  holdCall?: (tool: string, input: Record<string, unknown>) => Promise<HeldCallAnswer>
  /**
   * TRC-9: keeps a write whose text rests on a restricted file for its person; null: it can be made now (restricted.ts). Absent for a
   * call that the person let through. `check` refuses what would be refused anyway, while the agent can still correct it, and answers
   * the names of ids in the call that nothing in the project says later. KNW-3: what goes to a page that only its person sees does not
   * wait: it is made, and the page keeps what it rests on (`CarriedCall`).
   */
  askBefore?: (tool: string, input: Record<string, unknown>, call: McpToolContext, check: () => Promise<void | IdName[]>) => Promise<HeldCallAnswer | CarriedCall | null>
}

/** SRC-15: the AI connection that gets what a call answers; one of somebody else's program is not known. */
export const modelOfCall = (ctx: Pick<McpToolContext, 'agentTurn' | 'agentJob'>): ModelReader => ctx.agentTurn?.model ?? ctx.agentJob?.model ?? UNKNOWN_MODEL

/**
 * The one organisation a call may see, or null for every one of the person's: a personal API token's own, and the one
 * whose answer, job, test run, session or Cowork workspace a token of the platform was issued for. What a person may read in another organisation
 * does not go to the AI connection of this one, and no tool has to ask an answer's agent which organisation it means.
 */
export const callOrgOf = (ctx: Pick<McpToolContext, 'principal' | 'agentTurn' | 'agentJob' | 'testTurn' | 'programTurn' | 'studioTurn' | 'cowork'>): string | null =>
  tokenOrgOf(ctx.principal) ?? (ctx.agentTurn ?? ctx.agentJob ?? ctx.testTurn ?? ctx.programTurn ?? ctx.studioTurn ?? ctx.cowork)?.orgId ?? null

/**
 * KNW-3: whether what a call answers goes to the caller alone: to a program that asks with their own access, or to their own chat with
 * the agent. Then it may rest on their private area. An automation's run, an agent job, a test, a session through a program, Studio's
 * assistant and a Cowork workspace work on what others get too, and so may a token of the platform that is bound to nothing (any more).
 */
export function answersItsPersonAlone(ctx: Pick<McpToolContext, 'principal' | 'agentTurn' | 'agentJob' | 'testTurn' | 'programTurn' | 'studioTurn' | 'cowork'>): boolean {
  if (ctx.agentTurn) return !ctx.agentTurn.automation && !ctx.agentTurn.recovery
  return !(ctx.agentJob ?? ctx.testTurn ?? ctx.programTurn ?? ctx.studioTurn ?? ctx.cowork) && ctx.principal.clientId !== SPECS_AGENT_CLIENT_ID && ctx.principal.clientId !== COWORK_CLIENT_ID
}

/** A write that is made now, into a document that keeps these files as what it rests on (KNW-3, TRC-9). */
export interface CarriedCall {
  kind: 'carried'
  files: readonly RestrictedFile[]
}

/** What `holdCall` answers: the pending call's id and expiry, or why it could not be kept. */
export type HeldCallAnswer = { kind: 'held'; id: string; expiresAt: Date; message: string } | { kind: 'refused'; message: string }

/** TRC-8: the agent job a token was issued for. */
export interface AgentJobRef {
  orgId: string
  jobId: string
  /** SRC-15: the AI connection the job runs on. Absent: nobody knows. */
  model?: ModelReader
  /** TRC-9: the knowledge files that its person took from it. */
  leftOut?: readonly string[]
}

export interface SpecsMcpToolModule {
  name: string
  register(server: McpServer, deps: McpToolDeps, ctx: McpToolContext): void
}

/** An image a tool answers (MCP `image` content: base64 data and its type), after its text. */
export interface ToolImage {
  data: string
  mimeType: string
}

/**
 * What a tool answers: the structured result (checked against its output schema), a short Markdown summary, and, for
 * KB-1's `view_knowledge_image`, images for the model (the runner passes them on to a model that takes images).
 */
export interface ToolAnswer<N extends SpecsMcpToolName> {
  result: SpecsMcpToolOutput<N>
  text: string
  images?: ToolImage[]
}

export type ToolHandler<N extends SpecsMcpToolName> = (deps: McpToolDeps, input: SpecsMcpToolInput<N>, ctx: McpToolContext) => Promise<ToolAnswer<N>>

type ToolCall = (args: unknown) => Promise<CallToolResult>
/** A tool's work for one call: its parsed input and the call's own context. */
type ToolRun = (input: unknown, ctx: McpToolContext) => Promise<{ result: unknown; text: string; images?: ToolImage[] }>

/** The calls of each server's tools, by name (filled by `registerSpecsTool`, read by `installToolCalls`). */
const CALLS = new WeakMap<McpServer, Map<string, ToolCall>>()

function callsOf(server: McpServer): Map<string, ToolCall> {
  let calls = CALLS.get(server)
  if (!calls) {
    calls = new Map()
    CALLS.set(server, calls)
  }
  return calls
}

/**
 * A tool module of one of `SPECS_MCP_TOOLS`. A write tool's call with a `requestId` runs once per grant (or personal
 * API token) and `requestId` (idempotency.ts): a retry gets the first answer. AGT-2: an Ask the agent turn's
 * `requestId`s are its own (`turnCallerKey`): the chat's grant is the person's for every turn, and a model that numbers
 * its requests from 1 again in the next turn must not get the last turn's answer back.
 *
 * `isTried`: a call that a person decides on first is made without being kept before it waits (trial.ts).
 *
 * `timeoutMs`: a tool that waits for something (RPO-5.1's `open_repository`), below the 30 s of the endpoint's requests.
 *
 * SRC-15: what a tool answers goes to a model, so the call reads for the one its session runs on (a program of somebody else:
 * one nobody knows). `files`: the knowledge files whose words an answer gives, which are noted on the agent's answer.
 */
export function defineSpecsTool<N extends SpecsMcpToolName>(
  name: N,
  handler: ToolHandler<N>,
  opts: { beforeHold?: (deps: McpToolDeps, input: SpecsMcpToolInput<N>, ctx: McpToolContext) => Promise<void | IdName[]>; isTried?: true; timeoutMs?: number; files?: (result: SpecsMcpToolOutput<N>) => readonly string[] } = {},
): SpecsMcpToolModule {
  return {
    name,
    register(server, deps, ctx) {
      const write = SPECS_MCP_TOOLS[name].access === 'write'
      const beforeHold = opts.beforeHold ?? (opts.isTried ? (_: McpToolDeps, input: SpecsMcpToolInput<N>, call: McpToolContext) => tryOut(deps, (trial) => handler(trial, input, call)) : undefined)
      // SGN-7: as the person, so that nothing the call reads on the way is outside the parts they see; SGN-10: or the project they are a guest of
      const reader = {
        userId: ctx.principal.userId,
        areas: AREA_TOOLS.has(name) && (['specs.areas', 'specs.project_guests'] as const).some((flag) => deps.app.flags.isEnabled(flag, { ...(ctx.agentTurn ? { orgId: ctx.agentTurn.orgId } : {}), userId: ctx.principal.userId })),
      }
      const model = modelOfCall(ctx)
      const leftOut = ctx.agentTurn?.leftOut ?? ctx.agentJob?.leftOut ?? []
      registerSpecsTool(
        server,
        name,
        (input, call) => {
          const run = () =>
            forModel(model, () =>
              withoutFiles(leftOut, () =>
                asReader(reader, async () => {
                  try {
                    const answer = await handler(deps, input as SpecsMcpToolInput<N>, call)
                    if (!opts.files) return answer
                    const files = opts.files(answer.result)
                    await noteGiven(deps, call, files)
                    return answersItsPersonAlone(call) ? await saidPrivate(deps, call, files, answer) : answer
                  } catch (err) {
                    throw await keptByLabel(deps, call, input, err)
                  }
                }),
              ),
            )
          // TST-4: a test agent turn's `requestId`s are its own too
          const turn = call.agentTurn ?? (call.testTurn ? testTurnKeyOf(call.testTurn) : call.programTurn ? programTurnKeyOf(call.programTurn) : null)
          return write ? withRequestId(deps.app.idempotency, turnCallerKey(callerKeyOf(call.principal), turn), name, input as Record<string, unknown>, run) : run()
        },
        ctx,
        undefined,
        beforeHold ? (input, call) => forModel(model, () => asReader(reader, () => beforeHold(deps, input as SpecsMcpToolInput<N>, call))) : undefined,
        opts.timeoutMs,
      )
    },
  }
}

/**
 * SSK-2.2: what a tool checks of a call before the call is kept for a person (AUTO-1.2), as its run would check it
 * before it writes (the team's writing rules read in the turn). A tool error it throws answers the call instead.
 */
export type ToolBeforeHold = (input: Record<string, unknown>, call: McpToolContext) => Promise<void | IdName[]>

interface ToolDefinitionLike {
  access: 'read' | 'write'
  title: string
  description: string
  input: z.ZodType
  output: z.ZodType
  idempotent?: boolean
  openWorld?: boolean
}

/** Register `name` on `server` (listed by `tools/list`) and keep its call for `installToolCalls`. */
export function registerSpecsTool(
  server: McpServer,
  name: string,
  run: ToolRun,
  ctx: McpToolContext,
  def: ToolDefinitionLike = SPECS_MCP_TOOLS[name as SpecsMcpToolName],
  beforeHold?: ToolBeforeHold,
  timeoutMs: number = TOOL_TIMEOUT_MS,
): void {
  // KNW-3: all of the call, also what it asks before it writes, with the caller's private area or with nobody's
  const call: ToolCall = (args) => {
    const made = () => runTool(name, def, run, args, ctx, timeoutMs, beforeHold)
    return answersItsPersonAlone(ctx) ? withPrivateArea(made) : withoutPrivateArea(made)
  }
  server.registerTool(
    name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.input,
      outputSchema: def.output,
      annotations: {
        title: def.title,
        readOnlyHint: def.access === 'read',
        destructiveHint: false,
        idempotentHint: def.access === 'read' || def.idempotent === true,
        openWorldHint: def.openWorld === true,
      },
    } as never,
    // Not used: installToolCalls answers `tools/call` through `call`.
    (async (args: unknown) => call(args)) as never,
  )
  callsOf(server).set(name, call)
}

/** The issues of a refused input, as `path: message` (at most 10). */
function issuesOf(error: z.ZodError): string[] {
  return error.issues.slice(0, 10).map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message))
}

class ToolTimeout extends Error {}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ToolTimeout()), ms)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export async function runTool(
  name: string,
  def: ToolDefinitionLike,
  run: ToolRun,
  args: unknown,
  ctx: McpToolContext,
  timeoutMs: number = TOOL_TIMEOUT_MS,
  beforeHold?: ToolBeforeHold,
): Promise<CallToolResult> {
  const call: McpToolContext = { ...ctx, scope: newCallScope() }
  const started = performance.now()
  const finish = async <T>(code: string, out: T): Promise<T> => {
    await ctx.recordCall?.({ tool: name, code, durationMs: performance.now() - started, input: args, scope: call.scope })
    return out
  }
  // CWK-1: the switches of Cowork's specs, and the person's place in the workspace, count for every call of its sessions
  if (ctx.cowork?.refusal) {
    call.scope = { orgId: ctx.cowork.orgId, projectId: null }
    return finish('feature_disabled', toolError('feature_disabled', ctx.cowork.refusal))
  }
  // AUTO-1: an automation's turn calls only what its run allows (Deny, Confirm until approvals exist, an ended run);
  // RPO-7.2: an area of a long recovery run only what its work needs
  const refusal = turnToolRefusal(ctx.agentTurn ?? null, name)
  if (refusal) {
    call.scope = automationRefusalScope(ctx.agentTurn ?? null)
    return finish('forbidden', toolError('forbidden', refusal))
  }
  // #1112: a line break that the model wrote as two signs is read as one, before a person is shown the text or it is written
  const whole = withWholeCharacters(args ?? {})
  const given = name === 'ask_questions' ? withQuestionsInPlace(whole) : whole
  const parsed = def.input.safeParse(def.access === 'write' ? withRealLineBreaks(given) : given)
  if (!parsed.success) {
    const issues = issuesOf(parsed.error)
    return finish('invalid_input', toolError('invalid_input', `The arguments are not valid: ${issues.join('; ')}`, { issues }))
  }
  const input = parsed.data as Record<string, unknown>
  const failed = async (err: unknown): Promise<CallToolResult> => {
    const known = toolErrorOf(err)
    if (known) return finish((known.structuredContent as { code: string }).code, known)
    const unavailable = isDbUnavailable(err)
    ctx.log[unavailable ? 'warn' : 'error']('MCP tool failed', { event: 'mcp.tool_failed', tool: name, code: unavailable ? 'unavailable' : 'internal', err })
    await finish(unavailable ? 'unavailable' : 'internal', null)
    throw new McpError(ErrorCode.InternalError, `The server could not complete ${name}. Request id ${ctx.requestId}.`)
  }
  // TRC-9: a text that rests on a restricted file waits for its person, whatever else would hold it
  let carried: CarriedCall['files'] = []
  if (def.access === 'write' && ctx.askBefore) {
    try {
      const asked = await ctx.askBefore(name, input, call, async () => beforeHold?.(input, call))
      if (asked?.kind === 'carried') carried = asked.files
      else if (asked?.kind === 'refused') return finish('limit_reached', toolError('limit_reached', asked.message))
      else if (asked) return finish('needs_person', toolError('needs_person', asked.message, { heldTextId: asked.id, expiresAt: asked.expiresAt.toISOString() }))
    } catch (err) {
      return failed(err)
    }
  }
  // AUTO-1.2: a Confirm tool's call in an automation's turn waits for a person instead of being made
  const turn = ctx.agentTurn ?? null
  if (turn && automationHoldsCall(turn, name)) {
    call.scope = automationRefusalScope(turn)
    if (!ctx.holdCall) return finish('forbidden', toolError('forbidden', confirmUnavailable(turn, name)))
    // SSK-2.2: a call that would be refused before it writes (the writing rules not read) is refused before it is kept
    if (beforeHold) {
      try {
        await beforeHold(input, call)
      } catch (err) {
        return failed(err)
      }
    }
    const held = await ctx.holdCall(name, input)
    if (held.kind === 'refused') return finish('forbidden', toolError('forbidden', held.message))
    return finish('needs_person', toolError('needs_person', held.message, { pendingCallId: held.id, expiresAt: held.expiresAt.toISOString() }))
  }
  let answer: { result: unknown; text: string; images?: ToolImage[] }
  try {
    // a call that a person let through carries its own (approved-call.ts)
    answer = await withTimeout(carried.length > 0 ? withRestricted(carried, () => run(parsed.data, call)) : run(parsed.data, call), timeoutMs)
  } catch (err) {
    if (err instanceof ToolTimeout) {
      ctx.log.warn('MCP tool timed out', { event: 'mcp.tool_failed', tool: name, code: 'timeout' })
      return finish('timeout', toolError('timeout'))
    }
    return failed(err)
  }
  const checked = def.output.safeParse(answer.result)
  if (!checked.success) {
    ctx.log.error('MCP tool result does not match its output schema', { event: 'mcp.tool_failed', tool: name, code: 'internal', reason: issuesOf(checked.error).join('; ') })
    await finish('internal', null)
    throw new McpError(ErrorCode.InternalError, `The server could not complete ${name}. Request id ${ctx.requestId}.`)
  }
  const images = (answer.images ?? []).map((i) => ({ type: 'image' as const, data: i.data, mimeType: i.mimeType }))
  return finish('ok', { content: [{ type: 'text', text: answer.text }, ...images], structuredContent: checked.data as Record<string, unknown> })
}

/**
 * AUTO-1.2: calls a tool registered on `server` as `tools/call` would (a pending call a person approved); null when the
 * server does not hold that tool (the client's allow-list or the run's settings left it out).
 */
export async function callRegisteredTool(server: McpServer, name: string, args: unknown): Promise<CallToolResult | null> {
  const call = callsOf(server).get(name)
  return call ? call(args) : null
}

/**
 * Answer `tools/call` through the tools registered with `registerSpecsTool`. `known` are the names of every tool
 * module, so a tool the client's allow-list left out answers `forbidden` rather than "unknown tool". Call it after the
 * tools are registered; a server without any tool has no `tools/call`. `switchedOff` names a tool the caller
 * would have but for a kill switch: it answers `feature_disabled` with that sentence (GRN-1.1).
 */
export function installToolCalls(
  server: McpServer,
  known: readonly string[],
  ctx?: McpToolContext,
  switchedOff?: (name: string) => string | null,
  readsOnly?: (name: string) => Promise<string | null>,
): void {
  const calls = callsOf(server)
  if (calls.size === 0 && known.length === 0) return
  server.server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const call = calls.get(name)
    if (call) return call(request.params.arguments)
    if (known.includes(name)) {
      const refusal = turnToolRefusal(ctx?.agentTurn ?? null, name)
      const off = refusal ? null : (switchedOff?.(name) ?? null)
      if (off !== null) {
        await ctx?.recordCall?.({ tool: name, code: 'feature_disabled', durationMs: 0, input: request.params.arguments, scope: newCallScope() })
        return toolError('feature_disabled', off)
      }
      // GRN-7: a write tool called in a Plan first turn (its token reads only) answers `insufficient_scope` with why
      const planned = refusal ? null : ((await readsOnly?.(name)) ?? null)
      if (planned !== null) {
        await ctx?.recordCall?.({ tool: name, code: 'insufficient_scope', durationMs: 0, input: request.params.arguments, scope: newCallScope() })
        return toolError('insufficient_scope', planned)
      }
      await ctx?.recordCall?.({ tool: name, code: 'forbidden', durationMs: 0, input: request.params.arguments, scope: refusal ? automationRefusalScope(ctx?.agentTurn ?? null) : newCallScope() })
      return toolError('forbidden', refusal ?? `This client may not call ${name}.`)
    }
    throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${name}`)
  })
}

/** Patterns that the description of their argument says in words: of an organisation's slug, of a request id and of a commit. */
const SAID_IN_WORDS: readonly unknown[] = ['^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$', '^[A-Za-z0-9_-]+$', '^(?:[0-9a-f]{40}|[0-9a-f]{64})$', '^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$']
/** The description shows a key as the pattern wants it (`OP-12`), or names the answer the value is copied from. */
const showsOne = (pattern: string, description: string): boolean =>
  /^next(?:Cursor|\.id)? of /.test(description) || (/\[1-9\]\[0-9\]/.test(pattern) && description.split(/[\s(),]+/).some((word) => new RegExp(pattern, 'u').test(word)))
const saidInWords = ({ pattern, description }: Record<string, unknown>): boolean =>
  typeof pattern === 'string' && typeof description === 'string' && (SAID_IN_WORDS.includes(pattern) || showsOne(pattern, description))

/** The smallest `maximum` that only keeps nonsense out, and as a negative number the largest `minimum`. */
const OUT_OF_REACH = 1_000_000

/**
 * A definition without what tells a model nothing: the pattern zod writes for each UUID and each date (190 characters
 * next to `"format": "uuid"`, which says the same), a pattern that the description says in words or shows a key of, `"minLength": 1`
 * and `"minItems": 1`, which say that a text or a list is not empty, and a largest number that nobody comes near (a million
 * lines). Those were 1,800 of the 32,000 tokens that the tools of one chat may take.
 * The arguments are checked by the tool's own schema all the same.
 */
export function shortDefinition<T>(value: T): T {
  if (Array.isArray(value)) return value.map(shortDefinition) as T
  if (value === null || typeof value !== 'object') return value
  const definition = value as Record<string, unknown>
  const saidTwice = (k: string) =>
    (k === 'pattern' && (definition.format === 'uuid' || definition.format === 'date' || saidInWords(definition))) || ((k === 'minLength' || k === 'minItems') && definition[k] === 1) || (k === 'maximum' && Number(definition.maximum) >= OUT_OF_REACH) || (k === 'minimum' && Number(definition.minimum) <= -OUT_OF_REACH)
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (saidTwice(k) ? [] : [[k, shortDefinition(v)]]))) as T
}

/** Arguments that name something that is there: a model copies them, so how long one may be tells it nothing. */
const NAMES_OF_THINGS: ReadonlySet<string> = new Set(['project', 'spec', 'item', 'items', 'plan', 'theme', 'ticket', 'tracker', 'system', 'repository', 'path', 'paths', 'commit', 'release', 'table', 'column', 'list', 'point', 'place', 'section', 'feature', 'featureDocument', 'routine', 'rule', 'cursor', 'anchor', 'assignee', 'branch', 'bug', 'case', 'coveredBy', 'covered', 'criteria', 'criterion', 'designDocument', 'document', 'duplicateOf', 'group', 'measurement', 'merge', 'phase', 'repositories', 'request', 'requirement', 'requirements', 'skill', 'update', 'url', 'workItem'])

/** `false` is what every argument has, `{}` is any value, and a name of a key is a string. */
const saysNothing = (k: string, v: unknown): boolean => (k === 'additionalProperties' ? v === false || JSON.stringify(v) === '{}' : k === 'propertyNames' && JSON.stringify(v) === '{"type":"string"}')

/** What the pattern of an argument has that takes an ID, or a key in its place. */
const FORM_OF_AN_ID = '[0-9a-fA-F]{12}'

/** From here on the largest length of a text tells a model nothing: it does not count so far, and a text that is too long is refused with the number. */
const LONG_TEXT = 500

/**
 * The arguments without `additionalProperties: false` (450 tokens in the objects inside the arguments, and 600 in the eighty tools of
 * one chat): an argument that a tool does not have is refused by its name. And without the form of an ID (250 tokens) and the largest
 * length of a name (350): both are copied from an answer, never made up. And without a smallest number of 0 or 1 (150), which says
 * that a line, a version or a page is not below the first one, and without the largest length of a long text (400).
 * And an object with any keys (SOU-2: an argument told in words) is an object, whatever its keys are.
 * And without the form of a key or an ID (NXT-1: 45 tokens each time) and of a cursor, which are copied as well.
 */
function withoutKnown<T>(value: T, name?: string): T {
  if (Array.isArray(value)) return value.map((v) => withoutKnown(v, name)) as T
  if (value === null || typeof value !== 'object') return value
  const isCopied = name !== undefined && NAMES_OF_THINGS.has(name)
  return Object.fromEntries(
    Object.entries(value).flatMap(([k, v]) => {
      if (saysNothing(k, v) || (k === 'format' && v === 'uuid') || (k === 'pattern' && typeof v === 'string' && (v.includes(FORM_OF_AN_ID) || name === 'cursor')) || (k === 'maxLength' && (isCopied || Number(v) >= LONG_TEXT)) || (k === 'minimum' && (v === 0 || v === 1))) return []
      // under `properties` a key is an argument's own name
      if (k === 'properties' && v !== null && typeof v === 'object') return [[k, Object.fromEntries(Object.entries(v).map(([n, p]) => [n, withoutKnown(p, n)]))]]
      return [[k, withoutKnown(v, k === 'items' ? name : undefined)]]
    }),
  ) as T
}

/**
 * Arguments that mean the same in every tool, up to thirty times each: what they are stands in the first tool of a turn's
 * list that takes them. One that a tool describes otherwise keeps its own words.
 */
const SAID_ONCE_A_LIST: ReadonlySet<string> = new Set(['requestId', 'project', 'cursor', 'summary', 'spec', 'document', 'item', 'prefix', 'suffix', 'plan', 'theme', 'reason', 'repository', 'ticket', 'tracker', 'comment', 'rule', 'exact', 'workflow'])

/** Arguments with a long shape that two tools take in the same way (what a text rests on): the second one keeps the shape and names the first for the words. */
const EXPLAINED_ONCE_A_LIST: ReadonlySet<string> = new Set(['sources', 'evidence', 'states'])

/** What the tools of a list before this one said of their arguments; `explained`: which tool explains one of `EXPLAINED_ONCE_A_LIST`. */
interface SaidInList {
  words: Set<string>
  explained: Map<string, string>
  tool: string
}

/** Whether a tool before this one takes the very same argument; noted for the ones after it. */
function sameAsBefore(name: string, definition: unknown, { words }: SaidInList): boolean {
  if (!SAID_ONCE_A_LIST.has(name) || typeof (definition as { type?: unknown } | null)?.type !== 'string') return false
  const whole = JSON.stringify([name, 'whole', definition])
  return words.has(whole) || !words.add(whole)
}

/** What a tool says of an argument that one before it describes: its type, and the values it can have. */
function typeOnly(definition: unknown): Record<string, unknown> {
  const { type, enum: values } = definition as { type?: unknown; enum?: unknown }
  return { type, ...(values === undefined ? {} : { enum: values }) }
}

/** The shape of an argument that a tool before this one explains, with that tool's name; null for the first. */
function explainedBefore(name: string, definition: unknown, { explained, tool }: SaidInList): unknown {
  if (!EXPLAINED_ONCE_A_LIST.has(name)) return null
  const whole = JSON.stringify([name, definition])
  const first = explained.get(whole)
  if (first === undefined) explained.set(whole, tool)
  return first === undefined ? null : { description: `As in ${first}`, ...(undescribed(definition) as object) }
}

/** A definition without the descriptions in it (an argument may itself be called `description`). */
function undescribed(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(undescribed)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (k === 'description' && typeof v === 'string' ? [] : [[k, undescribed(v)]])))
}

/**
 * The arguments with each description once: one of the same name that has the same words further down goes without them
 * (300 tokens in the tools of one chat: `paths` stands five times in `set_workflow_state`). `inList` has what the tools
 * before this one said of the arguments of `SAID_ONCE_A_LIST` (1,500 tokens): one that is the same as there has its type
 * and its values only, without the least and the largest length (400 more), and one of `EXPLAINED_ONCE_A_LIST` its shape (700 more).
 */
function describedOnce<T>(value: T, inList: SaidInList, said = new Set<string>(), name?: string): T {
  if (Array.isArray(value)) return value.map((v) => describedOnce(v, inList, said)) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([k, v]) => {
      if (name !== undefined && k === 'description' && typeof v === 'string') {
        const words = JSON.stringify([name, v])
        const before = SAID_ONCE_A_LIST.has(name) ? inList.words : said
        if (before.has(words)) return []
        before.add(words)
      }
      // under `properties` a key is an argument's own name
      if (k === 'properties' && v !== null && typeof v === 'object') return [[k, Object.fromEntries(Object.entries(v).map(([n, p]) => [n, sameAsBefore(n, p, inList) ? typeOnly(p) : (explainedBefore(n, p, inList) ?? describedOnce(p, inList, said, n))]))]]
      return [[k, describedOnce(v, inList, said)]]
    }),
  ) as T
}

/**
 * A list as clients get it: short definitions, and arguments without `$schema`. Its address is 50 characters in each of
 * eighty tools and tells a model nothing; the keywords the arguments use mean the same in every draft (tools-snapshot.test.ts).
 * `oneOrganisation`: the caller's token sees one organisation only, as a turn of the agent does, so no tool asks for
 * `organisation` (1,500 tokens in fifty tools). A call that names it is answered as before. The same turn does not
 * read what it learns from an answer (`withoutKnown`), and once in each tool what an argument is (`describedOnce`).
 * `hides`: an argument that this caller has no use for.
 */
export function shortList({ tools, ...rest }: ListToolsResult, oneOrganisation = false, hides: HidesArgument = () => false): ListToolsResult {
  const inList = { words: new Set<string>(), explained: new Map<string, string>() }
  const short = (tool: ListToolsResult['tools'][number]) => {
    const { $schema: _, ...inputSchema } = shortDefinition(tool.inputSchema)
    if (oneOrganisation && inputSchema.properties && !inputSchema.required?.includes('organisation')) {
      const { organisation: _organisation, ...properties } = inputSchema.properties
      inputSchema.properties = properties
    }
    if (inputSchema.properties) inputSchema.properties = Object.fromEntries(Object.entries(inputSchema.properties).filter(([argument]) => !hides(tool.name, argument)))
    const { outputSchema, ...said } = shortDefinition(tool)
    return { ...said, ...(outputSchema && { outputSchema: orRefusal(outputSchema) }), inputSchema: oneOrganisation ? describedOnce(withoutKnown(inputSchema), { ...inList, tool: tool.name }) : inputSchema }
  }
  return { ...rest, tools: tools.map(short) }
}

/** Whether a caller does not see an argument of a tool. */
export type HidesArgument = (tool: string, argument: string) => boolean

type Listing = (request: unknown, extra: unknown) => Promise<ListToolsResult>

/** A refusal as `toolError` answers it, with no more than a client needs to tell it from a tool's own answer. */
const REFUSAL = { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'object' } }, required: ['code', 'message'], additionalProperties: false }

/**
 * What a tool answers, or a refusal. A client that listed the tools checks `structuredContent` against the schema also
 * when `isError` is set (the TypeScript SDK's `callTool` does): with the answer alone it throws "Structured content does
 * not match the tool's output schema", and the agent never reads why it was refused.
 */
function orRefusal(answer: NonNullable<ListToolsResult['tools'][number]['outputSchema']>): typeof answer {
  const { $schema, ...own } = answer
  return { $schema, type: 'object', anyOf: [own, REFUSAL] }
}
const OF_MAP = / With a company map, [^.]*\./
/** The list for a caller whose one organisation has no company map (#2424): `list_terms` does not speak of what it would say beside the words there. */
export const withoutMap = ({ tools, ...rest }: ListToolsResult): ListToolsResult => ({
  ...rest,
  tools: tools.map((tool) => {
    if (tool.name !== 'list_terms') return tool
    const { companyMap: _, ...properties } = tool.outputSchema?.properties ?? {}
    return { ...tool, description: tool.description?.replace(OF_MAP, ''), ...(tool.outputSchema && { outputSchema: { ...tool.outputSchema, properties } }) }
  }),
})
/** Answer `tools/list` with the SDK's own list, made shorter (`shortList`). Call it after the tools are registered. `hasMap`: whether there is a company map for the caller. */
export function installToolList(server: McpServer, oneOrganisation = false, hides?: HidesArgument, hasMap = true): void {
  // the SDK has no public way to its own list; without it the list stays as the SDK answers it
  const list = (server.server as unknown as { _requestHandlers?: Map<string, Listing> })._requestHandlers?.get('tools/list')
  if (list) server.server.setRequestHandler(ListToolsRequestSchema, async (request, extra) => {
    const all = await list(request, extra)
    return shortList(hasMap ? all : withoutMap(all), oneOrganisation, hides)
  })
  // a caller whose only tools are switched off hears of none, not that there is no such request
  else if (callsOf(server).size === 0) server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }))
}
