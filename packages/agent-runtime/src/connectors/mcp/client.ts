/**
 * The few messages of the Model Context Protocol that a Runtime needs, in both versions: see the tools, texts and prompts, call or read one.
 *
 * Our own, and small: the ledger has to know whether a call has left. A library that connects again or repeats by itself takes this away.
 */
import { setTimeout } from 'node:timers/promises'
import { type ReadPrompt, readPrompt, type ReadResource, readResource, readTool, type ReadTool } from '@nexgile/agent-spec/mcp'
import type { AnsweredBack, AskedBack, Json, JsonObject } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { inputDigest } from '../../ledger/index.ts'
import { usableSecret } from '../access.ts'
import { CallFailure } from '../failure.ts'
import { AsksBack, asksBack, CAPABILITY_MISSING, failureIn, HEADER_MISMATCH, nothingThere, saysNothingThere, VERSION_NOT_SUPPORTED, wantsModel } from './failures.ts'
import { NEWER, OLDER, type McpSettings } from './settings.ts'
import { type Answer, isObject, listen, type Message, post, type ServerRequest } from './wire.ts'

const CLIENT = { name: 'nexgile-agent-runtime', version: '1' }
/** Versions with a greeting that have the same few messages. The first is the one that is asked for. */
const WITH_GREETING = [OLDER, '2025-06-18', '2025-03-26', '2024-11-05']

const MAX_ANSWER_BYTES = 4_000_000
/** As over HTTP: 30 MB of files, and what Base64 adds to them. */
const MOST_WITH_FILES = 40_000_000
const MAX_LIST_BYTES = 16_000_000
const MOST_PAGES = 500
export const MOST_TOOLS = 10_000
/** A server that says "come again" without a question gets this many more tries. */
const MOST_ROUNDS_ALONE = 3
/** So long a call waits for the stream on which an older server can ask. */
const HEARS_WITHIN_MS = 1_000
const NO_ANSWER = { error: { code: -32601, message: 'This client answers no questions.' } }
/** With it, a server knows that a program signs in and no person. https://modelcontextprotocol.io/extensions/auth/oauth-client-credentials */
const OF_THE_PROGRAM = { 'io.modelcontextprotocol/oauth-client-credentials': {} }

/** How this server is spoken to. It is found out once, and again when it does not work any more. */
type Way = { version: typeof NEWER } | { version: string; session: string | null }

export interface McpClientOptions {
  fetch: Fetch
  settings: McpSettings
  secret: string | null
  /** How the server is called in a message for a person. */
  system: string
  /** Whether a question of the server can go to a person. Without it, the server is told that nobody here answers one. */
  mayAsk?: boolean
}

export interface CallOptions {
  signal: AbortSignal
  /** Called right before the call is sent. */
  hasLeft?(): void
  /** Headers of this call alone. */
  extra?: Record<string, string>
  /** For a call that the server has asked something about before: all rounds, the first one first. */
  rounds?: readonly AnsweredBack[]
  /** The rounds are those of another call that is over, so the server asks anew. What it asked then has its answer already. */
  isAskedAnew?: boolean
  /** The package takes files out of the answer, where they stand as Base64. */
  hasFiles?: boolean
  /** So large an answer may be, when it has no files. */
  maxBytes?: number
}

/** What a server says about itself. Nobody believes it: it is shown to whoever chooses. */
export interface ServerAbout {
  name: string | null
  version: string | null
  /** The version of the protocol that it is spoken to with. */
  protocol: string
  offers: { tools: boolean; resources: boolean; prompts: boolean }
  instructions: string | null
}

export class McpClient {
  private way: Way | null = null
  private lastId = 0
  private said: ServerAbout | null = null
  /** What each call that runs now does with a question of an older server. */
  private readonly running = new Set<(request: ServerRequest) => Promise<void>>()
  private ear: AbortController | null = null
  private readonly signIn: Record<string, string>
  private readonly capabilities: JsonObject

  constructor(private readonly options: McpClientOptions) {
    const { settings, secret, system } = options
    this.signIn = {}
    const isProgram = typeof settings.sign_in === 'object' && 'oauth' in settings.sign_in
    this.capabilities = { ...(options.mayAsk && { elicitation: { form: {} } }), ...(isProgram && { extensions: OF_THE_PROGRAM }) }
    if (settings.sign_in === 'none') return
    const usable = usableSecret(secret, system)
    if (settings.sign_in === 'bearer' || isProgram || (typeof settings.sign_in === 'object' && 'person' in settings.sign_in)) this.signIn.authorization = `Bearer ${usable}`
    else if (typeof settings.sign_in === 'object' && 'header' in settings.sign_in) this.signIn[settings.sign_in.header.toLowerCase()] = usable
  }

