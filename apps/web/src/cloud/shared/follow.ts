/**
 * The page of whom a chat is shared with (SHW-4, docs/cloud/share-a-chat.md), without drawing it: the copy as far as it was read, what changes in it
 * while somebody looks, and what they write.
 *
 * One question waits at the platform and is answered as soon as something changes, so a step is there a moment after it happened and nothing is asked
 * for twice. A tab in the background asks for nothing, and its person does not read along. An answer that does not come is asked for again, later each time.
 */
import { SharedChatWorksThere, type SharedChatAnswerRequest, type SharedChatEntries, type SharedChatEntry, type SharedChatNow, type SharedChatOpened, type SharedChatWaiting } from '@nexgile/platform-client'
import { codeOf, detailsOf, statusOf } from '../../shell/errors'
import type { VisitClient } from '../published/visit'

const AGAIN_MS = 1_000
const AGAIN_MAX_MS = 30_000
/** So long without an answer, and what is on the page may be old. */
const LATE_AFTER = 2

/** A message on its way: `failed` waits for the person, who sends it again or takes it back. */
export interface Outgoing { id: string; text: string; at: number; state: 'sending' | 'sent' | 'failed'; error?: unknown }

export interface Followed {
  share: SharedChatOpened
  now: SharedChatNow | null
  isAwake: boolean
  /** The entries from `first` on, without a gap. */
  entries: readonly SharedChatEntry[]
  first: number
  waiting: readonly SharedChatWaiting[]
  wakers: readonly string[]
}
export type FollowState =
  | { status: 'loading' }
  | { status: 'open'; chat: Followed; outgoing: readonly Outgoing[]; isLate: boolean; isReadingOlder: boolean }
  /** It is not shared with the person, or not any more. `itself`: they work in its workspace, and have the chat itself. */
  | { status: 'over'; itself?: SharedChatWorksThere['chat'] }
  | { status: 'failed'; error: unknown }

export interface FollowOptions {
  isHidden?: () => boolean
  onVisibility?: (changed: () => void) => () => void
  newId?: () => string
  now?: () => number
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
  /** The sign-in had ended when these words were sent. The page goes now. */
  onSignedOut?: (text: string) => void
}

const watchTab = (changed: () => void): (() => void) => {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) return resolve()
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

/** Nothing brings these back but the person: signed out, switched off, a chat that is gone. */
const isRefused = (error: unknown): boolean => { const status = statusOf(error); return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429 }

export class SharedChatFollow {
  private state: FollowState = { status: 'loading' }
  private readonly listeners = new Set<() => void>()
  private outgoing: Outgoing[] = []
  private cursor: { n: number; mark: string } | null = null
  private asking: AbortController | null = null
  private isOlderAsked = false
  /** Changes of older entries that arrived while a page of them was on its way. */
  private meanwhile = new Map<number, SharedChatEntry>()
  private isLate = false
  private readonly files = new Map<string, Promise<Uint8Array>>()
  private readonly isHidden: () => boolean

