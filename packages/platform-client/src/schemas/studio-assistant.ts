/**
 * The assistant of a Studio project (STU-3, docs/agents/assistant.md): a person says what an agent or a workflow shall do, and gets a draft
 * of the files. The draft waits beside the project. Only the person takes it, as a whole or in part, and that makes one version in their
 * name.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/assistant, all of them with the right studio.package.edit and for the person's own
 * chats only (the chat of somebody else is 404):
 *
 * GET    /                                 studio.assistant.get          whether the assistant can work, and the person's chats
 * POST   /chats                            studio.assistant.start        a new chat with its first message (201)
 * GET    /chats/:chatId                    studio.assistant.chat         its messages
 * POST   /chats/:chatId/messages           studio.assistant.send         the next message, or the answers to a card of questions
 * GET    /chats/:chatId/events             studio.assistant.events       the answer while it is written (Server-Sent Events)
 * POST   /chats/:chatId/stop               studio.assistant.stop         ends the answer; what is there stays
 * DELETE /chats/:chatId                    studio.assistant.delete       the chat with its draft
 * POST   /documents?name=                  studio.assistant.addDocument  a written procedure, as its bytes: read at once, waits for a message
 * DELETE /documents/:documentId            studio.assistant.removeDocument  takes one back that no message took
 * GET    /chats/:chatId/draft              studio.assistant.draft        what would change, with what the check says
 * POST   /chats/:chatId/draft/accept       studio.assistant.accept       takes all of it, or some files: one version
 * POST   /chats/:chatId/draft/refuse       studio.assistant.refuse       throws all of it away, or some files
 *
 * The event stream sends `delta` (`StudioAnswerDelta`) while the answer grows, and `done` (`StudioAnswerDone`) when it ended. A new stream
 * goes on where `Last-Event-ID`, or `?lastEventId=`, says (`<messageId>:<seq>`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AgentChatAnswers, AgentChatQuestions } from './specs-agent-chat.ts'
import { AgentReadiness } from './specs-agent-jobs.ts'
import { STUDIO_FILE_CHANGES, STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioComparison, StudioConflict, StudioMessage, StudioVersion } from './studio-projects.ts'
import { studioPeople } from './studio-rights.ts'

export const STUDIO_ASSISTANT_LIMITS = {
  /** Files that one draft changes, and their bytes together. */
  draftFiles: 200,
  draftBytes: 4 * 1024 * 1024,
  /** Findings of the check in one answer, and characters of each sentence. */
  findings: 50,
  findingChars: 1_000,
  /** How often the assistant may propose in one answer: once, and then to repair it. After that the person sees what is still wrong. */
  rounds: 5,
  /** Characters of a message of a person, and of an answer. */
  messageChars: 20_000,
  answerChars: 100_000,
  /** What a draft is for, in the assistant's words. */
  summaryChars: 2_000,
  /** Why it changes a test of the project. */
  testsBecauseChars: 1_000,
  titleChars: 100,
  /** Sentences for which one answer proposes systems, what is proposed for each, and characters of a sentence. */
  needs: 8,
  fits: 5,
  needChars: 300,
  /** Messages of one chat, and the person's chats of one project that are listed. */
  messages: 200,
  chats: 100,
  /** Hours after which a deleted chat is gone, and a document that no message took. */
  deletedHours: 24,
  /** Documents of one chat, the bytes of a file, and the characters of all of them together: about 440 pages. */
  documents: 10,
  documentBytes: 20 * 1024 * 1024,
  documentChars: 800_000,
} as const
const L = STUDIO_ASSISTANT_LIMITS

