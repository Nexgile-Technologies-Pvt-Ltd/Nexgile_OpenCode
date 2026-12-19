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
 * - AGT-3.2: `chooseSkill(skill)` sets the skill the next question carries (`skillId`); a sent question clears it, a
 *   refused one keeps it with the problem (`skill_not_found`: the skill is gone or no longer theirs).
 * - TST-2: once the open chat shows a `test_cases` proposal, the person's tests rights are read once
 *   (`specs.testCases.list`'s `allowed`): Create drafts shows only with `tests.write` (`testsWrite`).
 * - GRN-2: `answer(answers)` sends the answers to the Questions card of the chat's last answer, or its skip, as the
 *   person's next message (the server writes its text); a card answered meanwhile (another tab) answers 409
 *   `questions_closed`, and the chat is read again so that the card shows what was sent. The chat list's `needsInput`
 *   follows: on when an answer ends with a card, off once a message follows it.
 * - AGT-4.3: the box's chips go with the next question. `addReferences` adds what the `@` picker or **Add to chat**
 *   names (each once, at most 30, passages at most 64 KB in all; a refusal is a sentence in `notices`). `addFiles`
 *   refuses in the box what the platform would refuse (type, empty, over 25 MB, past 20 files), starts the chat when
 *   none is open (a file belongs to a chat), then uploads the files one at a time: hash (in a worker),
 *   `createAttachment`, the signed PUT with its progress, `objects.complete`; then the chat's files are read again
 *   (`specs.agentChats.attachments`, 1 s and longer, at most 10 minutes) until each is ready, refused or failed. The
 *   question takes the ready ones (`attachmentIds`); it waits while one is still on its way. Removing a chip stops its
 *   upload and deletes its attachment. A chat's files that no question took are read again when it opens (with
 *   `filesOn`), and an upload of another page that never ended shows as interrupted.
 */
import { AGENT_CHAT_LIMITS, createIdempotencyKey, type AgentChat, type AgentChatAttachment, type AgentChatContext, type AgentChatMessage, type AgentChatMessageContext, type AgentChatProposal, type PlatformClient } from '@nexgile/platform-client'
import { hashInWorker } from '../../../host/files/hash'
import { xhrPut, type PutOptions, type UploadFile } from '../../../host/files/large-files'
import { readSse, type SseEvent } from '../../../notifications/sse'
import { codeOf, detailNumber, detailString, statusOf } from '../../../shell/errors'
import { flagsStore } from '../../../shell/flags'
import { knowledgeContentTypeOf } from '../../knowledge/model'
import type { AgentProblem } from '../model'
import { noteAgentRefusal } from '../readiness'
import { applyProblem, chatProblem, openProblem, sendProblem } from './model'
import type { CardAnswers } from './questions'
import { addReference, ATTACHMENT_MAX_MB, attachmentNameOf, fileRefusal, fileRefusalKey, referenceRefusalKey, type DraftReference, type FileRefusal, type ReferenceRefusal } from './references'
import type { ChatSkill } from './skill-menu'

export const RECONNECT_MS = 1_000
export const RECONNECT_MAX_MS = 15_000
/** AGT-4.3: how soon a file being converted is asked about again, at first and at most, and for how long in all. */
export const FILE_POLL_MS = 1_000
export const FILE_POLL_MAX_MS = 5_000
export const FILE_POLL_GIVE_UP_MS = 10 * 60_000

/**
 * AGT-4.3: a file in the box. `waiting` for the files before it, `hashing`, `uploading` (its bytes, `percent`), then
 * the platform's `processing`, `ready`, `refused` or `failed`; `interrupted`: an upload of an earlier page that never
 * ended (remove it and attach the file again).
 */
export type DraftFileStatus = 'waiting' | 'hashing' | 'uploading' | 'processing' | 'ready' | 'interrupted' | 'refused' | 'failed'

export interface DraftFile {
  /** The box's own key (the attachment has no id before `createAttachment` answered). */
  key: string
  chatId: string
  attachmentId: string | null
  name: string
  sizeBytes: number
  contentType: string
  status: DraftFileStatus
  /** Of the bytes sent, while it uploads. */
  percent: number
  /**
   * Why it is `refused` or `failed`: the platform's (`upload_rejected`, `secret_in_attachment`, `timeout`,
   * `too_large`, `convert_error`) or the box's (`upload`, `disabled`, `quota`, `tooFast`, `chatGone`, `gone`).
   */
  reason: string | null
}