  /** What the server says about itself, and what it offers. */
  async about(signal: AbortSignal): Promise<ServerAbout> {
    // an older server has said it with its greeting
    if (this.way && this.way.version !== NEWER && this.said) return this.said
    const result = await this.again(signal, () => this.ask({ method: 'server/discover', params: {} }, { signal, maxBytes: MAX_ANSWER_BYTES }, { onlyNewer: true }))
    return result === null ? this.said! : aboutOf(result, isObject(result._meta) ? result._meta['io.modelcontextprotocol/serverInfo'] : null, NEWER)
  }

  /**
   * The tools of the server. With `until` it stops at the end of the page that names this tool, so that one call does not load thousands of
   * others.
   */
  list(signal: AbortSignal, { until }: { until?: string } = {}): Promise<ReadTool[]> {
    return this.all(signal, 'tools/list', 'tools', readTool, until === undefined ? undefined : ({ definition }) => definition.name === until)
  }

  /** The texts of the server, and the forms of address that it takes. */
  async resources(signal: AbortSignal): Promise<ReadResource[]> {
    const texts = await this.all(signal, 'resources/list', 'resources', readResource)
    // many servers have texts and no forms, and do not know the question
    const forms = await this.all(signal, 'resources/templates/list', 'resourceTemplates', readResource).catch((error: unknown) => {
      if (error instanceof CallFailure && error.code === 'server_refused') return []
      throw error
    })
    return [...texts, ...forms]
  }

  prompts(signal: AbortSignal): Promise<ReadPrompt[]> {
    return this.all(signal, 'prompts/list', 'prompts', readPrompt)
  }

  /** Reads one text by its address. */
  async resource(address: string, options: CallOptions): Promise<JsonObject> {
    try {
      return await this.again(options.signal, () => this.askInRounds({ method: 'resources/read', params: { uri: address } }, address, options))
    } catch (error) {
      throw saysNothingThere(error) ? nothingThere(this.options.system) : error
    }
  }

  /** The text of a prompt with these values. */
  prompt(name: string, values: Record<string, string>, options: CallOptions): Promise<JsonObject> {
    return this.again(options.signal, () => this.askInRounds({ method: 'prompts/get', params: { name, arguments: values } }, name, options))
  }

  /** Calls a tool once. `hasLeft` is called right before the call is sent. */
  async call({ definition, headers }: ReadTool, input: JsonObject, options: CallOptions): Promise<JsonObject> {
    const { signal } = options
    if (this.way === null) await this.about(signal)
    const way = this.way!
    signal.throwIfAborted()
    await this.hear(way, signal)
    return this.askInRounds({ method: 'tools/call', params: { name: definition.name, arguments: input } }, definition.name, { ...options, extra: { ...options.extra, ...(way.version === NEWER ? parametersOf(headers, input) : {}) } }, async (message, sending) => {
      const answer = await this.send(way, message, sending)
      if (answer.status === 404 && 'session' in way && way.session !== null) {
        this.forget()
        throw new CallFailure('refused', 'session_over', `The session at ${this.options.system} is over, so the call was not done.`, true)
      }
      return this.resultOf(answer)
    })
  }

  /** Ends the session, if the server has given one. It is not needed for anything, so a failure is none. */
  async end(): Promise<void> {
    const { way } = this
    this.forget()
    if (way === null || !('session' in way) || way.session === null) return
    await this.options
      .fetch(this.options.settings.url, { method: 'DELETE', headers: { ...this.signIn, ...wayHeaders(way) }, redirect: 'manual', signal: AbortSignal.timeout(5_000) })
      .then((response) => response.body?.cancel())
      .catch(() => {})
  }

  private forget(): void {
    this.way = null
    this.ear?.abort()
    this.ear = null
  }

