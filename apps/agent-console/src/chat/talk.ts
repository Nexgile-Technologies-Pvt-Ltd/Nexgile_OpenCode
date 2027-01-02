/**
 * A conversation as a page shows it while it goes on (#1985): the messages, and what the Runtime tells of the answer that is being made
 * (`api/follow-talk.ts`). The words and the lines of the tools come in with their events. Everything else, such as who has to approve something,
 * only says that there is something new, and then the messages are read again: the page never decides by itself how something stands.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { ApiError, type Answer } from '../api/client.ts'
import { answerAfter, followTalk, type FollowTimes, type TalkEvent } from '../api/follow-talk.ts'
import { EVERY_MS, type Console } from '../state/console.tsx'

type Messages = Answer<'conversations.messages'>
export type Message = Messages['messages'][number]
export type PersonMessage = Extract<Message, { role: 'person' }>
export type AnswerMessage = Extract<Message, { role: 'agent' }>
export type Part<Kind extends AnswerMessage['parts'][number]['kind']> = Extract<AnswerMessage['parts'][number], { kind: Kind }>

export const partsOf = <Kind extends AnswerMessage['parts'][number]['kind']>({ parts }: Pick<Message, 'parts'>, kind: Kind): Part<Kind>[] => parts.filter((part): part is Part<Kind> => part.kind === kind)
export const textOf = (message: Pick<Message, 'parts'>): string => partsOf(message, 'text')[0]?.text ?? ''

/** Nothing of it changes any more by itself. */
export const isOver = ({ state }: Pick<AnswerMessage, 'state'>): boolean => state === 'answered' || state === 'stopped' || state === 'failed'

/**
 * Whether the page has the last word about it. An answer that was stopped is over at once, and what somebody was asked for it is taken back a
 * moment later.
 */
const isSettled = (answer: AnswerMessage): boolean => isOver(answer) && ![...partsOf(answer, 'approval'), ...partsOf(answer, 'question')].some(({ state }) => state === 'open')

export interface TalkState extends Omit<Messages, 'events' | 'hasLater'> {
  /** When the question began to which this is the answer. Null: nothing has come yet. */
  at: number | null
  /** The number of the message behind which some are gone, because the Runtime came back from a backup that is older than they are. */
  cutAfter: number | null
  /** The Runtime said no. There is nothing to show then. */
  error: ApiError | null
}

/** So many messages of the person come at once, each with its answer. */
const PAGE = 50
const MOST = 100
const AGAIN_MS = 3000
/** Somebody who only goes past this tab on the way to another one finds it as it was. */
const UNSEEN_MS = 3_000

/** Whether this tab is the one in front, and when that changes. */
export interface Sight {
  isSeen(): boolean
  onChange(then: () => void): () => void
}
const OF_TAB: Sight = {
  isSeen: () => document.visibilityState === 'visible',
  onChange: (then) => {
    document.addEventListener('visibilitychange', then)
    return () => document.removeEventListener('visibilitychange', then)
  },
}
const NOTHING: TalkState = { messages: [], summary: null, heard: [], deleted: 0, hasEarlier: false, at: null, cutAfter: null, error: null }

/** An event that changes an answer without a question to the Runtime. */
type Piece = Extract<TalkEvent, { type: 'text' | 'source' | 'tool.began' | 'tool.ended' }>
const isPiece = (event: TalkEvent): event is Piece => event.type === 'text' || event.type === 'source' || event.type === 'tool.began' || event.type === 'tool.ended'

/** The answer behind this event. One that is over has everything already. */
export function withPiece(answer: AnswerMessage, event: Piece): AnswerMessage {
  if (isOver(answer)) return answer
  if (event.type === 'text' || event.type === 'source') {
    const { text, sources } = answerAfter({ text: textOf(answer), sources: partsOf(answer, 'source') }, event)
    const others = answer.parts.filter(({ kind }) => kind !== 'text' && kind !== 'source')
    return { ...answer, parts: [...others, ...(text === '' ? [] : [{ kind: 'text' as const, text }]), ...sources.map((source) => ({ ...source, kind: 'source' as const }))] }
  }
  const { call, tool, title } = event
  const before = partsOf(answer, 'tool').find((one) => one.call === call)
  if (event.type === 'tool.began') {
    if (before) return answer
    return { ...answer, parts: [...answer.parts, { kind: 'tool', id: null, call, tool, title, state: 'works', at: new Date(serverNow()).toISOString(), ms: null, ofTables: false }] }
  }
  const state = event.state !== 'done' ? event.state : tool.kind === 'action' ? 'done' : 'read'
  const after: Part<'tool'> = { kind: 'tool', id: event.id, call, tool, title, state, at: before?.at ?? new Date(serverNow()).toISOString(), ms: event.ms ?? null, ofTables: event.ofTables ?? false, ...(event.sheet && { sheet: event.sheet }) }
  return { ...answer, parts: before ? answer.parts.map((part) => (part === before ? after : part)) : [...answer.parts, after] }
}