  constructor(private readonly client: VisitClient, private readonly at: { orgId: string; sharedChatId: string }, private readonly o: FollowOptions = {}) {
    this.isHidden = o.isHidden ?? (() => document.hidden)
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly snapshot = (): FollowState => this.state

  /** Follows the chat until the function that it gives back is called. */
  start(): () => void {
    const look = () => {
      if (this.isHidden()) this.asking?.abort()
      else if (!this.asking || this.asking.signal.aborted) void this.follow()
    }
    const stop = (this.o.onVisibility ?? watchTab)(look)
    look()
    return () => {
      stop()
      this.asking?.abort()
    }
  }

  /** After something that only the person could put right. */
  again(): void {
    this.asking?.abort()
    if (this.state.status !== 'open') this.set({ status: 'loading' })
    void this.follow()
  }

  private async follow(): Promise<void> {
    const mine = (this.asking = new AbortController())
    const { signal } = mine
    let failures = 0
    // What happened while nobody looked is asked for at once
    let isWaiting = false
    while (!signal.aborted) {
      try {
        const answer = await this.client.call('sharedChats.entries', {
          params: this.at, query: this.cursor ? { after: this.cursor.n, mark: this.cursor.mark, ...(isWaiting && { waitFor: 'change' as const }) } : {},
        }, { signal, retry: false })
        if (signal.aborted) return
        failures = 0
        isWaiting = this.take(answer)
      } catch (error) {
        if (signal.aborted) return
        if (statusOf(error) === 404 && codeOf(error) !== 'feature_disabled') return this.set({ status: 'over', itself: SharedChatWorksThere.safeParse(detailsOf(error)).data?.chat })
        if (isRefused(error)) return this.set({ status: 'failed', error })
        failures += 1
        if (failures >= LATE_AFTER) this.setLate(true, error)
        isWaiting = false
        await (this.o.wait ?? pause)(Math.min(AGAIN_MAX_MS, AGAIN_MS * 2 ** (failures - 1)), signal)
      }
    }
  }

  /** False: the answer does not go on from what is here, so everything is asked for anew. */
  private take(answer: SharedChatEntries): boolean {
    const { share, now, isAwake, waiting, wakers, total } = answer
    const before = this.state.status === 'open' ? this.state.chat : null
    let entries: SharedChatEntry[]
    let first: number
    if (answer.isWhole || !before) {
      entries = answer.entries.map(({ entry }) => entry)
      first = answer.entries[0]?.place ?? 0
      this.meanwhile.clear()
    } else {
      ;({ first } = before)
      entries = answer.entries.length > 0 || total < first + before.entries.length ? before.entries.slice(0, Math.max(0, total - first)) : (before.entries as SharedChatEntry[])
      for (const { place, entry } of answer.entries) {
        if (place >= first) entries[place - first] = entry
        else if (this.isOlderAsked) this.meanwhile.set(place, entry)
      }
      // A place that nobody named, or a chat that got shorter than what was read of it
      if (total < first || first + entries.length !== total || entries.includes(undefined as never)) {
        this.cursor = null
        return false
      }
    }
    this.cursor = { n: answer.n, mark: answer.mark }
    this.isLate = false
    const isThere = new Set(entries.flatMap(({ sentAs }) => sentAs ?? []))
    const waits = new Set(waiting.map(({ id }) => id))
    // Sent, and in the chat or on its list by now
    this.outgoing = this.outgoing.filter(({ id }) => !isThere.has(id) && !waits.has(id))
    this.open({ share, now, isAwake, entries, first, waiting: waiting.filter(({ id }) => !isThere.has(id)), wakers })
    return true
  }

  /** The page before the first entry that is here. */
  async older(): Promise<void> {
    if (this.state.status !== 'open' || this.state.chat.first === 0 || this.isOlderAsked) return
    const { first } = this.state.chat
    this.isOlderAsked = true
    this.open(this.state.chat)
    try {
      const { entries, isWhole } = await this.client.call('sharedChats.entries', { params: this.at, query: { before: first } })
      const { state } = this
      if (state.status !== 'open' || state.chat.first !== first || isWhole || entries.length === 0) return
      const older = entries.map(({ place, entry }) => this.meanwhile.get(place) ?? entry)
      this.open({ ...state.chat, first: entries[0]!.place, entries: [...older, ...state.chat.entries] })
    } finally {
      this.isOlderAsked = false
      this.meanwhile.clear()
      if (this.state.status === 'open') this.open(this.state.chat)
    }
  }

  // ── what the reader writes ────────────────────────────────────────────────

  /** Its number is made here: however often it is sent, it comes into the chat once. */
  async say(text: string): Promise<void> {
    const one: Outgoing = { id: (this.o.newId ?? (() => crypto.randomUUID()))(), text, at: (this.o.now ?? Date.now)(), state: 'sending' }
    this.outgoing = [...this.outgoing, one]
    this.redraw()
    await this.send(one)
  }
  async sayAgain(id: string): Promise<void> {
    const one = this.outgoing.find((other) => other.id === id && other.state === 'failed')
    if (one) await this.send(one)
  }
  /** The person takes back what could not be sent; its words are for them. */
  takeBack(id: string): string {
    const text = this.outgoing.find((one) => one.id === id)?.text ?? ''
    this.outgoing = this.outgoing.filter((one) => one.id !== id)
    this.redraw()
    return text
  }
  private async send({ id, text }: Outgoing): Promise<void> {
    const mark = (state: Outgoing['state'], error?: unknown) => {
      this.outgoing = this.outgoing.map((one) => (one.id === id ? { ...one, state, error } : one))
      this.redraw()
    }
    mark('sending')
    try {
      await this.client.call('sharedChats.say', { params: this.at, body: { id, text } }, { retry: false })
      mark('sent')
    } catch (error) {
      mark('failed', error)
      if (statusOf(error) === 401) this.o.onSignedOut?.(text)
    }
  }

  answer(body: SharedChatAnswerRequest): Promise<{ result: 'taken' | 'over' }> {
    return this.client.call('sharedChats.answer', { params: this.at, body }, { retry: false })
  }

  // ── files ─────────────────────────────────────────────────────────────────

  /** The bytes of a file of the copy, read once. */
  file(key: string): Promise<Uint8Array> {
    let file = this.files.get(key)
    if (!file) {
      file = this.client.download('sharedChats.file', { params: { ...this.at, key } }).then(async (answer) => new Uint8Array(await answer.arrayBuffer()))
      this.files.set(key, file)
      file.catch(() => this.files.delete(key))
    }
    return file
  }

  // ── what is drawn ─────────────────────────────────────────────────────────

  private set(state: FollowState): void {
    this.state = state
    for (const listener of [...this.listeners]) listener()
  }
  private open(chat: Followed): void {
    this.set({ status: 'open', chat, outgoing: this.outgoing, isLate: this.isLate, isReadingOlder: this.isOlderAsked })
  }
  private redraw(): void {
    if (this.state.status === 'open') this.open(this.state.chat)
  }
  private setLate(isLate: boolean, error: unknown): void {
    this.isLate = isLate
    if (this.state.status === 'open') this.open(this.state.chat)
    else this.set({ status: 'failed', error })
  }
}