  /** What reads begins once more when a session is over, or when a server speaks another version since yesterday. */
  private async again<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const before = this.way
    try {
      return await work()
    } catch (error) {
      // nothing there, or a wrong value: another greeting changes nothing about it
      if (before === null || signal.aborted || !(error instanceof CallFailure) || !['server_refused', 'no_server'].includes(error.code) || saysNothingThere(error)) throw error
      this.forget()
      return await work()
    }
  }

  /** Every page of a list. `last`: the page that holds this one is the last that is asked for. */
  private all<T>(signal: AbortSignal, method: string, field: string, read: (item: unknown) => T | null | Promise<T | null>, last?: (item: T) => boolean): Promise<T[]> {
    return this.again(signal, async () => {
      const { system } = this.options
      const items: T[] = []
      const seen = new Set<string>()
      for (let cursor: string | null = null, page = 1; ; page++) {
        const result: JsonObject = await this.ask({ method, params: cursor === null ? {} : { cursor } }, { signal, maxBytes: MAX_LIST_BYTES })
        const list = result[field]
        if (!Array.isArray(list)) throw new CallFailure('refused', 'bad_answer', `${system} gave no list of ${WORDS[field]!}.`)
        for (const one of list) {
          const item = await read(one)
          if (item !== null) items.push(item)
        }
        if (last && items.some(last)) return items
        if (typeof result.nextCursor !== 'string') return items
        if (seen.has(result.nextCursor) || page === MOST_PAGES || items.length > MOST_TOOLS) throw new CallFailure('refused', 'too_many_tools', `The list of ${WORDS[field]!} of ${system} has no end, or more than ${MOST_TOOLS.toLocaleString('en-US')} of them.`)
        seen.add((cursor = result.nextCursor))
      }
    })
  }

  /**
   * One request that a server may answer with a question. With the rounds before it, their answers go along: to a newer server those of the last
   * one, and to an older one each when it asks for it again.
   */
  private async askInRounds(message: Message, name: string, { hasLeft, extra = {}, rounds = [], isAskedAnew = false, hasFiles = false, maxBytes = MAX_ANSWER_BYTES, signal }: CallOptions, send = (message: Message, options: Sending): Promise<JsonObject> => this.ask(message, options)): Promise<JsonObject> {
    let last = isAskedAnew ? undefined : rounds.at(-1)
    let known = isAskedAnew ? rounds.length : 0
    for (let alone = 0; ; ) {
      hasLeft?.()
      try {
        return await send(message, { signal, maxBytes: hasFiles ? MOST_WITH_FILES : maxBytes, headers: extra, name, rounds, last })
      } catch (error) {
        if (!(error instanceof AsksBack)) throw error
        const asked = Object.entries(error.asked.requests)
        if (asked.length > 0) {
          const responses = asked.flatMap(([key, { params }]): Array<[string, JsonObject]> => {
            const response = isObject(params) ? answered(rounds, params) : null
            return response ? [[key, response]] : []
          })
          if (known-- <= 0 || responses.length < asked.length) throw error
          last = { ...error.asked, responses: Object.fromEntries(responses) }
          continue
        }
        // it only wants to be asked again, with what it gave
        if (alone++ === MOST_ROUNDS_ALONE) throw new CallFailure('refused', 'bad_answer', `${this.options.system} has asked ${MOST_ROUNDS_ALONE} times to come again, and gave no answer.`)
        last = { ...error.asked, responses: {} }
      }
    }
  }

  /** One request that changes nothing. The first one of all finds out which version the server speaks. */
  private async ask(message: Message, options: Sending): Promise<JsonObject>
  private async ask(message: Message, options: Sending, more: { onlyNewer: true }): Promise<JsonObject | null>
  private async ask(message: Message, options: Sending, { onlyNewer = false } = {}): Promise<JsonObject | null> {
    const resultOf = async (way: Way): Promise<JsonObject | null> => (onlyNewer && way.version !== NEWER ? null : this.resultOf(await this.send(way, message, options)))
    if (this.way) return resultOf(this.way)
    const { protocol } = this.options.settings
    if (protocol === OLDER) return resultOf(await this.greet(options.signal))

    const way: Way = { version: NEWER }
    let answer = await this.send(way, message, options)
    // it speaks this version after all, such as when one of its copies is not yet the new one
    if (answer.error?.code === VERSION_NOT_SUPPORTED && isObject(answer.error.data) && Array.isArray(answer.error.data.supported) && answer.error.data.supported.includes(NEWER)) answer = await this.send(way, message, options)
    if (isNewer(answer)) {
      this.way = way
      return this.resultOf(answer)
    }
    const failure = failureIn(answer, this.options.system)
    if (protocol === NEWER) throw failure ?? wrongVersion(this.options.system)
    if (failure && ['sign_in_needed', 'not_allowed', 'too_many_calls', 'redirected'].includes(failure.code)) throw failure
    let greeted: Way
    try {
      greeted = await this.greet(options.signal)
    } catch (error) {
      // the server has a bad moment, and what it says to a greeting explains nothing
      throw failure?.mayPass && error instanceof CallFailure ? failure : error
    }
    return resultOf(greeted)
  }

  /** `initialize`, with which the older versions begin. */
  private async greet(signal: AbortSignal): Promise<Way> {
    const { system } = this.options
    const options = { signal, maxBytes: MAX_ANSWER_BYTES }
    const answer = await this.send(null, { method: 'initialize', params: { protocolVersion: OLDER, capabilities: this.options.mayAsk ? { elicitation: {} } : {}, clientInfo: CLIENT } }, options)
    if (answer.error?.code === VERSION_NOT_SUPPORTED) throw wrongVersion(system)
    const result = this.resultOf(answer)
    const { protocolVersion: version } = result
    if (typeof version !== 'string' || !WITH_GREETING.includes(version)) throw wrongVersion(system)
    const session = answer.headers.get('mcp-session-id')
    const way: Way = { version, session: session === '' ? null : session }
    const { status, headers } = await this.send(way, { method: 'notifications/initialized' }, options, { isRequest: false })
    if (status >= 400) throw failureIn({ status, headers, result: null, error: null }, system)!
    this.said = aboutOf(result, result.serverInfo, version)
    return (this.way = way)
  }

  /**
   * An older server can also ask on a stream of its own, beside the call that it is about: its official library does so unless it is told
   * otherwise. Nothing there says which call that is, so it is clear only while one alone runs.
   */
  private async hear(way: Way, signal: AbortSignal): Promise<void> {
    const { fetch, settings, system, mayAsk = false } = this.options
    if (!mayAsk || !('session' in way) || way.session === null || this.ear) return
    const ear = new AbortController()
    this.ear = ear
    const headers = { ...wayHeaders(way), ...this.signIn }
    const onRequest = async (request: ServerRequest): Promise<void> => {
      const [only, ...others] = this.running
      if (only && others.length === 0) return only(request)
      await this.reply(headers, request.id, request.method === 'ping' ? { result: {} } : request.method === 'elicitation/create' ? { result: { action: 'cancel' } } : NO_ANSWER, ear.signal)
    }
    const opening = listen({ fetch, url: settings.url, headers, signal: ear.signal, maxBytes: MAX_LIST_BYTES, system, onRequest })
    // a server without such a stream is asked once. One whose stream ended is asked again with the next call
    void opening.then((stream) => stream?.ended.then(() => { if (this.ear === ear) this.ear = null })).catch(() => {})
    // some say nothing at all before they have something to say
    await Promise.race([opening.catch(() => null), setTimeout(HEARS_WITHIN_MS, undefined, { signal, ref: false })])
  }

  /** The answer to a question of an older server. When it is lost, the answer to the call says so. */
  private async reply(headers: Record<string, string>, id: string | number, reply: JsonObject, signal: AbortSignal): Promise<void> {
    const { fetch, settings } = this.options
    await fetch(settings.url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id, ...reply }), signal, redirect: 'manual' })
      .then((response) => response.body?.cancel())
      .catch(() => {})
  }

  private async send(way: Way | null, message: Message, { signal, maxBytes, headers = {}, name, rounds = [], last }: Sending, { isRequest = true } = {}): Promise<Answer> {
    const { fetch, settings, system, mayAsk = false } = this.options
    const common = { fetch, url: settings.url, signal, system }
    const own = { ...headers, ...wayHeaders(way), ...this.signIn }
    if (way?.version === NEWER) {
      own['mcp-method'] = message.method
      if (name !== undefined) own['mcp-name'] = headerValue(name)
      const answers = last ? { ...(Object.keys(last.requests).length > 0 && { inputResponses: last.responses }), ...(last.state !== null && { requestState: last.state }) } : {}
      const params = { ...message.params, ...answers, _meta: { 'io.modelcontextprotocol/protocolVersion': NEWER, 'io.modelcontextprotocol/clientInfo': CLIENT, 'io.modelcontextprotocol/clientCapabilities': this.capabilities } }
      return post({ ...common, headers: own, maxBytes, message: { id: ++this.lastId, ...message, params } })
    }
    /** What the server asked in the middle of its work, and nobody has answered yet. */
    const open: Record<string, JsonObject> = {}
    let wanted: CallFailure | null = null
    const onRequest = async ({ id, method, params }: ServerRequest): Promise<void> => {
      // without an answer the server would wait until the time is over
      const known = method === 'elicitation/create' && mayAsk ? answered(rounds, params) : null
      if (method === 'ping') return this.reply(own, id, { result: {} }, signal)
      if (known) return this.reply(own, id, { result: known }, signal)
      if (method === 'elicitation/create' && mayAsk && isForm(params)) {
        // a person needs hours, and no connection holds so long. So this call ends here, and the next one has the answer
        open[`question-${rounds.length + 1}-${Object.keys(open).length + 1}`] = { method, params }
        return this.reply(own, id, { result: { action: 'cancel' } }, signal)
      }
      wanted ??= method === 'sampling/createMessage' || method === 'roots/list' ? wantsModel(system) : asksBack(system)
      return this.reply(own, id, NO_ANSWER, signal)
    }
    const isCall = message.method === 'tools/call'
    if (isCall) this.running.add(onRequest)
    const answer = await post({ ...common, headers: own, maxBytes, resumes: true, message: isRequest ? { id: ++this.lastId, ...message } : message, onRequest }).finally(() => this.running.delete(onRequest))
    // the tool was in the middle of its work, so it may have done a part of it
    if (wanted !== null && (answer.error || answer.result?.isError === true)) throw new CallFailure('unusable', (wanted as CallFailure).code, (wanted as CallFailure).message)
    // whatever it says without the answer of the person is not what was asked for
    if (Object.keys(open).length > 0) throw new AsksBack(system, askedOf(open, null), 'unusable')
    return answer
  }

  private resultOf(answer: Answer): JsonObject {
    const { system, mayAsk = false } = this.options
    const failure = failureIn(answer, system)
    if (failure) throw failure
    const result = answer.result!
    const { resultType } = result
    if (resultType === 'input_required') {
      const requests = isObject(result.inputRequests) ? result.inputRequests : {}
      const state = typeof result.requestState === 'string' ? result.requestState : null
      const methods = Object.values(requests).map((request) => (isObject(request) && isForm(request.params) ? request.method : null))
      if (Object.values(requests).some((request) => isObject(request) && (request.method === 'sampling/createMessage' || request.method === 'roots/list'))) throw wantsModel(system)
      if (methods.some((method) => method !== 'elicitation/create') || (methods.length > 0 && !mayAsk) || (methods.length === 0 && state === null)) throw asksBack(system)
      throw new AsksBack(system, askedOf(requests as Record<string, JsonObject>, state), 'refused')
    }
    if (resultType !== undefined && resultType !== 'complete') throw new CallFailure('unusable', 'bad_answer', `${system} gave an answer of a kind that is not known here.`)
    return result
  }
}