/** A file as the box takes it: a `File` (picked, dropped or pasted). */
export interface PickedFile extends UploadFile {
  name: string
  type: string
}

/** Files that still count against the 20 of a question (refused and failed ones do not, as on the platform). */
export function countedFiles(files: readonly DraftFile[]): number {
  return files.filter((f) => f.status !== 'refused' && f.status !== 'failed').length
}

/** A file is still on its way: the question waits for it. */
export function filesBusy(files: readonly DraftFile[]): boolean {
  return files.some((f) => f.status === 'waiting' || f.status === 'hashing' || f.status === 'uploading' || f.status === 'processing')
}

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
  /** AGT-3.2: the skill the next question carries (the "/" menu or a suggested skill), until it is sent. */
  skill: ChatSkill | null
  problem: AgentProblem | null
  /** AGT-4.3: what the next question points the agent at (the `@` picker, Add to chat). */
  references: DraftReference[]
  /** AGT-4.3: the open chat's files that no question took yet, as they upload and are converted. */
  files: DraftFile[]
  /** AGT-4.3: why the last pick, drop, paste or Add to chat left something out, a sentence each. */
  notices: AgentProblem[]
  /**
   * TST-2: whether the person may create test cases in the project (`tests.write`), which a `test_cases` proposal's
   * Create drafts needs: read once an open chat shows one; null (or absent) until then.
   */
  testsWrite?: boolean | null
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
  /** AGT-4.3: files may be attached (the kill switch's answer): a chat's unsent files are read when it opens. */
  filesOn?: () => boolean
  /** AGT-4.3: the upload's steps (tests). */
  hash?: (file: UploadFile) => Promise<string>
  put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void>
}

