/**
 * TRC-9: text that rests on a file which not everybody of the project may read, or which has a confidentiality label
 * (docs/specs/restricted-sources.md).
 *
 * What an agent, a job or a program writes from such a file waits for the person it works for: nobody else sees it before that
 * person chose **Send anyway**. The document says from then on that it rests on restricted sources, and whoever takes it out of the
 * project is asked first: 409 `confirmation_required` with `details.reason` `restricted_sources` and `details.sources`
 * (`DocumentMark`). The same request with `acceptRestricted`, the `mark` that was answered, goes through.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The files a text rests on, in numbers: never their names. */
export const RestrictedSources = z.strictObject({
  files: z.number().int().min(1),
  /** The strictest label among them; null: none has a label that people are asked about ("Internal, restricted"). */
  label: z.string().max(200).nullable(),
  /** Not everybody may read all of them. */
  limited: z.boolean(),
  /** How many of `people` may read all of them; null where it is not known, or where everybody may. */
  readers: z.number().int().min(0).nullable(),
  people: z.number().int().min(0),
})
export type RestrictedSources = z.infer<typeof RestrictedSources>

/** A set of sources as the person saw it: another source, or another label, makes another mark. */
export const RestrictedMark = z.string().regex(/^[0-9a-f]{64}$/)
export const DocumentMark = z.strictObject({ ...RestrictedSources.shape, mark: RestrictedMark })
export type DocumentMark = z.infer<typeof DocumentMark>

/** In the body (or the query) of what takes a document out of its project: the mark that the person was told of. */
export const AcceptRestricted = RestrictedMark.optional()
export const AcceptRestrictedQuery = z.strictObject({ acceptRestricted: AcceptRestricted })

export const RESTRICTED_SOURCES_REASON = 'restricted_sources'
export const MARK_REMOVAL_REASON_MAX_CHARS = 1000

/**
 * What asks before a document with restricted sources goes on: sharing it with somebody outside of its project, inviting a guest, the
 * pull request of an export, a file for a person's own machine, a requirement or a skill for other projects, a chat on a work item, and
 * a list of what a file demands, and the approvals read out of a file. Publishing (SRC-17) asks in its own way (`limitedSources`).
 */
export const RESTRICTED_WAYS = ['share', 'guest', 'pull_request', 'download', 'shared_requirement', 'skill', 'chat', 'demands'] as const
export type RestrictedWay = (typeof RESTRICTED_WAYS)[number]

/** `details` of the 409 `confirmation_required`: what the person is asked about. `text`: a card of Ask the agent, which can also be written again without the files (`leaveOutRestricted`). */
export const RestrictedQuestion = z.object({ reason: z.literal(RESTRICTED_SOURCES_REASON), way: z.enum([...RESTRICTED_WAYS, 'text']), sources: DocumentMark })
export type RestrictedQuestion = z.infer<typeof RestrictedQuestion>

export const DocumentRestricted = z.strictObject({
  /** Null: the document has no mark. */
  mark: DocumentMark.nullable(),
  /** Whether the person may take the mark away (an Admin of the project). */
  mayRemove: z.boolean(),
  /** For who may take it away: who did so last, and why. */
  removed: z.strictObject({ personName: z.string().max(200).nullable(), reason: z.string().max(MARK_REMOVAL_REASON_MAX_CHARS), at: Timestamp }).nullable(),
})
export type DocumentRestricted = z.infer<typeof DocumentRestricted>

/** `sending`: it is being sent now. `failed`: it could not be written; `result` says why. */
export const HELD_TEXT_STATES = ['waiting', 'sending', 'sent', 'left_out', 'canceled', 'failed', 'expired'] as const
export type HeldTextState = (typeof HELD_TEXT_STATES)[number]
/** Who wrote it: an answer of Ask the agent, an automation's run, a job (a draft or an improvement), or a connected program. */
export const HELD_TEXT_ORIGINS = ['chat', 'automation', 'job', 'program'] as const
export type HeldTextOrigin = (typeof HELD_TEXT_ORIGINS)[number]
export const HELD_TEXTS_SHOWN = 100
/** Texts of one answer, or of one program, that wait at the same time. */
export const HELD_TEXTS_WAITING_MAX = 50
/** Files that the person may read, named for them alone. */
export const HELD_TEXT_FILES_SHOWN = 20
/** A person has this long to decide. */
export const HELD_TEXT_DAYS = 30

/** A text that waits for the person who asks for it. Nobody else sees it. */
export const HELD_TEXT_NAMES_SHOWN = 200

