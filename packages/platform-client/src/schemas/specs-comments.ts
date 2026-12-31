/**
 * Threaded comments on spec documents (SPC-05).
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/comment-threads   specs.comments.listThreads    specs.document.read
 * POST   /api/v1/orgs/:orgId/documents/:documentId/comment-threads   specs.comments.createThread   specs.document.comment (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/comments      specs.comments.reply          specs.document.comment (201; Idempotency-Key)
 * PATCH  /api/v1/orgs/:orgId/comments/:commentId                     specs.comments.edit           the author, within 7 days
 * DELETE /api/v1/orgs/:orgId/comments/:commentId                     specs.comments.delete         the author, or specs.comment.moderate
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/resolve       specs.comments.resolve        the thread's author, or specs.comment.moderate
 *                                                                     (EDT-8: `{ rating: 'up' | 'down' }` on a thread an agent started)
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/reopen        specs.comments.reopen         the thread's author, or specs.comment.moderate
 * PUT    /api/v1/orgs/:orgId/comment-threads/:threadId/audience      specs.comments.setAudience    the thread's author, or specs.comment.moderate; members only
 * PATCH  /api/v1/orgs/:orgId/comment-threads/:threadId               specs.comments.setKind        the thread's author, or specs.comment.moderate
 * POST   /api/v1/orgs/:orgId/comment-threads/:threadId/read          specs.comments.markRead       specs.document.read (204)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/comment-counts specs.comments.counts         specs.project.view: only documents the caller may read
 *
 * A thread points at a range of the document (CRDT relative positions and the quoted text, so it follows concurrent
 * edits) or at the whole document. Comments are stored outside the document. A body is Markdown; a mention is written
 * `@[Display Name](user:<uuid>)` (`commentMention`) and must name a person who can read the document.
 *
 * RVW-1: a thread may have a kind (`FINDING_KINDS`): what is wrong with its passage. Null is a normal comment. A thread of a
 * kind may carry the change that would settle it (`offer`) and the place it contradicts or repeats (`other`). An open thread
 * of the same kind on the same passage makes a second one 409 `conflict` with `details.reason` `finding_exists` and
 * `details.threadId`.
 *
 * `source` and `sourceRef` come from the authenticated caller, never from a request body.
 *
 * Guests (SGN-2) read the threads of the documents they were given, except those with `membersOnly`: for a guest these do
 * not exist, in no list, count, search or notification.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CODE_PATH_MAX_CHARS, CODE_REPOSITORY_MAX_CHARS, CodePath } from './code-path.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { ATTACHMENT_LIMITS, AttachmentSummary } from './specs-attachments.ts'
import { DIFFERENCE_STATES } from './specs-differences.ts'
import { ThreadQuestion } from './specs-source-question.ts'
import { OFFER_SIDES, SuggestionQuote, SuggestionRelativePosition, SuggestionSourceRef, SUGGESTION_KINDS, SUGGESTION_SOURCES } from './specs-suggestions.ts'

export const COMMENT_SOURCES = SUGGESTION_SOURCES
export type CommentSource = (typeof COMMENT_SOURCES)[number]

export const COMMENT_THREAD_STATUSES = ['open', 'resolved'] as const
export type CommentThreadStatus = (typeof COMMENT_THREAD_STATUSES)[number]

/** EDT-8: what the person who resolves a thread an agent started says of it: useful (`up`) or not (`down`). */
export const COMMENT_AGENT_RATINGS = ['up', 'down'] as const
export type CommentAgentRating = (typeof COMMENT_AGENT_RATINGS)[number]

/**
 * RVW-1: what is wrong with the passage of a comment, the heaviest first: it says the opposite of another place, something is
 * not said, it can be read in two ways, it is written twice, or the code does something else.
 */
export const FINDING_KINDS = ['contradicts', 'missing', 'unclear', 'twice', 'differs'] as const
export type FindingKind = (typeof FINDING_KINDS)[number]

