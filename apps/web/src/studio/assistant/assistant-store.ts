/**
 * The chat with Studio's assistant as its page has it (STU-3): the person's chats, the one that is open with its messages and its draft, and
 * the answer while it is written. An answer to a question that nobody asks any more, such as the one about the chat before, changes nothing.
 */
import type {
  PlatformClient, StudioAnswerDelta, StudioAnswerDone, StudioAssistant, StudioChat, StudioChatMessage, StudioChatSend, StudioChatSummary, StudioDraft, StudioDraftAccepted,
} from '@nexgile/platform-client'
import { restUnseen, type Rest, type RestOptions } from '../../notifications/out-of-sight'
import type { SseEvent } from '../../notifications/sse'
import { FULL_MS, isFull, StreamWay, streamWay } from '../../notifications/stream-way'
import { codeOf, isHandledBySession, statusOf } from '../../shell/errors'
import { makeOnce } from '../once'
import { untilGone } from '../studio-errors'

export type AssistantClient = Pick<PlatformClient, 'call' | 'events'>
/** What the person pressed. */
export type Doing = 'send' | 'stop' | 'take' | 'refuse'

export interface AssistantSnapshot {
  /** Whether the assistant can work, and the chats. Null before the first answer. */
  about: StudioAssistant | null
  aboutError: unknown
  chatId: string | null
  /** Null while it is read, and for a new chat. */
  chat: StudioChat | null
  chatError: unknown
  /** Null: nothing is proposed, or nobody knows yet. */
  draft: StudioDraft | null
  draftError: unknown
  doing: Doing | null
  /** What did not work of what the person pressed last. */
  problem: { doing: Doing; error: unknown } | null
}

/** How long to wait before the stream is opened again when it ended too early. */
const RETRY_MS = 500
const MOST_RETRY_MS = 15_000

const NO_CHAT = { chat: null, chatError: null, draft: null, draftError: null, doing: null, problem: null } as const

/** The answer that is being written. */
export const writtenNow = (messages: readonly StudioChatMessage[]): StudioChatMessage | undefined => messages.findLast(({ role, status }) => role === 'assistant' && status === 'streaming')

/** The chat is not there any more, or not for this person, or nobody is signed in: asking again does not help. */
const isOver = (error: unknown): boolean => isHandledBySession(error) || codeOf(error) === 'feature_disabled' || [403, 404].includes(statusOf(error) ?? 0)

export class AssistantStore {
  private snapshot: AssistantSnapshot = { about: null, aboutError: null, chatId: null, ...NO_CHAT }
  private readonly listeners = new Set<() => void>()
  /** Of each kind of question only the answer to the last one counts. */
  private readonly asked = { about: 0, chat: 0, draft: 0 }
  private stream: { chatId: string; stop: AbortController } | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private wait = RETRY_MS
  /** The same message for a second press after a lost answer. */
  private readonly once = makeOnce()
  /** What is on its way, by its chat: the person may look at another one meanwhile. */
  private readonly onWay = new Map<string | null, Doing>()
  private isOpen = true
  /** A tab that nobody sees holds no stream. */
  private rest: Rest | null = null
  /** The platform has no place for one more stream of this person. */
  private readonly full = new StreamWay({ againMs: FULL_MS })

  /** `onMissed`: what the person pressed did not work, and its chat is not shown any more. */
  constructor(
    private readonly client: AssistantClient, private readonly orgId: string, private readonly projectId: string,
    private readonly onMissed: (error: unknown, chatId: string | null) => void = () => {}, private readonly way = streamWay,
    private readonly unseen: RestOptions = {},
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): AssistantSnapshot => this.snapshot

