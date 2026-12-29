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

const SETTLED = new Set(['input-required', 'completed', 'failed', 'canceled', 'rejected'])
const VERSION = { 'a2a-version': '1.0' }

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
    this.state = status.state.replace('TASK_STATE_', '').toLowerCase().replaceAll('_', '-')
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
  constructor(readonly area: Area, readonly name: string) {}

  /** @internal */
  path = (below: string): string => `/a2a/${encodeURIComponent(this.area.name)}/${encodeURIComponent(this.name)}${below}`

  /** @internal */
  ask = <T>(method: string, below: string, asked: Asked = {}): Promise<T> => this.area.line.ask<T>(method, this.path(below), { ...asked, headers: { ...VERSION, 'idempotency-key': crypto.randomUUID() } })

  /** Hands words or the fields of the input to the agent, and waits until it is done or asks something. */
  async send(said: string | Record<string, unknown>, { messageId = crypto.randomUUID(), files = {}, contextId, signal, limitMs }: SendOptions = {}, task?: Task): Promise<Task> {
    const time = new Time(signal, limitMs)
    const parts: Part[] = [typeof said === 'string' ? { text: said } : { data: said }]
    for (const [field, file] of Object.entries(files)) parts.push({ raw: base64(new Uint8Array(await file.arrayBuffer())), filename: file.name, metadata: { field } })
    const message = { messageId, role: 'ROLE_USER', parts, ...(task && { taskId: task.id }), ...(contextId !== undefined && { contextId }) }
    const sent = await this.ask<{ task: RawTask }>('POST', '/message:send', { signal, limitMs, body: { message, configuration: { returnImmediately: true } } })
    const now = new Task(this, sent.task)
    return SETTLED.has(now.state) ? now : await now.wait({ signal, limitMs: time.left() })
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
}

function base64(bytes: Uint8Array): string {
  let text = ''
  // more at once is too much for the arguments of one call
  for (let at = 0; at < bytes.length; at += 32_768) text += String.fromCharCode(...bytes.subarray(at, at + 32_768))
  return btoa(text)
}