/** Limits of SPC-05 step 7. */
export const COMMENT_LIMITS = {
  /** Characters of one comment (as artifact comments, ART-40's `COMMENT_TEXT_MAX`). */
  bodyChars: 4000,
  commentsPerThread: 200,
  threadsPerDocument: 2000,
  /** Comments (new threads and replies) one person writes in a minute. */
  perMinute: 30,
  mentionsPerComment: 10,
  /** Days a comment can be edited by its author. */
  editDays: 7,
  /** Threads one list page holds (the Comments panel reads 500 at once). */
  pageMax: 500,
  quoteExact: 4000,
  quoteContext: 64,
  /** RVW-1: characters of the text an offer writes, and of the words on its button. */
  offerChars: 4000,
  offerLabelChars: 40,
  /** RVW-1: characters of the words quoted of the other place, and of the ID of a criterion, requirement or heading there. */
  otherQuoteChars: 1000,
  /** The key of a ticket that a comment names as its other place. */
  otherTicketChars: 255,
  otherAnchorChars: 200,
  /** RVW-2: characters of the reason why a finding is not a problem. */
  reasonChars: 200,
  /** RVW-1: documents with open findings one answer counts. */
  countedDocuments: 10_000,
  /** RVW-6: comments that the agent is asked about at once, and the places that one answer of it names. */
  asksAtOnce: 20,
  checkPlaces: 6,
} as const

/** A mention in a body: `@[Display Name](user:<uuid>)`. The name is what the writer saw; the id decides. */
export const COMMENT_MENTION = /@\[([^\]\n]{1,200})\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/g

/** How a mention of `userId` is written (a `]` in the name would end it early, so it is dropped). */
export function commentMention(userId: string, displayName: string): string {
  const name = displayName.replace(/[\]\n\r]/g, '').trim().slice(0, 200) || 'someone'
  return `@[${name}](user:${userId})`
}