/** While the pages of a long file are read, or may be: nothing has come of the answer yet, and its question has a file. */
const READS_EVERY_MS = 3_000
export const mayRead = (messages: readonly Message[]): boolean =>
  messages.some((one) => one.role === 'agent' && one.state === 'works' && (one.reads !== null || (one.parts.length === 0 && messages.some((said) => said.role === 'person' && said.turn === one.turn && said.parts.some(({ kind }) => kind === 'file')))))

/** Whether the messages say already what the Runtime tells of an answer when a stream begins. */
function isKnown(answer: AnswerMessage | undefined, { state, asks }: Extract<TalkEvent, { type: 'state' }>): boolean {
  if (answer?.state !== state) return false
  const open = [...partsOf(answer, 'approval').map((one) => ({ ...one, said: one.decisions.length })), ...partsOf(answer, 'question').map((one) => ({ ...one, said: 0 }))].filter((one) => one.state === 'open')
  return open.length === asks.length && asks.every((ask) => open.some(({ id, said, standIn, isUnreached }) => id === ask.id && (ask.kind === 'question' || said === ask.said) && (standIn !== null) === ask.isStandInAsked && isUnreached === ask.isUnreached))
}

export class Talk {
  #state = NOTHING
  readonly #listeners = new Set<() => void>()
  /** Those that no messages have had yet when they were read. */
  #pieces: Piece[] = []
  #follows: (() => void) | null = null
  #reads: Promise<void> | null = null
  #next: Promise<void> | null = null
  #isClosed = false
  readonly #sight: Sight

  constructor(
    private readonly console: Pick<Console, 'client' | 'openStream' | 'connection'>,
    readonly place: { area: string; conversation: string },
    private readonly options: { now?(): number; times?: Partial<FollowTimes>; sight?: Sight; unseenMs?: number } = {},
  ) {
    this.#sight = options.sight ?? OF_TAB
  }

  readonly get = (): TalkState => this.#state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Reads it and goes on to show what happens, until the function that comes back is called. */
  open(): () => void {
    this.#isClosed = false
    void this.refresh()
    // it was away, or the person has signed in again: the stream may have ended for good
    const off = this.console.connection.onBack(() => {
      this.#unfollow()
      void this.refresh()
    })
    // A browser opens six lines to a server that speaks HTTP/1.1, for all its tabs together, and each conversation that is followed holds one. Six of them would leave
    // none for a seventh tab, nor for a message. So a tab that nobody sees holds none, and reads what has come as soon as it is in front again
    let unseen: ReturnType<typeof setTimeout> | undefined
    const offSight = this.#sight.onChange(() => {
      clearTimeout(unseen)
      if (!this.#sight.isSeen()) unseen = setTimeout(() => this.#unfollow(), this.options.unseenMs ?? UNSEEN_MS)
      else if (!this.#follows) void this.refresh()
    })
    // an action whose end nobody knew can have one much later, and no event of the conversation says so then
    let passed = 0
    const timer = setInterval(() => {
      passed += READS_EVERY_MS
      // how many pages of a long file are read is in no event either
      if (!this.#sight.isSeen() || this.#reads || (passed < EVERY_MS && !mayRead(this.#state.messages))) return
      passed = 0
      void this.refresh()
    }, READS_EVERY_MS)
    return () => {
      this.#isClosed = true
      off()
      offSight()
      clearTimeout(unseen)
      clearInterval(timer)
      this.#unfollow()
    }
  }

  /**
   * Reads what has changed. While a question is on its way, a next one goes out behind it, because the answer to the first may be from
   * before that what made somebody ask. It never rejects.
   */
  refresh(): Promise<void> {
    if (this.#isClosed) return Promise.resolve()
    if (!this.#reads) return (this.#reads = this.#read().finally(() => (this.#reads = null)))
    return (this.#next ??= this.#reads.then(() => {
      this.#next = null
      return this.refresh()
    }))
  }

  /** The page of messages before the first one that is here. False: none came. */
  async earlier(): Promise<boolean> {
    const first = this.#state.messages[0]
    if (!first) return false
    try {
      const page = await this.#ask({ before: first.turn, limit: PAGE })
      const messages = [...page.messages.filter(({ number }) => number < first.number), ...this.#state.messages]
      this.#show({ messages, hasEarlier: page.hasEarlier, deleted: page.deleted })
      return true
    } catch {
      // the frame says that the Runtime is away, and the button stays
      return false
    }
  }

  /** The Runtime has said that these answers are stopped. The page says so before it has read them again. */
  stopped(turns: readonly number[]): void {
    this.#change((answer) => (turns.includes(answer.turn) && !isOver(answer) ? { ...answer, state: 'stopped' } : answer))
    void this.refresh()
  }

  /** Reads this one message with its answer again, wherever it stands. False: no answer came. */
  async look(turn: number): Promise<boolean> {
    try {
      const { messages, events } = await this.#ask({ after: turn - 1, limit: 1 })
      this.#take(messages, events)
      return true
    } catch {
      return false
    }
  }

  /** The person has said what they think of the answer that this run has made. */
  marked(run: string, mark: 'good' | 'bad' | null): void {
    this.#change((answer) => (answer.run === run ? { ...answer, mark } : answer))
  }

  async #read(): Promise<void> {
    const at = (this.options.now ?? serverNow)()
    const { messages: before, at: last } = this.#state
    try {
      if (last === null) return await this.#readNewest(at, false)
      const newest = before.findLast((one) => one.role === 'person')
      let isThere = newest === undefined
      // everything from the first answer on in which something can still change, also what another window has written behind it
      const open = before.find((one): one is AnswerMessage => one.role === 'agent' && !isSettled(one))
      let after = (open?.turn ?? before.at(-1)?.turn ?? 0) - 1
      for (let isMore = true; isMore; ) {
        const { messages, events, hasLater, summary, heard, deleted } = await this.#ask({ after: Math.max(0, after), limit: MOST })
        this.#take(messages, events)
        this.#show({ summary, deleted, at, error: null, ...(!hasLater && { heard }) })
        this.#follow(events)
        isThere ||= messages.some(({ number, at }) => number === newest!.number && at === newest!.at)
        after = messages.at(-1)?.turn ?? after
        isMore = hasLater && messages.length > 0
      }
      // the Runtime came back from a backup, and nobody has written there what stands here, or something else has its number (docs/agents/restore.md)
      if (!isThere) await this.#readNewest(at, true)
    } catch (error) {
      if (this.#isClosed) return
      // a session that has ended says nothing about the conversation: it stays behind the question to sign in again
      if (error instanceof ApiError && error.status !== 401) this.#show({ ...NOTHING, error })
    }
  }

  /** `isAnew`: in the place of everything that is here. */
  async #readNewest(at: number, isAnew: boolean): Promise<void> {
    const { events, hasLater: _, messages, ...page } = await this.#ask({ limit: PAGE })
    if (isAnew) {
      this.#unfollow()
      this.#pieces = []
      this.#state = { ...this.#state, messages: [], cutAfter: messages.at(-1)?.number ?? null }
    }
    this.#take(messages, events)
    this.#show({ ...page, at, error: null })
    this.#follow(events)
  }

  #ask(query: { after?: number; before?: number; limit: number }): Promise<Messages> {
    return this.console.client('conversations.messages', { params: this.place, query })
  }

