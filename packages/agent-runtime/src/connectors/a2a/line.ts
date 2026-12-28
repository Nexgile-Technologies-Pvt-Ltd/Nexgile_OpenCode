/** The requests to one address of another agent, and what they mean when they go wrong. */
import { Turns } from '../../clock/index.ts'
import type { TalkAddress } from '../../store/index.ts'
import { CallFailure } from '../failure.ts'
import { failureOf, type HttpRequest, type OpenSystem, saidBy } from '../http/index.ts'
import { bytesOf, readLargeJson, textOf } from '../json.ts'
import { eventsOf, isObject } from '../mcp/wire.ts'
import type { FileFetch, Said } from './answer.ts'
import { MAY_SAY_WHY } from './cards.ts'
import { type Answer, answerIn, type CallBack, eventIn, type Message, type Sent, Talk, type Task, taskIn, withEvent } from './protocol.ts'
import type { A2aSettings } from './settings.ts'

const MOST_BYTES = 10_000_000
export const CANCEL_WITHIN_MS = 5_000
export const TASK_GONE = 'task_gone'
export const NOT_SUPPORTED = 'agent_cannot'

/** The address was kept with the talk. Settings that have changed since then hold for it too: they may name another host now. */
export function checkedAddress(address: TalkAddress, { settings, name }: OpenSystem<A2aSettings>): TalkAddress {
  if (new URL(address.url).origin !== new URL(settings.agent_at ?? settings.url).origin) throw new CallFailure('refused', 'other_address', `The task was given to another host than the one that the settings of ${name} name now.`)
  return address
}

export class Line {
  private readonly talk: Talk

  constructor(
    private readonly system: OpenSystem<A2aSettings>,
    readonly address: TalkAddress,
  ) {
    this.talk = new Talk(address)
  }

  async task(id: string): Promise<Task> {
    const answer = await this.ask(this.talk.get(id), { isRead: true })
    if (!answer.ok) throw this.failure(answer, 'read')
    const task = taskIn(answer.value)
    if (!task) throw this.unreadable()
    return task
  }

  /** The task that came of this text, when the agent has a list of its tasks. Undefined: it has none, so nothing is known. */
  async taskOfMessage(messageId: string): Promise<Task | null | undefined> {
    const request = this.talk.list()
    if (request === null) return undefined
    const answer = await this.ask(request, { isRead: true })
    if (!answer.ok || !isObject(answer.value) || !Array.isArray(answer.value.tasks)) return undefined
    const found = answer.value.tasks.map(taskIn).find((task) => task?.history.some(({ id }) => id === messageId))
    // a list says how each task stands, without what came of it
    return found ? this.task(found.id) : null
  }

  async cancel(id: string): Promise<void> {
    await this.ask(this.talk.cancel(id), { isRead: true, signal: AbortSignal.timeout(CANCEL_WITHIN_MS) })
  }

  /** One text, and the first word that comes back. */
  async tell(message: Sent, callBack: CallBack | null): Promise<Said> {
    const answer = await this.ask(this.talk.send(message, { inStream: false, callBack }), { isRead: false })
    if (!answer.ok) throw this.failure(answer, 'send')
    const event = eventIn(answer.value)
    if (event?.kind === 'message' || event?.kind === 'task') return event
    // some agents of the older version give the task without its kind
    const task = taskIn(answer.value)
    if (task) return { task }
    throw this.unreadable()
  }

