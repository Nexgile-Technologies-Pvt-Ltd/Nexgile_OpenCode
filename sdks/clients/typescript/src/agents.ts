/** Questions, approvals and conversations, over the open protocol A2A. In the name of a person, the `accessKey` is a token of the sign-in service. */
import type { Area } from './runtime.ts'
import { NexgileError, Refused } from './errors.ts'
import { type Asked, Time, type Waiting } from './line.ts'

interface Part {
  text?: string
  data?: Record<string, unknown>
  raw?: string
  url?: string
  filename?: string
  mediaType?: string
  metadata?: Record<string, unknown>
}
interface RawTask {
  id: string
  contextId: string
  status: { state: string; message?: { parts: Part[] } }
  artifacts?: Array<{ parts: Part[] }>
}
/** A file that a task has brought out: `agent.fetchFile(file)`. */
export interface TaskFile {
  name: string
  type: string | null
  url: string
}
export interface SendOptions extends Waiting {
  /** The same name is the same request. */
  messageId?: string
  /** For the fields of the input that take a file, by their names. */
  files?: Record<string, File>
  /** Goes on with a conversation. */
  contextId?: string
}
export interface BeginOptions extends SendOptions {
  /** The Runtime calls this address at each change. It begins with https and lies at a host that an administrator has allowed. `checkWebhook` knows such a call. */
  webhook?: string
}

export interface AgentOptions {
  /** Which connection of the area to work with, where an administrator has set up several under one name: `{ supplier: 'south' }`. It holds for everything that is begun with this agent (docs/agents/connection-choices.md). */
  connections?: Record<string, string>
}

const SETTLED = new Set(['input-required', 'completed', 'failed', 'canceled', 'rejected'])
const VERSION = { 'a2a-version': '1.0' }
const stateIn = ({ state }: RawTask['status']): string => state.replace('TASK_STATE_', '').toLowerCase().replaceAll('_', '-')

/** Something that an agent was asked, as it was when it was read last. `answer`, `approve`, `refuse` and `wait` give it as it is then. */
export class Task {
  readonly #agent: Agent
  readonly #state: string
  readonly id: string
  readonly contextId: string
  /** `submitted`, `working`, `input-required`, `completed`, `failed` or `canceled`. */
  readonly state: string
  /** What it answers, asks, or says about its end. */
  readonly text: string
  readonly data: Record<string, unknown>
  /** What the person is asked: `title`, and the fields as `form`. */
  readonly question: Record<string, unknown> | null
  /** What waits for a yes: `title`, `action`, `amount`, `input`. */
  readonly approval: Record<string, unknown> | null
  readonly files: TaskFile[]

  constructor(agent: Agent, { id, contextId, status, artifacts = [] }: RawTask) {
    this.#agent = agent
    this.#state = status.state
    this.id = id
    this.contextId = contextId
    this.state = stateIn(status)
    const made = artifacts.flatMap(({ parts }) => parts)
    const said = made.length > 0 ? made : (status.message?.parts ?? [])
    this.text = said.flatMap(({ text }) => (text === undefined ? [] : [text])).join('\n\n')
    this.data = Object.assign({}, ...said.map(({ data }) => data ?? {})) as Record<string, unknown>
    const asks = this.state === 'input-required'
    this.question = asks && 'question' in this.data ? this.data : null
    this.approval = asks && 'approval' in this.data ? this.data : null
    this.files = said.flatMap(({ url, filename, mediaType }) => (url === undefined ? [] : [{ name: filename ?? 'file', type: mediaType ?? null, url }]))
  }

  /** Answers the question with its fields. */
  answer = (data: Record<string, unknown>, options: SendOptions = {}): Promise<Task> => this.#agent.send(data, options, this)

  approve = (options: SendOptions = {}): Promise<Task> => this.#decide({ answer: 'yes' }, options)

  refuse = (reason: string, options: SendOptions = {}): Promise<Task> => this.#decide({ answer: 'no', reason }, options)

