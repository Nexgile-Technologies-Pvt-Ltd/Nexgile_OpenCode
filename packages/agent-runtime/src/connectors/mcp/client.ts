/**
 * The few messages of the Model Context Protocol that a Runtime needs, in both versions: see the tools, call one.
 *
 * Our own, and small: the ledger has to know whether a call has left. A library that connects again or repeats by itself takes this away.
 */
import { readTool, type ReadTool } from '@nexgile/agent-spec/mcp'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { CallFailure } from '../failure.ts'
import { asksBack, failureIn, VERSION_NOT_SUPPORTED, HEADER_MISMATCH, CAPABILITY_MISSING } from './failures.ts'
import { NEWER, OLDER, type McpSettings } from './settings.ts'
import { post, type Answer, type Message } from './wire.ts'

const CLIENT = { name: 'nexgile-agent-runtime', version: '1' }
/** Versions with a greeting that have the same few messages. The first is the one that is asked for. */
const WITH_GREETING = [OLDER, '2025-06-18', '2025-03-26', '2024-11-05']

const MAX_ANSWER_BYTES = 4_000_000
const MAX_LIST_BYTES = 16_000_000
const MOST_PAGES = 500
export const MOST_TOOLS = 10_000

/** How this server is spoken to. It is found out once, and again when it does not work any more. */
type Way = { version: typeof NEWER } | { version: string; session: string | null }

export interface McpClientOptions {
  fetch: Fetch
  settings: McpSettings
  secret: string | null
  /** How the server is called in a message for a person. */
  system: string
}

export class McpClient {
  private way: Way | null = null
  private lastId = 0
  private readonly signIn: Record<string, string>

  constructor(private readonly options: McpClientOptions) {
    const { settings, secret, system } = options
    this.signIn = {}
    if (settings.sign_in === 'none') return
    if (secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection to ${system} needs a secret, and none is stored.`)
    // a header with a line break would be two headers
    if (!/^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(secret)) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a sign in it that cannot be sent.`)
    if (settings.sign_in === 'bearer') this.signIn.authorization = `Bearer ${secret}`
    else this.signIn[settings.sign_in.header.toLowerCase()] = secret
  }

  /**
   * The tools of the server. With `until` it stops at the end of the page that names this tool, so that one call does not load thousands of
   * others.
   */
  async list(signal: AbortSignal, { until }: { until?: string } = {}): Promise<ReadTool[]> {
    const before = this.way
    try {
      return await this.pages(signal, until)
    } catch (error) {
      // a session that is over, or a server that speaks another version since yesterday
      if (before === null || !(error instanceof CallFailure) || !['server_refused', 'no_server'].includes(error.code)) throw error
      this.way = null
      return await this.pages(signal, until)
    }
  }

  /** Calls a tool once. `hasLeft` is called right before the call is sent. */
  async call({ definition, headers }: ReadTool, input: JsonObject, { signal, hasLeft, extra = {} }: { signal: AbortSignal; hasLeft(): void; extra?: Record<string, string> }): Promise<JsonObject> {
    const way = this.way ?? (await this.greet(signal))
    const own = way.version === NEWER ? { 'mcp-name': headerValue(definition.name), ...parametersOf(headers, input) } : {}
    signal.throwIfAborted()
    hasLeft()
    const answer = await this.send(way, { method: 'tools/call', params: { name: definition.name, arguments: input } }, { signal, maxBytes: MAX_ANSWER_BYTES, headers: { ...extra, ...own } })
    if (answer.status === 404 && 'session' in way && way.session !== null) {
      this.way = null
      throw new CallFailure('refused', 'session_over', `The session at ${this.options.system} is over, so the call was not done.`, true)
    }
    return this.resultOf(answer)
  }

  /** Ends the session, if the server has given one. It is not needed for anything, so a failure is none. */
  async end(): Promise<void> {
    const { way } = this
    this.way = null
    if (way === null || !('session' in way) || way.session === null) return
    await this.options
      .fetch(this.options.settings.url, { method: 'DELETE', headers: { ...this.signIn, ...wayHeaders(way) }, redirect: 'manual', signal: AbortSignal.timeout(5_000) })
      .then((response) => response.body?.cancel())
      .catch(() => {})
  }

  private async pages(signal: AbortSignal, until: string | undefined): Promise<ReadTool[]> {
    const { system } = this.options
    const tools: ReadTool[] = []
    const seen = new Set<string>()
    for (let cursor: string | null = null, page = 1; ; page++) {
      const result = await this.page(signal, cursor)
      if (!Array.isArray(result.tools)) throw new CallFailure('refused', 'bad_answer', `${system} gave no list of tools.`)
      for (const item of result.tools) {
        const tool = await readTool(item)
        if (tool) tools.push(tool)
      }
      if (until !== undefined && tools.some(({ definition }) => definition.name === until)) return tools
      if (typeof result.nextCursor !== 'string') return tools
      if (seen.has(result.nextCursor) || page === MOST_PAGES || tools.length > MOST_TOOLS) throw new CallFailure('refused', 'too_many_tools', `The list of tools of ${system} has no end, or more than ${MOST_TOOLS.toLocaleString('en-US')} tools.`)
      seen.add((cursor = result.nextCursor))
    }
  }