/** The parts of the guide to the files of a package (docs/agents/package-format.md, expressions.md, questions.md, scripts.md, scores.md, xml.md, other-packages.md) that the assistant's model can read. */
export const STUDIO_FORMAT_PARTS = ['basics', 'agents', 'skills', 'workflows', 'steps', 'data', 'scores', 'plans', 'computers', 'map', 'reads', 'questions', 'numbers', 'examples', 'documents', 'actions', 'templates', 'scripts', 'calls', 'connections', 'xml', 'others', 'tests', 'groups', 'judges', 'talks', 'expressions', 'functions', 'lists'] as const
export type StudioFormatPart = (typeof STUDIO_FORMAT_PARTS)[number]

const Count = z.number().int().min(0)
const VersionNumber = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)

/** The files that can start a chat: a written procedure (docs/agents/assistant.md, "A written procedure"). */
export const STUDIO_DOCUMENT_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown',
  txt: 'text/plain',
  html: 'text/html',
} as const

/**
 * Why nothing could be read of a document (422 `document_unreadable`, `details.reason`). `no_text`: it is empty, or its pages are pictures.
 */
export const STUDIO_DOCUMENT_PROBLEMS = ['no_text', 'needs_password', 'rights_protected', 'timeout', 'too_large', 'convert_error'] as const
export type StudioDocumentProblem = (typeof STUDIO_DOCUMENT_PROBLEMS)[number]

/** A document that a person gave to the assistant. Only its text is kept. */
export const StudioChatDocument = z.strictObject({
  id: Id,
  name: z.string(),
  /** Null: this kind of file has no pages. */
  pages: Count.nullable(),
  /** Pages that are pictures: nothing of them was read. */
  scanned: Count,
  chars: Count,
})
export type StudioChatDocument = z.infer<typeof StudioChatDocument>
const DocumentName = z.string().trim().min(1).max(200)
export const StudioDocumentQuery = z.strictObject({ name: DocumentName })

/** How far the documents of a chat are read before the assistant answers. `rules`: how many it found, once it is through. */
export const StudioDocumentReading = z.strictObject({ done: Count, of: Count, rules: Count.nullable() })
export type StudioDocumentReading = z.infer<typeof StudioDocumentReading>

/** One thing that is wrong with a draft: where, what, and how it is repaired (docs/agents/checks.md). */
export const StudioFinding = z.strictObject({
  code: z.string().max(100),
  severity: z.enum(['error', 'warning']),
  /** Empty for the package as a whole. */
  file: z.string().max(1_000),
  line: z.number().int().min(1).optional(),
  path: z.array(z.union([z.string(), z.number()])).max(100),
  message: z.string().max(L.findingChars),
  fix: z.string().max(L.findingChars),
})
export type StudioFinding = z.infer<typeof StudioFinding>

/** What the check says about the package with the draft in it. */
export const StudioDraftCheck = z.strictObject({
  /** Nothing is wrong that the assistant could repair. */
  ok: z.boolean(),
  errors: Count,
  warnings: Count,
  /** Errors first. `rest`: how many more there are. */
  findings: z.array(StudioFinding).max(L.findings),
  rest: Count,
  /** Files of the business map that only wait for the approval of their owner. */
  waiting: z.array(z.string()),
})
export type StudioDraftCheck = z.infer<typeof StudioDraftCheck>

/**
 * What a person did with a draft, as a line of the chat. `outdated`: somebody changed the same places in the project meanwhile, so what the
 * assistant had proposed for these files is gone.
 */
export const StudioAssistantNote = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('accepted'), version: VersionNumber, files: z.array(z.string()).max(L.draftFiles) }),
  z.strictObject({ kind: z.literal('refused'), files: z.array(z.string()).max(L.draftFiles) }),
  z.strictObject({ kind: z.literal('outdated'), files: z.array(z.string()).max(L.draftFiles) }),
])
export type StudioAssistantNote = z.infer<typeof StudioAssistantNote>

/**
 * What could do something that a sentence of the person asks for, and nothing of the project does yet (CNX-12). `ready`: something that a
 * system of the catalogue does (docs/agents/ready-connections.md), or that happens there and starts a workflow. `entry`: a read or an action
 * of the business map. The words are those of the day on which it was proposed.
 */
