/**
 * An editor that speaks the Agent Client Protocol strictly. Every message, in both directions, is checked against the published schema; fields
 * that the schema does not know are refused too, and so is what the protocol says in words: nothing about a session before the editor knows
 * it, no step that was not announced, no question that the editor did not say it can show. What was wrong is in `wrongs`, and a test that
 * forgets to look fails all the same (`afterEach` of `strictEditors`).
 */
import { expect } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import Ajv, { type ValidateFunction } from 'ajv/dist/2020'
import schema from './schema.json'

type Json = Record<string, unknown>
type Side = 'agent' | 'client'

const defs = structuredClone((schema as unknown as { $defs: Record<string, Json> }).$defs)
// An unknown field is no mistake for the schema, and would be one of ours. These are whole where they are used.
for (const name of ['SessionUpdate', 'ContentBlock', 'ToolCallContent', 'ToolCallLocation', 'PermissionOption', 'PlanEntry', 'SessionConfigOption', 'SessionConfigSelectOption', 'SessionConfigSelectGroup', 'SessionMode', 'SessionModeState', 'AvailableCommand', 'SessionInfo', 'AuthMethod', 'AgentCapabilities', 'SessionCapabilities', 'PromptCapabilities', 'McpCapabilities', 'Implementation', 'EnvVariable']) {
  if (!defs[name]) throw new Error(`The schema has no ${name} any more.`)
  defs[name].unevaluatedProperties = false
}
const METHODS = new Map<string, { request?: string; response?: string; notification?: string }>()
for (const [name, def] of Object.entries(defs)) {
  if (typeof def['x-method'] !== 'string') continue
  const key = `${String(def['x-side'])}:${def['x-method']}`
  const kind = name.endsWith('Request') ? 'request' : name.endsWith('Response') ? 'response' : 'notification'
  METHODS.set(key, { ...METHODS.get(key), [kind]: name })
  def.unevaluatedProperties = false
}
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false })
ajv.addSchema({ $id: 'acp', $defs: defs })
const validators = new Map<string, ValidateFunction>()

function problemsOf(def: string, value: unknown): string[] {
  const validate = validators.get(def) ?? ajv.compile({ $ref: `acp#/$defs/${def}` })
  validators.set(def, validate)
  if (validate(value)) return []
  return (validate.errors ?? []).slice(0, 4).map((error) => `${def}${error.instancePath} ${error.message} ${JSON.stringify(error.params)}`)
}

export interface Step { id: string; title: string; kind: string; status: string; content: Json[]; locations: Json[]; rawInput?: unknown }

/** A session as the editor shows it. */
export class Shown {
  /** In the order in which it came: who spoke, and what */
  said: Array<{ kind: string; id: string; text: string }> = []
  steps = new Map<string, Step>()
  plan: Array<{ content: string; status: string }> = []
  mode = ''
  options: Json[] = []
  commands: Array<{ name: string; description: string }> = []
  title = ''
  usage: Json | null = null
  notices: string[] = []
  updates: Json[] = []

  text(kind: 'agent' | 'thought' | 'user' = 'agent'): string { return this.said.filter((one) => one.kind === kind).map((one) => one.text.trim()).join('\n') }
  /** As a person reads it, without the signs of Markdown that keep the others plain */
  read(): string { return this.text().replace(/\\([^\w\s])/g, '$1') }
  step(title: RegExp): Step | undefined { return [...this.steps.values()].findLast((one) => title.test(one.title)) }
  valueOf(id: string): unknown { return this.options.find((one) => one.id === id)?.currentValue }
}

/** A terminal of the editor, with a real program in it. */
export interface Terminal { id: string; child: ChildProcess; text: string; exit: Promise<Json>; isReleased: boolean }

export interface Question { sessionId: string; title: string; kind: string; content: Json[]; options: Array<{ optionId: string; name: string; kind: string }>; step: Step | undefined }
export interface Form { sessionId: string; message: string; mode: string; url?: string; fields: Record<string, Json> }

/** The words of a button, or the name of one that was never offered; null: nobody presses anything */
export type Pressed = string | { optionId: string } | null

