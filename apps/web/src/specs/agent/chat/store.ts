/**
 * Ask the agent for the page (SAG-09 step 8): one person's chats of a project (or of one document, in the editor's
 * panel), the chat open, its messages and the answer that streams.
 *
 * - `load()` lists the chats (`specs.agentChats.list`, newest first); `open(id)` reads one (`specs.agentChats.get`).
 * - `send()` starts a chat first when none is open (`specs.agentChats.create`, on the document of the panel, or on
 *   what the drawer's chip names), then sends the question with an `Idempotency-Key` made for that press, so a retried
 *   request starts one answer. AGT-1: the drawer sends each question with its own context (`context: null` once the
 *   person removed the chip); the chat's title is its first question, as the server makes it.
 * - A streaming answer is read from the answer stream (`specs.agentChats.events`, Server-Sent Events): `delta`
 *   `{ messageId, seq, offset, text }` puts text at `offset` (0: the whole text so far), `done` `{ message }` gives the
 *   answer as stored, with its citations and proposals. The stream is opened again after a break with
 *   `Last-Event-ID`, waiting 1 s and doubling to 15 s; once nothing streams it is closed.
 * - `cancel()`, `remove(id)` and `apply(messageId, proposalId, confirm?)` are the chat's buttons. Nothing here changes a
 *   document: Suggest this change, Create, Rename, Move and Delete run as the person on the server (a move or a delete
 *   with `confirm` once the person confirmed it in its dialog, AGT-2.2).
 * - GRN-2: `answer(answers)` sends the answers to the Questions card of the chat's last answer, or its skip, as the
 *   person's next message (the server writes its text); a card answered meanwhile (another tab) answers 409
 *   `questions_closed`, and the chat is read again so that the card shows what was sent. The chat list's `needsInput`
 *   follows: on when an answer ends with a card, off once a message follows it.
 */
import { AGENT_CHAT_LIMITS, createIdempotencyKey, type AgentChat, type AgentChatContext, type AgentChatMessage, type AgentChatMessageContext, type AgentChatProposal, type PlatformClient } from '@nexgile/platform-client'
import { readSse, type SseEvent } from '../../../notifications/sse'
import { codeOf } from '../../../shell/errors'
import type { AgentProblem } from '../model'
import { noteAgentRefusal } from '../readiness'
import { applyProblem, chatProblem, openProblem } from './model'
import type { CardAnswers } from './questions'

export const RECONNECT_MS = 1_000
export const RECONNECT_MAX_MS = 15_000

export interface ChatState {
  /** The chats of the scope, newest first; undefined until the first read answered. */
  chats: AgentChat[] | undefined
  /** The chat open; null: a new chat (made on the first question). */
  chatId: string | null
  messages: AgentChatMessage[]
  /** The open chat is being read. */
  opening: boolean
  /** A request of a button is on its way. */
  busy: boolean
  /** The question box. */
  draft: string
  problem: AgentProblem | null
}

export type ChatClient = Pick<PlatformClient, 'call' | 'events'>