export interface ChatStore {
  snapshot(): ChatState
  subscribe(listener: () => void): () => void
  load(): Promise<void>
  open(chatId: string | null): Promise<void>
  setDraft(text: string): void
  /** AGT-3.2: the skill the next question carries (null: none). */
  chooseSkill(skill: ChatSkill | null): void
  send(opts?: SendOptions): Promise<boolean>
  /** GRN-2: the answers to the open Questions card, or its skip. */
  answer(answers: CardAnswers): Promise<boolean>
  cancel(): Promise<void>
  remove(chatId: string): Promise<boolean>
  /** AGT-2.2: `confirm` once the person confirmed a move or a delete in its dialog. */
  apply(messageId: string, proposalId: string, confirm?: boolean): Promise<AgentChatProposal | null>
  showProblem(problem: AgentProblem | null): void
  /** AGT-4.3: adds chips (each once); answers how many were added, and says in `notices` why others were not. */
  addReferences(refs: readonly DraftReference[]): number
  removeReference(key: string): void
  /** AGT-4.3: attaches files to the open chat (started first when none is open, on `opts`'s context as a question would). */
  addFiles(files: readonly PickedFile[], opts?: SendOptions): Promise<void>
  removeFile(key: string): Promise<void>
  dismissNotices(): void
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

/** The reason's code as the platform gives it (`secret_in_attachment`, without the rule and line). */
function reasonCode(reason: string | null): string | null {
  return reason ? reason.split(':')[0]! : null
}

/** A refusal of `createAttachment` that the box words as a refused pick (the file is left out). */
function createRefusal(error: unknown): FileRefusal | null {
  const code = codeOf(error)
  if (code === 'payload_too_large' || statusOf(error) === 413) return 'tooLarge'
  if (code === 'unsupported_media_type' || statusOf(error) === 415) return 'type'
  if (code === 'limit_reached') return 'tooMany'
  return null
}

/** Why an upload failed, as the file's chip words it. */
function uploadReason(error: unknown): string {
  const code = codeOf(error)
  if (code === 'feature_disabled') return 'disabled'
  if (code === 'quota_exceeded' || statusOf(error) === 402) return 'quota'
  if (code === 'rate_limited' || statusOf(error) === 429) return 'tooFast'
  if (code === 'not_found' || statusOf(error) === 404) return 'chatGone'
  return 'upload'
}

function fileNotice(refused: FileRefusal, name: string): AgentProblem {
  return { key: fileRefusalKey(refused), values: { name, max: refused === 'tooMany' ? AGENT_CHAT_LIMITS.attachmentsPerMessage : ATTACHMENT_MAX_MB } }
}

export function createChatStore(o: ChatStoreOptions): ChatStore {
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const newKey = o.newKey ?? createIdempotencyKey
  const listeners = new Set<() => void>()
  let state: ChatState = { chats: undefined, chatId: null, messages: [], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], testsWrite: null }
  const hash = o.hash ?? ((file: UploadFile) => hashInWorker(file))
  const put = o.put ?? ((url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => xhrPut(url, headers, file, options))
  // AGT-4.3: each chat's files in the box (the page may switch chats while one uploads)
  const filesByChat = new Map<string, DraftFile[]>()
  const aborts = new Map<string, AbortController>()
  const polls = new Map<string, unknown>()
  let fileSeq = 0
  let uploads: Promise<void> = Promise.resolve()
  let creating: Promise<string | null> | null = null
  let stopped = false
  // reads of an older chat must not land in the one open now
  let generation = 0
  let stream: { chatId: string; abort: AbortController } | null = null
  let lastEventId: string | null = null
  let retry: unknown = null
  let delay = RECONNECT_MS

  // TST-2: the person's tests rights, read once (the test case list's `allowed`). Without `tests.write` the card says
  // who can create the cases; a failed read (the Tests module switched off, the network) leaves Create drafts hidden
  // without claiming a missing role
  let testsRightsAsked = false
  const askTestsRights = () => {
    if (testsRightsAsked || stopped || !state.messages.some((m) => m.proposals.some((p) => p.kind === 'test_cases'))) return
    testsRightsAsked = true
    void (async () => {
      try {
        const page = await o.client.call('specs.testCases.list', { params: { orgId: o.orgId, projectId: o.projectId }, query: { limit: 1, groupBy: 'none' } })
        if (!stopped) set({ testsWrite: page.allowed.includes('tests.write') })
      } catch {
        // stays null: hidden
      }
    })()
  }
  const set = (patch: Partial<ChatState>) => {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
    if (patch.messages) askTestsRights()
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

  // ---- AGT-4.3: files ----

  const filesOf = (chatId: string): DraftFile[] => filesByChat.get(chatId) ?? []
  const setFiles = (chatId: string, files: DraftFile[]) => {
    if (files.length === 0) filesByChat.delete(chatId)
    else filesByChat.set(chatId, files)
    if (state.chatId === chatId) set({ files })
  }
  const patchFile = (chatId: string, key: string, patch: Partial<DraftFile>) => {
    const files = filesOf(chatId)
    if (!files.some((f) => f.key === key)) return
    setFiles(
      chatId,
      files.map((f) => (f.key === key ? { ...f, ...patch } : f)),
    )
  }
  const hasFile = (chatId: string, key: string) => filesOf(chatId).some((f) => f.key === key)
  const deleteAttachment = (chatId: string, attachmentId: string) =>
    o.client.call('specs.agentChats.deleteAttachment', { params: { orgId: o.orgId, chatId, attachmentId } }).then(
      () => undefined,
      () => undefined,
    )

  /** The platform's state of a chat's files, over what the box knows of them. */
  const mergeFiles = (chatId: string, rows: readonly AgentChatAttachment[]) => {
    const byId = new Map(rows.map((r) => [r.id, r]))
    const files = filesOf(chatId).flatMap((f): DraftFile[] => {
      if (!f.attachmentId || f.status === 'waiting' || f.status === 'hashing' || f.status === 'uploading') return [f]
      const row = byId.get(f.attachmentId)
      // a question took it (another tab), or it was deleted: no longer the box's
      if (!row) return f.status === 'processing' || f.status === 'ready' ? [] : [f]
      if (row.status === 'uploading') return [f]
      return [{ ...f, status: row.status, reason: row.status === 'refused' || row.status === 'failed' ? reasonCode(row.reason) : null }]
    })
    setFiles(chatId, files)
  }

  /** Reads the chat's files again while one is converted: after 1 s, then 1.5 times longer each time up to 5 s. */
  const poll = (chatId: string, delay = FILE_POLL_MS, waited = 0) => {
    if (stopped || polls.has(chatId)) return
    polls.set(
      chatId,
      setTimer(() => {
        polls.delete(chatId)
        void (async () => {
          if (stopped || !filesOf(chatId).some((f) => f.status === 'processing')) return
          try {
            const out = await o.client.call('specs.agentChats.attachments', { params: { orgId: o.orgId, chatId } })
            if (stopped) return
            mergeFiles(chatId, out.attachments)
          } catch (error) {
            // the chat is gone (deleted in another tab): nothing more to read
            if (codeOf(error) === 'not_found' || statusOf(error) === 404) return
          }
          const total = waited + delay
          if (total < FILE_POLL_GIVE_UP_MS && filesOf(chatId).some((f) => f.status === 'processing')) poll(chatId, Math.min(Math.round(delay * 1.5), FILE_POLL_MAX_MS), total)
        })()
      }, delay),
    )
  }

  /** A chat's files that no question took, as the box shows them, when this page has not seen them yet. */
  const loadFiles = async (chatId: string) => {
    if (!o.filesOn?.() || filesByChat.has(chatId)) return
    try {
      const out = await o.client.call('specs.agentChats.attachments', { params: { orgId: o.orgId, chatId } })
      if (stopped || filesByChat.has(chatId)) return
      setFiles(
        chatId,
        out.attachments.map((a) => ({
          key: `f${++fileSeq}`,
          chatId,
          attachmentId: a.id,
          name: a.name,
          sizeBytes: a.sizeBytes,
          contentType: a.contentType,
          status: a.status === 'uploading' ? 'interrupted' : a.status,
          percent: a.status === 'uploading' ? 0 : 100,
          reason: a.status === 'refused' || a.status === 'failed' ? reasonCode(a.reason) : null,
        })),
      )
      if (filesOf(chatId).some((f) => f.status === 'processing')) poll(chatId)
    } catch {
      // the box shows no earlier files; a question still takes what is attached now
    }
  }

  /** One file's upload; refused before its attachment was made: left out with a sentence. */
  const upload = async (d: DraftFile, file: PickedFile) => {
    const { chatId, key } = d
    if (stopped || !hasFile(chatId, key)) return
    const abort = new AbortController()
    aborts.set(key, abort)
    let attachmentId: string | null = null
    try {
      patchFile(chatId, key, { status: 'hashing' })
      const sha256 = await hash(file)
      if (abort.signal.aborted) return
      const made = await o.client.call(
        'specs.agentChats.createAttachment',
        { params: { orgId: o.orgId, chatId }, body: { name: d.name, contentType: d.contentType, sizeBytes: d.sizeBytes, sha256 } },
        { idempotencyKey: newKey(), signal: abort.signal },
      )
      attachmentId = made.attachment.id
      if (abort.signal.aborted || stopped) {
        void deleteAttachment(chatId, attachmentId)
        return
      }
      patchFile(chatId, key, { attachmentId, status: 'uploading', percent: 0 })
      await put(made.upload.url, made.upload.headers, file, {
        signal: abort.signal,
        onProgress: (sent, total) => patchFile(chatId, key, { percent: total > 0 ? Math.min(99, Math.floor((sent / total) * 100)) : 0 }),
      })
      await o.client.call('objects.complete', { params: { orgId: o.orgId, objectId: made.objectId } }, { signal: abort.signal })
      if (abort.signal.aborted) return
      patchFile(chatId, key, { status: 'processing', percent: 100 })
      poll(chatId)
    } catch (error) {
      if (stopped || abort.signal.aborted) {
        // removed: `removeFile` deletes what its chip knew; the page closed: nothing will finish this upload
        if (stopped && attachmentId) void deleteAttachment(chatId, attachmentId)
        return
      }
      const refused = attachmentId === null ? createRefusal(error) : null
      if (refused) {
        setFiles(
          chatId,
          filesOf(chatId).filter((f) => f.key !== key),
        )
        set({ notices: [...state.notices, fileNotice(refused, d.name)] })
        return
      }
      // the attachment made for it is of no use now
      if (attachmentId) void deleteAttachment(chatId, attachmentId)
      patchFile(chatId, key, { status: 'failed', attachmentId: null, reason: uploadReason(error) })
    } finally {
      if (aborts.get(key) === abort) aborts.delete(key)
    }
  }

  /** The open chat, or a new one started as `send` starts it (a file needs its chat); null when stopped. */
  const ensureChat = (opts: SendOptions): Promise<string | null> => {
    if (state.chatId) return Promise.resolve(state.chatId)
    creating ??= (async () => {
      try {
        const startOn: AgentChatContext | null = opts.context !== undefined ? (opts.context ? chatContextOf(opts.context) : null) : o.documentId ? { kind: 'document', documentId: o.documentId } : null
        const made = await o.client.call('specs.agentChats.create', { params: scope, body: startOn ? { context: startOn } : {} }, { idempotencyKey: newKey() })
        if (stopped) return null
        generation++
        set({ chatId: made.chat.id, messages: [], files: filesOf(made.chat.id), chats: [made.chat, ...(state.chats ?? []).filter((c) => c.id !== made.chat.id)] })
        return made.chat.id
      } finally {
        creating = null
      }
    })()
    return creating
  }

  /** A sent question (or answers) and its answer in the open chat; the chat's line in the list follows. */
  const added = (chatId: string, sent: { question: AgentChatMessage; answer: AgentChatMessage }, titleIfNone: string) => {
    const known = new Set(state.messages.map((m) => m.id))
    set({ busy: false, messages: [...state.messages, ...[sent.question, sent.answer].filter((m) => !known.has(m.id))] })
    const title = state.chats?.find((c) => c.id === chatId)?.title || titleIfNone
    touchChat({ id: chatId, title, streaming: sent.answer.status === 'streaming', needsInput: false, messageCount: state.messages.length, updatedAt: sent.answer.createdAt })
    connect(chatId)
  }

  /** A refused question names the item or file it ran into: its chip says so (a file sent meanwhile leaves the box). */
  const markRefused = (chatId: string, refs: readonly DraftReference[], error: unknown) => {
    const reason = detailString(error, 'reason')
    if (reason === 'reference_not_found') {
      const index = detailNumber(error, 'index')
      const gone = index === undefined ? undefined : refs[index]
      if (gone) set({ references: state.references.map((r) => (r.key === gone.key ? { ...r, gone: true } : r)) })
      return
    }
    const attachmentId = detailString(error, 'attachmentId')
    if (!attachmentId) return
    const file = filesOf(chatId).find((f) => f.attachmentId === attachmentId)
    if (!file) return
    if (reason === 'attachment_sent')
      setFiles(
        chatId,
        filesOf(chatId).filter((f) => f.key !== file.key),
      )
    else if (reason === 'attachment_not_found') patchFile(chatId, file.key, { status: 'failed', attachmentId: null, reason: 'gone' })
    else if (reason === 'attachment_not_ready') {
      patchFile(chatId, file.key, { status: 'processing' })
      poll(chatId)
    }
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
      set({ chatId: null, messages: [], opening: false, problem: null, files: [], notices: [] })
      return
    }
    set({ chatId, opening: state.chatId !== chatId || state.messages.length === 0, problem: null, ...(state.chatId !== chatId ? { messages: [], files: filesOf(chatId), notices: [] } : {}) })
    void loadFiles(chatId)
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

    chooseSkill(skill) {
      set({ skill, problem: null })
    },

    async send(opts = {}) {
      const text = state.draft
      if (state.busy || stopped || !text.trim() || streamingAnswer(state.messages)) return false
      // AGT-4.3: the files go when they are ready, and an item the platform said is gone is removed first
      if (filesBusy(state.files) || state.references.some((r) => r.gone)) return false
      set({ busy: true, problem: null })
      let chatId = state.chatId
      const refs = state.references
      const skill = state.skill
      try {
        chatId = await ensureChat(opts)
        if (stopped || !chatId) return false
        const ready = filesOf(chatId).filter((f) => f.status === 'ready' && f.attachmentId !== null)
        const body = {
          text,
          ...(opts.context !== undefined ? { context: opts.context } : {}),
          ...(refs.length > 0 ? { references: refs.map((r) => r.ref) } : {}),
          ...(ready.length > 0 ? { attachmentIds: ready.map((f) => f.attachmentId!) } : {}),
          ...(skill ? { skillId: skill.id } : {}),
        }
        const sent = await o.client.call('specs.agentChats.send', { params: { orgId: o.orgId, chatId }, body }, { idempotencyKey: newKey() })
        if (stopped || state.chatId !== chatId) return false
        // the chips went with the question (a refused or failed file goes too: it can no longer be sent)
        const taken = new Set(ready.map((f) => f.key))
        setFiles(
          chatId,
          filesOf(chatId).filter((f) => !taken.has(f.key) && f.status !== 'refused' && f.status !== 'failed'),
        )
        // AGT-3.2: the skill goes with this question only; one chosen while it was sent stays for the next
        set({ draft: '', references: state.references.filter((r) => !refs.includes(r)), notices: [], ...(state.skill?.id === skill?.id ? { skill: null } : {}) })
        added(chatId, sent, chatTitleOf(text))
        return true
      } catch (error) {
        if (stopped) return false
        // ACC-2: the agent has no AI connection it can use now: the setup card reads why
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        set({ busy: false, problem: problemOf(error, sendProblem) })
        if (chatId) markRefused(chatId, refs, error)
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
        // its files went with it (the platform deleted them)
        for (const f of filesOf(chatId)) aborts.get(f.key)?.abort()
        setFiles(chatId, [])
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
        // TST-2: a role that lost tests.write meanwhile: Create drafts goes away
        const lostTests = codeOf(error) === 'forbidden' && state.messages.some((m) => m.id === messageId && m.proposals.some((p) => p.id === proposalId && p.kind === 'test_cases'))
        set({ busy: false, problem: problemOf(error, applyProblem), ...(lostTests ? { testsWrite: false } : {}) })
        return null
      }
    },

    showProblem(problem) {
      set({ problem })
    },

    addReferences(refs) {
      let list = state.references
      const refused = new Map<ReferenceRefusal, { count: number; label: string }>()
      for (const ref of refs) {
        const out = addReference(list, ref)
        list = out.refs
        if (out.refused) {
          const seen = refused.get(out.refused)
          refused.set(out.refused, { count: (seen?.count ?? 0) + 1, label: seen?.label ?? ref.label })
        }
      }
      const added = list.length - state.references.length
      const notices = [...refused].map(([why, { count, label }]) => ({ key: referenceRefusalKey(why), values: { count, label, max: why === 'tooMany' ? AGENT_CHAT_LIMITS.referencesPerMessage : Math.round(AGENT_CHAT_LIMITS.passageBytes / 1024) } }))
      set({ references: list, notices })
      return added
    },

    removeReference(key) {
      set({ references: state.references.filter((r) => r.key !== key) })
    },

    async addFiles(files, opts = {}) {
      if (stopped || files.length === 0) return
      const notices: AgentProblem[] = []
      const accepted: PickedFile[] = []
      let count = countedFiles(state.files)
      for (const file of files) {
        const refused = fileRefusal(file, count)
        if (refused) notices.push(fileNotice(refused, attachmentNameOf(file.name, 'image.png')))
        else {
          accepted.push(file)
          count++
        }
      }
      set({ notices, problem: null })
      if (accepted.length === 0) return
      let chatId: string | null
      try {
        chatId = await ensureChat(opts)
      } catch (error) {
        if (stopped) return
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        set({ problem: problemOf(error) })
        return
      }
      if (!chatId || stopped) return
      const drafts = accepted.map(
        (file): DraftFile => ({
          key: `f${++fileSeq}`,
          chatId: chatId!,
          attachmentId: null,
          name: attachmentNameOf(file.name, 'image.png'),
          sizeBytes: file.size,
          contentType: knowledgeContentTypeOf(file)!,
          status: 'waiting',
          percent: 0,
          reason: null,
        }),
      )
      setFiles(chatId, [...filesOf(chatId), ...drafts])
      // one at a time, in the order picked
      drafts.forEach((d, i) => {
        uploads = uploads.then(() => upload(d, accepted[i]!))
      })
      await uploads
    },

    async removeFile(key) {
      const file = state.files.find((f) => f.key === key)
      if (!file) return
      aborts.get(key)?.abort()
      setFiles(
        file.chatId,
        filesOf(file.chatId).filter((f) => f.key !== key),
      )
      if (!file.attachmentId) return
      try {
        await o.client.call('specs.agentChats.deleteAttachment', { params: { orgId: o.orgId, chatId: file.chatId, attachmentId: file.attachmentId } })
      } catch (error) {
        // gone already (refused, swept, or the chat deleted): nothing to undo; sent meanwhile: it stays with the chat
        if (stopped || codeOf(error) === 'not_found' || statusOf(error) === 404 || detailString(error, 'reason') === 'attachment_sent') return
        set({ problem: problemOf(error) })
      }
    },

    dismissNotices() {
      if (state.notices.length > 0) set({ notices: [] })
    },

    stop() {
      stopped = true
      closeStream()
      for (const a of aborts.values()) a.abort()
      aborts.clear()
      for (const h of polls.values()) clearTimer(h)
      polls.clear()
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
    store = createChatStore({
      client,
      orgId: scope.orgId,
      projectId: scope.projectId,
      ...(scope.documentId ? { documentId: scope.documentId } : {}),
      // AGT-4.3: a chat's unsent files are read while files may be attached
      filesOn: () => flagsStore.isOn(scope.orgId, 'specs.agent_chat_attachments'),
    })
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