export interface EditorOptions {
  /** Texts of the editor that are not saved, by their paths; `null` capability: the editor does not offer files */
  files?: Map<string, string> | null
  isReadOnly?: boolean
  /** The servers that the person entered, as the protocol writes them */
  mcpServers?: Json[]
  /** What the editor saves goes to the disk, as it does in a real one */
  isOnDisk?: boolean
  /** It writes the file and leaves its window as it was, as an extension that knows only the disk does */
  keepsWindow?: boolean
  hasForms?: boolean
  hasPages?: boolean
  hasNotices?: boolean
  hasTerminalLogin?: boolean
  hasTerminals?: boolean
  /** Other capabilities */
  capabilities?: Json
  /** What the person presses: a part of the name of an option. Never: the question stays open */
  onQuestion?(question: Question): Pressed | Promise<Pressed>
  onForm?(form: Form): Json | Promise<Json>
  /** Anything else that the agent asks for */
  onRequest?(method: string, params: Json): unknown
}

export class MadeUpEditor {
  readonly wrongs: string[] = []
  readonly shown = new Map<string, Shown>()
  readonly questions: Question[] = []
  /** Files that somebody else had written when the editor was asked about them (`isOnDisk`). Emacs asks the person then whether to read them again. */
  readonly surprises: string[] = []
  private readonly sawOnDisk = new Map<string, string>()
  readonly forms: Form[] = []
  /** What the agent asked for: method and parameters */
  readonly asked: Array<{ method: string; params: Json }> = []
  readonly takenBack: unknown[] = []
  readonly terminals: Terminal[] = []
  /** What the disk would hold after the editor saved */
  readonly saved: Array<{ path: string; text: string }> = []
  received = 0
  private nextId = 1
  private readonly waiting = new Map<unknown, { method: string; sessionId?: string; resolve(value: Json): void; reject(error: unknown): void }>()
  private readonly openQuestions = new Map<unknown, { sessionId: string; stop(): void }>()
  private known = new Set<string>()
  private capabilities: Json = {}
  /** Set by whoever joins it to an agent */
  send: (line: string) => void = () => { throw new Error('The editor is joined to nothing.') }

  constructor(readonly options: EditorOptions = {}) { strictEditors.add(this) }

  private wrong(text: string): void { this.wrongs.push(text) }

  private check(side: Side, method: string, kind: 'request' | 'response' | 'notification', value: unknown): void {
    if (method === '$/cancel_request') return void problemsOf('CancelRequestNotification', value).forEach((one) => this.wrong(one))
    const def = METHODS.get(`${side}:${method}`)?.[kind]
    if (!def) return this.wrong(`The schema knows no ${kind} "${method}" for the ${side}.`)
    for (const problem of problemsOf(def, value)) this.wrong(problem)
  }

  // ---- what the editor asks ----

  async request<T = Json>(method: string, params: Json, { isChecked = true }: { isChecked?: boolean } = {}): Promise<T> {
    if (isChecked) this.check('agent', method, 'request', params)
    const id = this.nextId++
    const answer = new Promise<Json>((resolve, reject) => { this.waiting.set(id, { method, ...(typeof params.sessionId === 'string' ? { sessionId: params.sessionId } : {}), resolve, reject }) })
    if (method === 'session/load') this.known.add(params.sessionId as string)
    this.write({ jsonrpc: '2.0', id, method, params })
    return await answer as T
  }

  /** As `request`, with a way to take it back. */
  asking(method: string, params: Json): { answer: Promise<Json>; takeBack(): void } {
    const id = this.nextId
    const answer = this.request(method, params)
    answer.catch(() => {})
    return { answer, takeBack: () => this.notify('$/cancel_request', { requestId: id }) }
  }

  notify(method: string, params: Json): void {
    this.check('agent', method, 'notification', params)
    this.write({ jsonrpc: '2.0', method, params })
  }

  private write(message: Json): void { this.send(JSON.stringify(message)) }

  async start(): Promise<Json> {
    const { files, isReadOnly, hasForms, hasPages, hasNotices, hasTerminalLogin, hasTerminals, capabilities } = this.options
    this.capabilities = {
      ...(files ? { fs: { readTextFile: true, writeTextFile: !isReadOnly } } : {}),
      ...(hasForms || hasPages ? { elicitation: { ...(hasForms ? { form: {} } : {}), ...(hasPages ? { url: {} } : {}) } } : {}),
      ...(hasNotices ? { session: { notices: {} } } : {}),
      ...(hasTerminals ? { terminal: true } : {}),
      ...(hasTerminalLogin ? { auth: { terminal: true } } : {}),
      ...capabilities,
    }
    return this.request('initialize', { protocolVersion: 1, clientCapabilities: this.capabilities, clientInfo: { name: 'made-up-editor', version: '1.0.0' } })
  }

