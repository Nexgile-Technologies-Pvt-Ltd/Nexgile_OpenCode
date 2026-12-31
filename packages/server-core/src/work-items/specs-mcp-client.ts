/**
 * The desktop's client of HND-01's Specs MCP server (HND-03, issue #435, steps 5 and 14), through the workspace's
 * `nexgile-specs` source.
 *
 * - A fresh access token from `TokenRefreshManager.ensureFreshToken(source)` (the source's own OAuth family).
 * - One `CraftMcpClient` per workspace, kept while it is used and closed after 5 minutes without a call; a new token
 *   (a refresh) makes a new one.
 * - Every argument is checked with HND-01's input schema before it is sent, and every result is parsed with its output
 *   schema (`@nexgile/platform-client/mcp-tools`): an answer that does not match (a missing field, another type) is
 *   `invalid_answer`, never passed on. A field that this app does not know yet is left out: the cloud is updated more
 *   often than an installed app, and a refused answer looks like a change that was not made.
 * - HTTP answers are read through the transport's `fetch` (status, `Retry-After`, the body's error code) and given as
 *   `WorkItemsProblem`s: 401 marks the source Needs sign-in (as other OAuth sources), 503 `mcp_disabled`, 403
 *   `legal_not_accepted` with the web app's address, 429 with its `Retry-After` in seconds. A tool error
 *   (`isError` with HND-01's `{ code, message, details }`) is `tool` with that code.
 *
 * Logs say `[work-items]` with the workspace, the tool and the HTTP status or tool code, never a token or an answer's
 * text.
 */
import { NEXGILE_SPECS_SOURCE_SLUG } from '@nexgile/shared/cloud/config'
import type { WorkItemsProblem } from '@nexgile/shared/cloud/work-items'
import { CraftMcpClient } from '@nexgile/shared/mcp'
import { getRuntimeManagedSettings } from '@nexgile/shared/managed-settings/runtime'
import { mcpServerNotAllowedMessage } from '@nexgile/shared/managed-settings/match'
import { getSourceCredentialManager, loadSource, TokenRefreshManager, type LoadedSource } from '@nexgile/shared/sources'
import { mcpSourceIdentity } from '@nexgile/shared/sources/managed-mcp'
import type { SpecsMcpToolInput, SpecsMcpToolName, SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { parseAnswer } from '@nexgile/platform-client/newer-answers'

/** A connection is closed after this long without a call. */
export const SPECS_CONNECTION_IDLE_MS = 5 * 60_000
/** One tool call's limit. */
export const SPECS_CALL_TIMEOUT_MS = 30_000
/** A 429 without a readable Retry-After waits this long. */
const DEFAULT_RETRY_AFTER_SECONDS = 60

/** A call that gave no answer, with why (`problem`) for the view to word. */
export class SpecsMcpError extends Error {
  constructor(readonly problem: WorkItemsProblem) {
    super(`Nexgile Cloud: ${problem.code}${'message' in problem && problem.message ? ` (${problem.message})` : ''}`)
    this.name = 'SpecsMcpError'
  }
}

/** A non-2xx answer to a POST, read by the transport's fetch before the SDK sees it. */
class HttpAnswerError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, readonly retryAfterSeconds: number | undefined) {
    super(`HTTP ${status}${code ? ` ${code}` : ''}`)
    this.name = 'HttpAnswerError'
  }
}

export interface SpecsWorkspace {
  id: string
  rootPath: string
}

export interface SpecsMcpClientDeps {
  /** A fresh access token for the source, or null when it has none (default: `TokenRefreshManager.ensureFreshToken`). */
  token?: (source: LoadedSource) => Promise<string | null>
  /** The cloud refused the source's sign-in (401): mark it Needs sign-in. */
  markNeedsSignIn?: (source: LoadedSource, message: string) => void
  /** The organisation's MCP allow-list: the refusal, or null. */
  notAllowed?: (source: LoadedSource) => string | null
  fetch?: typeof fetch
  now?: () => number
  log?: { info(message: string): void; warn(message: string): void }
  /** Each call made (diagnostics: counts of sync calls). */
  onCall?: (tool: SpecsMcpToolName, ok: boolean) => void
}

interface Connection {
  client: CraftMcpClient
  url: string
  token: string
  lastUsed: number
  /** The one `connect()` every call of this connection waits for (calls made at once must not connect twice). */
  ready: Promise<void>
  timer?: ReturnType<typeof setTimeout>
  /** The last HTTP failure seen (an error the client wraps keeps its cause here). */
  lastFailure?: HttpAnswerError
}

/** Seconds of a Retry-After header (seconds or an HTTP date), or undefined. */
export function retryAfterSeconds(value: string | null, now: number): number | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed)
  const at = Date.parse(trimmed)
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000))
}