  private async page(signal: AbortSignal, cursor: string | null): Promise<JsonObject> {
    const message: Message = { method: 'tools/list', params: cursor === null ? {} : { cursor } }
    const options = { signal, maxBytes: MAX_LIST_BYTES }
    if (this.way) return this.resultOf(await this.send(this.way, message, options))
    const { protocol } = this.options.settings
    if (protocol === OLDER) return this.resultOf(await this.send(await this.greet(signal), message, options))

    const way: Way = { version: NEWER }
    const answer = await this.send(way, message, options)
    if (isNewer(answer)) {
      this.way = way
      return this.resultOf(answer)
    }
    const failure = failureIn(answer, this.options.system)
    if (protocol === NEWER) throw failure ?? wrongVersion(this.options.system)
    if (failure && ['sign_in_needed', 'not_allowed', 'too_many_calls', 'redirected'].includes(failure.code)) throw failure
    let greeted: Way
    try {
      greeted = await this.greet(signal)
    } catch (error) {
      // the server has a bad moment, and what it says to a greeting explains nothing
      throw failure?.mayPass && error instanceof CallFailure ? failure : error
    }
    return this.resultOf(await this.send(greeted, message, options))
  }

  /** `initialize`, with which the older versions begin. */
  private async greet(signal: AbortSignal): Promise<Way> {
    const { system } = this.options
    const options = { signal, maxBytes: MAX_ANSWER_BYTES }
    const answer = await this.send(null, { method: 'initialize', params: { protocolVersion: OLDER, capabilities: {}, clientInfo: CLIENT } }, options)
    if (answer.error?.code === VERSION_NOT_SUPPORTED) throw wrongVersion(system)
    const { protocolVersion: version } = this.resultOf(answer)
    if (typeof version !== 'string' || !WITH_GREETING.includes(version)) throw wrongVersion(system)
    const session = answer.headers.get('mcp-session-id')
    const way: Way = { version, session: session === '' ? null : session }
    const { status, headers } = await this.send(way, { method: 'notifications/initialized' }, options, { isRequest: false })
    if (status >= 400) throw failureIn({ status, headers, result: null, error: null }, system)!
    return (this.way = way)
  }

  private async send(way: Way | null, message: Message, { signal, maxBytes, headers = {} }: { signal: AbortSignal; maxBytes: number; headers?: Record<string, string> }, { isRequest = true } = {}): Promise<Answer> {
    const { fetch, settings, system } = this.options
    const common = { fetch, url: settings.url, signal, system }
    const own = { ...headers, ...wayHeaders(way), ...this.signIn }
    if (way?.version === NEWER) {
      own['mcp-method'] = message.method
      const params = { ...message.params, _meta: { 'io.modelcontextprotocol/protocolVersion': NEWER, 'io.modelcontextprotocol/clientInfo': CLIENT, 'io.modelcontextprotocol/clientCapabilities': {} } }
      return post({ ...common, headers: own, maxBytes, message: { id: ++this.lastId, ...message, params } })
    }
    let hasAsked = false
    const answer = await post({
      ...common,
      headers: own,
      maxBytes,
      message: isRequest ? { id: ++this.lastId, ...message } : message,
      onRequest: async ({ id, method }) => {
        // Without an answer the server would wait until the time is over
        const reply = method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'This client answers no questions.' } }
        hasAsked ||= method !== 'ping'
        // when this reply is lost, the answer that is waited for says so
        await fetch(settings.url, { method: 'POST', headers: { ...own, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id, ...reply }), signal, redirect: 'manual' })
          .then((response) => response.body?.cancel())
          .catch(() => {})
      },
    })
    // the tool was in the middle of its work, so it may have done a part of it
    if (hasAsked && (answer.error || answer.result?.isError === true)) throw asksBack(system, 'unusable')
    return answer
  }

  private resultOf(answer: Answer): JsonObject {
    const { system } = this.options
    const failure = failureIn(answer, system)
    if (failure) throw failure
    const { resultType } = answer.result!
    if (resultType === 'input_required') throw asksBack(system)
    if (resultType !== undefined && resultType !== 'complete') throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer of a kind that is not known here.`)
    return answer.result!
  }
}

/** Only a server of the newer version says what kind of result it gives, and has these errors. */
const isNewer = ({ result, error }: Answer): boolean => result?.resultType !== undefined || error?.code === HEADER_MISMATCH || error?.code === CAPABILITY_MISSING

const wrongVersion = (system: string): CallFailure => new CallFailure('refused', 'other_version', `${system} speaks no version of the protocol that is known here (${NEWER}, ${WITH_GREETING.join(', ')}).`)

function wayHeaders(way: Way | null): Record<string, string> {
  if (way === null) return {}
  const headers: Record<string, string> = { 'mcp-protocol-version': way.version }
  if ('session' in way && way.session !== null) headers['mcp-session-id'] = way.session
  return headers
}

/** A value as a header takes it: other signs than those of a header go as Base64, and so does a text that looks like this form. */
export function headerValue(text: string): string {
  if (/^[\x21-\x7e]([\x20-\x7e\t]*[\x21-\x7e])?$/.test(text) && !/^=\?base64\?.*\?=$/.test(text)) return text
  return `=?base64?${Buffer.from(text, 'utf8').toString('base64')}?=`
}

function parametersOf(headers: ReadTool['headers'], input: JsonObject): Record<string, string> {
  const found: Record<string, string> = {}
  for (const { name, path } of headers) {
    let value: Json | undefined = input
    for (const field of path) value = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, field) ? value[field] : undefined
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') found[`mcp-param-${name.toLowerCase()}`] = headerValue(String(value))
  }
  return found
}