  private set(next: Partial<AssistantSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  private paramsOf(chatId: string) {
    return { orgId: this.orgId, projectId: this.projectId, chatId }
  }

  // --- Reading ---------------------------------------------------------------------------------------------------------------------------

  async readAbout(): Promise<void> {
    const mine = ++this.asked.about
    try {
      const about = await this.client.call('studio.assistant.get', { params: { orgId: this.orgId, projectId: this.projectId } })
      if (mine === this.asked.about) this.set({ about, aboutError: null })
    } catch (aboutError) {
      if (mine === this.asked.about) this.set({ aboutError })
    }
  }

  /** Another chat, or null for a new one. The chat that is open stays as it is. */
  open(chatId: string | null): void {
    if (chatId === this.snapshot.chatId) return
    this.leave()
    this.set({ chatId, ...NO_CHAT, doing: this.onWay.get(chatId) ?? null })
    if (chatId !== null) void this.readChat()
  }

  /** The messages and the draft again. What the page shows stays until then. */
  async readChat(): Promise<void> {
    const { chatId } = this.snapshot
    if (chatId === null) return
    const mine = ++this.asked.chat
    void this.readDraft()
    try {
      const chat = await this.client.call('studio.assistant.chat', { params: this.paramsOf(chatId) })
      if (mine !== this.asked.chat) return
      this.set({ chat, chatError: null })
      this.follow()
    } catch (chatError) {
      if (mine === this.asked.chat) this.set({ chatError })
    }
  }

  async readDraft(): Promise<void> {
    const { chatId } = this.snapshot
    if (chatId === null) return
    const mine = ++this.asked.draft
    try {
      const { draft } = await this.client.call('studio.assistant.draft', { params: this.paramsOf(chatId) })
      if (mine === this.asked.draft) this.set({ draft, draftError: null })
    } catch (draftError) {
      if (mine === this.asked.draft) this.set({ draftError })
    }
  }

  /** The page is there. */
  begin(): void {
    this.isOpen = true
    this.rest?.stop()
    this.rest = restUnseen({ sleep: () => this.letGo(), wake: () => this.follow() }, this.unseen)
    void this.readAbout()
    // a view that was left and is shown again before the next one was there
    void this.readChat()
  }

  /** The page is gone. What is still on its way is told by `onMissed` when it fails. */
  end(): void {
    this.isOpen = false
    this.rest?.stop()
    this.rest = null
    this.leave()
  }

  private isShown(chatId: string | null): boolean {
    return this.isOpen && this.snapshot.chatId === chatId
  }

  /** The chat is not shown any more. */
  private leave(): void {
    this.letGo()
    this.asked.chat++
    this.asked.draft++
  }

  private letGo(): void {
    this.stream?.stop.abort()
    this.stream = null
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
    this.wait = RETRY_MS
  }

  // --- The answer while it is written ----------------------------------------------------------------------------------------------------

  /** No stream comes through, or the platform has no place for one: the page asks. */
  private asks(): boolean {
    return this.way.isHeld() || this.full.isHeld()
  }

  private follow(): void {
    const { chatId, chat } = this.snapshot
    const answer = chat && writtenNow(chat.messages)
    if (!chatId || !answer || this.stream || this.rest?.isAsleep()) return
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
    const mine = { chatId, stop: new AbortController() }
    this.stream = mine
    void (async () => {
      let over = false
      try {
        if (this.asks()) await this.look(mine)
        else {
          await this.way.read(async (signal) => {
            const stream = await this.client.events('studio.assistant.events', { params: this.paramsOf(chatId) }, { signal, lastEventId: `${answer.id}:${answer.seq}` })
            this.wait = RETRY_MS
            return stream
          }, { onEvent: (event) => { if (this.stream === mine) this.hear(event) } }, mine.stop.signal)
        }
      } catch (chatError) {
        over = isOver(chatError)
        this.way.free()
        this.full.free()
        if (isFull(chatError)) this.full.held()
        if (over && this.stream === mine) this.set({ chatError })
      }
      if (this.stream !== mine) return
      this.stream = null
      const messages = this.snapshot.chat?.messages ?? []
      if (over || !writtenNow(messages)) return
      this.retry = setTimeout(() => {
        this.retry = null
        this.follow()
      }, this.asks() ? this.way.times.askEveryMs : this.wait)
      this.wait = Math.min(this.wait * 2, MOST_RETRY_MS)
    })()
  }

  /** How the answer is now, where no stream comes through. */
  private async look(mine: NonNullable<AssistantStore['stream']>): Promise<void> {
    const asked = ++this.asked.chat
    const before = writtenNow(this.snapshot.chat?.messages ?? [])
    const chat = await this.client.call('studio.assistant.chat', { params: this.paramsOf(mine.chatId) })
    this.wait = RETRY_MS
    if (this.stream !== mine || asked !== this.asked.chat) return
    this.set({ chat, chatError: null })
    const now = writtenNow(chat.messages)
    if (!now) this.ended()
    else if (now.rounds > (before?.rounds ?? 0)) void this.readDraft()
  }

  private hear({ event, data }: SseEvent): void {
    if (event === 'delta') {
      const { messageId, seq, offset, text, rounds, reading } = JSON.parse(data) as StudioAnswerDelta
      const known = this.snapshot.chat?.messages.find(({ id }) => id === messageId)
      if (known?.status !== 'streaming') return
      // Words are missing between what the page has and what came: the chat says them all
      if (offset > known.text.length) return void this.readChat()
      this.keep({ ...known, text: known.text.slice(0, offset) + text, seq, rounds: rounds ?? known.rounds, reading: reading ?? known.reading })
      if (rounds !== undefined && rounds > known.rounds) void this.readDraft()
    }
    if (event === 'done') {
      this.keep((JSON.parse(data) as StudioAnswerDone).message)
      this.ended()
    }
  }

  private ended(): void {
    const chat = this.snapshot.chat
    if (!chat || writtenNow(chat.messages)) return
    const { stream } = this
    this.stream = null
    stream?.stop.abort()
    this.keepSummary({ ...chat.chat, busy: false })
    void this.readDraft()
    void this.readAbout()
  }

  /** Puts messages in the place of the ones with their ids, and new ones at the end. */
  private keep(...messages: readonly StudioChatMessage[]): void {
    const { chat } = this.snapshot
    if (!chat) return
    const now = new Map(messages.map((message) => [message.id, message]))
    const known = new Set(chat.messages.map(({ id }) => id))
    this.set({ chat: { ...chat, messages: [...chat.messages.map((message) => now.get(message.id) ?? message), ...messages.filter(({ id }) => !known.has(id))] } })
  }

  private keepSummary(summary: StudioChatSummary): void {
    const { about, chat, chatId } = this.snapshot
    this.set({
      ...(chat && chatId === summary.id && { chat: { ...chat, chat: summary } }),
      ...(about && { about: { ...about, chats: [summary, ...about.chats.filter(({ id }) => id !== summary.id)] } }),
    })
  }

  // --- What the person does --------------------------------------------------------------------------------------------------------------

  /** One thing at a time: a second press while the first one runs does nothing. Null: it did not work, and `problem` says why. */
  private async act<T>(doing: Doing, what: unknown, run: (idempotencyKey: string) => Promise<T>): Promise<T | null> {
    if (this.snapshot.doing !== null) return null
    const { chatId } = this.snapshot
    this.onWay.set(chatId, doing)
    this.set({ doing, problem: null })
    try {
      const answer = await this.once([doing, chatId, what], run)
      this.onWay.delete(chatId)
      if (this.snapshot.chatId === chatId) this.set({ doing: null })
      return answer
    } catch (error) {
      this.onWay.delete(chatId)
      if (this.snapshot.chatId === chatId) this.set({ doing: null, problem: { doing, error } })
      if (!this.isShown(chatId)) {
        this.onMissed(error, chatId)
        return null
      }
      // Somebody was faster, maybe the person in another window: the page shows how it is now
      if ([404, 409].includes(statusOf(error) ?? 0)) void this.readChat()
      if (codeOf(error) === 'agent_not_ready') void this.readAbout()
      return null
    }
  }

  /** The chat that the message is in: a new one when none is open. Null when it was not sent. */
  async send(body: StudioChatSend & { text?: string }): Promise<string | null> {
    const { chatId } = this.snapshot
    const sent = await this.act('send', body, (idempotencyKey) =>
      chatId === null
        ? this.client.call('studio.assistant.start', { params: { orgId: this.orgId, projectId: this.projectId }, body: { text: body.text ?? '', ...(body.documents && { documents: body.documents }) } }, { idempotencyKey })
        : this.client.call('studio.assistant.send', { params: this.paramsOf(chatId), body }, { idempotencyKey }))
    if (!sent) return null
    const { chat, message, answer } = sent
    this.keepSummary(chat)
    if (!this.isShown(chatId)) return chat.id
    if (chatId === null) this.set({ chatId: chat.id, ...NO_CHAT, chat: { chat, messages: [] } })
    this.keep(message, answer)
    this.follow()
    // The service may have brought the draft over a newer version before it sent the message, and says so in a line of the chat
    if (chatId !== null && this.snapshot.draft) void this.readChat()
    return chat.id
  }

  async stop(): Promise<void> {
    const { chatId } = this.snapshot
    if (chatId === null) return
    const stopped = await this.act('stop', null, () => this.client.call('studio.assistant.stop', { params: this.paramsOf(chatId) }))
    if (!stopped || this.snapshot.chatId !== chatId) return
    if (stopped.answer) this.keep(stopped.answer)
    // It had ended by itself: the chat has its last words
    else void this.readChat()
    this.ended()
  }

  /** `files`: only these. Null when nothing was saved. */
  async take(revision: number, files?: readonly string[]): Promise<StudioDraftAccepted | null> {
    return this.decide('take', revision, files, (params, body, options) => this.client.call('studio.assistant.accept', { params, body }, options))
  }
  /** All of the draft goes. */
  async refuse(revision: number): Promise<boolean> {
    return (await this.decide('refuse', revision, undefined, (params, body, options) => this.client.call('studio.assistant.refuse', { params, body }, options))) !== null
  }

  private async decide<T>(
    doing: 'take' | 'refuse', revision: number, files: readonly string[] | undefined,
    call: (params: ReturnType<AssistantStore['paramsOf']>, body: { revision: number; files?: string[] }, options: { idempotencyKey: string }) => Promise<T>,
  ): Promise<T | null> {
    const { chatId } = this.snapshot
    if (chatId === null) return null
    const done = await this.act(doing, { revision, files }, (idempotencyKey) => call(this.paramsOf(chatId), { revision, ...(files && { files: [...files] }) }, { idempotencyKey }))
    if (done === null || this.snapshot.chatId !== chatId) return done
    await this.readChat()
    void this.readAbout()
    return done
  }

  /** Throws when it did not work: the dialog that asked says why. */
  async remove(chatId: string): Promise<void> {
    await untilGone(this.client.call('studio.assistant.delete', { params: this.paramsOf(chatId) }))
    this.asked.about++
    const { about } = this.snapshot
    if (about) this.set({ about: { ...about, chats: about.chats.filter(({ id }) => id !== chatId) } })
    if (this.snapshot.chatId === chatId) this.open(null)
    void this.readAbout()
  }
}