export interface ChatStoreOptions {
  client: ChatClient
  orgId: string
  projectId: string
  /** The editor's panel: chats of this document, and new chats start on it. */
  documentId?: string | null
  newKey?: () => string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface ChatStore {
  snapshot(): ChatState
  subscribe(listener: () => void): () => void
  load(): Promise<void>
  open(chatId: string | null): Promise<void>
  setDraft(text: string): void
  send(opts?: SendOptions): Promise<boolean>
  /** GRN-2: the answers to the open Questions card, or its skip. */
  answer(answers: CardAnswers): Promise<boolean>
  cancel(): Promise<void>
  remove(chatId: string): Promise<boolean>
  /** AGT-2.2: `confirm` once the person confirmed a move or a delete in its dialog. */
  apply(messageId: string, proposalId: string, confirm?: boolean): Promise<AgentChatProposal | null>
  showProblem(problem: AgentProblem | null): void
  stop(): void
}

export interface SendOptions {
  /**
   * AGT-1: what the question is about (the drawer's chip): absent, the chat's own; null, nothing in particular. A new
   * chat is started on it (without a document's selected passage, which belongs to the question).
   */
  context?: AgentChatMessageContext | null
}

/** A chat's context from a question's: a document's without the selected passage. */
export function chatContextOf(context: AgentChatMessageContext): AgentChatContext {
  if (context.kind !== 'document') return context
  return { kind: 'document', documentId: context.documentId, ...(context.headingId ? { headingId: context.headingId } : {}) }
}

/** The title the server gives a chat from its first question (`sendMessage`, service.ts): one line, 200 characters. */
export function chatTitleOf(question: string): string {
  const line = question.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (line.length <= AGENT_CHAT_LIMITS.titleChars) return line
  const cut = line.slice(0, AGENT_CHAT_LIMITS.titleChars)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

/** The answer of the open chat that streams now, or null. */
export function streamingAnswer(messages: readonly AgentChatMessage[]): AgentChatMessage | null {
  return messages.find((m) => m.role === 'agent' && m.status === 'streaming') ?? null
}

interface DeltaData {
  messageId: string
  seq: number
  offset: number
  text: string
}

function parse(data: string): unknown {
  try {
    return JSON.parse(data) as unknown
  } catch {
    return null
  }
}

function isDelta(v: unknown): v is DeltaData {
  const d = v as DeltaData | null
  return !!d && typeof d.messageId === 'string' && typeof d.seq === 'number' && typeof d.offset === 'number' && d.offset >= 0 && typeof d.text === 'string'
}

export function createChatStore(o: ChatStoreOptions): ChatStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const newKey = o.newKey ?? createIdempotencyKey
  const listeners = new Set<() => void>()
  let state: ChatState = { chats: undefined, chatId: null, messages: [], opening: false, busy: false, draft: '', problem: null }
  let stopped = false
  // reads of an older chat must not land in the one open now
  let generation = 0
  let stream: { chatId: string; abort: AbortController } | null = null
  let lastEventId: string | null = null
  let retry: unknown = null
  let delay = RECONNECT_MS

  const set = (patch: Partial<ChatState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }
  const problemOf = (error: unknown, of: (error: unknown) => AgentProblem = chatProblem) => {
    const p = of(error)
    return p.silent ? null : p
  }

  const replaceMessage = (m: AgentChatMessage) => {
    const at = state.messages.findIndex((x) => x.id === m.id)
    set({ messages: at === -1 ? [...state.messages, m] : state.messages.map((x, i) => (i === at ? m : x)) })
  }
  const touchChat = (patch: Partial<AgentChat> & { id: string }) => {
    if (!state.chats) return
    const at = state.chats.findIndex((c) => c.id === patch.id)
    if (at === -1) return
    set({ chats: state.chats.map((c, i) => (i === at ? { ...c, ...patch } : c)) })
  }

  const closeStream = () => {
    if (retry !== null) clearTimer(retry)
    retry = null
    stream?.abort.abort()
    stream = null
  }

  const onEvent = (chatId: string, e: SseEvent) => {
    if (stopped || state.chatId !== chatId) return
    if (e.id) lastEventId = e.id
    const data = parse(e.data)
    if (e.event === 'delta' && isDelta(data)) {
      const m = state.messages.find((x) => x.id === data.messageId)
      if (!m) {
        // an answer this page has not read (sent from another tab): read the chat again
        void open(chatId)
        return
      }
      if (m.status !== 'streaming' || data.seq <= m.seq) return
      const text = data.offset === 0 ? data.text : data.offset <= m.text.length ? m.text.slice(0, data.offset) + data.text : null
      if (text === null) {
        // a gap: the next stream sends the whole text again
        lastEventId = null
        closeStream()
        connect(chatId)
        return
      }
      replaceMessage({ ...m, text, seq: data.seq })
      return
    }
    if (e.event === 'done') {
      const message = (data as { message?: AgentChatMessage } | null)?.message
      if (!message || typeof message.id !== 'string') return
      replaceMessage(message)
      if (!streamingAnswer(state.messages)) {
        // GRN-2: an answer that ends with a card waits for the person
        touchChat({ id: chatId, streaming: false, needsInput: message.role === 'agent' && message.status === 'done' && (message.questions?.length ?? 0) > 0 })
        closeStream()
      }
    }
  }

  const connect = (chatId: string) => {
    if (stopped || stream || !streamingAnswer(state.messages)) return
    const abort = new AbortController()
    stream = { chatId, abort }
    void (async () => {
      let gone = false
      try {
        const res = await o.client.events('specs.agentChats.events', { params: { orgId: o.orgId, chatId } }, { signal: abort.signal, ...(lastEventId ? { lastEventId } : {}) })
        delay = RECONNECT_MS
        if (res.body) await readSse(res.body, { onEvent: (e) => onEvent(chatId, e) }, abort.signal)
      } catch (error) {
        if (abort.signal.aborted) return
        const problem = chatProblem(error)
        // the chat (or access to it) is gone, or the session ended: nothing more to read
        gone = problem.key === 'specs.agent.errors.gone' || problem.key === 'specs.agent.errors.forbidden' || problem.silent === true
        if (gone && !problem.silent) set({ problem })
      }
      if (stream?.abort !== abort) return
      stream = null
      if (stopped || gone || abort.signal.aborted || state.chatId !== chatId || !streamingAnswer(state.messages)) return
      retry = setTimer(() => {
        retry = null
        connect(chatId)
      }, delay)
      delay = Math.min(delay * 2, RECONNECT_MAX_MS)
    })()
  }

  const scope = { orgId: o.orgId, projectId: o.projectId }

  /** A sent question (or answers) and its answer in the open chat; the chat's line in the list follows. */
  const added = (chatId: string, sent: { question: AgentChatMessage; answer: AgentChatMessage }, titleIfNone: string) => {
    const known = new Set(state.messages.map((m) => m.id))
    set({ busy: false, messages: [...state.messages, ...[sent.question, sent.answer].filter((m) => !known.has(m.id))] })
    const title = state.chats?.find((c) => c.id === chatId)?.title || titleIfNone
    touchChat({ id: chatId, title, streaming: sent.answer.status === 'streaming', needsInput: false, messageCount: state.messages.length, updatedAt: sent.answer.createdAt })
    connect(chatId)
  }

  const load = async () => {
    try {
      const page = await o.client.call('specs.agentChats.list', { params: scope, query: { limit: 30, ...(o.documentId ? { documentId: o.documentId } : {}) } })
      if (stopped) return
      set({ chats: page.items })
    } catch (error) {
      if (stopped) return
      set({ chats: state.chats ?? [], problem: problemOf(error) })
    }
  }

  const open = async (chatId: string | null) => {
    const gen = ++generation
    closeStream()
    lastEventId = null
    delay = RECONNECT_MS
    if (chatId === null) {
      set({ chatId: null, messages: [], opening: false, problem: null })
      return
    }
    set({ chatId, opening: state.chatId !== chatId || state.messages.length === 0, problem: null, ...(state.chatId !== chatId ? { messages: [] } : {}) })
    try {
      const detail = await o.client.call('specs.agentChats.get', { params: { orgId: o.orgId, chatId } })
      if (stopped || gen !== generation) return
      set({ messages: detail.messages, opening: false })
      touchChat(detail.chat)
      connect(chatId)
    } catch (error) {
      if (stopped || gen !== generation) return
      set({ opening: false, problem: problemOf(error, openProblem) })
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load,
    open,

    setDraft(text) {
      set({ draft: text })
    },

    async send(opts = {}) {
      const text = state.draft
      if (state.busy || stopped || !text.trim() || streamingAnswer(state.messages)) return false
      set({ busy: true, problem: null })
      let chatId = state.chatId
      try {
        if (!chatId) {
          const startOn: AgentChatContext | null = opts.context !== undefined ? (opts.context ? chatContextOf(opts.context) : null) : o.documentId ? { kind: 'document', documentId: o.documentId } : null
          const made = await o.client.call('specs.agentChats.create', { params: scope, body: startOn ? { context: startOn } : {} }, { idempotencyKey: newKey() })
          if (stopped) return false
          chatId = made.chat.id
          generation++
          set({ chatId, messages: [], chats: [made.chat, ...(state.chats ?? []).filter((c) => c.id !== made.chat.id)] })
        }
        const sent = await o.client.call('specs.agentChats.send', { params: { orgId: o.orgId, chatId }, body: { text, ...(opts.context !== undefined ? { context: opts.context } : {}) } }, { idempotencyKey: newKey() })
        if (stopped || state.chatId !== chatId) return false
        set({ draft: '' })
        added(chatId, sent, chatTitleOf(text))
        return true
      } catch (error) {
        if (stopped) return false
        // ACC-2: the agent has no AI connection it can use now: the setup card reads why
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        set({ busy: false, problem: problemOf(error) })
        return false
      }
    },

    async answer(answers) {
      const chatId = state.chatId
      if (!chatId || state.busy || stopped || streamingAnswer(state.messages)) return false
      set({ busy: true, problem: null })
      try {
        // the press's own key: a retried request sends the answers once
        const sent = await o.client.call('specs.agentChats.send', { params: { orgId: o.orgId, chatId }, body: { answers } }, { idempotencyKey: newKey() })
        if (stopped || state.chatId !== chatId) return false
        added(chatId, sent, '')
        return true
      } catch (error) {
        if (stopped) return false
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        set({ busy: false, problem: problemOf(error) })
        // answered or closed meanwhile (another tab, another message): show the chat as it is now
        if (codeOf(error) === 'questions_closed' && state.chatId === chatId) {
          const problem = state.problem
          await open(chatId)
          if (!stopped && state.chatId === chatId) set({ problem })
        }
        return false
      }
    },

    async cancel() {
      const chatId = state.chatId
      if (!chatId || state.busy || stopped || !streamingAnswer(state.messages)) return
      set({ busy: true, problem: null })
      try {
        const out = await o.client.call('specs.agentChats.cancel', { params: { orgId: o.orgId, chatId } })
        if (stopped) return
        set({ busy: false })
        if (out.message && state.chatId === chatId) replaceMessage(out.message)
        if (!streamingAnswer(state.messages)) {
          touchChat({ id: chatId, streaming: false })
          closeStream()
        }
      } catch (error) {
        if (stopped) return
        set({ busy: false, problem: problemOf(error) })
      }
    },

    async remove(chatId) {
      if (state.busy || stopped) return false
      set({ busy: true, problem: null })
      try {
        await o.client.call('specs.agentChats.delete', { params: { orgId: o.orgId, chatId } })
        if (stopped) return false
        set({ busy: false, chats: (state.chats ?? []).filter((c) => c.id !== chatId) })
        if (state.chatId === chatId) await open(null)
        return true
      } catch (error) {
        if (stopped) return false
        set({ busy: false, problem: problemOf(error) })
        return false
      }
    },

    async apply(messageId, proposalId, confirm) {
      const chatId = state.chatId
      if (!chatId || state.busy || stopped) return null
      set({ busy: true, problem: null })
      try {
        const body = confirm === true ? { proposalId, confirm: true as const } : { proposalId }
        const out = await o.client.call('specs.agentChats.apply', { params: { orgId: o.orgId, chatId, messageId }, body }, { idempotencyKey: newKey() })
        if (stopped) return null
        set({ busy: false })
        if (state.chatId === chatId) replaceMessage(out.message)
        return out.proposal
      } catch (error) {
        if (stopped) return null
        set({ busy: false, problem: problemOf(error, applyProblem) })
        return null
      }
    },

    showProblem(problem) {
      set({ problem })
    },

    stop() {
      stopped = true
      closeStream()
      listeners.clear()
    },
  }
}

const stores = new Map<string, ChatStore>()

/** The page's store of a project's chats, or of one document's (the editor's panel); read once when made. */
export function chatStoreFor(client: ChatClient, scope: { orgId: string; projectId: string; documentId?: string | null }): ChatStore {
  const key = `${scope.orgId}:${scope.projectId}:${scope.documentId ?? ''}`
  let store = stores.get(key)
  if (!store) {
    store = createChatStore({ client, orgId: scope.orgId, projectId: scope.projectId, ...(scope.documentId ? { documentId: scope.documentId } : {}) })
    stores.set(key, store)
    void store.load()
  }
  return store
}

/** Stops and forgets every store (hot reload, tests). */
export function resetChatStores(): void {
  for (const store of stores.values()) store.stop()
  stores.clear()
}