  async begin(cwd: string, more: Json = {}): Promise<{ id: string; shown: Shown }> {
    const answer = await this.request('session/new', { cwd, mcpServers: this.options.mcpServers ?? [], ...more })
    const id = answer.sessionId as string
    return { id, shown: this.opened(id, answer) }
  }

  async load(sessionId: string, cwd: string, method: 'session/load' | 'session/resume' = 'session/load'): Promise<Shown> {
    this.shown.delete(sessionId)
    const answer = await this.request(method, { sessionId, cwd, mcpServers: this.options.mcpServers ?? [] })
    return this.opened(sessionId, answer)
  }

  private opened(id: string, { modes, configOptions }: Json): Shown {
    this.known.add(id)
    const shown = this.of(id)
    shown.mode = (modes as { currentModeId: string } | undefined)?.currentModeId ?? ''
    shown.options = (configOptions as Json[] | undefined) ?? []
    return shown
  }

  async prompt(sessionId: string, prompt: string | Json[]): Promise<string> {
    const answer = await this.request('session/prompt', { sessionId, prompt: typeof prompt === 'string' ? [{ type: 'text', text: prompt }] : prompt })
    return answer.stopReason as string
  }

  /** As the protocol says: what was asked of the person is answered with "cancelled" then. */
  cancel(sessionId: string): void {
    this.notify('session/cancel', { sessionId })
    for (const question of [...this.openQuestions.values()]) if (question.sessionId === sessionId) question.stop()
  }

  // ---- what comes from the agent ----

  of(id: string): Shown {
    const shown = this.shown.get(id) ?? new Shown()
    this.shown.set(id, shown)
    return shown
  }

  receive(line: string): void {
    this.received++
    if (line.includes('\n')) this.wrong('A message holds a line break.')
    let message: Json
    try { message = JSON.parse(line) as Json } catch { return this.wrong(`No JSON: ${line.slice(0, 200)}`) }
    if (message.jsonrpc !== '2.0') this.wrong(`No JSON-RPC 2.0: ${line.slice(0, 200)}`)
    const { id, method, params } = message as { id?: unknown; method?: string; params?: Json }
    if (method === undefined) return this.settle(message)
    if (id === undefined) return this.hear(method, params ?? {})
    void this.answer(id, method, params ?? {})
  }

  private settle({ id, result, error, ...more }: Json): void {
    if (Object.keys(more).some((key) => key !== 'jsonrpc') || (result === undefined) === (error === undefined)) this.wrong(`An answer is a result or an error: ${JSON.stringify({ id, result, error, ...more }).slice(0, 200)}`)
    if (error !== undefined) for (const problem of problemsOf('Error', error)) this.wrong(problem)
    if (id === null) return
    const waiting = this.waiting.get(id)
    if (!waiting) return this.wrong(`An answer to nothing: ${String(id)}`)
    this.waiting.delete(id)
    if (error !== undefined) return waiting.reject(Object.assign(new Error(String((error as Json).message)), { code: (error as Json).code, data: (error as Json).data }))
    this.check('agent', waiting.method, 'response', result)
    if (waiting.method === 'session/new') this.known.add((result as Json).sessionId as string)
    waiting.resolve(result as Json)
  }

  private hear(method: string, params: Json): void {
    if (method === '$/cancel_request') {
      this.check('agent', method, 'notification', params)
      this.takenBack.push(params.requestId)
      const open = this.openQuestions.get(params.requestId)
      if (open) open.stop()
      return
    }
    this.check('client', method, 'notification', params)
    if (method !== 'session/update') return
    const { sessionId, update } = params as { sessionId: string; update: Json }
    if (!this.known.has(sessionId)) this.wrong(`An update of a session that the editor does not know yet: ${String(update.sessionUpdate)}`)
    this.take(this.of(sessionId), update)
  }