  /** Puts messages in the place of those with their numbers. What was heard after they were read comes on top. */
  #take(messages: readonly Message[], events: number): void {
    this.#pieces = this.#pieces.filter(({ number }) => number > events)
    const fresh = messages.map((message) => (message.role === 'agent' ? this.#pieces.reduce((answer, piece) => (piece.turn === answer.turn ? withPiece(answer, piece) : answer), message) : message))
    const numbers = new Set(fresh.map(({ number }) => number))
    this.#show({ messages: [...this.#state.messages.filter(({ number }) => !numbers.has(number)), ...fresh].sort((a, b) => a.number - b.number) })
  }

  #follow(after: number): void {
    if (this.#isClosed || this.#follows || !this.#sight.isSeen()) return
    this.#follows = followTalk(
      this.console, { ...this.place, after },
      {
        onEvents: (events) => this.#hear(events),
        onEnd: (why) => {
          this.#follows = null
          // the messages say the same no, or the stream begins anew behind them
          if (why.status !== 401) setTimeout(() => void this.refresh(), this.options.times?.againMs ?? AGAIN_MS)
        },
      },
      this.options.times,
    )
  }

  #unfollow(): void {
    this.#follows?.()
    this.#follows = null
  }

  #hear(events: readonly TalkEvent[]): void {
    let hasNews = false
    for (const event of events) {
      if (isPiece(event)) {
        this.#pieces.push(event)
        this.#change((answer) => (answer.turn === event.turn ? withPiece(answer, event) : answer))
        // another window has written this message
        if (!this.#state.messages.some(({ turn }) => turn === event.turn)) hasNews = true
      } else if (event.type === 'state') {
        const answer = this.#state.messages.find((one): one is AnswerMessage => one.role === 'agent' && one.turn === event.turn)
        if (isKnown(answer, event)) continue
        hasNews = true
        this.#change((one) => (one.turn === event.turn && !isOver(one) ? { ...one, state: event.state } : one))
      } else {
        hasNews = true
        if (event.type === 'turn.began') this.#change((answer) => (answer.turn === event.turn && answer.state !== 'answered' ? { ...answer, state: 'works', problem: null, canTryAgain: false } : answer))
      }
    }
    if (hasNews) void this.refresh()
  }

  #change(how: (answer: AnswerMessage) => AnswerMessage): void {
    const messages = this.#state.messages.map((one) => (one.role === 'agent' ? how(one) : one))
    if (messages.some((one, index) => one !== this.#state.messages[index])) this.#show({ messages })
  }

  #show(change: Partial<TalkState>): void {
    if (this.#isClosed) return
    this.#state = { ...this.#state, ...change }
    for (const listener of this.#listeners) listener()
  }
}
