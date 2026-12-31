/** Checks before and after a model of your own (docs/agents/checks-for-programs.md). */
import type { GuardAnswer, GuardRequest, GuardRequestMessages, GuardRestored } from './api.ts'
import { type NexgileError, NotReached, Refused, TookTooLong } from './errors.ts'
import type { Waiting } from './line.ts'
import type { Area } from './runtime.ts'

export interface GuardOptions {
  /** So many milliseconds an answer is waited for. Ten seconds without it. */
  limitMs?: number
  /**
   * The Runtime is away: it does not answer in time, or with a 500. Without this the call throws, and nothing goes on unchecked. With it what was given
   * goes on as it is, with `not_checked` among its `gaps`, and this hears why, so that somebody can note it. A no of the Runtime always throws.
   */
  whenAway?: (error: NexgileError) => void
}

/** What stands beside a text: `talk`, your number of the talk, or `map`, what a policy gave to keep it by yourself; the language of the sentences; and the yes of a person. */
export interface GuardMore extends Partial<Omit<GuardRequest, 'kind' | 'policies' | 'text' | 'messages' | 'tool'>>, Pick<Waiting, 'signal'> {
  /** Of a tool: it changes nothing. */
  onlyReads?: boolean
}

/** `area.guard(['shop'])`: asks before a text goes to your model, and before its answer goes to a person or a tool. */
export class Guard {
  readonly #area: Area
  readonly #options: GuardOptions

  constructor(area: Area, readonly policies: string[], options: GuardOptions) {
    this.#area = area
    this.#options = options
  }

  /** What goes to the model: one text, or the messages of the talk. */
  prompt = (said: string | GuardRequestMessages[], more: GuardMore = {}): Promise<GuardAnswer> => this.#ask('prompt', typeof said === 'string' ? { text: said } : { messages: said }, more)

  /** What the model wants a tool to do. Call the tool only after `go_on` or `changed`, and with the `tool.values` of the answer. */
  toolCall = (name: string, values: Record<string, unknown>, { onlyReads, ...more }: GuardMore = {}): Promise<GuardAnswer> => this.#ask('tool_call', { tool: { name, values, onlyReads } }, more)

  /** What a tool has answered, before the model reads it. */
  toolAnswer = (name: string, answer: unknown, { onlyReads, ...more }: GuardMore = {}): Promise<GuardAnswer> => this.#ask('tool_answer', { tool: { name, answer, onlyReads } }, more)

  /** What the model has written, before a person reads it. The true values are put back, unless `restore` is false. While it is still written, ask with `isBeginning`, and show the text of the answer. */
  reply = (text: string, more: GuardMore = {}): Promise<GuardAnswer> => this.#ask('reply', { text }, { restore: true, ...more })

  /** Puts the true values back, in a text or in the fields of a value, and looks at nothing. */
  restore = <T>(value: T, { map, talk, signal }: Pick<GuardMore, 'map' | 'talk' | 'signal'>): Promise<GuardRestored & { value: T }> =>
    this.#send('guard.restore', { value, map, talk }, signal, { value, notPutBack: [], call: '' })

  #ask(kind: string, said: Pick<GuardAnswer, 'text' | 'messages' | 'tool'>, { signal, ...more }: GuardMore): Promise<GuardAnswer> {
    const unknown = { says: null, ask: null, only: null, notPutBack: [], settled: null, map: more.map ?? null, mapUntil: null, policies: [], call: '' }
    return this.#send('guard.ask', { kind, ...said, ...more }, signal, { result: 'go_on', ...said, found: [], gaps: ['not_checked'], ...unknown })
  }

  async #send<T>(operation: string, body: object, signal: AbortSignal | undefined, unchecked: T): Promise<T> {
    const { limitMs = 10_000, whenAway } = this.#options
    try {
      return await this.#area.call<T>(operation, {}, { body: { policies: this.policies, ...body }, signal, limitMs })
    } catch (error) {
      if (!whenAway || !(error instanceof NotReached || error instanceof TookTooLong || (error instanceof Refused && error.status >= 500))) throw error
      whenAway(error)
      return unchecked
    }
  }
}