  private take(shown: Shown, update: Json): void {
    shown.updates.push(update)
    const kind = String(update.sessionUpdate)
    switch (kind) {
      case 'user_message_chunk': case 'agent_message_chunk': case 'agent_thought_chunk': {
        const who = kind === 'user_message_chunk' ? 'user' : kind === 'agent_message_chunk' ? 'agent' : 'thought'
        const text = String((update.content as Json).text ?? '')
        const same = shown.said.find((one) => one.kind === who && one.id === update.messageId)
        if (same) same.text += text
        else shown.said.push({ kind: who, id: String(update.messageId), text })
        break
      }
      case 'tool_call': {
        const id = String(update.toolCallId)
        this.lookAtTerminals(update)
        if (shown.steps.has(id)) this.wrong(`The step ${id} begins twice.`)
        shown.steps.set(id, { id, title: String(update.title), kind: String(update.kind ?? 'other'), status: String(update.status ?? 'pending'), content: (update.content as Json[]) ?? [], locations: (update.locations as Json[]) ?? [], rawInput: update.rawInput })
        break
      }
      case 'tool_call_update': {
        const step = shown.steps.get(String(update.toolCallId))
        if (!step) { this.wrong(`The step ${String(update.toolCallId)} was never announced.`); break }
        this.lookAtTerminals(update)
        for (const key of ['title', 'kind', 'status', 'content', 'locations', 'rawInput'] as const) if (update[key] !== undefined && update[key] !== null) Object.assign(step, { [key]: update[key] })
        break
      }
      case 'plan': shown.plan = update.entries as Shown['plan']; break
      case 'available_commands_update': shown.commands = update.availableCommands as Shown['commands']; break
      case 'current_mode_update': shown.mode = String(update.currentModeId); break
      case 'config_option_update': shown.options = update.configOptions as Json[]; break
      case 'session_info_update': shown.title = String(update.title); break
      case 'usage_update': shown.usage = update; break
      case 'notice':
        if (!(this.capabilities.session as Json | undefined)?.notices) this.wrong('A notice, which the editor did not say that it shows.')
        shown.notices.push(String(update.title)); break
      default: this.wrong(`An update that the editor did not say that it knows: ${kind}`)
    }
  }

  private lookAtDisk(path: string): void {
    if (!this.options.isOnDisk || !existsSync(path)) return
    const now = readFileSync(path, 'utf8')
    if ((this.sawOnDisk.get(path) ?? now) !== now) this.surprises.push(path)
    this.sawOnDisk.set(path, now)
  }

  private lookAtTerminals({ content }: Json): void {
    for (const one of (content as Json[] | null | undefined) ?? []) {
      if (one.type !== 'terminal') continue
      const terminal = this.terminals.find(({ id }) => id === one.terminalId)
      if (!terminal) this.wrong(`A step shows a terminal that there is not: ${String(one.terminalId)}`)
      // Zed leaves out the whole message then, also where the step has the terminal already
      else if (terminal.isReleased) this.wrong(`A step names a terminal after it was released: ${terminal.id}`)
    }
  }