interface Sending {
  signal: AbortSignal
  maxBytes: number
  headers?: Record<string, string>
  /** What the request is about: a tool, an address, a prompt. The newer version wants it in a header too. */
  name?: string
  rounds?: readonly AnsweredBack[]
  /** The round that this request answers. */
  last?: AnsweredBack
}

const WORDS: Record<string, string> = { tools: 'tools', resources: 'texts', resourceTemplates: 'texts', prompts: 'prompts' }

/** The other mode sends a person to an address that the server names. Nobody is sent there, and no server is told that anybody is. */
const isForm = (params: unknown): boolean => !isObject(params) || params.mode === undefined || params.mode === 'form'

const wordsOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

function aboutOf({ capabilities, instructions }: JsonObject, info: unknown, protocol: string): ServerAbout {
  const offers = isObject(capabilities) ? capabilities : {}
  const { name, title, version } = isObject(info) ? info : ({} as JsonObject)
  return { name: wordsOf(title) ?? wordsOf(name), version: wordsOf(version), protocol, offers: { tools: isObject(offers.tools), resources: isObject(offers.resources), prompts: isObject(offers.prompts) }, instructions: wordsOf(instructions) }
}

/** The answer of a person to the same question, when the server asked it in a call before this one. */
function answered(rounds: readonly AnsweredBack[], asked: JsonObject): JsonObject | null {
  const digest = digestOfAsked(asked)
  for (const { digests, responses } of rounds) for (const [key, response] of Object.entries(responses)) if (digests[key] === digest) return response
  return null
}
/** The words and the fields of a question. Its number and the like are other ones each time. */
const digestOfAsked = ({ message = null, requestedSchema = null }: JsonObject): string => inputDigest([message, requestedSchema])
const askedOf = (requests: Record<string, JsonObject>, state: string | null): AskedBack => ({ requests, state, digests: Object.fromEntries(Object.entries(requests).map(([key, { params }]) => [key, digestOfAsked(isObject(params) ? params : {})])) })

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