/** The ids a body mentions, each once, in the order they first appear. */
export function commentMentions(body: string): string[] {
  const out: string[] = []
  for (const m of body.matchAll(COMMENT_MENTION)) {
    const id = (m[2] as string).toLowerCase()
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/** Where a thread points: a range (relative positions and the quote) or the whole document. */
export const CommentAnchor = z.union([
  z.strictObject({
    type: z.literal('range'),
    start: SuggestionRelativePosition,
    end: SuggestionRelativePosition,
    quote: z.strictObject({ exact: z.string().max(COMMENT_LIMITS.quoteExact), prefix: z.string().max(COMMENT_LIMITS.quoteContext), suffix: z.string().max(COMMENT_LIMITS.quoteContext) }),
  }),
  z.strictObject({ type: z.literal('document') }),
])
export type CommentAnchor = z.infer<typeof CommentAnchor>

/**
 * The anchor of a new thread: a range the editor took from the selection (`anchorAt`: relative positions and the
 * quote), a quote alone (agents and MCP clients: the unique occurrence of `prefix + exact + suffix` in the current
 * text, 409 `anchor_ambiguous` or `anchor_not_found` otherwise), or the whole document.
 */
export const CommentAnchorInput = z.union([
  z.strictObject({ type: z.literal('range'), start: SuggestionRelativePosition, end: SuggestionRelativePosition, quote: SuggestionQuote }),
  z.strictObject({ type: z.literal('quote'), quote: SuggestionQuote }),
  z.strictObject({ type: z.literal('document') }),
])
export type CommentAnchorInput = z.input<typeof CommentAnchorInput>

/** A comment body: Markdown, 1 to 4,000 characters. */
export const CommentBody = z.string().trim().min(1).max(COMMENT_LIMITS.bodyChars)

const oneLine = (value: string) => !/[\p{Cc}\u2028\u2029]/u.test(value)

/**
 * RVW-1: the change that would settle a finding: `replace` or `delete` the passage it is on, or `insert` text after it (text
 * that begins with a line break adds lines, such as a further criterion). `label` is what its button says. It is text, or
 * Markdown as a suggestion holds it, and becomes a suggestion only when a person presses the button.
 */
export const CommentOffer = z
  .strictObject({
    change: z.enum(SUGGESTION_KINDS),
    text: z.string().max(COMMENT_LIMITS.offerChars),
    label: z.string().trim().min(1).max(COMMENT_LIMITS.offerLabelChars).refine(oneLine, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  })
  .refine((v) => v.change === 'delete' || v.text.trim().length > 0, { message: 'must have the new text', path: ['text'] })
  .refine((v) => v.change !== 'delete' || v.text === '', { message: 'must be empty: a deletion writes nothing', path: ['text'] })
export type CommentOffer = z.infer<typeof CommentOffer>

/** RVW-5, SOU-2: a question about a finding with the answers that a person chooses from. */
export const ANSWER_LIMITS = { answers: 3, questionChars: 200, titleChars: 120, sideChars: 120 } as const
/** An answer by its place among the answers. */
export const AnswerNumber = z.number().int().min(0).max(ANSWER_LIMITS.answers - 1)
/** What an answer does to the text. `keep`: it stays as it is. */
export const ANSWER_CHANGES = [...SUGGESTION_KINDS, 'keep'] as const
export type AnswerChange = (typeof ANSWER_CHANGES)[number]

/** SOU-2: what an agent says when it writes a page and its sources do not agree. */
export const FLAG_LIMITS = {
  /** Flags that go with one proposed page. */
  perDocument: 40,
  /** What the other place says, in one or two sentences. */
  saysChars: 500,
  /** What was written for now, and why. */
  wroteChars: 300,
  /** Other pages on which the same difference stands. */
  alsoOn: 50,
  /** Characters of the words that one of them is about. */
  alsoQuoteChars: 120,
  /** Characters of the line that a flag of a proposed page stands at. */
  lineChars: 400,
  /** Flags of a page that an agent writes in several pieces. */
  perPage: 200,
} as const

/** RVW-1: the place a finding contradicts or repeats: words of a document, of a knowledge file or a meeting, of a copied ticket or of a file that somebody attached to a chat (SOU-2), or lines of code. */
export const COMMENT_PLACE_TYPES = ['document', 'file', 'code', 'ticket', 'attachment'] as const
export type CommentPlaceType = (typeof COMMENT_PLACE_TYPES)[number]

const PlaceAnchor = z.string().trim().min(1).max(COMMENT_LIMITS.otherAnchorChars)
const PlaceQuote = z.string().trim().min(1).max(COMMENT_LIMITS.otherQuoteChars)
const PlaceLine = z.number().int().min(1).max(10_000_000)

/**
 * `document`: a document the caller may read, by the ID of a criterion or requirement (`1.2`, `REQ-MRG-001`; the server finds
 * it when only words are quoted) and its words; `offer` changes that place instead of this one. `file`: a knowledge file, such
 * as the notes of a meeting, by the words of the line. `code`: lines of a file of a repository of the project. `ticket`: a copied ticket of
 * the project by its key (`SHOP-14`, `#1234`), or one of its comments, by its words.
 */
export const CommentPlaceInput = z.discriminatedUnion('type', [
  z
    .strictObject({ type: z.literal('document'), documentId: Id, anchor: PlaceAnchor.optional(), quote: PlaceQuote.optional(), offer: CommentOffer.optional() })
    .refine((v) => v.offer === undefined || v.quote !== undefined, { message: 'needs the words it changes', path: ['quote'] }),
  z.strictObject({ type: z.literal('file'), fileId: Id, quote: PlaceQuote }),
  z.strictObject({ type: z.literal('code'), repository: z.string().trim().min(1).max(CODE_REPOSITORY_MAX_CHARS).refine(oneLine, { message: 'must be one line' }).optional(), path: CodePath, line: PlaceLine, endLine: PlaceLine.optional() }),
  z.strictObject({ type: z.literal('ticket'), ticket: z.string().trim().min(1).max(COMMENT_LIMITS.otherTicketChars), comment: z.number().int().min(1).max(100_000).optional(), quote: PlaceQuote }),
])
export type CommentPlaceInput = z.input<typeof CommentPlaceInput>

/** The other place as the reader may see it. `readable: false` (gone, or not theirs to open) says nothing but its type. */
export const CommentPlace = z.discriminatedUnion('readable', [
  z.strictObject({ readable: z.literal(false), type: z.enum(COMMENT_PLACE_TYPES) }),
  z.strictObject({
    readable: z.literal(true),
    type: z.enum(COMMENT_PLACE_TYPES),
    /** The document's or spec's title, or the file's name. */
    name: z.string().max(400),
    /** Of a document: where its page is. */
    document: z
      .strictObject({ id: Id, projectKey: z.string().max(20), specSlug: z.string().max(200).nullable(), kind: z.string().max(40), docName: z.string().max(400).nullable() })
      .nullable(),
    /** The criterion, requirement or heading, by its ID when the comment was written. */
    anchor: z.string().max(COMMENT_LIMITS.otherAnchorChars).nullable(),
    fileId: Id.nullable(),
    /** `url`: the lines on the repository's host, in its main branch as it is today; null when it is not connected (any more), or its host's addresses are not known. */
    code: z.strictObject({ repository: z.string().max(CODE_REPOSITORY_MAX_CHARS).nullable(), path: z.string().max(CODE_PATH_MAX_CHARS), line: PlaceLine, endLine: PlaceLine, url: z.string().max(2_048).nullable().optional() }).nullable(),
    /** SOU-2: a copied ticket and its address; `comment` is the number of the one of its comments that says it. Absent for any other place. */
    ticket: z.strictObject({ key: z.string().max(COMMENT_LIMITS.otherTicketChars), comment: z.number().int().min(1).nullable(), url: z.string().max(2000).nullable() }).optional(),
    quote: z.string().max(COMMENT_LIMITS.otherQuoteChars).nullable(),
    /** Of a document: the change that would settle it there instead. */
    offer: CommentOffer.nullable(),
  }),
])
export type CommentPlace = z.infer<typeof CommentPlace>

/**
 * RVW-4: the suggestion that would settle a finding: it waits (`pending`), or it was accepted and settled it. Its ids are null when it is
 * in a document that the reader may not open.
 */
export const CommentSuggestion = z.strictObject({
  id: Id.nullable(),
  documentId: Id.nullable(),
  status: z.enum(['pending', 'accepted']),
  /** Which of the two changes of the finding it is; null for one that an agent or a person wrote otherwise. */
  side: z.enum(OFFER_SIDES).nullable(),
  authorUserId: Id.nullable(),
  authorName: z.string().max(200).nullable(),
  /** It was accepted, and what it takes to undo it is known. */
  canUndo: z.boolean(),
})
export type CommentSuggestion = z.infer<typeof CommentSuggestion>

/**
 * RVW-6: what the agent said when a person asked it about a comment: the comment is right, it is not, or nothing that the agent read
 * says so.
 */
export const COMMENT_VERDICTS = ['right', 'not_right', 'cannot_tell'] as const
export type CommentVerdict = (typeof COMMENT_VERDICTS)[number]

/** `read`: the places that the answer rests on, as the reader may see them. `mightKnow`: with `cannot_tell`, the person to ask next. */
export const CommentCheck = z.strictObject({
  verdict: z.enum(COMMENT_VERDICTS),
  read: z.array(CommentPlace).max(COMMENT_LIMITS.checkPlaces),
  mightKnow: z.strictObject({ userId: Id, name: z.string().max(200).nullable() }).nullable(),
})
export type CommentCheck = z.infer<typeof CommentCheck>

/** RVW-6: the agent looks at the comment (`asking`), or gave no answer (`failed`) for the reason `problem`: until it is asked again, or for a day. */
export const ThreadAsked = z.strictObject({
  state: z.enum(['asking', 'failed']),
  /** Who asked. */
  by: Id.nullable(),
  byName: z.string().max(200).nullable(),
  at: Timestamp,
  /** The `errorCode` of the agent's job with its detail, or one of `COMMENT_CHECK_PROBLEMS`. */
  problem: z.strictObject({ code: z.string().max(60), reason: z.string().max(200).nullable() }).nullable(),
})
export type ThreadAsked = z.infer<typeof ThreadAsked>

export const SpecComment = z.strictObject({
  id: Id,
  threadId: Id,
  /** The person, or the person the source acts for; null once that person's account is deleted ("Deleted user"). */
  authorUserId: Id.nullable(),
  authorName: z.string().max(200).nullable(),
  source: z.enum(COMMENT_SOURCES),
  sourceRef: SuggestionSourceRef,
  /** Empty once deleted. */
  body: z.string().max(COMMENT_LIMITS.bodyChars),
  mentions: z.array(Id).max(COMMENT_LIMITS.mentionsPerComment),
  editedAt: Timestamp.nullable(),
  deletedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  /** Its ready attachments, oldest first (SPC-17; none once the comment is deleted). */
  attachments: z.array(AttachmentSummary).max(ATTACHMENT_LIMITS.perComment),
  /** RVW-6: it is the agent's answer to "is this comment right?". Absent for any other comment. */
  check: CommentCheck.optional(),
})
export type SpecComment = z.infer<typeof SpecComment>

/** DFT-2: the difference that a comment of the kind `differs` marks: its number in the project (`<KEY>/differences/<number>`), and how it stands. */
export const ThreadDifference = z.strictObject({
  projectKey: z.string().max(20),
  number: z.number().int().min(1),
  state: z.enum(DIFFERENCE_STATES),
  /** Of `code_wrong`: this passage says something else than the text that is right, so its words have to change as well. */
  hasToChange: z.literal(true).optional(),
})
export type ThreadDifference = z.infer<typeof ThreadDifference>

/** An answer to a question about a finding, as a person reads it before they choose. */
export const FlagAnswerView = z.strictObject({
  title: z.string().min(1).max(ANSWER_LIMITS.titleChars),
  pro: z.string().max(ANSWER_LIMITS.sideChars),
  con: z.string().max(ANSWER_LIMITS.sideChars),
  /** `there`: it changes the words of the other place, a document, and this text stays. */
  side: z.enum(['here', 'there']),
  change: z.enum(ANSWER_CHANGES),
  text: z.string().max(COMMENT_LIMITS.offerChars),
})
export type FlagAnswerView = z.infer<typeof FlagAnswerView>

/**
 * SOU-2: what an agent said of the difference that it raised with the page it wrote. `question` is null where it came without
 * answers to choose from; its `madeAt` says which one it is, so that an answer that was written again since is not taken. `kept`:
 * a person decided that the text stays. `alsoOn`: the other places, on this page or another one, where an open flag rests on the same words of
 * the same place, of those that the reader may open, with the words it is about (`quote`). `who`: of an open question that a check of depth asks
 * (DPH-5), the person who might know the answer; nobody has been told.
 */
export const ThreadFlag = z.strictObject({
  /** What the other place says; of an open question what nobody says. */
  says: z.string().max(FLAG_LIMITS.saysChars),
  /** What was written for now, and why; empty when the agent did not say. */
  wrote: z.string().max(FLAG_LIMITS.wroteChars),
  question: z
    .strictObject({
      madeAt: Timestamp,
      text: z.string().min(1).max(ANSWER_LIMITS.questionChars),
      answers: z.array(FlagAnswerView).max(ANSWER_LIMITS.answers),
      /** The answer that the agent would take. */
      recommended: AnswerNumber.nullable(),
    })
    .nullable(),
  kept: z.boolean(),
  who: z.strictObject({ id: Id, name: z.string().max(200) }).optional(),
  alsoOn: z
    .array(z.strictObject({ threadId: Id, documentId: Id, name: z.string().max(400), quote: z.string().max(FLAG_LIMITS.alsoQuoteChars), projectKey: z.string().max(20), specSlug: z.string().max(200).nullable(), kind: z.string().max(40), docName: z.string().max(400).nullable() }))
    .max(FLAG_LIMITS.alsoOn),
})
export type ThreadFlag = z.infer<typeof ThreadFlag>
export const SpecCommentThread = z.strictObject({
  id: Id,
  projectId: Id,
  documentId: Id,
  anchor: CommentAnchor,
  status: z.enum(COMMENT_THREAD_STATUSES),
  /** When the anchored text was found gone ("The text this comment was on was removed"). */
  orphanedAt: Timestamp.nullable(),
  resolvedBy: Id.nullable(),
  resolvedByName: z.string().max(200).nullable(),
  resolvedAt: Timestamp.nullable(),
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /**
   * EDT-8: an agent wrote its first comment (source `agent`, or `automation` for an agent run or chat turn an
   * automation started): resolving it takes a rating.
   */
  byAgent: z.boolean(),
  /** EDT-8: the rating its resolver gave (null: none, or skipped), who gave it and when; it stays when reopened. */
  agentRating: z.enum(COMMENT_AGENT_RATINGS).nullable(),
  ratedBy: Id.nullable(),
  ratedByName: z.string().max(200).nullable(),
  ratedAt: Timestamp.nullable(),
  /** Only members of the organisation read it: no guest who may open the document does. Absent: everybody who reads the document. */
  membersOnly: z.literal(true).optional(),
  /** Someone else wrote in it since the caller last opened it. */
  unread: z.boolean(),
  /** The first comment that is new to the caller. Absent when nothing is. */
  newFrom: Id.optional(),
  /** TRC-5: it asks about a source of a requirement. Absent for any other thread. */
  question: ThreadQuestion.optional(),
  /** DFT-2: the difference between code and documents that it marks, for people of the project. Absent for any other thread. */
  difference: ThreadDifference.optional(),
  /** RVW-1: what is wrong with its passage; null for a normal comment. */
  kind: z.enum(FINDING_KINDS).nullable(),
  /** RVW-1: the change that would settle it. */
  offer: CommentOffer.nullable(),
  /** RVW-1: the place it contradicts or repeats. */
  other: CommentPlace.nullable(),
  /** SOU-2: an agent raised it with the page it wrote. Absent for any other thread, and for whoever may not open the other place. */
  flag: ThreadFlag.optional(),
  /** RVW-2: somebody resolved it as not a problem: the one of its comments that says why. */
  notAProblem: Id.nullable(),
  /** RVW-4: the suggestion that waits for an open thread, or that settled a resolved one. */
  suggestion: CommentSuggestion.nullable(),
  /** RVW-6: a person asked the agent about it, and its answer is not there. Absent otherwise. */
  asked: ThreadAsked.optional(),
  /** In the order they arrived. */
  comments: z.array(SpecComment).max(COMMENT_LIMITS.commentsPerThread),
})
export type SpecCommentThread = z.infer<typeof SpecCommentThread>

export const SpecCommentThreadList = z.strictObject({
  items: z.array(SpecCommentThread).max(COMMENT_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
  /** RVW-2: when an agent last reviewed the document to the end; null when none did. */
  reviewedAt: Timestamp.nullable(),
})
export type SpecCommentThreadList = z.infer<typeof SpecCommentThreadList>

export const ListCommentThreadsQuery = z.strictObject({
  status: z.enum(['open', 'resolved', 'all']).default('open'),
  /** RVW-1: only threads of one kind; `none`: only normal comments. */
  kind: z.enum([...FINDING_KINDS, 'none']).optional(),
  limit: z.coerce.number().int().min(1).max(COMMENT_LIMITS.pageMax).default(COMMENT_LIMITS.pageMax),
  cursor: z.string().min(1).max(512).optional(),
})

/**
 * `membersOnly`: whether guests are kept from reading the thread (403 for a guest). Without it, what a person writes in the app is
 * for everybody who reads the document, and what an agent or another program writes is for members only while a guest may open the
 * document, unless it mentions one.
 */
export const CreateCommentThreadBody = z.strictObject({
  anchor: CommentAnchorInput,
  body: CommentBody,
  membersOnly: z.boolean().optional(),
  kind: z.enum(FINDING_KINDS).nullable().optional(),
  offer: CommentOffer.nullable().optional(),
  other: CommentPlaceInput.nullable().optional(),
})
export type CreateCommentThreadBody = z.input<typeof CreateCommentThreadBody>

/** A reply; a resolved thread is reopened only with `reopen: true`. */
export const ReplyCommentBody = z.strictObject({ body: CommentBody, reopen: z.boolean().optional() })
export type ReplyCommentBody = z.input<typeof ReplyCommentBody>

/**
 * EDT-8: resolving a thread an agent started may rate it (400 `validation_failed` with `details.reason`
 * `not_agent_thread` on any other); without a rating the thread keeps the one it had.
 */
export const ResolveCommentThreadBody = z.strictObject({
  rating: z.enum(COMMENT_AGENT_RATINGS).optional(),
  /**
   * RVW-2: it is not a problem, with the reason in one line, which becomes a comment of the thread. An agent does not report it again
   * while the words of the passage are the same. On a thread an agent started it counts as not useful, unless a rating says otherwise.
   */
  notAProblem: z
    .string()
    .trim()
    .min(1)
    .max(COMMENT_LIMITS.reasonChars)
    .regex(/^[^\r\n]*$/, 'one line')
    .optional(),
})
export type ResolveCommentThreadBody = z.input<typeof ResolveCommentThreadBody>

/** Who reads a thread. A thread a guest wrote in stays theirs to read (409 `conflict`, `details.reason` `guest_in_thread`). */
export const CommentAudienceBody = z.strictObject({ membersOnly: z.boolean() })
export type CommentAudienceBody = z.input<typeof CommentAudienceBody>

/** RVW-1: the kind a person gives a thread; null makes it a normal comment. */
export const SetCommentKindBody = z.strictObject({ kind: z.enum(FINDING_KINDS).nullable() })
export type SetCommentKindBody = z.input<typeof SetCommentKindBody>

/** RVW-1: open threads of each kind; threads without a kind are not counted. */
export const FindingCounts = z.strictObject({
  contradicts: z.number().int().min(0),
  missing: z.number().int().min(0),
  unclear: z.number().int().min(0),
  twice: z.number().int().min(0),
  differs: z.number().int().min(0),
})
export type FindingCounts = z.infer<typeof FindingCounts>

/** The documents of the project with an open finding that the caller may read, and all of them together. */
export const ProjectFindingCounts = z.strictObject({
  total: FindingCounts,
  documents: z.array(z.strictObject({ documentId: Id, counts: FindingCounts })).max(COMMENT_LIMITS.countedDocuments),
})
export type ProjectFindingCounts = z.infer<typeof ProjectFindingCounts>

export const EditCommentBody = z.strictObject({ body: CommentBody })
export type EditCommentBody = z.input<typeof EditCommentBody>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const ThreadParams = z.strictObject({ orgId: Id, threadId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const CommentParams = z.strictObject({ orgId: Id, commentId: Id })

export const SPECS_COMMENTS_ROUTES = {
  'specs.comments.listThreads': defineRoute({
    id: 'specs.comments.listThreads',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads',
    params: DocumentParams,
    query: ListCommentThreadsQuery,
    response: SpecCommentThreadList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.createThread': defineRoute({
    id: 'specs.comments.createThread',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/comment-threads',
    params: DocumentParams,
    body: CreateCommentThreadBody,
    response: SpecCommentThread,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.comments.reply': defineRoute({
    id: 'specs.comments.reply',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/comments',
    params: ThreadParams,
    body: ReplyCommentBody,
    response: SpecCommentThread,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.comments.edit': defineRoute({
    id: 'specs.comments.edit',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/comments/:commentId',
    params: CommentParams,
    body: EditCommentBody,
    response: SpecComment,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.delete': defineRoute({
    id: 'specs.comments.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/comments/:commentId',
    params: CommentParams,
    response: SpecComment,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.resolve': defineRoute({
    id: 'specs.comments.resolve',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/resolve',
    params: ThreadParams,
    body: ResolveCommentThreadBody.optional(),
    response: SpecCommentThread,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.reopen': defineRoute({
    id: 'specs.comments.reopen',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/reopen',
    params: ThreadParams,
    response: SpecCommentThread,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.setAudience': defineRoute({
    id: 'specs.comments.setAudience',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/audience',
    params: ThreadParams,
    body: CommentAudienceBody,
    response: SpecCommentThread,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.setKind': defineRoute({
    id: 'specs.comments.setKind',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId',
    params: ThreadParams,
    body: SetCommentKindBody,
    response: SpecCommentThread,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.counts': defineRoute({
    id: 'specs.comments.counts',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/comment-counts',
    params: ProjectParams,
    response: ProjectFindingCounts,
    auth: 'session',
    scope: 'org',
  }),
  'specs.comments.markRead': defineRoute({
    id: 'specs.comments.markRead',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/comment-threads/:threadId/read',
    params: ThreadParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