  /**
   * One text on a line that stays open. `onTask`: as soon as the number of the task is known. `enough`: nobody listens any more. What came until
   * then is the answer, also when the line breaks; null when it was nothing. `goesOn`: more will come.
   */
  async tellAndListen(message: Sent, callBack: CallBack | null, { onTask, goesOn, enough }: { onTask(task: Task): Promise<void>; goesOn(task: Task): boolean; enough: AbortSignal }): Promise<{ said: Said; isWhole: boolean } | null> {
    let task: Task | null = null
    let answered: Message | null = null
    const { binding } = this.address
    const listen = async (response: Response, _at: Date, secrets: readonly string[]): Promise<void> => {
      if (response.status >= 400 || !/^text\/event-stream\b/i.test(response.headers.get('content-type') ?? '')) {
        const answer = await this.answerOf(response, secrets)
        if (!answer.ok) throw this.failure(answer, 'send')
        const event = eventIn(answer.value)
        if (event?.kind === 'message') answered = event.message
        else task = event?.kind === 'task' ? event.task : taskIn(answer.value)
        if (!answered && !task) throw this.unreadable()
        return
      }
      const turns = new Turns()
      for await (const { data } of eventsOf(textOf(response.body, { maxBytes: MOST_BYTES, system: this.system.name }))) {
        if (data === '') continue
        const answer = answerIn(binding, await readLargeJson(data, turns), response.status)
        if (!answer.ok) throw this.failure(answer, 'send')
        const event = eventIn(answer.value)
        if (event === null) continue
        if (event.kind === 'message') {
          answered = event.message
          return
        }
        const before: Task | null = task
        if (event.kind === 'task') task = event.task
        else task = withEvent(before ?? { id: event.taskId, contextId: event.contextId, state: 'working', said: null, mark: null, artifacts: [], history: [] }, event)
        if (before === null) await onTask(task)
        if (!goesOn(task)) return
        if (enough.aborted) return
      }
    }
    const mayHear = new AbortController()
    const stop = () => { if (task !== null) mayHear.abort() }
    enough.addEventListener('abort', stop)
    try {
      await this.system.ask(this.talk.send(message, { inStream: true, callBack }), listen, { isRead: false, takesStatus: MAY_SAY_WHY, signal: mayHear.signal })
    } catch (error) {
      // the task is known, so the rest of it can be asked for
      if (task === null || this.system.signal.aborted || (error instanceof CallFailure && error.kind === 'unusable')) throw error
      return { said: { task }, isWhole: false }
    } finally {
      enough.removeEventListener('abort', stop)
    }
    if (answered) return { said: { message: answered }, isWhole: true }
    return task === null ? null : { said: { task }, isWhole: !goesOn(task) }
  }

  readonly file: FileFetch = async (url) => {
    const place = URL.parse(url, this.address.url)
    if (place?.origin !== new URL(this.address.url).origin) return null
    const request: HttpRequest = { method: 'GET', url: place.href, headers: new Headers({ accept: '*/*', 'user-agent': 'Nexgile-Agents' }), body: null }
    return this.system.ask(request, ({ body }) => bytesOf(body, { maxBytes: MOST_BYTES, system: `${this.system.name}, a file,` }), { isRead: true }).catch((error: unknown) => {
      if (error instanceof CallFailure && !error.mayPass) return null
      throw error
    })
  }

  private async ask(request: HttpRequest, options: { isRead: boolean; signal?: AbortSignal }): Promise<Answer> {
    return this.system.ask(request, (response, _at, secrets) => this.answerOf(response, secrets), { ...options, takesStatus: MAY_SAY_WHY })
  }

  private async answerOf(response: Response, secrets: readonly string[]): Promise<Answer> {
    let text = ''
    for await (const part of textOf(response.body, { maxBytes: MOST_BYTES, system: this.system.name })) text += part
    const value = await readLargeJson(text, new Turns())
    const { status, headers } = response
    // an answer without an error of the protocol comes from what stands in front of the agent
    if (status >= 400 && !(isObject(value) && isObject(value.error))) throw failureOf(status, { system: this.system.name, headers, now: new Date(), words: saidBy(value, secrets), said: `(HTTP ${status})` })
    if (status < 400 && value === undefined) throw this.unreadable()
    const answer = answerIn(this.address.binding, value, status)
    return answer.ok ? answer : { ...answer, words: saidBy({ message: answer.words }, secrets) }
  }

  private unreadable(): CallFailure {
    return new CallFailure('unusable', 'bad_answer', `The answer of ${this.system.name} is none that the protocol has.`)
  }

  private failure({ problem, words }: Extract<Answer, { ok: false }>, of: 'read' | 'send'): CallFailure {
    const { name } = this.system
    switch (problem) {
      case 'task_not_found': return new CallFailure('refused', TASK_GONE, `${name} does not know this task any more.${words}`)
      case 'own_failure': return new CallFailure('not_known', 'server_error', `${name} answered with a failure of its own.${words}`, true)
      case 'not_supported': return new CallFailure('refused', NOT_SUPPORTED, `${name} cannot do this.${words}`)
      case 'wrong_version': return new CallFailure('refused', 'wrong_version', `${name} does not speak version ${this.address.version} of the protocol, although its card says so.${words}`)
      case 'wrong_content': return new CallFailure('refused', 'wrong_content', `${name} does not take this kind of content.${words}`)
      default: return new CallFailure('refused', 'agent_refused', `${name} refused ${of === 'send' ? 'the text' : 'the question about its task'}.${words}`)
    }
  }
}