export const StudioFit = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('ready'), app: z.string().max(100), does: z.enum(['action', 'start']), id: z.string().max(100), name: z.string().max(200), title: z.string().max(300) }),
  z.strictObject({ kind: z.literal('entry'), entry: z.string().max(300), title: z.string().max(500) }),
])
export type StudioFit = z.infer<typeof StudioFit>
/** `fits`: the best one first. None: neither the catalogue nor the map has anything. */
export const StudioNeed = z.strictObject({ sentence: z.string().max(L.needChars), fits: z.array(StudioFit).max(L.fits) })
export type StudioNeed = z.infer<typeof StudioNeed>

/**
 * Why an answer failed. `cost_limit`, `timeout`: the limits of one answer. `lost`: the server that wrote it went away. `running_limit`,
 * `runner_time_limit`, `plan_limit`: a limit of the organisation's plan. `feature_disabled`: Studio was turned off meanwhile.
 */
export const STUDIO_ANSWER_ERRORS = ['turn_failed', 'tools_unreachable', 'runner_unavailable', 'cost_limit', 'timeout', 'context_full', 'lost', 'running_limit', 'runner_time_limit', 'plan_limit', 'feature_disabled'] as const
export type StudioAnswerError = (typeof STUDIO_ANSWER_ERRORS)[number]

export const StudioChatMessage = z.strictObject({
  id: Id,
  role: z.enum(['person', 'assistant', 'note']),
  status: z.enum(['streaming', 'done', 'failed', 'canceled']),
  text: z.string(),
  /** Counts each change of an answer. */
  seq: Count,
  error: z.enum(STUDIO_ANSWER_ERRORS).nullable(),
  /** The card with which this answer asks the person. */
  questions: AgentChatQuestions.nullable(),
  /** What it proposes for sentences that need a system which the project does not have. */
  proposals: z.array(StudioNeed).max(L.needs).nullable(),
  /** What the person chose on the card of the answer before. */
  answers: AgentChatAnswers.nullable(),
  note: StudioAssistantNote.nullable(),
  /** What the person sent with the message. */
  documents: z.array(StudioChatDocument).max(L.documents),
  /** Null when this answer read no document. */
  reading: StudioDocumentReading.nullable(),
  /** How often the answer proposed files. */
  rounds: Count,
  model: z.string().nullable(),
  costUsd: z.number().min(0).nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})
export type StudioChatMessage = z.infer<typeof StudioChatMessage>