  /** As some editors do it: the parts of the command line are put together for a shell, without quotes. */
  private openTerminal({ command, args = [], cwd }: { command: string; args?: string[]; cwd?: string }): Json {
    if (cwd !== undefined && !isAbsolute(cwd)) this.wrong(`A terminal in a folder that is not absolute: ${cwd}`)
    const line = [command, ...args].join(' ')
    if (!/^[\w./ -]+$/.test(line)) this.wrong(`A shell would read more in this than one program: ${line}`)
    const child = spawn('/bin/bash', ['-c', `exec ${line}`], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    const terminal: Terminal = { id: `terminal-${this.terminals.length + 1}`, child, text: '', isReleased: false, exit: Promise.resolve({}) }
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data: Buffer) => { terminal.text += data.toString() })
    terminal.exit = new Promise((done) => { child.on('close', (exitCode, signal) => done({ exitCode, signal })) })
    this.terminals.push(terminal)
    return { terminalId: terminal.id }
  }

  private async answer(id: unknown, method: string, params: Json): Promise<void> {
    this.check('client', method, 'request', params)
    this.asked.push({ method, params })
    let result: unknown
    try {
      result = await this.do(id, method, params)
    } catch (error) {
      this.write({ jsonrpc: '2.0', id, error: { code: (error as { code?: number }).code ?? -32603, message: error instanceof Error ? error.message : String(error) } })
      return
    }
    this.check('client', method, 'response', result)
    this.write({ jsonrpc: '2.0', id, result })
  }

  private async do(id: unknown, method: string, params: Json): Promise<unknown> {
    const sessionId = String(params.sessionId)
    if (!this.known.has(sessionId)) this.wrong(`${method} for a session that the editor does not know: ${sessionId}`)
    const { files } = this.options
    const cancelled = <T>(answer: T, ask: () => unknown): Promise<unknown> => {
      const { promise, resolve } = Promise.withResolvers<unknown>()
      this.openQuestions.set(id, { sessionId, stop: () => resolve(answer) })
      void Promise.resolve(ask()).then((given) => { if (given !== undefined) resolve(given) })
      return promise.finally(() => this.openQuestions.delete(id))
    }
    switch (method) {
      case 'session/request_permission': {
        const { toolCall, options } = params as unknown as { toolCall: Json; options: Question['options'] }
        if (new Set(options.map((one) => one.optionId)).size !== options.length) this.wrong('Two options of one name.')
        const shown = this.of(sessionId)
        const step = shown.steps.get(String(toolCall.toolCallId))
        if (!step) this.wrong(`A question about a step that was never announced: ${String(toolCall.toolCallId)}`)
        const question: Question = { sessionId, title: String(toolCall.title ?? step?.title ?? ''), kind: String(toolCall.kind ?? step?.kind ?? ''), content: (toolCall.content as Json[] | undefined) ?? step?.content ?? [], options, step }
        this.questions.push(question)
        return cancelled({ outcome: { outcome: 'cancelled' } }, async () => {
          const pressed = await (this.options.onQuestion?.(question) ?? null)
          if (pressed === null) return undefined
          if (typeof pressed !== 'string') return { outcome: { outcome: 'selected', ...pressed } }
          const words = pressed.toLowerCase()
          const option = options.find((one) => one.name.toLowerCase() === words || one.kind === pressed) ?? options.find((one) => one.name.toLowerCase().startsWith(words)) ?? options.find((one) => one.name.toLowerCase().includes(words))
          if (!option) { this.wrong(`There is no "${pressed}" among: ${options.map((one) => one.name).join(', ')}`); return { outcome: { outcome: 'cancelled' } } }
          return { outcome: { outcome: 'selected', optionId: option.optionId } }
        })
      }
      case 'elicitation/create': {
        const mode = String(params.mode)
        if (!(this.capabilities.elicitation as Json | undefined)?.[mode]) this.wrong(`A question of the kind "${mode}", which the editor did not say that it can show.`)
        const form: Form = { sessionId, message: String(params.message), mode, ...(params.url ? { url: String(params.url) } : {}), fields: ((params.requestedSchema as Json | undefined)?.properties as Record<string, Json>) ?? {} }
        this.forms.push(form)
        return cancelled({ action: 'cancel' }, () => this.options.onForm?.(form) ?? undefined)
      }
      case 'fs/read_text_file': {
        if (!files) this.wrong('The editor did not say that it reads files.')
        this.lookAtDisk(String(params.path))
        const text = files?.get(String(params.path))
        if (text === undefined) throw Object.assign(new Error('There is no such file here.'), { code: -32002 })
        return { content: text }
      }
      case 'fs/write_text_file': {
        if (!files || this.options.isReadOnly) this.wrong('The editor did not say that it changes files.')
        if (!this.options.keepsWindow) files?.set(String(params.path), String(params.content))
        this.saved.push({ path: String(params.path), text: String(params.content) })
        if (this.options.isOnDisk) {
          this.lookAtDisk(String(params.path))
          writeFileSync(String(params.path), String(params.content))
          this.sawOnDisk.set(String(params.path), String(params.content))
        }
        await this.options.onRequest?.(method, params)
        return {}
      }
      case 'terminal/create': case 'terminal/output': case 'terminal/wait_for_exit': case 'terminal/kill': case 'terminal/release': {
        if (!this.capabilities.terminal) this.wrong(`${method}, and the editor did not say that it has terminals.`)
        const given = await this.options.onRequest?.(method, params)
        if (given !== undefined) return given
        if (method === 'terminal/create') return this.openTerminal(params as never)
        const terminal = this.terminals.find((one) => one.id === params.terminalId)
        if (!terminal || terminal.isReleased) { this.wrong(`${method} for a terminal that there is not: ${String(params.terminalId)}`); throw new Error('There is no such terminal.') }
        if (method === 'terminal/wait_for_exit') return terminal.exit
        if (method === 'terminal/output') return { output: terminal.text, truncated: false }
        terminal.isReleased = method === 'terminal/release'
        terminal.child.kill('SIGKILL')
        return {}
      }
      default: {
        const given = await this.options.onRequest?.(method, params)
        if (given === undefined) throw Object.assign(new Error(`The editor knows no "${method}".`), { code: -32601 })
        return given
      }
    }
  }
}

/** Every editor of a test. `expectStrict` after each one: a message that the schema refuses is a failure of ours, also where nobody looks. */
export const strictEditors = new Set<MadeUpEditor>()

export function expectStrict(): void {
  const wrongs = [...strictEditors].flatMap((editor) => editor.wrongs)
  strictEditors.clear()
  expect(wrongs).toEqual([])
}