/** The cloud's address (the web app's) from the source's MCP URL. */
export function cloudAddressOfSource(source: LoadedSource): string | null {
  const url = source.config.mcp?.url
  if (!url) return null
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export class SpecsMcpClient {
  private readonly connections = new Map<string, Connection>()
  private refreshManager: TokenRefreshManager | null = null

  constructor(private readonly deps: SpecsMcpClientDeps = {}) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private log(level: 'info' | 'warn', message: string): void {
    this.deps.log?.[level](`[work-items] ${message}`)
  }

  private async token(source: LoadedSource): Promise<string | null> {
    if (this.deps.token) return this.deps.token(source)
    const credentials = getSourceCredentialManager()
    // No credential yet: the source's own sign-in is still running (Settings made the source and pushed; the view
    // asked at once). Nothing to renew, and no failed renewal to remember: TokenRefreshManager would mark the source
    // Needs sign-in and wait 5 minutes, so the view kept saying "Sign in" after the sign-in finished.
    if (!(await credentials.load(source))) return null
    // No 5-minute wait after a refused renewal either: every workspace's source has the same slug, the view asks at
    // most once per 2 minutes, and a sign-in right after one must be used at once
    this.refreshManager ??= new TokenRefreshManager(credentials, { cooldownMs: 0, log: message => this.log('info', message) })
    const result = await this.refreshManager.ensureFreshToken(source)
    return result.success && result.token ? result.token : null
  }

  private notAllowed(source: LoadedSource): string | null {
    if (this.deps.notAllowed) return this.deps.notAllowed(source)
    return mcpServerNotAllowedMessage(getRuntimeManagedSettings(), mcpSourceIdentity(source))
  }

  /** The workspace's enabled Specs source, or the problem (`not_signed_in`, `blocked`). */
  source(workspace: SpecsWorkspace): LoadedSource {
    const source = loadSource(workspace.rootPath, NEXGILE_SPECS_SOURCE_SLUG)
    if (!source || !source.config.enabled || source.config.type !== 'mcp' || !source.config.mcp?.url) throw new SpecsMcpError({ code: 'not_signed_in' })
    const refusal = this.notAllowed(source)
    if (refusal) throw new SpecsMcpError({ code: 'blocked', message: refusal })
    return source
  }

  private fetchFor(holder: { connection?: Connection }): typeof fetch {
    const base = this.deps.fetch ?? fetch
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await base(input, init)
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      // GET (the SSE stream a stateless server answers 405 to) and successes go to the SDK as they are
      if (method !== 'POST' || res.ok) return res
      const text = await res.text().catch(() => '')
      let code: string | undefined
      try {
        const body = JSON.parse(text) as { error?: unknown }
        code = typeof body.error === 'string' ? body.error
          : body.error && typeof body.error === 'object' && typeof (body.error as { code?: unknown }).code === 'string' ? (body.error as { code: string }).code
            : undefined
      } catch {
        // not JSON: the status says enough
      }
      const failure = new HttpAnswerError(res.status, code, retryAfterSeconds(res.headers.get('retry-after'), this.now()))
      if (holder.connection) holder.connection.lastFailure = failure
      throw failure
    }) as typeof fetch
  }

  private async connection(workspace: SpecsWorkspace, url: string, token: string): Promise<Connection> {
    const known = this.connections.get(workspace.id)
    if (known && known.url === url && known.token === token && this.now() - known.lastUsed < SPECS_CONNECTION_IDLE_MS) {
      known.lastUsed = this.now()
      this.schedule(workspace.id, known)
      return known
    }
    if (known) await this.drop(workspace.id)
    const holder: { connection?: Connection } = {}
    const client = new CraftMcpClient(
      { transport: 'http', url, headers: { Authorization: `Bearer ${token}` }, fetch: this.fetchFor(holder) },
      // The allow-list was checked above with the source's full identity
      { logSource: NEXGILE_SPECS_SOURCE_SLUG, serverName: 'Nexgile Specs', managedCheckDone: true },
    )
    const connection: Connection = { client, url, token, lastUsed: this.now(), ready: client.connect() }
    // Each call awaits `ready` and handles its failure; this keeps a failure no call awaited from being unhandled
    connection.ready.catch(() => {})
    holder.connection = connection
    this.connections.set(workspace.id, connection)
    this.schedule(workspace.id, connection)
    return connection
  }

  private schedule(workspaceId: string, connection: Connection): void {
    if (connection.timer) clearTimeout(connection.timer)
    connection.timer = setTimeout(() => void this.release(workspaceId, connection), SPECS_CONNECTION_IDLE_MS)
    ;(connection.timer as { unref?: () => void }).unref?.()
  }

  /** Closes a workspace's connection (sign-out, a refused token, an error). */
  async drop(workspaceId: string): Promise<void> {
    const connection = this.connections.get(workspaceId)
    if (connection) await this.release(workspaceId, connection)
  }

  /** Closes `connection`, and forgets it when it is still the workspace's (a call made since may have opened a new one). */
  private async release(workspaceId: string, connection: Connection): Promise<void> {
    if (this.connections.get(workspaceId) === connection) this.connections.delete(workspaceId)
    if (connection.timer) clearTimeout(connection.timer)
    // A connect still running would leave an open client behind: close once it has settled
    await connection.ready.catch(() => {})
    await connection.client.close().catch(() => {})
  }

  /** Closes every connection. */
  async close(): Promise<void> {
    await Promise.all([...this.connections.keys()].map(id => this.drop(id)))
  }

  /** How many connections are open (tests). */
  openConnections(): number {
    return this.connections.size
  }

  /**
   * Calls HND-01's tool `name` for the workspace: the source, a fresh token, the workspace's connection, the input and
   * output schemas. Throws `SpecsMcpError` with the problem when there is no answer.
   */
  async call<N extends SpecsMcpToolName>(workspace: SpecsWorkspace, name: N, input: SpecsMcpToolInput<N>): Promise<SpecsMcpToolOutput<N>> {
    const { SPECS_MCP_TOOLS, SpecsMcpToolError } = await import('@nexgile/platform-client/mcp-tools')
    const definition = SPECS_MCP_TOOLS[name]
    const args = definition.input.safeParse(input)
    if (!args.success) {
      throw new SpecsMcpError({ code: 'tool', toolCode: 'invalid_input', message: args.error.issues.map(issue => `${issue.path.join('.') || 'input'} ${issue.message}`).join('; ') })
    }
    const source = this.source(workspace)
    const token = await this.token(source)
    if (!token) {
      this.log('info', `${workspace.id} ${name}: the source has no token, sign in again`)
      throw new SpecsMcpError({ code: 'needs_sign_in' })
    }
    const connection = await this.connection(workspace, source.config.mcp!.url!, token)
    connection.lastFailure = undefined
    let result: { isError?: boolean; structuredContent?: unknown; content?: Array<{ type: string; text?: string }> }
    try {
      await connection.ready
      result = await connection.client.callTool(name, args.data as Record<string, unknown>, { timeoutMs: SPECS_CALL_TIMEOUT_MS }) as typeof result
    } catch (error) {
      await this.release(workspace.id, connection)
      this.deps.onCall?.(name, false)
      throw new SpecsMcpError(this.problemOf(workspace, source, name, error instanceof HttpAnswerError ? error : connection.lastFailure ?? error))
    }
    if (result.isError) {
      this.deps.onCall?.(name, false)
      const parsed = parseAnswer(SpecsMcpToolError, result.structuredContent)
      const toolError = parsed.success
        ? parsed.data
        : { code: 'unavailable', message: result.content?.find(part => part.type === 'text')?.text?.slice(0, 1000) ?? 'The tool failed.' }
      this.log('info', `${workspace.id} ${name}: ${toolError.code}`)
      throw new SpecsMcpError({ code: 'tool', toolCode: toolError.code, message: toolError.message, ...('details' in toolError && toolError.details ? { details: toolError.details } : {}) })
    }
    const output = parseAnswer(definition.output, result.structuredContent)
    if (!output.success) {
      this.deps.onCall?.(name, false)
      this.log('warn', `${workspace.id} ${name}: the answer does not match HND-01's schema`)
      throw new SpecsMcpError({ code: 'invalid_answer', message: output.error.issues.slice(0, 3).map(issue => `${issue.path.join('.') || 'answer'}: ${issue.message}`).join('; ') })
    }
    this.deps.onCall?.(name, true)
    return output.data as SpecsMcpToolOutput<N>
  }

  private problemOf(workspace: SpecsWorkspace, source: LoadedSource, name: string, error: unknown): WorkItemsProblem {
    if (error instanceof HttpAnswerError) {
      this.log('warn', `${workspace.id} ${name}: HTTP ${error.status}${error.code ? ` ${error.code}` : ''}`)
      switch (error.status) {
        case 401: {
          const mark = this.deps.markNeedsSignIn ?? ((s: LoadedSource, message: string) => getSourceCredentialManager().markSourceNeedsReauth(s, message))
          mark(source, 'Nexgile Cloud refused the sign-in. Sign in again.')
          return { code: 'needs_sign_in' }
        }
        case 503:
          return error.code === 'mcp_disabled' ? { code: 'disabled' } : { code: 'unreachable', message: `HTTP 503${error.code ? ` ${error.code}` : ''}` }
        case 403:
          if (error.code === 'legal_not_accepted') return { code: 'legal_not_accepted', url: `${cloudAddressOfSource(source) ?? ''}/` }
          return { code: 'tool', toolCode: error.code ?? 'forbidden', message: `HTTP 403${error.code ? ` ${error.code}` : ''}` }
        case 429:
          return { code: 'rate_limited', retryAfterSeconds: error.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS }
        default:
          return { code: 'unreachable', message: `HTTP ${error.status}${error.code ? ` ${error.code}` : ''}` }
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    // The SDK checks structured content against the schema the server declared before we see it
    if (/output schema/i.test(message)) {
      this.log('warn', `${workspace.id} ${name}: the answer does not match the server's schema`)
      return { code: 'invalid_answer', message: message.slice(0, 500) }
    }
    this.log('warn', `${workspace.id} ${name}: cloud not reached`)
    return { code: 'unreachable', message }
  }
}

/** True when a problem means the change may go through later as it is (the outbox keeps it). */
export function isRetryableProblem(problem: WorkItemsProblem): boolean {
  return problem.code === 'unreachable' || problem.code === 'disabled' || problem.code === 'legal_not_accepted' || problem.code === 'rate_limited'
}