export const StudioChatSummary = z.strictObject({
  id: Id,
  title: z.string(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** An answer is being written. */
  busy: z.boolean(),
  /** Files of its draft that nobody took yet. */
  draftFiles: Count,
})
export type StudioChatSummary = z.infer<typeof StudioChatSummary>

export const StudioAssistant = z.strictObject({
  /** Whether the assistant can work, and who can change that (as for the Specs agent). */
  readiness: AgentReadiness,
  chats: z.array(StudioChatSummary).max(L.chats),
  /** The systems that it proposed last in one of these chats. */
  proposed: z.strictObject({ chatId: Id, needs: z.array(StudioNeed).max(L.needs) }).nullable(),
})
export type StudioAssistant = z.infer<typeof StudioAssistant>

export const StudioChat = z.strictObject({
  chat: StudioChatSummary,
  messages: z.array(StudioChatMessage).max(2 * L.messages),
})
export type StudioChat = z.infer<typeof StudioChat>

const Text = z.string().max(2 * L.messageChars)
const Documents = z.array(Id).min(1).max(L.documents)
export const StudioChatStart = z.strictObject({ text: Text, documents: Documents.optional() })
export type StudioChatStart = z.input<typeof StudioChatStart>
/** A message, or the answers to the card of the last answer. */
export const StudioChatSend = z
  .strictObject({ text: Text.optional(), answers: AgentChatAnswers.optional(), documents: Documents.optional() })
  .refine((body) => (body.text === undefined) !== (body.answers === undefined), 'send a text or answers')
  .refine((body) => body.documents === undefined || body.text !== undefined, 'documents go with a text')
export type StudioChatSend = z.input<typeof StudioChatSend>
/** The person's message and the answer that begins. */
export const StudioChatSent = z.strictObject({ chat: StudioChatSummary, message: StudioChatMessage, answer: StudioChatMessage })
export type StudioChatSent = z.infer<typeof StudioChatSent>
/** `answer`: the one that was stopped, or null when none was being written. */
export const StudioChatStopped = z.strictObject({ answer: StudioChatMessage.nullable() })
export type StudioChatStopped = z.infer<typeof StudioChatStopped>

/** Text of the answer from `offset` on. `rounds`: when it counts up, the draft is another one. `reading`: how far the documents are read. */
export const StudioAnswerDelta = z.strictObject({ messageId: Id, seq: Count, offset: Count, text: z.string(), rounds: Count.optional(), reading: StudioDocumentReading.optional() })
export type StudioAnswerDelta = z.infer<typeof StudioAnswerDelta>
export const StudioAnswerDone = z.strictObject({ message: StudioChatMessage })
export type StudioAnswerDone = z.infer<typeof StudioAnswerDone>

/** A file that the draft adds, changes or deletes. `content` is null for one that goes. */
export const StudioDraftFile = z.strictObject({ path: z.string(), change: z.enum(STUDIO_FILE_CHANGES), content: z.string().nullable() })
export type StudioDraftFile = z.infer<typeof StudioDraftFile>

/** What the person would take: always compared with the newest version of the project, also when somebody saved one meanwhile. */
export const StudioDraft = z.strictObject({
  /** Counts each change of the draft: accept and refuse name what the person saw. */
  revision: Count,
  /** The newest version of the project, which the draft lies on. */
  version: VersionNumber,
  summary: z.string(),
  files: z.array(StudioDraftFile).max(L.draftFiles),
  /** Places that somebody changed too since the assistant wrote its files. Their files stay out until the assistant writes them anew. */
  conflicts: z.array(StudioConflict).max(STUDIO_PROJECT_LIMITS.conflicts),
  /** Tests of the project that ask for something else with this draft, or that it takes out, and why, in the assistant's words. New tests are not named. */
  tests: z.strictObject({ changed: z.array(z.string()).max(L.draftFiles), deleted: z.array(z.string()).max(L.draftFiles), because: z.string() }),
  /** Null: the package is too large to be checked here. */
  check: StudioDraftCheck.nullable(),
  /** The same as sentences (docs/agents/changes.md). Null: the package is too large to compare. */
  comparison: StudioComparison.pick({ changes: true, total: true, form: true, unreadable: true, touched: true, format: true }).nullable(),
})
export type StudioDraft = z.infer<typeof StudioDraft>
/** `draft` is null when the assistant proposes nothing at the moment. */
export const StudioDraftAnswer = z.strictObject({ draft: StudioDraft.nullable() })
export type StudioDraftAnswer = z.infer<typeof StudioDraftAnswer>

const DraftChoice = {
  /** The draft that the person saw. Another one answers 409 `conflict` with the reason `draft_changed`. */
  revision: z.number().int().min(1),
  /** Only these files. Without it: all of them. */
  files: z.array(z.string().min(1).max(1_000)).min(1).max(L.draftFiles).optional(),
}
export const StudioDraftAccept = z.strictObject({ ...DraftChoice, message: StudioMessage.optional() })
export type StudioDraftAccept = z.input<typeof StudioDraftAccept>
export const StudioDraftRefuse = z.strictObject(DraftChoice)
export type StudioDraftRefuse = z.input<typeof StudioDraftRefuse>
export const StudioDraftAccepted = z.strictObject({
  version: StudioVersion,
  /** What the check says about the project now. */
  check: StudioDraftCheck.nullable(),
  /** Files of the draft that still wait. */
  left: Count,
})
export type StudioDraftAccepted = z.infer<typeof StudioDraftAccepted>
export const StudioDraftRefused = z.strictObject({ left: Count })
export type StudioDraftRefused = z.infer<typeof StudioDraftRefused>

const ASSISTANT = '/api/v1/orgs/:orgId/studio/projects/:projectId/assistant'
const CHAT = `${ASSISTANT}/chats/:chatId` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofChat = z.strictObject({ orgId: Id, projectId: Id, chatId: Id })
const ofDocument = z.strictObject({ orgId: Id, projectId: Id, documentId: Id })
/** The largest message, when JSON writes each of its characters as six (`\u0001`). */
const maxBodyBytes = 512 * 1024

export const STUDIO_ASSISTANT_ROUTES = {
  'studio.assistant.get': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.get', method: 'GET', path: ASSISTANT, params: ofProject, response: StudioAssistant }),
  'studio.assistant.start': defineRoute({
    ...studioPeople('assistant'), id: 'studio.assistant.start', method: 'POST', path: `${ASSISTANT}/chats`, params: ofProject, body: StudioChatStart, response: StudioChatSent, status: 201, idempotency: 'supported', maxBodyBytes,
  }),
  /** The bytes of the file. It is read at once and not kept: its text waits for the message that takes it. */
  'studio.assistant.addDocument': defineRoute({
    ...studioPeople('assistant'), id: 'studio.assistant.addDocument', method: 'POST', path: `${ASSISTANT}/documents`, params: ofProject, query: StudioDocumentQuery, response: StudioChatDocument, status: 201,
    idempotency: { refuse: 'a file that comes twice is two documents, of which a message takes one; the other goes after a day' }, maxBodyBytes: L.documentBytes,
    rawBody: { contentTypes: Object.values(STUDIO_DOCUMENT_TYPES), timeoutSeconds: 100 },
  }),
  /** Only one that no message took yet. The others go with their chat. */
  'studio.assistant.removeDocument': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.removeDocument', method: 'DELETE', path: `${ASSISTANT}/documents/:documentId`, params: ofDocument, response: z.undefined(), status: 204 }),
  'studio.assistant.chat': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.chat', method: 'GET', path: CHAT, params: ofChat, response: StudioChat }),
  'studio.assistant.send': defineRoute({
    ...studioPeople('assistant'), id: 'studio.assistant.send', method: 'POST', path: `${CHAT}/messages`, params: ofChat, body: StudioChatSend, response: StudioChatSent, status: 201, idempotency: 'supported', maxBodyBytes,
  }),
  'studio.assistant.events': defineRoute({
    ...studioPeople('assistant'), id: 'studio.assistant.events', method: 'GET', path: `${CHAT}/events`, params: ofChat, query: z.strictObject({ lastEventId: z.string().regex(/^[0-9a-fA-F-]{36}:[0-9]{1,9}$/).optional() }), response: { kind: 'sse' },
  }),
  'studio.assistant.stop': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.stop', method: 'POST', path: `${CHAT}/stop`, params: ofChat, response: StudioChatStopped }),
  'studio.assistant.delete': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.delete', method: 'DELETE', path: CHAT, params: ofChat, response: z.undefined(), status: 204 }),
  'studio.assistant.draft': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.draft', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${CHAT}/draft`, params: ofChat, response: StudioDraftAnswer }),
  'studio.assistant.accept': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.accept', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${CHAT}/draft/accept`, params: ofChat, body: StudioDraftAccept, response: StudioDraftAccepted, idempotency: 'supported', maxBodyBytes }),
  'studio.assistant.refuse': defineRoute({ ...studioPeople('assistant'), id: 'studio.assistant.refuse', method: 'POST', path: `${CHAT}/draft/refuse`, params: ofChat, body: StudioDraftRefuse, response: StudioDraftRefused, idempotency: 'supported', maxBodyBytes }),
} as const
