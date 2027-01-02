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
 *   answer as stored, with its citations and proposals. The stream is opened with `Last-Event-ID` for the answer this
 *   page follows, also the first time: an answer that ended after the page read it, before the stream was open, is sent
 *   too. After a break it is opened again, waiting 1 s and doubling to 15 s; once nothing streams it is closed.
 * - `cancel()`, `remove(id)` and `apply(messageId, proposalId, confirm?)` are the chat's buttons. Nothing here changes a
 *   document: Suggest this change, Create, Rename, Move and Delete run as the person on the server (a move or a delete
 *   with `confirm` once the person confirmed it in its dialog, AGT-2.2). A proposal applied meanwhile (another tab)
 *   answers 409 `proposal_applied`, and the chat is read again so that the proposal shows what was made.
 * - AGT-3.2: `chooseSkill(skill)` sets the skill the next question carries (`skillId`); a sent question clears it, a
 *   refused one keeps it with the problem (`skill_not_found`: the skill is gone or no longer theirs).
 * - TST-2: once the open chat shows a `test_cases` proposal, the person's tests rights are read once
 *   (`specs.testCases.list`'s `allowed`): Create drafts shows only with `tests.write` (`testsWrite`).
 * - GRN-2: `answer(answers)` sends the answers to the Questions card of the chat's last answer, or its skip, as the
 *   person's next message (the server writes its text); a card answered meanwhile (another tab) answers 409
 *   `questions_closed` (or `turn_in_progress` while the turn the answers started still runs), and the chat is read again
 *   so that the card shows what was sent. The chat list's `needsInput`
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
 * - AGT-5: the person's history. The list holds pinned chats first and leaves archived ones out unless
 *   `setShowArchived(true)`; `loadMore()` reads its next page, and a list read again keeps as many chats as it showed.
 *   `update(chatId, { title | pinned | archived })` is the chat menu's Rename, Pin and Archive (and their undoing);
 *   `download(chatId)` saves the chat as Markdown (`specs.agentChats.export`, in the browser's time zone). Each chat
 *   says whether it is `unread`: the store marks a chat read (`specs.agentChats.read`) when it opens unread, and when
 *   its answer ends while a view shows it (`attach()`: the drawer or the Agent page is on screen, and the browser tab
 *   is visible); otherwise the answer leaves it unread. While a view shows the list and another chat's answer is being
 *   written, the list is read again every 5 seconds, and once more each time the browser tab comes back into view.
 * - One person with two tabs, or a phone and a computer: what this page does in a chat it tells the other tabs (`tabs.ts`), and what another
 *   tab did is read again at once, or when somebody looks at this one. Coming back into view (or into the window) also reads the open chat
 *   again when the list says that it went on without this page, and a question refused with `turn_in_progress` shows the answer that is
 *   being written elsewhere. An answer to a send that counts more messages than the page has reads the chat again too.
 * - AGT-7: `chooseModel(choice)` is the question box's Model: for the open chat it is a change of the chat
 *   (`update(chatId, { model })`); before the first question it is kept (`model`) and the chat starts with it, while
 *   choosing a model is on (`modelsOn`). It stays for the next new chat. Null is the organisation's default.
 * - AGT-9: while an answer streams, `send(opts, 'queue')` keeps the question waiting for it (with its chips, files and
 *   skill) and `send(opts, 'steer')` adds text only to the answer being written; at most 3 wait
 *   (`AGENT_CHAT_LIMITS.queuedPerChat`). When the answer ends and one waited, the chat is read again (the platform
 *   started the next turn as the answer ended), and every 5 s for a minute while one still waits and nothing streams.
 *   `removeQueued(messageId)` takes back one that waits, or one that could not start; its files go back to the box.
 * - GRN-7: `setPlanFirst(on)` is the box's **Plan first** switch: while it is on (and `planOn`, the kill switch), each
 *   question is sent with `planOnly` (queued ones too; never a steer, never the answers to a card). It is remembered per
 *   chat: as set on this page, otherwise as the chat's last question was sent (so it survives a reload). A new chat
 *   starts with it off; set before the first question, it goes with the chat that question starts.
 * - LIV-2: what an answer did (`steps`, by the answer's id) comes with the stream, `step` `{ messageId, seq, step }` when a
 *   step starts and when it ends and `todo` `{ messageId, seq, todo }` with the agent's to-do list as it is now; of an answer
 *   that this page did not follow from its start, `readSteps(messageId)` reads them (`specs.agentChats.steps`). While the
 *   stream is broken for longer than a moment, or the browser is offline, `connectingAgain` says so; a stream that brings
 *   nothing for a minute (the platform sends a sign of life every 25 s) is broken too, and is opened again.
 * - A tab that nobody sees gives its stream back after three seconds, and goes on where it was as soon as somebody looks at it: a browser
 *   opens six connections to a server that speaks HTTP/1.1, for all its tabs together, so six answers in six tabs left none for a seventh.
 * - LIV-6: `readMemory()` reads how much of the open chat its agent still knows (`memory`), once for each state of the chat;
 *   the view asks for it. `goOn(chatId)` has the platform make a chat that goes on from that one and opens it:
 *   its first answer, the summary, streams like any other. `correctSummary(text)` changes it before the first question,
 *   `declineGoOn()` is **Not now**.
 * - LIV-4: the answer's helpers come the same way, `helper` `{ messageId, seq, helper }` with one as it is now. What one told the
 *   agent is read when its card is opened (`readHelper`), once; `stopHelper` ends one alone. Both are kept in `helperNotes`.
 */
import { AGENT_CHAT_LIMITS, createIdempotencyKey, type AgentChat, type AgentChatAttachment, type AgentChatContext, type AgentChatDelivery, type AgentChatHelperEvent, type AgentChatMemory, type AgentChatMessage, type AgentChatMessageContext, type AgentChatModelChoice, type AgentChatProposal, type AgentChatStep, type AgentChatStepEvent, type AgentChatTask, type AgentChatTodoEvent, type AgentWrittenPage, type ApplyAgentChatProposalBody, type DepthCheck, type KnowledgeReadingNote, type ModelWord, type PlatformClient, type UpdateAgentChatBody } from '@nexgile/platform-client'
import { writtenSince } from '@nexgile/ui/after-sending'
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { hashInWorker } from '../../../host/files/hash'
import { xhrPut, type PutOptions, type UploadFile } from '../../../host/files/signed-request'
import { restUnseen, SIGHT_OF_TAB } from '../../../notifications/out-of-sight'
import { readSse, type SseEvent } from '../../../notifications/sse'
import { FULL_MS, isFull, StreamWay, streamWay } from '../../../notifications/stream-way'
import { codeOf, detailNumber, detailString, statusOf } from '../../../shell/errors'
import { PhotoUnreadable, photoToSend, sentAs } from '../../../host/files/photos'
import { flagsStore } from '../../../shell/flags'
import { keepsWords } from '../../../shell/new-build'
import { saveBlobAs } from '../../../settings/audit-export'
import { knowledgeContentTypeOf } from '../../knowledge/model'
import { unlessGone } from '../../specs-errors'
import type { AgentProblem } from '../model'
import { noteAgentRefusal } from '../readiness'
import { announceAppliedProposal } from './applied'
import { shownSummary, unusedCorrection } from './chat-memory'
import { helperKey, isHelperOver, withHelper, type HelperNote } from './helpers'
import { browserTimeZone, chatFileName } from './history'
import { keepWords, takeWords } from './kept-words'
import { asWritten, NO_STEPS, withStep, withStepsRead, type AnswerSteps } from './progress'
import { aboutChat, applyProblem, chatProblem, draftToAskAgain, historyProblem, openProblem, sendProblem } from './model'
import { mayApply } from './proposals'
import type { CardAnswers } from './questions'
import { addReference, ATTACHMENT_MAX_MB, attachmentNameOf, fileRefusal, fileRefusalKey, referenceRefusalKey, type DraftReference, type FileRefusal, type ReferenceRefusal } from './references'
import type { ChatSkill } from './skill-menu'
import { chatTabs, type ChatTabs } from './tabs'
import { pageWrittenHere } from './work'

export const RECONNECT_MS = 1_000
export const RECONNECT_MAX_MS = 15_000
/** LIV-2: a break shorter than this is not said; and how long a stream may bring nothing before it counts as broken. */
export const BREAK_SAID_AFTER_MS = 2_500
export const STREAM_SILENCE_MS = 60_000
/** AGT-4.3: how soon a file being converted is asked about again, at first and at most, and for how long in all. */
export const FILE_POLL_MS = 1_000
export const FILE_POLL_MAX_MS = 5_000
export const FILE_POLL_GIVE_UP_MS = 10 * 60_000
/** AGT-5: how often the list is read again while a view shows it and an answer of another chat is being written. */
export const LIST_POLL_MS = 5_000
/** What another tab changed is read again this much later, while this page is busy itself. */
export const CATCH_UP_MS = 500
/** Back in the window: the list is read again when its last reading is older than this. */
export const FOCUS_READ_MS = 10_000
/** AGT-9: a message still waits while nothing streams (another instance starts it): the chat is read again this often, this many times. */
export const QUEUE_FOLLOW_MS = 5_000
export const QUEUE_FOLLOW_TRIES = 12
/** LIV-6: how much the agent still knows could not be read: tried again after this, then twice as long each time, up to a minute. */
export const MEMORY_RETRY_MS = 5_000
const MEMORY_RETRY_MAX_MS = 60_000
/** The list's first page, and at most what a list read again keeps. */
const LIST_PAGE = 30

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
   * `too_large`, `convert_error`, `needs_password`, `rights_protected`) or the box's (`upload`, `disabled`, `quota`, `tooFast`, `chatGone`, `gone`).
   */
  reason: string | null
  /** DRD-1: what reading it left out, once it is `ready` (no text, little text); absent when there is nothing to say. */
  readingReport?: KnowledgeReadingNote[]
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

/** A file that did not arrive (its upload or its reading failed, or it was refused): the question waits until it is taken out. */
export function filesFailed(files: readonly DraftFile[]): boolean {
  return files.some((f) => f.status === 'refused' || f.status === 'failed' || f.status === 'interrupted')
}

/** DRD-1: a file's reading notes, when it has any. */
const readingOf = (a: AgentChatAttachment): Pick<DraftFile, 'readingReport'> => (a.readingReport?.length > 0 ? { readingReport: a.readingReport } : {})

export interface ChatState {
  /** The chats of the scope, newest first; undefined until the first read answered. */
  chats: AgentChat[] | undefined
  /** The chats could not be read yet: `chats` is empty and nobody knows whether there are any. */
  chatsFailed?: boolean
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
  /** AGT-5: the open chat as last read (an archived one stays here while the list leaves it out). */
  current?: AgentChat | null
  /** AGT-5: the list holds archived chats too. */
  showArchived?: boolean
  /** AGT-5: the list's next page, when there is one. */
  nextCursor?: string | null
  /** AGT-5: the next page is being read. */
  loadingMore?: boolean
  /** AGT-7: the model a new chat starts with (null or absent: the organisation's default); an open chat has its own. */
  model?: AgentChatModelChoice | null
  /** TIM-2: the word that a new chat starts with, when no model is named; null or absent: Recommended. */
  modelWord?: ModelWord | null
  /** GRN-7: the **Plan first** switch of the open chat (or of the new chat); absent: off. */
  planFirst?: boolean
  /** LIV-2: what the open chat's answers did, by the answer's id, as far as this page read it. */
  steps?: Readonly<Record<string, AnswerSteps>>
  /** LIV-4: what each helper of the open chat's answers told, once somebody opened its card, and the stops pressed (`helperKey`). */
  helperNotes?: Readonly<Record<string, HelperNote>>
  /** LIV-2: the stream of the answer being written is broken, and is opened again. */
  connectingAgain?: boolean
  /** LIV-6: how much of the open chat its agent still knows; null: it could not be read; absent: not read yet. */
  memory?: AgentChatMemory | null
  /** LIV-6: the chat for which the platform makes one that goes on from it. */
  goingOnFrom?: string | null
  /** LIV-6: by chat, the summary that is being corrected, as it stands in its form: kept while the panel is closed or another chat is open. */
  summaryDrafts?: Readonly<Record<string, string>>
}

/** AGT-5: `download` saves the chat as Markdown (absent: Download is not offered). */
export type ChatClient = Pick<PlatformClient, 'call' | 'events'> & Partial<Pick<PlatformClient, 'download'>>

export interface ChatStoreOptions {
  client: ChatClient
  orgId: string
  projectId: string
  /** The editor's panel: chats of this document, and new chats start on it. */
  documentId?: string | null
  /** What stood in the box before the app was loaded again (`kept-words.ts`). */
  kept?: Partial<ChatState>
  newKey?: () => string
  setTimer?: (fn: () => void, ms: number) => unknown
  /** Whether streams come through to this browser. */
  way?: StreamWay
  clearTimer?: (handle: unknown) => void
  /** AGT-4.3: files may be attached (the kill switch's answer): a chat's unsent files are read when it opens. */
  filesOn?: () => boolean
  /** AGT-7: a model may be chosen (the kill switch's answer; absent: yes): a new chat starts with the one chosen. */
  modelsOn?: () => boolean
  /** TIM-2: a chat may have a word (`specs.full_depth`; absent: no): a new chat starts with the one chosen. */
  wordsOn?: () => boolean
  /** GRN-7: Plan first may be used (the kill switch's answer; absent: yes): a question is sent with `planOnly` only then. */
  planOn?: () => boolean
  /** AGT-4.3: the upload's steps (tests). */
  hash?: (file: UploadFile) => Promise<string>
  put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void>
  /** AGT-5: saves a downloaded chat (tests); a download link by default. */
  save?: (blob: Blob, fileName: string) => void
  /** AGT-5: whether the person can see the page now (tests); the browser tab's visibility by default. */
  visible?: () => boolean
  /** Calls when the page comes into view or goes out of it (tests); `visibilitychange` by default. */
  onSight?: (then: () => void) => () => void
  /** LIV-2: where `online` and `offline` are said (tests); the window by default. */
  network?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null
  /** The person's other tabs (`tabs.ts`); absent: none. */
  tabs?: ChatTabs
  now?: () => number
}

export interface ChatStore {
  snapshot(): ChatState
  subscribe(listener: () => void): () => void
  load(): Promise<void>
  open(chatId: string | null): Promise<void>
  /** DPH-5: where the check of an answer's pages is now. */
  putDepth(messageId: string, depth: DepthCheck): void
  /** Reads the open chat again, as another tab's change does: what stands in the box and its problem stay. */
  readAgain(): Promise<void>
  setDraft(text: string): void
  /** AGT-3.2: the skill the next question carries (null: none). */
  chooseSkill(skill: ChatSkill | null): void
  /** What a button filled in is for (`task` of the send), while the box still begins with its request. */
  setTask(task: { task: AgentChatTask; request: string } | null): void
  /** AGT-7: the open chat's model, or the one a new chat starts with (null: the default); a refusal's sentence is the caller's. */
  chooseModel(choice: AgentChatModelChoice | null): Promise<HistoryOutcome>
  /** TIM-2: the same for a word, in place of a named model. */
  chooseWord(word: ModelWord): Promise<HistoryOutcome>
  /** AGT-9: `delivery` while an answer streams: wait for it (`queue`) or go into it (`steer`, text only). */
  send(opts?: SendOptions, delivery?: AgentChatDelivery): Promise<boolean>
  /** TRC-9: asks the open chat something of its own (to write again without a source): what is in the box stays there. Waits for an answer that streams. `about`: HLP-2, what it is for and which page. */
  ask(text: string, about?: { task?: AgentChatTask; context?: AgentChatMessageContext }): Promise<boolean>
  /** GRN-7: the **Plan first** switch of the open chat (or of the new chat). */
  setPlanFirst(on: boolean): void
  /** AGT-9: takes back a message that waits for the answer, or one that could not start; false when refused. */
  removeQueued(messageId: string): Promise<boolean>
  /** TIM-4: gives a question whose answer waits in line for a workspace other words. Null when it has them, otherwise why not; the chat then shows the words it has now. */
  changeWaiting(messageId: string, text: string): Promise<AgentProblem | null>
  /** TIM-4: words that somebody typed for such a question when its answer began: they go into the box, and nothing is lost. */
  keepWords(text: string): void
  /** GRN-2: the answers to the open Questions card, or its skip. */
  answer(answers: CardAnswers): Promise<boolean>
  cancel(): Promise<void>
  remove(chatId: string): Promise<boolean>
  /** AGT-2.2: `confirm` once the person confirmed a move or a delete in its dialog. HLP-2: `change`, the card of a new change as the person changed it. */
  apply(messageId: string, proposalId: string, confirm?: boolean, change?: ApplyAgentChatProposalBody['change']): Promise<AgentChatProposal | null>
  /** Takes back what a card made or changed, where nobody worked on it since. */
  takeBack(messageId: string, proposalId: string): Promise<AgentChatProposal | null>
  showProblem(problem: AgentProblem | null): void
  /** AGT-4.3: adds chips (each once); answers how many were added, and says in `notices` why others were not. */
  addReferences(refs: readonly DraftReference[]): number
  removeReference(key: string): void
  /** AGT-4.3: attaches files to the open chat (started first when none is open, on `opts`'s context as a question would). */
  addFiles(files: readonly PickedFile[], opts?: SendOptions): Promise<void>
  removeFile(key: string): Promise<void>
  dismissNotices(): void
  /** AGT-5: the list with archived chats too, or without them. */
  setShowArchived(on: boolean): Promise<void>
  /** AGT-5: the list's next page. */
  loadMore(): Promise<void>
  /** AGT-5: Rename, Pin and Archive (and their undoing); a refusal's sentence is the caller's to show. */
  update(chatId: string, change: UpdateAgentChatBody): Promise<HistoryOutcome>
  /** AGT-5: the chat as a Markdown file, saved by the browser; a refusal's sentence is the caller's to show. */
  download(chatId: string): Promise<HistoryOutcome>
  /** AGT-5: the person read the chat (its answers so far). */
  markRead(chatId: string): Promise<void>
  /** LIV-2: reads what an answer of the open chat did, as far as this page does not have it. */
  readSteps(messageId: string): Promise<void>
  /** LIV-4: reads what a helper of an answer of the open chat told the agent. */
  readHelper(messageId: string, helperId: string): Promise<void>
  /** LIV-4: ends one helper of the answer being written; the others and the answer go on. */
  stopHelper(messageId: string, helperId: string): Promise<void>
  /** LIV-6: reads how much of the open chat its agent still knows, once for each state of the chat (`memoryKey`). */
  readMemory(): Promise<void>
  /** LIV-6: goes on in a new chat, which begins with a summary of `chatId`, and opens it while the person is still where they pressed. */
  goOn(chatId: string, at?: 'question'): Promise<boolean>
  /** LIV-6: the person does not want to go on in a new chat now: the open chat does not offer it again. */
  declineGoOn(): Promise<void>
  /** LIV-6: what stands in the form of the open chat's summary; null closes the form. */
  setSummaryDraft(text: string | null): void
  /** LIV-6: the summary with which the open chat begins, as the person corrected it; a refusal's sentence is the caller's to show. */
  correctSummary(text: string): Promise<HistoryOutcome>
  /** AGT-5: a view shows the store (the drawer, the Agent page); answers that end then are read. Returns its release. */
  attach(): () => void
  stop(): void
}

/** AGT-5: what a Rename, Pin, Archive or Download came to: done, or refused with a sentence (null: nothing to say). */
export interface HistoryOutcome {
  ok: boolean
  problem: AgentProblem | null
}

export interface SendOptions {
  /**
   * AGT-1: what the question is about (the drawer's chip): absent, the chat's own; null, nothing in particular. A new
   * chat is started on it (without a document's selected passage, which belongs to the question).
   */
  context?: AgentChatMessageContext | null
  /** NXT-2: these models answer it together, in place of the one of the chat. The skill, Plan first and what a button asked for stay behind. */
  several?: { models: AgentChatModelChoice[] }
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

/** AGT-9: the open chat's messages that wait for the answer, oldest first. */
export function waitingMessages(messages: readonly AgentChatMessage[]): AgentChatMessage[] {
  return messages.filter((m) => m.role === 'person' && m.status === 'queued')
}

/**
 * GRN-7: whether a chat's last question was sent with Plan first (the answers to a card and a steer are not questions):
 * the switch as a chat opened again shows it.
 */
export function lastQuestionPlanned(messages: readonly AgentChatMessage[]): boolean {
  const question = [...messages].reverse().find((m) => m.role === 'person' && !m.answers && m.delivery !== 'steer')
  return question?.planOnly === true
}

/** AGT-9: a steer carries text only: nothing else may be in the box (chips, files, a skill). */
export function steerable(state: Pick<ChatState, 'references' | 'files' | 'skill'>): boolean {
  return state.references.length === 0 && state.files.length === 0 && state.skill === null
}

/** LIV-6: what the agent knows of the open chat changes with it: with each question and answer, with the model that answers and with a corrected summary. Null while there is nothing to ask. */
export function memoryKey(state: Pick<ChatState, 'chatId' | 'opening' | 'messages' | 'current'>): string | null {
  if (state.chatId === null || state.opening || state.messages.length === 0) return null
  const said = state.messages.filter((m) => m.status !== 'queued')
  const { model, modelWord } = (state.current?.id === state.chatId ? state.current : null) ?? { model: null }
  return [state.chatId, said.length, streamingAnswer(said) !== null, said.at(-1)?.status, model?.connection, model?.model, modelWord, said.findLast((m) => m.summary)?.editedAt].join(' ')
}

interface DeltaData {
  messageId: string
  seq: number
  offset: number
  text: string
  /** RPO-5.1: what the answer read of the code, when that changed. */
  codeRead?: AgentChatMessage['codeRead']
  /** TIM-1: of a request to write: how far it is, and what it proposed so far. */
  work?: AgentChatMessage['work']
  proposals?: AgentChatMessage['proposals']
  /** NXT-2: how far several models are that answer together. */
  several?: AgentChatMessage['several']
}

function parse(data: string): unknown {
  try {
    return JSON.parse(data) as unknown
  } catch {
    return null
  }
}

/** LIV-2: a step that started or ended, or the to-do list as it is now. */
function isStep(v: unknown): v is AgentChatStepEvent {
  const d = v as AgentChatStepEvent | null
  return !!d && typeof d.messageId === 'string' && typeof d.step?.position === 'number' && typeof d.step.name === 'string'
}

function isTodo(v: unknown): v is AgentChatTodoEvent {
  const d = v as AgentChatTodoEvent | null
  return !!d && typeof d.messageId === 'string' && Array.isArray(d.todo?.lines)
}

/** LIV-4: a helper of the answer as it is now. */
function isHelper(v: unknown): v is AgentChatHelperEvent {
  const d = v as AgentChatHelperEvent | null
  return !!d && typeof d.messageId === 'string' && typeof d.helper?.id === 'string' && typeof d.helper.state === 'string'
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
  if (code === 'unsupported_media_type' || statusOf(error) === 415) return detailString(error, 'reason') === 'cannot_read_here' ? 'cannotReadHere' : 'type'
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

/** What a model is shown at most (`SPECS_MCP_LIMITS`, which a test compares). Of a moving picture it sees one. */
export const SHOWN = { bytes: 3_750_000, side: 8000, isStill: true } as const
class TooLarge extends Error {}

function fileNotice(refused: FileRefusal, name: string): AgentProblem {
  return { key: fileRefusalKey(refused), values: { name, max: refused === 'tooMany' ? AGENT_CHAT_LIMITS.attachmentsPerMessage : ATTACHMENT_MAX_MB } }
}

export function createChatStore(o: ChatStoreOptions): ChatStore {
  const way = o.way ?? streamWay
  /** The platform has no place for one more stream of this person. */
  const full = new StreamWay({ againMs: FULL_MS })
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const newKey = o.newKey ?? createIdempotencyKey
  const listeners = new Set<() => void>()
  let state: ChatState = {
    chats: undefined,
    chatId: null,
    messages: [],
    opening: false,
    busy: false,
    draft: '',
    skill: null,
    problem: null,
    references: [],
    files: [],
    notices: [],
    testsWrite: null,
    current: null,
    showArchived: false,
    nextCursor: null,
    loadingMore: false,
    model: null,
    modelWord: null,
    planFirst: false,
    steps: {},
    helperNotes: {},
    connectingAgain: false,
    ...o.kept,
  }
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
  // LIV-2: a break of the stream is said once it lasts; a stream that brings nothing for long counts as broken
  let breakSaid: unknown = null
  let silence: unknown = null
  const network = o.network !== undefined ? o.network : typeof window === 'undefined' ? null : window
  // AGT-9: the chat is read again while a message waits and nothing streams
  let queueFollow: unknown = null
  /** LIV-6: the state of the chat for which `memory` was read, or is being read. */
  let memoryRead: string | null = null
  let memoryRetry: unknown = null
  let memoryWait = MEMORY_RETRY_MS
  // AGT-5: the views that show the store now, the list's own reads, and the chats this page marked read
  let viewers = 0
  const visible = o.visible ?? SIGHT_OF_TAB.isSeen
  /** A tab that nobody sees holds no stream. */
  const rest = restUnseen(
    { sleep: () => closeStream(), wake: () => void (state.chatId && connect(state.chatId)) },
    { sight: { isSeen: visible, onChange: o.onSight ?? SIGHT_OF_TAB.onChange }, setTimer, clearTimer },
  )
  const viewing = () => viewers > 0 && visible()
  let listPoll: unknown = null
  let listGen = 0
  let readSeq = 0
  /** What the list's last read failed with, as it is shown: the next read that works takes it away again. */
  let listProblem: AgentProblem | null = null
  const readAt = new Map<string, number>()
  /** The chats whose mark "read" is on its way: a list the server wrote before it came still calls them unread. */
  const beingRead = new Map<string, number>()
  /** The chats that this page began, changed or deleted: a list that was asked for before that does not know it. */
  const changedAt = new Map<string, number>()
  const changedHere = (chatId: string) => void changedAt.set(chatId, ++readSeq)
  const now = o.now ?? Date.now
  /** The chats that another tab changed and this page did not read again yet. */
  const behind = new Set<string>()
  let catchUpLater: unknown = null
  let listReadAt = 0
  const tellTabs = (chatId: string, deleted = false) => o.tabs?.tell({ orgId: o.orgId, projectId: o.projectId, chatId, ...(deleted ? { deleted } : {}) })
  // GRN-7: the Plan first switch as set on this page, per chat; and the new chat's, until its first question starts it
  const planByChat = new Map<string, boolean>()
  let newChatPlan = false
  // what the button that filled in the box asks for
  let task: { task: AgentChatTask; request: string } | null = null
  const planFirstOf = (chatId: string, messages: readonly AgentChatMessage[]) => planByChat.get(chatId) ?? lastQuestionPlanned(messages)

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
  const problemOf = (error: unknown, of: (error: unknown) => AgentProblem = chatProblem, at?: AgentProblem['at']): AgentProblem | null => {
    const p = of(error)
    return p.silent ? null : at ? { ...p, at } : p
  }

  const replaceMessage = (m: AgentChatMessage) => {
    const at = state.messages.findIndex((x) => x.id === m.id)
    set({ messages: at === -1 ? [...state.messages, m] : state.messages.map((x, i) => (i === at ? m : x)) })
  }
  const touchChat = (patch: Partial<AgentChat> & { id: string }) => {
    const current = state.current?.id === patch.id ? { current: { ...state.current, ...patch } } : {}
    const at = state.chats ? state.chats.findIndex((c) => c.id === patch.id) : -1
    if (at === -1 && !current.current) return
    set({ ...(at !== -1 && state.chats ? { chats: state.chats.map((c, i) => (i === at ? { ...c, ...patch } : c)) } : {}), ...current })
  }

  /** AGT-5: the person read the chat: marked here at once, and on the server (a failed mark comes back with the list). */
  const markRead = async (chatId: string) => {
    readAt.set(chatId, ++readSeq)
    beingRead.set(chatId, (beingRead.get(chatId) ?? 0) + 1)
    touchChat({ id: chatId, unread: false })
    try {
      await o.client.call('specs.agentChats.read', { params: { orgId: o.orgId, chatId } })
    } catch {
      // the next list says it again
    } finally {
      const left = (beingRead.get(chatId) ?? 1) - 1
      if (left > 0) beingRead.set(chatId, left)
      else beingRead.delete(chatId)
    }
  }

  const stopWaitingForStream = () => {
    if (retry !== null) clearTimer(retry)
    retry = null
    if (silence !== null) clearTimer(silence)
    silence = null
  }
  const closeStream = () => {
    stopWaitingForStream()
    stream?.abort.abort()
    stream = null
    connected()
  }

  /** LIV-2: the stream is open, or nothing needs it any more. */
  const connected = () => {
    if (breakSaid !== null) clearTimer(breakSaid)
    breakSaid = null
    if (state.connectingAgain) set({ connectingAgain: false })
  }
  /** LIV-2: the stream broke while an answer is written: said when it lasts, at once when the browser says that it is offline. */
  const broken = (now = false) => {
    if (state.connectingAgain || (breakSaid !== null && !now)) return
    if (breakSaid !== null) clearTimer(breakSaid)
    breakSaid = null
    if (now) set({ connectingAgain: true })
    else
      breakSaid = setTimer(() => {
        breakSaid = null
        if (!stopped && streamingAnswer(state.messages)) set({ connectingAgain: true })
      }, BREAK_SAID_AFTER_MS)
  }

  // ---- LIV-2: what an answer did ----

  const stepsOf = (messageId: string): AnswerSteps => state.steps?.[messageId] ?? NO_STEPS
  const setSteps = (messageId: string, steps: AnswerSteps) => set({ steps: { ...state.steps, [messageId]: steps } })
  const readSteps = async (messageId: string) => {
    const chatId = state.chatId
    if (!chatId || stopped || stepsOf(messageId).reading) return
    setSteps(messageId, { ...stepsOf(messageId), reading: true, failed: false })
    try {
      let cursor: string | null = null
      do {
        const page: { items: AgentChatStep[]; nextCursor: string | null } = await o.client.call('specs.agentChats.steps', { params: { orgId: o.orgId, chatId, messageId }, query: cursor ? { cursor } : {} })
        if (stopped || state.chatId !== chatId) return
        setSteps(messageId, withStepsRead(stepsOf(messageId), page.items, page.nextCursor === null))
        cursor = page.nextCursor
      } while (cursor)
    } catch {
      // the steps are an extra: the answer stands without them, and the list offers to read them again
      if (!stopped && state.chatId === chatId) setSteps(messageId, { ...stepsOf(messageId), reading: false, failed: true })
    }
  }

  // ---- LIV-4: the helpers of an answer ----

  const noteOf = (key: string): HelperNote => state.helperNotes?.[key] ?? {}
  const setNote = (key: string, note: HelperNote) => set({ helperNotes: { ...state.helperNotes, [key]: note } })
  const readHelper = async (messageId: string, helperId: string) => {
    const chatId = state.chatId
    const key = helperKey(messageId, helperId)
    const known = noteOf(key).result?.status
    if (!chatId || stopped || known === 'reading' || known === 'ready') return
    setNote(key, { ...noteOf(key), result: { status: 'reading' } })
    try {
      const { result, citations } = await o.client.call('specs.agentChats.helper', { params: { orgId: o.orgId, chatId, messageId, helperId } })
      if (!stopped && state.chatId === chatId) setNote(key, { ...noteOf(key), result: { status: 'ready', told: { result, citations } } })
    } catch {
      if (!stopped && state.chatId === chatId) setNote(key, { ...noteOf(key), result: { status: 'failed' } })
    }
  }
  const stopHelper = async (messageId: string, helperId: string) => {
    const chatId = state.chatId
    const key = helperKey(messageId, helperId)
    if (!chatId || stopped || noteOf(key).stop === 'asked') return
    setNote(key, { ...noteOf(key), stop: 'asked' })
    try {
      const { stopped: isStopped, helper } = await o.client.call('specs.agentChats.stopHelper', { params: { orgId: o.orgId, chatId, messageId, helperId } })
      if (stopped || state.chatId !== chatId) return
      // told to stop: the stream says when it has. One that had ended already is shown as it ended; one that still works after
      // all was not reached.
      if (isStopped) return
      setHelper(messageId, helper)
      if (!isHelperOver(helper)) setNote(key, { ...noteOf(key), stop: 'failed' })
    } catch {
      if (!stopped && state.chatId === chatId) setNote(key, { ...noteOf(key), stop: 'failed' })
    }
  }
  const setHelper = (messageId: string, helper: AgentChatHelperEvent['helper']) => {
    const message = state.messages.find((m) => m.id === messageId)
    if (message) replaceMessage(withHelper(message, helper))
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
        // a gap: the next stream starts at what this page has, so it sends the whole text again
        lastEventId = null
        closeStream()
        connect(chatId)
        return
      }
      const codeRead = data.codeRead && Array.isArray(data.codeRead.opened) ? data.codeRead : undefined
      // TIM-4: another tab gave the question that waits other words
      const isChanged = codeRead?.wait?.changed !== undefined && codeRead.wait.changed !== m.codeRead?.wait?.changed
      replaceMessage({
        ...m,
        text,
        seq: data.seq,
        ...(codeRead ? { codeRead } : {}),
        // TIM-1: how far a request to write is, and what it made so far
        ...(data.work && Array.isArray(data.work.pages) ? { work: data.work } : {}),
        ...(Array.isArray(data.proposals) ? { proposals: data.proposals } : {}),
        // NXT-2: how many answered, and how many judged
        ...(data.several && typeof data.several.step === 'string' ? { several: data.several } : {}),
      })
      if (isChanged) void open(chatId)
      return
    }
    if ((e.event === 'step' && isStep(data)) || (e.event === 'todo' && isTodo(data)) || (e.event === 'helper' && isHelper(data))) {
      const m = state.messages.find((x) => x.id === data.messageId)
      if (!m) {
        void open(chatId)
        return
      }
      if (m.status !== 'streaming') return
      if ('todo' in data) replaceMessage({ ...m, todo: data.todo })
      else if ('helper' in data) replaceMessage(withHelper(m, data.helper))
      else set({ steps: { ...state.steps, [m.id]: withStep(stepsOf(m.id), data.step) }, messages: state.messages.map((x) => (x.id === m.id ? { ...x, stepCount: Math.max(x.stepCount ?? 0, data.step.position) } : x)) })
      return
    }
    if (e.event === 'done') {
      const message = (data as { message?: AgentChatMessage } | null)?.message
      if (!message || typeof message.id !== 'string') return
      endedAnswer(message)
      if (!streamingAnswer(state.messages)) {
        // GRN-2: an answer that ends with a card waits for the person
        touchChat({ id: chatId, streaming: false, needsInput: message.role === 'agent' && message.status === 'done' && ((message.questions?.length ?? 0) > 0 || message.taken !== undefined), ...(message.finishedAt ? { updatedAt: message.finishedAt } : {}) })
        // AGT-5: an answer that ended (not canceled) is read when a view shows it, and unread otherwise
        if (message.role === 'agent' && message.status !== 'canceled') {
          if (viewing()) void markRead(chatId)
          else touchChat({ id: chatId, unread: true })
        }
        closeStream()
        // AGT-9: the message that waited for it started as the answer ended
        if (waitingMessages(state.messages).length > 0) followQueue(chatId)
      }
    }
  }

  /** An answer ended, as the platform stored it; what still went on in it ended with it, and is read again when somebody looks. */
  const endedAnswer = (message: AgentChatMessage) => {
    replaceMessage(message)
    const steps = state.steps?.[message.id]
    if (steps && message.status !== 'streaming') setSteps(message.id, asWritten(steps))
  }

  /** AGT-9: reads the chat again (its next answer, or why a waiting message could not start), and again while one still waits. */
  const followQueue = (chatId: string, tries = 0) => {
    if (queueFollow !== null) clearTimer(queueFollow)
    queueFollow = null
    void (async () => {
      if (stopped || state.chatId !== chatId) return
      const problem = state.problem
      await open(chatId)
      if (stopped || state.chatId !== chatId) return
      if (problem && !state.problem) set({ problem })
      if (streamingAnswer(state.messages) || waitingMessages(state.messages).length === 0 || tries + 1 >= QUEUE_FOLLOW_TRIES) return
      queueFollow = setTimer(() => {
        queueFollow = null
        followQueue(chatId, tries + 1)
      }, QUEUE_FOLLOW_MS)
    })()
  }

  const connect = (chatId: string) => {
    const answer = streamingAnswer(state.messages)
    if (stopped || stream || rest.isAsleep() || !answer) return
    const abort = new AbortController()
    stream = { chatId, abort }
    let hasCome = false
    /** LIV-2: the stream brought something: it is alive for the next minute. The first thing comes at once, or something on the way holds it back. */
    const alive = () => {
      if (abort.signal.aborted) return
      if (silence !== null) clearTimer(silence)
      silence = setTimer(() => {
        silence = null
        if (stream?.abort !== abort) return
        if (!hasCome) way.held()
        openAgain(chatId)
      }, hasCome ? STREAM_SILENCE_MS : way.times.greetedMs)
    }
    void (async () => {
      let gone = false
      try {
        if (way.isHeld() || full.isHeld()) {
          await look(chatId, abort.signal)
          if (stream?.abort !== abort) return
          stream = null
          retry = setTimer(() => {
            retry = null
            connect(chatId)
          }, way.times.askEveryMs)
          return
        }
        alive()
        const res = await o.client.events('specs.agentChats.events', { params: { orgId: o.orgId, chatId } }, { signal: abort.signal, lastEventId: lastEventId ?? `${answer.id}:${answer.seq}` })
        if (abort.signal.aborted) return
        delay = RECONNECT_MS
        connected()
        const onData = () => {
          hasCome = true
          way.free()
          alive()
          // the browser may say that it is offline while the platform is reached all the same
          connected()
        }
        if (res.body) await readSse(res.body, { onEvent: (e) => onEvent(chatId, e), onData }, abort.signal)
      } catch (error) {
        if (abort.signal.aborted) return
        way.free()
        full.free()
        if (isFull(error)) full.held()
        const problem = openProblem(error)
        // the chat (or access to it) is gone, or the session ended: nothing more to read
        gone = problem.key === 'specs.agent.chat.errors.chatGone' || problem.key === 'specs.agent.errors.forbidden' || problem.silent === true
        if (gone && !problem.silent) set({ problem })
      }
      if (stream?.abort !== abort) return
      stream = null
      if (silence !== null) clearTimer(silence)
      silence = null
      if (stopped || gone || abort.signal.aborted || state.chatId !== chatId || !streamingAnswer(state.messages)) {
        connected()
        return
      }
      const next = () => {
        retry = null
        connect(chatId)
      }
      if (full.isHeld()) {
        retry = setTimer(next, way.times.askEveryMs)
        return
      }
      broken()
      retry = setTimer(next, delay)
      delay = Math.min(delay * 2, RECONNECT_MAX_MS)
    })()
  }

  /** How the answer is now, where no stream comes through. What happens beside its text comes with its end. */
  const look = async (chatId: string, signal: AbortSignal) => {
    const { messages } = await o.client.call('specs.agentChats.get', { params: { orgId: o.orgId, chatId } })
    if (stopped || signal.aborted || state.chatId !== chatId) return
    connected()
    delay = RECONNECT_MS
    lastEventId = null
    if (messages.length !== state.messages.length || messages.some(({ id }, at) => id !== state.messages[at]?.id)) {
      // sent from another tab
      await open(chatId)
      return
    }
    for (const message of messages) {
      const known = state.messages.find(({ id }) => id === message.id)
      if (known?.status !== 'streaming') continue
      if (message.status !== 'streaming') onEvent(chatId, { event: 'done', data: JSON.stringify({ message }), id: null })
      else if (message.seq > known.seq) replaceMessage(message)
    }
  }

  /** LIV-2: gives the stream up and opens it again at once. */
  const openAgain = (chatId: string) => {
    stopWaitingForStream()
    stream?.abort.abort()
    stream = null
    delay = RECONNECT_MS
    broken()
    connect(chatId)
  }
  const onOffline = () => {
    if (!stopped && streamingAnswer(state.messages)) broken(true)
  }
  // a stream that was open when the network went may never say that it ended
  const onOnline = () => {
    deleteTakenOff()
    if (!stopped && state.chatId && state.connectingAgain && streamingAnswer(state.messages)) openAgain(state.chatId)
  }
  network?.addEventListener('offline', onOffline)
  network?.addEventListener('online', onOnline)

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
  /** Files that were taken off the question while there was no network, with their chats: they go when it is back, or they would come back with the chat. */
  const takenOff = new Map<string, string>()
  const deleteTakenOff = () => {
    for (const [attachmentId, chatId] of takenOff)
      void o.client.call('specs.agentChats.deleteAttachment', { params: { orgId: o.orgId, chatId, attachmentId } }).then(
        () => takenOff.delete(attachmentId),
        (error: unknown) => void (codeOf(error) !== 'network' && takenOff.delete(attachmentId)),
      )
  }

  /** The platform's state of a chat's files, over what the box knows of them. */
  const mergeFiles = (chatId: string, rows: readonly AgentChatAttachment[]) => {
    const byId = new Map(rows.map((r) => [r.id, r]))
    const files = filesOf(chatId).flatMap((f): DraftFile[] => {
      if (!f.attachmentId || f.status === 'waiting' || f.status === 'hashing' || f.status === 'uploading') return [f]
      const row = byId.get(f.attachmentId)
      // a question took it (another tab), or it was deleted: no longer the box's
      if (!row) return f.status === 'processing' || f.status === 'ready' ? [] : [f]
      if (row.status === 'uploading') return [f]
      return [{ ...f, status: row.status, reason: row.status === 'refused' || row.status === 'failed' ? reasonCode(row.reason) : null, ...readingOf(row) }]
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
        out.attachments.map((a) => draftOf(chatId, a)),
      )
      if (filesOf(chatId).some((f) => f.status === 'processing')) poll(chatId)
    } catch {
      // the box shows no earlier files; a question still takes what is attached now
    }
  }

  /** A chat's file that no question took, as the box shows it. */
  const draftOf = (chatId: string, a: AgentChatAttachment): DraftFile => ({
    key: `f${++fileSeq}`,
    chatId,
    attachmentId: a.id,
    name: a.name,
    sizeBytes: a.sizeBytes,
    contentType: a.contentType,
    status: a.status === 'uploading' ? 'interrupted' : a.status,
    percent: a.status === 'uploading' ? 0 : 100,
    reason: a.status === 'refused' || a.status === 'failed' ? reasonCode(a.reason) : null,
    ...readingOf(a),
  })

  /** AGT-9: the files of a removed waiting message are the box's again. */
  const returnFiles = async (chatId: string, ids: readonly string[]) => {
    if (!o.filesOn?.() || ids.length === 0) return
    try {
      const out = await o.client.call('specs.agentChats.attachments', { params: { orgId: o.orgId, chatId } })
      if (stopped) return
      const known = new Set(filesOf(chatId).map((f) => f.attachmentId))
      const back = out.attachments.filter((a) => ids.includes(a.id) && !known.has(a.id))
      if (back.length > 0) setFiles(chatId, [...filesOf(chatId), ...back.map((a) => draftOf(chatId, a))])
    } catch {
      // the chat's next opening shows them
    }
  }

  /** One file's upload; refused before its attachment was made: left out with a sentence. */
  const upload = async (d: DraftFile, picked: PickedFile) => {
    const { chatId, key } = d
    if (stopped || !hasFile(chatId, key)) return
    const abort = new AbortController()
    aborts.set(key, abort)
    let attachmentId: string | null = null
    try {
      patchFile(chatId, key, { status: 'hashing' })
      // DPH-8: a photo goes small enough for a model to look at, upright, and without the place where it was taken
      const file = await photoToSend(picked, SHOWN)
      if (file.size > AGENT_CHAT_LIMITS.attachmentMaxBytes) throw new TooLarge()
      const contentType = knowledgeContentTypeOf({ name: file.name, type: file.type ?? '' }) ?? d.contentType
      const name = attachmentNameOf(file.name, 'image.png')
      if (abort.signal.aborted) return
      if (file !== picked) patchFile(chatId, key, { name, sizeBytes: file.size, contentType })
      const sha256 = await hash(file)
      if (abort.signal.aborted) return
      const made = await o.client.call(
        'specs.agentChats.createAttachment',
        { params: { orgId: o.orgId, chatId }, body: { name, contentType, sizeBytes: file.size, sha256 } },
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
      await o.client.call('objects.complete', { params: { orgId: o.orgId, objectId: made.objectId } }, { idempotencyKey: newKey(), signal: abort.signal })
      if (abort.signal.aborted) return
      patchFile(chatId, key, { status: 'processing', percent: 100 })
      poll(chatId)
    } catch (error) {
      if (stopped || abort.signal.aborted) {
        // removed: `removeFile` deletes what its chip knew; the page closed: nothing will finish this upload
        if (stopped && attachmentId) void deleteAttachment(chatId, attachmentId)
        return
      }
      const refused = error instanceof PhotoUnreadable ? 'photo' : error instanceof TooLarge ? 'tooLarge' : attachmentId === null ? createRefusal(error) : null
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
        // AGT-7: the model chosen before the first question, while choosing one is on
        const model = state.model && o.modelsOn?.() !== false ? state.model : null
        const modelWord = !model && state.modelWord && o.wordsOn?.() ? state.modelWord : null
        const create = (how: { model?: AgentChatModelChoice; modelWord?: ModelWord }) => o.client.call('specs.agentChats.create', { params: scope, body: { ...(startOn ? { context: startOn } : {}), ...how } }, { idempotencyKey: newKey() })
        // TIM-2: the words were switched off a moment ago: the question goes all the same, as one without a choice
        const made = await create({ ...(model ? { model } : {}), ...(modelWord ? { modelWord } : {}) }).catch((error: unknown) => {
          if (!modelWord || codeOf(error) !== 'feature_disabled' || detailString(error, 'flag') !== 'specs.full_depth' || stopped) throw error
          return create({})
        })
        if (stopped) return null
        generation++
        // GRN-7: the switch set before the first question goes with the chat it starts; the next new chat starts off
        planByChat.set(made.chat.id, newChatPlan)
        newChatPlan = false
        changedHere(made.chat.id)
        set({ chatId: made.chat.id, current: made.chat, messages: [], steps: {}, helperNotes: {}, memory: undefined, files: filesOf(made.chat.id), chats: [made.chat, ...(state.chats ?? []).filter((c) => c.id !== made.chat.id)], planFirst: planByChat.get(made.chat.id) ?? false })
        return made.chat.id
      } finally {
        creating = null
      }
    })()
    return creating
  }

  /** A sent question (or answers) and its answer in the open chat; the chat's line in the list follows. */
  const added = (chatId: string, sent: { question: AgentChatMessage; answer: AgentChatMessage; messageCount?: number | undefined }, titleIfNone: string) => {
    const known = new Set(state.messages.map((m) => m.id))
    set({ busy: false, messages: [...state.messages, ...[sent.question, sent.answer].filter((m) => !known.has(m.id))] })
    const title = state.chats?.find((c) => c.id === chatId)?.title || titleIfNone
    // AGT-5: a question marks the chat read, and brings an archived one back to the list
    touchChat({ id: chatId, title, streaming: sent.answer.status === 'streaming', needsInput: false, unread: false, archivedAt: null, messageCount: state.messages.length, updatedAt: sent.answer.createdAt })
    changedHere(chatId)
    if (state.chats && !state.chats.some((c) => c.id === chatId) && state.current?.id === chatId) set({ chats: [state.current, ...state.chats] })
    // an answer that ended at once (no runner) is read like one that ends while streaming (onEvent `done`)
    if (sent.answer.status !== 'streaming' && sent.answer.status !== 'canceled') {
      if (viewing()) void markRead(chatId)
      else touchChat({ id: chatId, unread: true })
    }
    tellTabs(chatId)
    // asked on another device meanwhile: what this page does not have stands between what it has
    if (sent.messageCount !== undefined && sent.messageCount !== state.messages.length) void open(chatId)
    else connect(chatId)
  }

  /** The chat as it is now, with the sentence that says why the person is shown it (not "still answering" once nothing is written any more). */
  const openWithProblem = async (chatId: string) => {
    const problem = state.problem
    await open(chatId)
    if (stopped || state.chatId !== chatId || state.problem) return
    if (problem?.key !== 'specs.agent.chat.errors.turnInProgress' || streamingAnswer(state.messages)) set({ problem })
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

  /**
   * AGT-5: reads the list again in 5 s while a view shows it and an answer of a chat not open is being written, or the
   * last read got no answer: a passing break of the connection must not stay on the page as "No connection".
   */
  const pollList = () => {
    if (listPoll !== null || stopped || viewers === 0) return
    if (listProblem?.key !== 'specs.agent.errors.offline' && !(state.chats ?? []).some((c) => c.streaming && c.id !== state.chatId)) return
    listPoll = setTimer(() => {
      listPoll = null
      // a hidden tab reads it when it comes back into view
      if (!stopped && viewing()) void load()
    }, LIST_POLL_MS)
  }

  const load = async () => {
    const gen = ++listGen
    listReadAt = now()
    const startedAt = readSeq
    const notYetRead = new Set(beingRead.keys())
    try {
      // a list read again keeps as many chats as it showed (pages read with Show more), up to one page of the route
      const limit = Math.min(AGENT_CHAT_LIMITS.listMax, Math.max(LIST_PAGE, state.chats?.length ?? 0))
      const query = { limit, ...(o.documentId ? { documentId: o.documentId } : {}), ...(state.showArchived ? { archived: 'include' as const } : {}) }
      const page = await o.client.call('specs.agentChats.list', { params: scope, query })
      if (stopped || gen !== listGen) return
      // what this page did while the list was on its way holds: a chat marked read stays read, one that began or was
      // changed stays as it is here, and one that was deleted does not come back
      const isNewer = (id: string) => (changedAt.get(id) ?? 0) > startedAt
      const here = state.chats ?? []
      const items = [
        ...here.filter((c) => isNewer(c.id) && !page.items.some((x) => x.id === c.id)),
        ...page.items.flatMap((c) => (isNewer(c.id) ? here.filter((x) => x.id === c.id) : c.unread && ((readAt.get(c.id) ?? 0) > startedAt || notYetRead.has(c.id)) ? [{ ...c, unread: false }] : [c])),
      ]
      const shown = state.current
      const current = shown ? items.find((c) => c.id === shown.id) : undefined
      const over = listProblem !== null && state.problem === listProblem
      listProblem = null
      set({ chats: items, chatsFailed: false, nextCursor: page.nextCursor, ...(current ? { current } : {}), ...(over ? { problem: null } : {}) })
      // the chat on the screen went on without this page (asked, answered or cancelled in another tab or on another device): read it, which marks it
      const wentOn = current && shown && !isNewer(current.id) && (current.messageCount !== shown.messageCount || current.streaming !== shown.streaming)
      if (current && (wentOn || (current.unread && !streamingAnswer(state.messages))) && current.id === state.chatId && viewing() && !state.busy && !state.opening) void open(current.id)
    } catch (error) {
      if (stopped || gen !== listGen) return
      listProblem = problemOf(error)
      set({ chats: state.chats ?? [], ...(state.chats === undefined ? { chatsFailed: true } : {}), problem: listProblem })
    }
    pollList()
  }

  const onVisible = () => {
    if (stopped || !viewing()) return
    if (behind.size > 0) void catchUp()
    else void load()
    const open = state.chatId ? (state.current ?? state.chats?.find((c) => c.id === state.chatId)) : null
    if (open?.unread) void markRead(open.id)
  }
  /** Back in a window that could be seen all the time, beside another one or a phone. */
  const onFocus = () => {
    if (now() - listReadAt >= FOCUS_READ_MS) onVisible()
  }

  /** Reads what another tab changed: the open chat, and the list. What this page does itself just now goes first. */
  const catchUp = async (): Promise<void> => {
    if (stopped || behind.size === 0 || !viewing()) return
    if (state.busy || state.opening) {
      catchUpLater ??= setTimer(() => {
        catchUpLater = null
        void catchUp()
      }, CATCH_UP_MS)
      return
    }
    const isShown = state.chatId !== null && behind.has(state.chatId)
    behind.clear()
    if (isShown && state.chatId) await openWithProblem(state.chatId)
    if (!stopped) await load()
  }
  const leaveTabs = o.tabs?.subscribe((change) => {
    if (stopped || change.orgId !== o.orgId || change.projectId !== o.projectId) return
    if (!change.deleted) {
      behind.add(change.chatId)
      void catchUp()
      return
    }
    behind.delete(change.chatId)
    changedHere(change.chatId)
    set({ chats: state.chats?.filter((c) => c.id !== change.chatId) })
    if (state.chatId !== change.chatId) return
    for (const f of filesOf(change.chatId)) aborts.get(f.key)?.abort()
    setFiles(change.chatId, [])
    // what stands in the box stays: only the chat is gone
    void open(null)
    set({ problem: { key: 'specs.agent.chat.errors.chatDeleted' } })
  })

  const open = async (chatId: string | null) => {
    const gen = ++generation
    if (queueFollow !== null && chatId !== state.chatId) {
      clearTimer(queueFollow)
      queueFollow = null
    }
    closeStream()
    lastEventId = null
    delay = RECONNECT_MS
    if (chatId !== state.chatId) memoryRead = null
    if (chatId === null) {
      set({ chatId: null, current: null, messages: [], steps: {}, helperNotes: {}, memory: undefined, opening: false, problem: null, files: [], notices: [], planFirst: newChatPlan })
      return
    }
    const listed = state.chats?.find((c) => c.id === chatId) ?? (state.current?.id === chatId ? state.current : null)
    set({
      chatId,
      current: listed,
      opening: state.chatId !== chatId || state.messages.length === 0,
      problem: null,
      ...(state.chatId !== chatId ? { messages: [], steps: {}, helperNotes: {}, memory: undefined, files: filesOf(chatId), notices: [], planFirst: planByChat.get(chatId) ?? false } : {}),
    })
    void loadFiles(chatId)
    try {
      const detail = await o.client.call('specs.agentChats.get', { params: { orgId: o.orgId, chatId } })
      if (stopped || gen !== generation) return
      const ended = Object.entries(state.steps ?? {}).map(([id, steps]) => [id, detail.messages.some((m) => m.id === id && m.status !== 'streaming') ? asWritten(steps) : steps] as const)
      set({ messages: detail.messages, steps: Object.fromEntries(ended), opening: false, current: detail.chat, planFirst: planFirstOf(chatId, detail.messages) })
      touchChat(detail.chat)
      saySummaryIsClosed(chatId)
      // AGT-5: opened on screen: its answers are read
      if (detail.chat.unread && viewing()) void markRead(chatId)
      connect(chatId)
    } catch (error) {
      if (stopped || gen !== generation) return
      set({ opening: false, problem: problemOf(error, openProblem) })
    }
  }

  /** AGT-5: Rename, Pin and Archive (and their undoing); AGT-7: the chat's model. */
  const updateChat = async (chatId: string, change: UpdateAgentChatBody, says: (error: unknown) => AgentProblem = historyProblem): Promise<HistoryOutcome> => {
    if (stopped) return { ok: false, problem: null }
    try {
      const out = await o.client.call('specs.agentChats.update', { params: { orgId: o.orgId, chatId }, body: change })
      if (stopped) return { ok: false, problem: null }
      const chat = out.chat
      const chats = state.chats ?? []
      changedHere(chat.id)
      tellTabs(chat.id)
      // an archived chat leaves the list while it hides them; the open one stays open
      const hide = chat.archivedAt !== null && !state.showArchived
      const listed = chats.some((c) => c.id === chat.id)
      set({
        chats: hide ? chats.filter((c) => c.id !== chat.id) : listed ? chats.map((c) => (c.id === chat.id ? chat : c)) : [chat, ...chats],
        ...(state.chatId === chat.id || state.current?.id === chat.id ? { current: chat } : {}),
      })
      return { ok: true, problem: null }
    } catch (error) {
      if (stopped) return { ok: false, problem: null }
      // deleted meanwhile (another tab): it leaves the list
      if (codeOf(error) === 'not_found' || statusOf(error) === 404) {
        changedHere(chatId)
        set({ chats: (state.chats ?? []).filter((c) => c.id !== chatId) })
      }
      return { ok: false, problem: problemOf(error, says) }
    }
  }

  /** LIV-6: the summaries that are being corrected, with `text` for this chat's (null: none). */
  const draftsWith = (chatId: string, text: string | null): Readonly<Record<string, string>> => {
    const { [chatId]: _before, ...others } = state.summaryDrafts ?? {}
    return text === null ? others : { ...others, [chatId]: text }
  }

  /** LIV-6: the first question was asked in another tab while its summary was being corrected here: it says so, and the words stay to copy. */
  const saySummaryIsClosed = (chatId: string) => {
    const summary = shownSummary(state.messages)
    const draft = state.summaryDrafts?.[chatId] ?? null
    if (draft === null || !summary || summary.isOpen) return
    if (unusedCorrection(summary, draft) === null) set({ summaryDrafts: draftsWith(chatId, null) })
    else set({ problem: { key: 'specs.agent.chat.errors.summaryClosed' } })
  }

  /** LIV-6: see `ChatStore.readMemory`. */
  const readMemory = async (): Promise<void> => {
    const chatId = state.chatId
    const key = memoryKey(state)
    if (stopped || !chatId || key === null || key === memoryRead) return
    memoryRead = key
    try {
      const memory = await o.client.call('specs.agentChats.memory', { params: { orgId: o.orgId, chatId } })
      memoryWait = MEMORY_RETRY_MS
      if (!stopped && state.chatId === chatId && memoryRead === key) set({ memory })
    } catch (error) {
      if (stopped || memoryRead !== key) return
      // it says something about a chat that stands without it: no sentence, and what failed on the way is read again
      memoryRead = null
      if (!state.memory) set({ memory: null })
      if (memoryRetry !== null || (statusOf(error) ?? 500) < 500) return
      memoryRetry = setTimer(() => {
        memoryRetry = null
        void readMemory()
      }, memoryWait)
      memoryWait = Math.min(memoryWait * 2, MEMORY_RETRY_MAX_MS)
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
    putDepth(messageId, depth) {
      if (!stopped && state.messages.some((m) => m.id === messageId)) set({ messages: state.messages.map((m) => (m.id === messageId ? { ...m, depth } : m)) })
    },
    async readAgain() {
      if (!stopped && state.chatId !== null && !state.busy && !state.opening) await openWithProblem(state.chatId)
    },

    // what a button writes here is a sentence of ours with names in it: a name in Arabic is held in its place for the eyes only (names-in-place.ts)
    setDraft(text) {
      set({ draft: outOfItsPlace(text) })
    },

    chooseSkill(skill) {
      set({ skill, problem: null })
    },

    setTask(next) {
      task = next && { ...next, request: outOfItsPlace(next.request) }
    },

    setPlanFirst(on) {
      if (state.chatId) planByChat.set(state.chatId, on)
      else newChatPlan = on
      set({ planFirst: on })
    },

    async send(opts = {}, delivery) {
      const text = state.draft
      // AGT-9: while an answer streams, a question waits for it or goes into it, at most 3 waiting
      const streaming = streamingAnswer(state.messages) !== null
      const { several } = opts
      if (state.busy || stopped || !text.trim() || (streaming && (!delivery || several))) return false
      if (streaming && waitingMessages(state.messages).length >= AGENT_CHAT_LIMITS.queuedPerChat) return false
      const steer = streaming && delivery === 'steer'
      // LIV-6: nothing goes into a summary that is being written
      if (steer && (!steerable(state) || streamingAnswer(state.messages)?.summary)) return false
      // AGT-4.3: the files go when they are ready, and one that did not arrive or an item that is gone is removed first:
      // a question about "the attached file" must not reach the agent without it
      if (filesBusy(state.files) || filesFailed(state.files) || state.references.some((r) => r.gone)) return false
      set({ busy: true, problem: null })
      let chatId = state.chatId
      const refs = state.references
      const skill = several ? null : state.skill
      // GRN-7: Plan first goes with a question (queued too) while the switch and its kill switch are on; never a steer
      const planOnly = !steer && !several && state.planFirst === true && o.planOn?.() !== false
      // a button's request that the person changed into another question is that question
      const asked = !steer && !several && task && text.trimStart().startsWith(task.request) ? task : null
      try {
        chatId = await ensureChat(opts)
        if (stopped || !chatId) return false
        const ready = filesOf(chatId).filter((f) => f.status === 'ready' && f.attachmentId !== null)
        const body = steer
          ? { text, delivery: 'steer' as const }
          : {
              text,
              ...(opts.context !== undefined ? { context: opts.context } : {}),
              ...(refs.length > 0 ? { references: refs.map((r) => r.ref) } : {}),
              ...(ready.length > 0 ? { attachmentIds: ready.map((f) => f.attachmentId!) } : {}),
              ...(skill ? { skillId: skill.id } : {}),
              ...(streaming && delivery ? { delivery } : {}),
              ...(planOnly ? { planOnly: true } : {}),
              ...(asked ? { task: asked.task } : {}),
              ...(several ? { several } : {}),
            }
        const sent = await o.client.call('specs.agentChats.send', { params: { orgId: o.orgId, chatId }, body }, { idempotencyKey: newKey() })
        if (stopped || state.chatId !== chatId) return false
        if (task === asked) task = null
        // the chips went with the question
        const taken = new Set(ready.map((f) => f.key))
        setFiles(
          chatId,
          filesOf(chatId).filter((f) => !taken.has(f.key)),
        )
        // AGT-3.2: the skill goes with this question only; one chosen while it was sent stays for the next, as do words
        set({ draft: writtenSince(text, state.draft), references: state.references.filter((r) => !refs.includes(r)), notices: [], ...(skill && state.skill?.id === skill.id ? { skill: null } : {}) })
        // the question as it was stored: personal data in it may have been hidden on the way
        added(chatId, sent, chatTitleOf(sent.question.text))
        return true
      } catch (error) {
        if (stopped) return false
        // ACC-2: the agent has no AI connection it can use now: the setup card reads why
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        set({ busy: false, problem: problemOf(error, chatId ? aboutChat(sendProblem) : sendProblem, 'question') })
        if (chatId) markRefused(chatId, refs, error)
        // asked in another tab or on another device, where the answer is being written: shown here, with its Cancel
        if (chatId && codeOf(error) === 'turn_in_progress' && state.chatId === chatId) await openWithProblem(chatId)
        return false
      }
    },

    async ask(asked, about) {
      const text = outOfItsPlace(asked)
      const chatId = state.chatId
      if (!chatId || state.busy || stopped) return false
      const waits = streamingAnswer(state.messages) !== null
      set({ busy: true, problem: null })
      try {
        const sent = await o.client.call('specs.agentChats.send', { params: { orgId: o.orgId, chatId }, body: { text, ...about, ...(waits ? { delivery: 'queue' as const } : {}) } }, { idempotencyKey: newKey() })
        if (stopped || state.chatId !== chatId) return false
        added(chatId, sent, chatTitleOf(sent.question.text))
        return true
      } catch (error) {
        if (stopped) return false
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        set({ busy: false, problem: problemOf(error, aboutChat(sendProblem), 'question') })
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
        set({ busy: false, problem: problemOf(error, openProblem, 'question') })
        // answered or closed meanwhile (another tab, another message), or answered there with its next turn still
        // running (GRN-3.1's test found that tab's card left open): show the chat as it is now
        if ((codeOf(error) === 'questions_closed' || codeOf(error) === 'turn_in_progress') && state.chatId === chatId) await openWithProblem(chatId)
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
        tellTabs(chatId)
        if (out.message && state.chatId === chatId) endedAnswer(out.message)
        if (!streamingAnswer(state.messages)) {
          touchChat({ id: chatId, streaming: false })
          closeStream()
          // AGT-9: the message that waited for the canceled answer starts now
          if (state.chatId === chatId && waitingMessages(state.messages).length > 0) followQueue(chatId)
        }
      } catch (error) {
        if (stopped) return
        set({ busy: false, problem: problemOf(error, openProblem, 'question') })
      }
    },

    async removeQueued(messageId) {
      const chatId = state.chatId
      const message = state.messages.find((m) => m.id === messageId)
      if (!chatId || state.busy || stopped || !message) return false
      set({ busy: true, problem: null })
      try {
        await o.client.call('specs.agentChats.removeQueued', { params: { orgId: o.orgId, chatId, messageId } })
        if (stopped) return false
        set({ busy: false, ...(state.chatId === chatId ? { messages: state.messages.filter((m) => m.id !== messageId) } : {}) })
        if (state.chatId === chatId) touchChat({ id: chatId, messageCount: state.messages.length })
        tellTabs(chatId)
        void returnFiles(chatId, (message.attachments ?? []).map((a) => a.id))
        return true
      } catch (error) {
        if (stopped) return false
        set({ busy: false })
        const code = codeOf(error)
        // it started meanwhile, or is gone (another tab): the chat as it is now, with why
        if (code === 'not_queued' || code === 'not_found' || statusOf(error) === 404) {
          if (state.chatId === chatId) await open(chatId)
          if (!stopped) set({ problem: { key: 'specs.agent.chat.errors.notQueued', at: 'question' } })
        } else set({ problem: problemOf(error, sendProblem, 'question') })
        return false
      }
    },

    async changeWaiting(messageId, text) {
      const chatId = state.chatId
      const message = state.messages.find((m) => m.id === messageId)
      if (!chatId || stopped || !message) return null
      try {
        const out = await o.client.call('specs.agentChats.changeWaiting', { params: { orgId: o.orgId, chatId, messageId }, body: { text, was: message.text } })
        if (!stopped && state.chatId === chatId) replaceMessage(out.message)
        tellTabs(chatId)
        return null
      } catch (error) {
        const code = codeOf(error)
        if (stopped || state.chatId !== chatId) return null
        // it began meanwhile, or another tab gave it other words: the chat as it is now
        if (code === 'conflict' || code === 'not_queued' || code === 'not_found') await open(chatId)
        if (code === 'conflict') return { key: 'specs.agent.chat.line.changedElsewhere' }
        if (code === 'not_queued') return { key: 'specs.agent.chat.line.begun' }
        return sendProblem(error)
      }
    },

    keepWords(text) {
      if (stopped) return
      set({ draft: draftToAskAgain(text, state.draft), notices: [...state.notices, { key: 'specs.agent.chat.line.wordsKept' }] })
    },

    async remove(chatId) {
      if (state.busy || stopped) return false
      set({ busy: true, problem: null })
      try {
        await unlessGone(o.client.call('specs.agentChats.delete', { params: { orgId: o.orgId, chatId } }))
        if (stopped) return false
        // its files went with it (the platform deleted them)
        for (const f of filesOf(chatId)) aborts.get(f.key)?.abort()
        setFiles(chatId, [])
        changedHere(chatId)
        tellTabs(chatId, true)
        set({ busy: false, chats: (state.chats ?? []).filter((c) => c.id !== chatId) })
        if (state.chatId === chatId) await open(null)
        return true
      } catch (error) {
        if (stopped) return false
        set({ busy: false, problem: problemOf(error, openProblem) })
        return false
      }
    },

    async apply(messageId, proposalId, confirm, change) {
      const chatId = state.chatId
      if (!chatId || state.busy || stopped) return null
      set({ busy: true, problem: null })
      try {
        const body = { proposalId, ...(confirm === true ? { confirm: true as const } : {}), ...(change ? { change } : {}) }
        const out = await o.client.call('specs.agentChats.apply', { params: { orgId: o.orgId, chatId, messageId }, body }, { idempotencyKey: newKey() })
        if (stopped) return null
        set({ busy: false })
        if (state.chatId === chatId) replaceMessage(out.message)
        tellTabs(chatId)
        if (out.proposal.applied) announceAppliedProposal({ orgId: o.orgId, kind: out.proposal.kind })
        return out.proposal
      } catch (error) {
        if (stopped) return null
        // TST-2: a role that lost tests.write meanwhile: Create drafts goes away
        const lostTests = codeOf(error) === 'forbidden' && state.messages.some((m) => m.id === messageId && m.proposals.some((p) => p.id === proposalId && p.kind === 'test_cases'))
        set({ busy: false, problem: problemOf(error, applyProblem, { messageId, proposalId }), ...(lostTests ? { testsWrite: false } : {}) })
        // WI-1's hand test: applied meanwhile in another tab, which this tab still showed with its button: show the
        // chat as it is now, with what was made, and keep the sentence that says so
        if (codeOf(error) === 'proposal_applied' && state.chatId === chatId) await openWithProblem(chatId)
        return null
      }
    },

    async takeBack(messageId, proposalId) {
      const chatId = state.chatId
      if (!chatId || state.busy || stopped) return null
      set({ busy: true, problem: null })
      try {
        const out = await o.client.call('specs.agentChats.takeBack', { params: { orgId: o.orgId, chatId, messageId }, body: { proposalId } }, { idempotencyKey: newKey() })
        if (stopped) return null
        set({ busy: false })
        if (state.chatId === chatId) replaceMessage(out.message)
        tellTabs(chatId)
        return out.proposal
      } catch (error) {
        if (stopped) return null
        set({ busy: false, problem: problemOf(error, applyProblem, { messageId, proposalId }) })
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

    async addFiles(picked, opts = {}) {
      if (stopped || picked.length === 0) return
      const notices: AgentProblem[] = []
      const accepted: PickedFile[] = []
      let count = countedFiles(state.files)
      for (const file of picked) {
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
        set({ problem: problemOf(error, chatProblem, 'question') })
        return
      }
      if (!chatId || stopped) return
      const drafts = accepted.map(
        (file): DraftFile => ({
          key: `f${++fileSeq}`,
          chatId: chatId!,
          attachmentId: null,
          name: attachmentNameOf(sentAs(file).name, 'image.png'),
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
        if (codeOf(error) === 'network') return void takenOff.set(file.attachmentId, file.chatId)
        set({ problem: problemOf(error, chatProblem, 'question') })
      }
    },

    dismissNotices() {
      if (state.notices.length > 0) set({ notices: [] })
    },

    async setShowArchived(on) {
      if (stopped || (state.showArchived ?? false) === on) return
      set({ showArchived: on })
      await load()
    },

    async loadMore() {
      const cursor = state.nextCursor
      if (!cursor || state.loadingMore || stopped) return
      const gen = listGen
      set({ loadingMore: true })
      try {
        const query = { limit: LIST_PAGE, cursor, ...(o.documentId ? { documentId: o.documentId } : {}), ...(state.showArchived ? { archived: 'include' as const } : {}) }
        const page = await o.client.call('specs.agentChats.list', { params: scope, query })
        if (stopped) return
        if (gen !== listGen) {
          set({ loadingMore: false })
          return
        }
        const known = new Set((state.chats ?? []).map((c) => c.id))
        set({ chats: [...(state.chats ?? []), ...page.items.filter((c) => !known.has(c.id))], nextCursor: page.nextCursor, loadingMore: false })
      } catch (error) {
        if (stopped) return
        set({ loadingMore: false, problem: problemOf(error) })
      }
    },

    update: updateChat,

    async chooseModel(choice) {
      if (stopped) return { ok: false, problem: null }
      const chatId = state.chatId
      if (chatId === null) {
        set({ model: choice, modelWord: null, problem: null })
        return { ok: true, problem: null }
      }
      return updateChat(chatId, { model: choice })
    },

    async chooseWord(word) {
      if (stopped) return { ok: false, problem: null }
      const chatId = state.chatId
      if (chatId === null) {
        set({ model: null, modelWord: word, problem: null })
        return { ok: true, problem: null }
      }
      return updateChat(chatId, { modelWord: word }, (error) => (codeOf(error) === 'feature_disabled' ? { key: 'specs.agent.chat.model.off' } : historyProblem(error)))
    },

    async download(chatId) {
      if (stopped || !o.client.download) return { ok: false, problem: null }
      try {
        const zone = browserTimeZone()
        const res = await o.client.download('specs.agentChats.export', { params: { orgId: o.orgId, chatId }, query: zone ? { timeZone: zone } : {} })
        const blob = await res.blob()
        if (stopped) return { ok: false, problem: null }
        ;(o.save ?? saveBlobAs)(blob, chatFileName(res.headers.get('content-disposition')))
        return { ok: true, problem: null }
      } catch (error) {
        if (stopped) return { ok: false, problem: null }
        return { ok: false, problem: problemOf(error, historyProblem) }
      }
    },

    markRead,
    readSteps,
    readHelper,
    stopHelper,

    readMemory,

    async goOn(chatId, at) {
      if (state.busy || stopped) return false
      const pressedIn = state.chatId
      set({ busy: true, problem: null, goingOnFrom: chatId })
      try {
        const { chat } = await o.client.call('specs.agentChats.goOn', { params: { orgId: o.orgId, chatId } })
        if (stopped) return false
        // the old chat links to the new one, and does not offer it any more
        memoryRead = null
        changedHere(chat.id)
        tellTabs(chat.id)
        set({ busy: false, goingOnFrom: null, chats: [chat, ...(state.chats ?? []).filter((c) => c.id !== chat.id)] })
        if (state.chatId === pressedIn) await open(chat.id)
        return true
      } catch (error) {
        if (stopped) return false
        noteAgentRefusal(o.client, o.orgId, o.projectId, error)
        set({ busy: false, goingOnFrom: null, problem: problemOf(error, openProblem, at) })
        return false
      }
    },

    async declineGoOn() {
      const chatId = state.chatId
      if (!chatId || stopped || !state.memory?.offer) return
      set({ memory: { ...state.memory, offer: false } })
      // it is offered again after a reload when this did not arrive
      await updateChat(chatId, { goOnDeclined: true })
    },

    setSummaryDraft(text) {
      if (state.chatId && !stopped) set({ summaryDrafts: draftsWith(state.chatId, text) })
    },

    async correctSummary(text) {
      const chatId = state.chatId
      if (!chatId || state.busy || stopped) return { ok: false, problem: null }
      set({ busy: true, problem: null })
      try {
        const { message } = await o.client.call('specs.agentChats.correctSummary', { params: { orgId: o.orgId, chatId }, body: { text } })
        if (stopped) return { ok: false, problem: null }
        set({ busy: false, summaryDrafts: draftsWith(chatId, null) })
        if (state.chatId === chatId) replaceMessage(message)
        tellTabs(chatId)
        return { ok: true, problem: null }
      } catch (error) {
        if (stopped) return { ok: false, problem: null }
        set({ busy: false })
        const problem = problemOf(error, openProblem)
        // asked, or gone on again, meanwhile in another tab: the chat as it is now, with why
        if ((codeOf(error) === 'summary_closed' || codeOf(error) === 'turn_in_progress' || codeOf(error) === 'not_found') && state.chatId === chatId) {
          // the words stay to copy where the first question was asked meanwhile
          if (codeOf(error) !== 'summary_closed') set({ summaryDrafts: draftsWith(chatId, null) })
          await open(chatId)
          if (!stopped && state.chatId === chatId) set({ problem })
          return { ok: false, problem: null }
        }
        return { ok: false, problem }
      }
    },

    attach() {
      viewers++
      if (viewers === 1 && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
      if (viewers === 1) network?.addEventListener('focus', onFocus)
      void catchUp()
      const open = state.chatId ? (state.current ?? state.chats?.find((c) => c.id === state.chatId)) : null
      if (open?.unread && viewing()) void markRead(open.id)
      pollList()
      let released = false
      return () => {
        if (released) return
        released = true
        viewers = Math.max(0, viewers - 1)
        if (viewers > 0) return
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
        network?.removeEventListener('focus', onFocus)
        if (listPoll !== null) clearTimer(listPoll)
        listPoll = null
      }
    },

    stop() {
      stopped = true
      leaveTabs?.()
      if (catchUpLater !== null) clearTimer(catchUpLater)
      catchUpLater = null
      if (listPoll !== null) clearTimer(listPoll)
      listPoll = null
      if (queueFollow !== null) clearTimer(queueFollow)
      queueFollow = null
      if (memoryRetry !== null) clearTimer(memoryRetry)
      memoryRetry = null
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      network?.removeEventListener('focus', onFocus)
      network?.removeEventListener('offline', onOffline)
      network?.removeEventListener('online', onOnline)
      rest.stop()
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
const storeListeners = new Set<() => void>()
const tellStores = () => {
  for (const listener of [...storeListeners]) listener()
}

keepsWords(() => keepWords([...stores].map(([key, store]) => [key, store.snapshot()] as const)))

/** LIV-4: told of every change in the page's stores, and when one is made. */
export function subscribeToChatStores(listener: () => void): () => void {
  storeListeners.add(listener)
  return () => storeListeners.delete(listener)
}

/** QAL-1: what the project's panel shows of this chat; null while it shows another one or none. Makes no store. */
export function messagesInPanel(orgId: string, projectId: string, chatId: string): readonly AgentChatMessage[] | null {
  const shown = stores.get(`${orgId}:${projectId}:`)?.snapshot()
  return shown?.chatId === chatId && !shown.opening ? shown.messages : null
}

/** LIV-4: an answer of the project's open chat is being written, as far as this page follows it. Makes no store. */
export function isAgentAnswering(orgId: string, projectId: string): boolean {
  const store = stores.get(`${orgId}:${projectId}:`)
  return store !== undefined && streamingAnswer(store.snapshot().messages) !== null
}

/** QAL-1: the last answer of the project's open chat proposes something that waits for the person's yes. Makes no store. */
export function isProposalWaiting(orgId: string, projectId: string): boolean {
  const shown = stores.get(`${orgId}:${projectId}:`)?.snapshot()
  const last = shown?.messages.at(-1)
  return shown !== undefined && last?.role === 'agent' && last.status === 'done' && last.proposals.some((one) => !one.applied && mayApply(one, shown.testsWrite))
}

/**
 * HLP-2: the project's open chat made this document from its card, or its last question was asked on this document, and the agent writes
 * the first draft of it or asks something for it.
 */
export function isDraftedInChat(orgId: string, projectId: string, documentId: string): boolean {
  const { messages, busy } = stores.get(`${orgId}:${projectId}:`)?.snapshot() ?? { messages: [], busy: false }
  const about = messages.findLast((one) => one.role === 'person')?.context
  if (!(about?.kind === 'document' && about.documentId === documentId) && !messages.some((one) => one.proposals.some((proposal) => proposal.applied?.created?.id === documentId))) return false
  const last = messages.at(-1)
  return busy || streamingAnswer(messages) !== null || (last?.role === 'agent' && last.status === 'done' && (last.questions !== undefined || last.taken !== undefined))
}

/** TIM-1: the page of the answer being written in one of the project's open chats that is this document; the same object until something of it changed. Makes no store. */
export function pageOfAgent(orgId: string, projectId: string, documentId: string): AgentWrittenPage | null {
  for (const key of [`${orgId}:${projectId}:`, `${orgId}:${projectId}:${documentId}`]) {
    const page = pageWrittenHere(stores.get(key)?.snapshot().messages ?? [], documentId)
    if (page) return page
  }
  return null
}

/** PGE-3: how many of the project's chats have an answer that the person did not read, and whether a question stands in the box unsent. Makes no store. */
export function unreadChats(orgId: string, projectId: string): number {
  return stores.get(`${orgId}:${projectId}:`)?.snapshot().chats?.filter((chat) => chat.unread).length ?? 0
}
export function hasUnsentQuestion(orgId: string, projectId: string): boolean {
  return (stores.get(`${orgId}:${projectId}:`)?.snapshot().draft ?? '').trim() !== ''
}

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
      kept: takeWords(key),
      tabs: chatTabs(),
      // AGT-4.3: a chat's unsent files are read while files may be attached
      filesOn: () => flagsStore.isOn(scope.orgId, 'specs.agent_chat_attachments'),
      // AGT-7: a new chat starts with the model chosen while choosing one is on
      modelsOn: () => flagsStore.isOn(scope.orgId, 'specs.agent_chat_models'),
      wordsOn: () => flagsStore.isSetOn(scope.orgId, 'specs.full_depth') && flagsStore.isOn(scope.orgId, 'specs.model_words'),
      // GRN-7: a question is Plan first only while the kill switch is on
      planOn: () => flagsStore.isOn(scope.orgId, 'specs.agent_plan_first'),
    })
    stores.set(key, store)
    store.subscribe(tellStores)
    tellStores()
    void store.load()
  }
  return store
}

/** Stops and forgets every store (hot reload, tests). */
export function resetChatStores(): void {
  for (const store of stores.values()) store.stop()
  stores.clear()
  tellStores()
}
