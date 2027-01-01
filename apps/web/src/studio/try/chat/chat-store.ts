/**
 * One conversation as the page sees it (CHT-6): it is read once with all that was said, and each answer that is not over is then followed as a try of
 * its own, a few times a second, so that its words come as they are written. What is sent in another tab of the same browser shows at once, and what others
 * write when the conversation is read again.
 */
import type { StudioTry, StudioTryChat } from '@nexgile/platform-client'
import { serverNow } from '../../../server-clock'
import type { StudioClient } from '../../home-store'
import type { SeenTry } from '../seen'
import { isForGood, TryStore, type TryStoreDeps } from '../try-store'
import { isOpenTry, type SeenAnswer, type SeenChat, type SeenTurn } from './talk'

export interface ChatSnapshot {
  chat: SeenChat | null
  /** Why it could not be read the last time. What is known stays. */
  error: unknown
}
export interface ChatStoreDeps extends Pick<TryStoreDeps, 'now' | 'pause' | 'isHidden'> {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** Between the tabs of this browser. */
  channel?(name: string): TabChannel
}
/** The part of a `BroadcastChannel` that a conversation needs. */
export type TabChannel = Pick<BroadcastChannel, 'postMessage' | 'close' | 'onmessage'>

/** Words that come three times a second read as if somebody wrote them. */
const EVERY_MS = 330

type SentTurn = Omit<SeenTurn, 'answers'>
interface ReadTurn extends SentTurn {
  tries: readonly StudioTry[]
}
type ReadChat = Omit<SeenChat, 'turns'> & { turns: readonly ReadTurn[] }

export class ChatStore {
  private snapshot: ChatSnapshot = { chat: null, error: null }
  private readonly listeners = new Set<() => void>()
  private chat: ReadChat | null = null
  /** The answers that are over, as they were read. They stay the same object, so that nothing is drawn again. */
  private readonly over = new Map<string, SeenAnswer>()
  private readonly followed = new Map<string, { store: TryStore; leave(): void }>()
  private isShown = 0
  private reading: AbortController | null = null
  private tabs: TabChannel | null = null

  constructor(private readonly deps: ChatStoreDeps, readonly id: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): ChatSnapshot => this.snapshot

  /** For as long as somebody looks at it. */
  start(): () => void {
    if (this.isShown++ === 0 && this.deps.channel) {
      this.tabs = this.deps.channel(`studio-chat:${this.id}`)
      this.tabs.onmessage = () => {
        // an answer that is on its way does not know the message yet
        this.forget()
        this.read()
      }
    }
    this.read()
    this.follow()
    return () => {
      if (--this.isShown > 0) return
      this.tabs?.close()
      this.tabs = null
      this.forget()
      for (const id of [...this.followed.keys()]) this.leave(id)
    }
  }

  /** Reads all of it again: somebody else may have written in it. */
  readonly read = (): void => {
    if (this.reading || this.isShown === 0) return
    const stop = new AbortController()
    this.reading = stop
    const { client, params } = this.deps
    client.call('studio.tries.chat', { params: { ...params, chatId: this.id } }, { signal: stop.signal })
      .then((chat) => { if (!stop.signal.aborted) this.take(chat) }, (error: unknown) => { if (!stop.signal.aborted) this.set({ ...this.snapshot, error }) })
      .finally(() => { if (this.reading === stop) this.reading = null })
  }

  /** A message that this page has sent. An answer that is on its way does not know it, so it is asked for again. */
  sent(tries: readonly StudioTry[], { text, files, as, version }: Pick<SentTurn, 'text' | 'files'> & { as: SeenChat['as']; version: number }): void {
    const [first] = tries
    this.forget()
    const before = this.chat
    const turns = [...(before?.turns ?? []).filter(({ group }) => group !== first!.group), { group: first!.group, turn: first!.chat!.turn, text, files, tries }]
    this.chat = before
      ? { ...before, turns, newestVersion: Math.max(before.newestVersion, version) }
      : { id: this.id, agent: first!.start.id, runtime: first!.runtime, area: first!.area, models: tries.map(({ model }) => model), as, turns, newestVersion: version }
    this.follow()
    this.publish(null)
    this.tabs?.postMessage('said')
  }

  private forget(): void {
    this.reading?.abort()
    this.reading = null
  }

  /** Asks at once how far an answer is, for example after the person said something to it. */
  readonly now = (tryId: string): void => {
    const followed = this.followed.get(tryId)
    if (followed) followed.store.now()
    else this.read()
  }

  private take(chat: StudioTryChat): void {
    for (const { tries } of chat.turns) {
      for (const { try: one, look } of tries) {
        const known = this.over.get(one.id)
        // the one that is followed finds its end by itself, with what the model was told
        if (isOpenTry(one) || !look || known?.seen || this.followed.has(one.id)) continue
        const { steps, said, result, at: _, more: __, ...rest } = look
        this.over.set(one.id, {
          try: one,
          // platform-api read each of them with the same schemas when the Runtime brought it
          seen: { ...rest, try: one, together: tries.map((other) => other.try.id), newestVersion: chat.newestVersion, steps: steps.map(({ step }) => step) as unknown as SeenTry['steps'], said: said as unknown as SeenTry['said'], result: result as unknown as SeenTry['result'], isWhole: true, seenAt: (this.deps.now ?? serverNow)() },
        })
      }
    }
    this.chat = { ...chat, turns: chat.turns.map(({ tries, ...turn }) => ({ ...turn, tries: tries.map((one) => one.try) })) }
    this.follow()
    this.publish(null)
  }

  /** Each answer that is not known as a whole. */
  private follow(): void {
    if (this.isShown === 0) return
    for (const one of this.chat?.turns.flatMap(({ tries }) => tries) ?? []) {
      if (this.over.get(one.id)?.seen || this.followed.has(one.id)) continue
      const store = new TryStore({ ...this.deps, everyMs: EVERY_MS }, one.id)
      const unsubscribe = store.subscribe(() => this.heard(one.id, store))
      const stop = store.start()
      this.followed.set(one.id, { store, leave: () => { unsubscribe(); stop() } })
    }
  }
  private heard(id: string, store: TryStore): void {
    const { seen, error } = store.getSnapshot()
    if (seen && seen.isWhole && !isOpenTry(seen.try)) {
      this.over.set(id, { try: seen.try, seen })
      if (store.isAtRest) this.leave(id)
    } else if (error !== null && isForGood(error)) this.leave(id)
    this.publish(error)
  }
  private leave(id: string): void {
    this.followed.get(id)?.leave()
    this.followed.delete(id)
  }

  private publish(error: unknown): void {
    const { chat } = this
    if (!chat) return
    let { newestVersion } = chat
    const answerOf = (one: StudioTry): SeenAnswer => {
      const known = this.over.get(one.id)
      if (known) return known
      const seen = this.followed.get(one.id)?.store.getSnapshot().seen ?? null
      if (seen) newestVersion = Math.max(newestVersion, seen.newestVersion)
      return { try: seen?.try ?? one, seen }
    }
    const turns = chat.turns.map(({ tries, ...turn }): SeenTurn => ({ ...turn, answers: tries.map(answerOf) }))
    this.set({ chat: { ...chat, turns, newestVersion }, error })
  }
  private set(next: ChatSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