export const HeldText = z.strictObject({
  id: Id,
  origin: z.enum(HELD_TEXT_ORIGINS),
  /** For `chat` and `automation`: the chat and its answer. */
  chatId: Id.nullable(),
  messageId: Id.nullable(),
  /** For `job`. */
  jobId: Id.nullable(),
  /** The name of the automation or of the program; null for a chat and a job. */
  by: z.string().max(200).nullable(),
  /** What the agent wanted to call, and with what; null for a job, once it was decided, and for `arguments` also while `closed`. */
  tool: z.string().max(64).nullable(),
  arguments: z.record(z.string(), z.unknown()).nullable(),
  /** For a job, the texts it suggests, in the order of the document. */
  texts: z.array(z.string().max(20_000)).max(50),
  document: z.strictObject({ id: Id, title: z.string().max(500), specSlug: z.string().max(100).nullable() }).nullable(),
  sources: RestrictedSources,
  /** The files by name, those that the person may read now. */
  files: z.array(z.strictObject({ id: Id, name: z.string().max(1000) })).max(HELD_TEXT_FILES_SHOWN),
  /** What the ids in `arguments` stand for: a document, a rule, a plan, a step, a difference of a run or between a copy and its document. */
  names: z.array(z.strictObject({ id: z.string().min(1).max(64), name: z.string().max(1000) })).max(HELD_TEXT_NAMES_SHOWN),
  /** The person may not open one of the files any more, or its source cannot say so just now: the words are not shown, and cannot be sent. */
  closed: z.boolean(),
  /** Whether **Leave out** does something: a chat and a job can write again without the files. */
  mayLeaveOut: z.boolean(),
  state: z.enum(HELD_TEXT_STATES),
  /** After Send anyway: what the tool answered. */
  result: z.strictObject({ code: z.string().max(64), text: z.string().max(4000) }).nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  decidedAt: Timestamp.nullable(),
})
export type HeldText = z.infer<typeof HeldText>

export const HeldTextQuery = z.strictObject({ chatId: Id.optional(), jobId: Id.optional(), waiting: z.enum(['1']).optional() })
export const HeldTextList = z.strictObject({ texts: z.array(HeldText).max(HELD_TEXTS_SHOWN) })
export type HeldTextList = z.infer<typeof HeldTextList>

/**
 * - `send`: the text is written as the person, and the document gets the mark. One that is `closed` waits as before;
 * - `leave_out`: the text goes, and what wrote it does not get these files any more: a chat writes again, a job starts again;
 * - `cancel`: the text goes.
 */
export const HELD_TEXT_CHOICES = ['send', 'leave_out', 'cancel'] as const
export const HeldTextDecideBody = z.strictObject({ ids: z.array(Id).min(1).max(HELD_TEXTS_WAITING_MAX), choice: z.enum(HELD_TEXT_CHOICES) })
export type HeldTextDecideBody = z.infer<typeof HeldTextDecideBody>
export const HeldTextDecision = z.strictObject({
  texts: z.array(HeldText).max(HELD_TEXTS_WAITING_MAX),
  /** `leave_out` of a job: the job that writes again. */
  jobIds: z.array(Id).max(HELD_TEXTS_WAITING_MAX),
})
export type HeldTextDecision = z.infer<typeof HeldTextDecision>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_RESTRICTED_ROUTES = {
  'specs.heldTexts.list': defineRoute({
    id: 'specs.heldTexts.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/held-texts',
    params: ProjectParams,
    query: HeldTextQuery,
    response: HeldTextList,
    ...session,
  }),
  'specs.heldTexts.decide': defineRoute({
    id: 'specs.heldTexts.decide',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/held-texts/decide',
    params: ProjectParams,
    body: HeldTextDecideBody,
    response: HeldTextDecision,
    ...session,
  }),
  'specs.documentMarks.get': defineRoute({
    id: 'specs.documentMarks.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/restricted-sources',
    params: DocumentParams,
    response: DocumentRestricted,
    ...session,
  }),
  'specs.documentMarks.remove': defineRoute({
    id: 'specs.documentMarks.remove',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/restricted-sources/remove-mark',
    params: DocumentParams,
    /** `mark`: what the Admin saw. Another one by now answers 409 `stale`. */
    body: z.strictObject({ mark: RestrictedMark, reason: z.string().trim().min(1).max(MARK_REMOVAL_REASON_MAX_CHARS) }),
    response: DocumentRestricted,
    ...session,
  }),
} as const