  async #decide(said: Record<string, string>, options: SendOptions): Promise<Task> {
    if (this.approval === null) throw new TypeError('Nothing waits for a yes here.')
    return await this.#agent.send({ approval: this.approval.approval, ...said }, options, this)
  }

  cancel = async (waiting: Waiting = {}): Promise<Task> => new Task(this.#agent, await this.#agent.ask('POST', `/tasks/${encodeURIComponent(this.id)}:cancel`, { ...waiting, body: {} }))

  /** The task when it is over, or asks the person something. */
  async wait({ signal, limitMs }: Waiting = {}): Promise<Task> {
    const time = new Time(signal, limitMs)
    const path = `/tasks/${encodeURIComponent(this.id)}`
    for (;;) {
      const now = new Task(this.#agent, await this.#agent.ask('GET', path, { signal, limitMs: time.left() }))
      if (SETTLED.has(now.state)) return now
      try {
        const line = await this.#agent.area.line.open('POST', this.#agent.path(`${path}:subscribe`), { body: {}, headers: { ...VERSION, accept: 'text/event-stream', 'idempotency-key': this.id } }, time, async (answer) => answer)
        try {
          // it begins with the task as it is now, and that can be another one than what we know
          for await (const { data } of line.events()) if ((JSON.parse(data) as { task?: RawTask }).task?.status.state !== now.#state) break
        } finally {
          line.close()
        }
      } catch (error) {
        // it was over before the line was there, or the line broke
        if (error instanceof NexgileError && !(error instanceof Refused && [400, 409].includes(error.status))) throw error
      }
      await time.sleep(200)
    }
  }
}

/** What stands under "They ask ours" in the Console. It wants the key of a platform that asks our agents, or a token of the sign-in service. */
export class Agent {
  readonly #chosen: Record<string, string>

  constructor(readonly area: Area, readonly name: string, { connections = {} }: AgentOptions = {}) {
    const chosen = Object.entries(connections).map((one) => one.join('=')).join(', ')
    this.#chosen = chosen === '' ? {} : { 'nexgile-connections': chosen }
  }

  /** @internal */
  path = (below: string): string => `/a2a/${encodeURIComponent(this.area.name)}/${encodeURIComponent(this.name)}${below}`

  /** @internal */
  ask = <T>(method: string, below: string, asked: Asked = {}): Promise<T> => this.area.line.ask<T>(method, this.path(below), { ...asked, headers: { ...asked.headers, ...VERSION, 'idempotency-key': crypto.randomUUID() } })

  /** Hands words or the fields of the input to the agent, and waits until it is done or asks something. */
  async send(said: string | Record<string, unknown>, { signal, limitMs, ...more }: SendOptions = {}, task?: Task): Promise<Task> {
    const time = new Time(signal, limitMs)
    const now = await this.begin(said, { ...more, signal, limitMs }, task)
    return SETTLED.has(now.state) ? now : await now.wait({ signal, limitMs: time.left() })
  }

  /** The same without waiting: the task as it is at once. */
  async begin(said: string | Record<string, unknown>, { messageId = crypto.randomUUID(), files = {}, contextId, webhook, signal, limitMs }: BeginOptions = {}, task?: Task): Promise<Task> {
    const parts: Part[] = [typeof said === 'string' ? { text: said } : { data: said }]
    for (const [field, file] of Object.entries(files)) parts.push({ raw: base64(new Uint8Array(await file.arrayBuffer())), filename: file.name, metadata: { field } })
    const message = { messageId, role: 'ROLE_USER', parts, ...(task && { taskId: task.id }), ...(contextId !== undefined && { contextId }) }
    const configuration = { returnImmediately: true, ...(webhook !== undefined && { taskPushNotificationConfig: { url: webhook } }) }
    return new Task(this, (await this.ask<{ task: RawTask }>('POST', '/message:send', { signal, limitMs, body: { message, configuration }, headers: this.#chosen })).task)
  }

  /** A task that was begun before. */
  task = async (id: string, waiting: Waiting = {}): Promise<Task> => new Task(this, await this.ask('GET', `/tasks/${encodeURIComponent(id)}`, waiting))

  /** A conversation. The agent knows what was said in it. */
  talk = (contextId?: string): Talk => new Talk(this, contextId)

  /** The bytes of one of the `files` of a task. */
  async fetchFile({ url }: Pick<TaskFile, 'url'>, waiting: Waiting = {}): Promise<Uint8Array> {
    const { hostname, pathname, search } = new URL(url)
    const below = pathname.indexOf(`/a2a/${encodeURIComponent(this.area.name)}/`)
    if (hostname !== new URL(this.area.line.address).hostname || below < 0) throw new TypeError('This file does not lie at the Runtime that is asked here, so nobody shows it the key.')
    return await this.area.bytes(`${pathname.slice(below)}${search}`, null, waiting)
  }
}

/** A conversation with an agent, in the name of a person. */
export class Talk {
  constructor(private readonly agent: Agent, public contextId?: string) {}

  /** What the agent answers: `(await talk.say('Where is my parcel?')).text`. */
  async say(text: string, waiting: Waiting = {}): Promise<Task> {
    const answered = await this.agent.send(text, { ...waiting, contextId: this.contextId })
    this.contextId = answered.contextId
    return answered
  }

  /** The answer while the agent writes it: `for await (const piece of talk.stream('Where is my parcel?')) process.stdout.write(piece)`. It is sent when the first piece is asked for. */
  stream = (text: string, options: Omit<SendOptions, 'contextId'> = {}): Pieces => new Pieces(this.agent, this, text, { messageId: crypto.randomUUID(), ...options })
}

/** What comes over an open line, as far as an answer needs it. */
interface Said {
  task?: Pick<RawTask, 'status'>
  statusUpdate?: Pick<RawTask, 'status'>
  artifactUpdate?: { artifact: { artifactId: string; parts: Part[] }; append?: boolean; lastChunk?: boolean }
}

/** An answer in pieces of text. After the last one, `task` has it as it counts, and says whether the agent asks for something. */
export class Pieces implements AsyncIterable<string> {
  readonly #agent: Agent
  readonly #talk: Talk
  readonly #sent: string
  readonly #options: SendOptions
  /** All of it that is there so far. */
  text = ''
  task: Task | null = null

  /** @internal */
  constructor(agent: Agent, talk: Talk, sent: string, options: SendOptions) {
    this.#agent = agent
    this.#talk = talk
    this.#sent = sent
    this.#options = options
  }

  async* [Symbol.asyncIterator](): AsyncIterator<string> {
    const { signal, limitMs } = this.#options
    const time = new Time(signal, limitMs)
    let now = await this.#agent.begin(this.#sent, { ...this.#options, contextId: this.#talk.contextId })
    this.#talk.contextId = now.contextId
    this.text = ''
    const path = `/tasks/${encodeURIComponent(now.id)}`
    while (!SETTLED.has(now.state)) {
      try {
        const line = await this.#agent.area.line.open('POST', this.#agent.path(`${path}:subscribe`), { body: {}, headers: { ...VERSION, accept: 'text/event-stream', 'idempotency-key': now.id } }, time, async (answer) => answer)
        try {
          for await (const { data } of line.events()) {
            const { task, statusUpdate, artifactUpdate: made } = JSON.parse(data) as Said
            if (made && made.artifact.artifactId === 'answer' && !made.lastChunk) yield* this.#next(made.artifact.parts.map(({ text = '' }) => text).join(''), made.append === true)
            const status = (statusUpdate ?? task)?.status
            if (status && SETTLED.has(stateIn(status))) break
          }
        } finally {
          line.close()
        }
      } catch (error) {
        // it was over before the line was there, or the line broke
        if (error instanceof NexgileError && !(error instanceof Refused && [400, 409].includes(error.status))) throw error
      }
      now = await this.#agent.task(now.id, { signal, limitMs: time.left() })
      if (!SETTLED.has(now.state)) await time.sleep(200)
    }
    this.task = now
    // what came between the last piece and the end, or all of it when it was written faster than anybody could listen
    if (now.state === 'completed' && now.text.startsWith(this.text)) yield* this.#next(now.text, false)
  }

  /** What is new in it. A line that opens anew begins with all of it, and what an agent has written anew stands on a new line. */
  * #next(piece: string, goesOn: boolean): Iterable<string> {
    const before = this.text
    this.text = goesOn ? before + piece : piece
    const more = this.text.startsWith(before) ? this.text.slice(before.length) : `\n${this.text}`
    if (more !== '') yield more
  }
}

function base64(bytes: Uint8Array): string {
  let text = ''
  // more at once is too much for the arguments of one call
  for (let at = 0; at < bytes.length; at += 32_768) text += String.fromCharCode(...bytes.subarray(at, at + 32_768))
  return btoa(text)
}
