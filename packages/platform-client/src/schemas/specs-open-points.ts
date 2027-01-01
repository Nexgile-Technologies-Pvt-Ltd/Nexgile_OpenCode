/**
 * The open points of a project (REG-1): what is not settled, with an owner, a date and a decision. Its assumptions
 * (REG-4): what the team goes on with until somebody knows.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/open-points                            specs.openPoints.list     specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points                            specs.openPoints.create   specs.document.comment (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number                    specs.openPoints.get      specs.project.view
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number                    specs.openPoints.update   specs.document.edit, or specs.document.comment for one's own point
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/decisions          specs.openPoints.decide   specs.document.edit (Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/comments           specs.openPoints.comment  specs.document.comment (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/links              specs.openPoints.link     specs.document.comment
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/links/:linkId      specs.openPoints.unlink   specs.document.edit, or specs.document.comment for one's own point
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/from-questions             specs.openPoints.keepQuestions  specs.document.comment (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/rests-on-it        specs.openPoints.restsOnIt      specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/changes            specs.openPoints.changes        specs.document.edit (202)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/follow-ups         specs.openPoints.followUp       specs.workItem.write (201)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/bug                specs.openPoints.fileBug        specs.document.edit (and tests.write)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/wording            specs.openPoints.suggestWording specs.document.suggest
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/open-points/:number/test               specs.openPoints.holdTest       specs.workItem.write (201)
 *
 * A contradiction has two to six sides: what each says, and the source that says it (TRC-1's fields, or a document of
 * the project). What a side says is shown only to people who may open its source, checked at each read; the point
 * itself, its title and its decision are shown to everyone who can view the project.
 *
 * An assumption has no sides: `assumed` (what the team goes on with), `howToCheck` and `ifWrong` (what changes then), all
 * in the team's own words. It ends `confirmed` or `wrong`; the decision says what holds.
 *
 * A rule that looks wrong (`behaviour`, RUL-4) has the rule of a feature document with its lines of code (`rule`), and one
 * to five sides that say otherwise. It is decided as `keep` (this is how it stays), `fix` (the code is wrong: a bug is
 * filed with what is right) or `unknown` (it stays open, with an owner and a date).
 *
 * An oddity (`oddity`, IMP-7) is something the product does that looks wrong and that no rule of a feature says: it has no
 * sides, `code` names its files and lines, `reliedOnBy` who relies on it (of a `behaviour` too), and the note says why it
 * looks wrong. It is decided like a rule that looks wrong; `dueOn` of the decision says until when it is kept, or by when it
 * is fixed. `view=oddities` lists both kinds. A list without a kind and a view has an oddity without a decision once it is
 * 30 days old. `test` makes the work item that holds a kept one with a test.
 *
 * `proposed` (an agent named it) becomes `open` when a person accepts it. A decision says who, when and why. A point
 * that is decided or dismissed can be opened again; nothing of its history is ever changed or taken away.
 *
 * `alike` names the other points about the same sentence of a source (`specs-open-point-alike.ts`), and `also` of a decision answers them with it.
 *
 * Refusals: 422 `source_refused` (`details.sides`: which side, by its place in the list, and why, as TRC-1 says it), 409
 * `open_point_exists` (`details.number`), 409 `version_conflict` and `already_decided` (`details.current`: the point as
 * it is now), 422 `limit_reached`, 403 `feature_disabled` while `specs.open_points` is off (for a rule that looks wrong
 * also while `specs.rule_decisions` is, for an oddity while `specs.oddities` is). 409 `conflict` with `details.reason`: `not_in_text` and `reworded` (the rule is
 * gone, or has other words than the person saw), `alike_changed` (`details.points`: those of `also` that somebody changed or decided meanwhile), `bug_open` and `code_unchanged` (it is too early for new words).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { KnowledgeOriginalPlace } from './knowledge-originals.ts'
import { TEST_BUG_STATUSES } from './limits-and-names.ts'
import { FEATURE_RULE_LIMITS } from './specs-feature-rules.ts'
import { ALIKE_POINTS_MAX, AnsweredToo, OpenPointAlike } from './specs-open-point-alike.ts'
import { CodeToday, CODE_TODAY_LIMITS } from './specs-code-today.ts'
import { isOddityKind, OPEN_POINT_KINDS, OPEN_POINT_STATES, RULE_FIX_STAGES, RULE_VERDICTS } from './specs-open-point-kinds.ts'
import { linesOfText, linesOrNull, OPEN_POINT_TITLE_CHARS, OpenPointTitle, RELIED_ON_BY_CHARS, ReliedOnBy } from './specs-open-point-words.ts'
import { WORK_ITEM_KEY_PATTERN, WORK_ITEM_STATUSES } from './specs-work-items.ts'
import { CodePath, REQUIREMENT_SOURCE_FILE_STATES, REQUIREMENT_SOURCE_LIMITS, RequirementSourceCode, RequirementSourceComment, WordsTarget } from './specs-sources.ts'
import { SUGGESTION_SOURCES } from './specs-suggestions.ts'
import { OPEN_POINT_TESTS_LISTED, OpenPointTest } from './specs-rule-tests.ts'

/** What a side can be: a source as TRC-1 names it, or a document of the project. `code` (DBR-7): lines of a test that expects something else than a rule says, which only an agent names. */
export const OPEN_POINT_SIDE_KINDS = ['knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'document', 'ticket', 'code'] as const
export type OpenPointSideKind = (typeof OPEN_POINT_SIDE_KINDS)[number]

/** A line of a point's history. */
export const OPEN_POINT_EVENTS = ['created', 'accepted', 'edited', 'assigned', 'due', 'linked', 'unlinked', 'comment', 'decided', 'confirmed', 'wrong', 'dismissed', 'reopened', 'keep', 'fix', 'unknown', 'bug', 'wording', 'test', 'side', 'code_changed', 'code_gone'] as const
export type OpenPointEventKind = (typeof OPEN_POINT_EVENTS)[number]

export const OPEN_POINT_LIMITS = {
  titleChars: OPEN_POINT_TITLE_CHARS,
  queryChars: 200,
  noteChars: 4000,
  decisionChars: 2000,
  /** What an assumption goes on with, how it can be checked, and what changes when it is wrong: each. */
  assumptionChars: 2000,
  reasonChars: 2000,
  commentChars: 4000,
  /** What one side says, as a source's quote. */
  saysChars: REQUIREMENT_SOURCE_LIMITS.quoteChars,
  sidesMin: 2,
  sidesMax: 6,
  /** RUL-4: what speaks against a rule that looks wrong; the rule itself is no side. */
  ruleSidesMin: 1,
  ruleSidesMax: 5,
  /** RUL-4: pieces of code shown of a rule that looks wrong. */
  ruleEvidence: 20,
  /** IMP-7: files and lines one oddity names. */
  codePlaces: 10,
  /** IMP-7: who relies on it. */
  reliedOnByChars: RELIED_ON_BY_CHARS,
  /** IMP-7: days after which an oddity without a decision is on the list of open points. */
  oddityDays: 30,
  /** Specs, documents and places one point concerns. */
  links: 50,
  /** Points of one project, whatever their state (422 `limit_reached`, `open_points`). */
  perProject: 2000,
  /** Of them, what agents proposed and nobody has accepted or dismissed yet (422 `limit_reached`, `open_points_proposed`). */
  proposedPerProject: 100,
  /** Lines of one point's history (422 `limit_reached`, `open_point_history`). */
  events: 1000,
  /** Points of one page of the list. */
  page: 50,
  /** A due date at most this many days ahead: five years. */
  dueDays: 1830,
  /** Days before its due date that an open point's owner is reminded, once. */
  remindDaysBefore: 2,
  /** Working days after an assumption's date that the project's Admins are told that it is still open, once. */
  overdueWorkingDays: 5,
  /** Unanswered questions of one chat that are kept at once. */
  keptQuestions: 50,
  /** Requirements, designs and work items listed of those that rest on a point, of each. */
  restsOnIt: 200,
} as const

const L = OPEN_POINT_LIMITS

export const OPEN_POINT_KEY_PATTERN = /^OP-[1-9][0-9]{0,8}$/

const Day = z.iso.date()

/** A document of the project with the words it says; the server finds them in its text. */
const DocumentSide = z.strictObject({ kind: z.literal('document'), documentId: Id, section: z.string().trim().max(600).optional(), quote: z.string().trim().min(1).max(L.saysChars * 4) })

/** One side of a new point. The server checks that the person may open the source, and that the words are in it. */
export const OpenPointSideBody = z
  .strictObject({
    target: z.union([WordsTarget, DocumentSide]),
    /** What a work item says, in the person's words: it has no quote of its own. */
    says: z.string().trim().min(1).max(L.saysChars).optional(),
    /** The day it says so. Without it, a file's side has the day its version was added. */
    datedOn: Day.optional(),
  })
  .refine((s) => (s.says !== undefined) === (s.target.kind === 'work_item'), { message: 'says what a work item says, and belongs to no other source', path: ['says'] })
export type OpenPointSideBody = z.infer<typeof OpenPointSideBody>

/** What a point concerns: a spec, a document, or a place of a document (`anchor` as TRC-1 writes it: `1.2`, `#refunds`). */
export const OpenPointLinkBody = z
  .strictObject({ specId: Id.optional(), documentId: Id.optional(), anchor: z.string().trim().min(1).max(REQUIREMENT_SOURCE_LIMITS.anchorChars).optional() })
  .refine((b) => (b.specId === undefined) !== (b.documentId === undefined), { message: 'must name a spec or a document' })
  .refine((b) => b.anchor === undefined || b.documentId !== undefined, { message: 'needs the document it is in', path: ['anchor'] })
export type OpenPointLinkBody = z.infer<typeof OpenPointLinkBody>

/** What an assumption says (REG-4). Each may wait until somebody writes it. */
const assumptionFields = {
  /** What the team goes on with. */
  assumed: linesOrNull(L.assumptionChars).optional(),
  howToCheck: linesOrNull(L.assumptionChars).optional(),
  /** What changes when it is wrong. */
  ifWrong: linesOrNull(L.assumptionChars).optional(),
} as const
const ASSUMPTION_FIELDS = ['assumed', 'howToCheck', 'ifWrong'] as const
const ONLY_ASSUMPTION = 'belongs to an assumption only'

const CodeLine = z.number().int().min(1).max(10_000_000)
/** IMP-7: a file of a connected repository that an oddity is in, and the lines when they are known. The server reads them. */
export const OpenPointCodeBody = z
  .strictObject({
    /** `owner/name`; without it, the project's first connected repository. */
    repository: z.string().trim().min(1).max(REQUIREMENT_SOURCE_LIMITS.codeRepositoryChars).optional(),
    path: CodePath,
    lineFrom: CodeLine.optional(),
    /** Without it, the one line `lineFrom`. */
    lineTo: CodeLine.optional(),
    /** Words of these lines, copied: with others there, the place is refused. */
    quote: z.string().min(1).max(REQUIREMENT_SOURCE_LIMITS.codeChars).optional(),
  })
  .refine((c) => c.lineFrom !== undefined || (c.lineTo === undefined && c.quote === undefined), { message: 'must be named with the lines', path: ['lineFrom'] })
  .refine((c) => c.lineTo === undefined || c.lineFrom === undefined || c.lineTo >= c.lineFrom, { message: 'must not be before lineFrom', path: ['lineTo'] })
export type OpenPointCodeBody = z.infer<typeof OpenPointCodeBody>

/** IMP-7: where an oddity is in the code. */
const CodePlaces = z.array(OpenPointCodeBody).max(L.codePlaces)
const NOT_AN_ODDITY = 'belongs to what looks wrong only'

export const CreateOpenPointBody = z
  .strictObject({
    kind: z.enum(OPEN_POINT_KINDS).default('contradiction'),
    /** The question. */
    title: OpenPointTitle,
    /** More about it: what depends on it, who was asked. */
    note: linesOrNull(L.noteChars).optional(),
    /** Of a contradiction, 2 to 6; an assumption has none; of a rule that looks wrong, 1 to 5: what speaks against it. */
    sides: z.array(OpenPointSideBody).max(L.sidesMax).default([]),
    /** RUL-4: the rule of a feature that looks wrong. The point concerns its line by itself. */
    ruleId: Id.optional(),
    /** IMP-7: who relies on what looks wrong, in the team's words. */
    reliedOnBy: ReliedOnBy.optional(),
    /** IMP-7: where an oddity is in the code; of a rule its own lines of code count. */
    code: CodePlaces.optional(),
    /** MAP-5, of an oddity: it stays, and why ("do not touch"). It is added and decided at once, for who may decide; `dueOn` is the day until which it stays. */
    keep: z.strictObject({ reason: linesOfText(L.reasonChars) }).optional(),
    ...assumptionFields,
    /** Without it, an assumption about a spec goes to the spec's author, else to who adds it. */
    ownerId: Id.nullable().optional(),
    dueOn: Day.nullable().optional(),
    links: z.array(OpenPointLinkBody).max(20).optional(),
    /** Add it although a point about the same passages, or an assumption for the same question, is there (409 `open_point_exists` names that one). */
    evenIfThere: z.boolean().optional(),
  })
  .superRefine((b, ctx) => {
    if (b.kind !== 'behaviour' && b.ruleId !== undefined) ctx.addIssue({ code: 'custom', path: ['ruleId'], message: 'belongs to a rule that looks wrong only' })
    if (!isOddityKind(b.kind) && b.reliedOnBy) ctx.addIssue({ code: 'custom', path: ['reliedOnBy'], message: NOT_AN_ODDITY })
    if (b.kind !== 'oddity' && (b.code?.length ?? 0) > 0) ctx.addIssue({ code: 'custom', path: ['code'], message: 'belongs to an oddity only' })
    if (b.kind !== 'oddity' && b.keep) ctx.addIssue({ code: 'custom', path: ['keep'], message: 'belongs to an oddity only' })
    if (b.kind === 'assumption') {
      if (b.sides.length > 0) ctx.addIssue({ code: 'custom', path: ['sides'], message: 'an assumption has no sides' })
      return
    }
    if (b.kind === 'behaviour') {
      if (b.ruleId === undefined) ctx.addIssue({ code: 'custom', path: ['ruleId'], message: 'must name the rule' })
      if (b.sides.length < L.ruleSidesMin || b.sides.length > L.ruleSidesMax) ctx.addIssue({ code: 'custom', path: ['sides'], message: `needs ${L.ruleSidesMin} to ${L.ruleSidesMax} sides` })
    } else if (b.kind === 'oddity') {
      if (b.sides.length > 0) ctx.addIssue({ code: 'custom', path: ['sides'], message: 'an oddity has no sides' })
    } else if (b.sides.length < L.sidesMin) ctx.addIssue({ code: 'custom', path: ['sides'], message: `needs at least ${L.sidesMin} sides` })
    for (const field of ASSUMPTION_FIELDS) if (b[field]) ctx.addIssue({ code: 'custom', path: [field], message: ONLY_ASSUMPTION })
  })
export type CreateOpenPointBody = z.input<typeof CreateOpenPointBody>

/** A question as two people would write it alike: its words without the case, the spaces and the mark at its end. An assumption for the same one is there already. */
export const openQuestionKey = (title: string): string => title.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/(?<![\s.?!:;…？！。；：])[\s.?!:;…？！。；：]+$/u, '').trim()

/** REG-4: keeps the questions of a chat with the agent that nobody answered as assumptions, each with the question as its title. */
export const KeepQuestionsBody = z.strictObject({ chatId: Id })
export type KeepQuestionsBody = z.infer<typeof KeepQuestionsBody>

/** The version the writer saw (`updatedAt`): another one answers 409 `version_conflict` with the point as it is. */
const seen = { updatedAt: Timestamp } as const

/** `reliedOnBy`, `code` and `dueOn` of what looks wrong can be changed after its decision too; the rest is opened again first. */
export const UpdateOpenPointBody = z
  .strictObject({ title: OpenPointTitle.optional(), note: linesOrNull(L.noteChars).optional(), ...assumptionFields, reliedOnBy: ReliedOnBy.optional(), code: CodePlaces.optional(), ownerId: Id.nullable().optional(), dueOn: Day.nullable().optional(), ...seen })
  .refine((b) => b.title !== undefined || b.note !== undefined || b.reliedOnBy !== undefined || b.code !== undefined || ASSUMPTION_FIELDS.some((f) => b[f] !== undefined) || b.ownerId !== undefined || b.dueOn !== undefined, { message: 'must change something' })
export type UpdateOpenPointBody = z.input<typeof UpdateOpenPointBody>

/** The reason that everyone who can view the project reads beside the outcome. */
const Reason = linesOfText(L.reasonChars)
/** RUL-4: the rule's words as the person read them: with other ones by now, 409 `conflict` (`reworded`). */
const SeenRule = z.string().max(FEATURE_RULE_LIMITS.ruleChars)
/** IMP-7: who relies on it, when that is said with the decision, and until when it is kept, or by when it is fixed. */
const oddityFields = { reliedOnBy: ReliedOnBy.optional(), dueOn: Day.nullable().optional() } as const
/** Other points about the same sentence that are answered in the same way with it. */
const answered = { also: AnsweredToo.optional() } as const
export const DecideOpenPointBody = z.discriminatedUnion('outcome', [
  /** A person takes over what an agent proposed. */
  z.strictObject({ outcome: z.literal('accepted'), ownerId: Id.nullable().optional(), dueOn: Day.nullable().optional(), ...seen }),
  /** What holds from now on: a side's words (`sideId` says which one it follows) or a third answer. */
  z.strictObject({ outcome: z.literal('decided'), sideId: Id.nullable().optional(), decision: linesOfText(L.decisionChars), reason: Reason, ...answered, ...seen }),
  /** Of an assumption: it holds. `reason`: how it was confirmed; `decision`: what holds in better words than what was assumed. */
  z.strictObject({ outcome: z.literal('confirmed'), decision: linesOfText(L.decisionChars).optional(), reason: Reason, ...seen }),
  /** Of an assumption: it does not hold; `decision` says what does. */
  z.strictObject({ outcome: z.literal('wrong'), decision: linesOfText(L.decisionChars), reason: Reason, ...seen }),
  /** RUL-4, of a rule that looks wrong, IMP-7, of an oddity: this is how it stays. `rule` is needed of a rule, and only there. */
  z.strictObject({ outcome: z.literal('keep'), rule: SeenRule.optional(), reason: Reason, ...oddityFields, ...answered, ...seen }),
  /** RUL-4, IMP-7: the code is wrong and is to be changed; `right` is the rule as it should be, or what the product should do. A bug is filed with it. */
  z.strictObject({ outcome: z.literal('fix'), rule: SeenRule.optional(), right: linesOfText(L.decisionChars), reason: Reason, ...oddityFields, ...answered, ...seen }),
  /** RUL-4: nobody can say yet. The point stays open; `ownerId` finds out until `dueOn`. */
  z.strictObject({ outcome: z.literal('unknown'), ownerId: Id, dueOn: Day, reason: Reason.optional(), ...seen }),
  /** There is nothing to decide. A proposal needs no reason. */
  z.strictObject({ outcome: z.literal('dismissed'), reason: Reason.optional(), ...answered, ...seen }),
  /** A settled or dismissed point is open again. */
  z.strictObject({ outcome: z.literal('reopened'), reason: Reason, ...seen }),
])
export type DecideOpenPointBody = z.infer<typeof DecideOpenPointBody>

/** Writes the decision of a decided point to the project's decision log. */
export const LogOpenPointBody = z.strictObject({ ...seen })
export type LogOpenPointBody = z.infer<typeof LogOpenPointBody>

/** IMP-7: makes the work item that holds a kept oddity with a test, once. */
export const HoldOpenPointBody = z.strictObject({ ...seen })
export type HoldOpenPointBody = z.infer<typeof HoldOpenPointBody>

export const CommentOpenPointBody = z.strictObject({ body: linesOfText(L.commentChars) })
export type CommentOpenPointBody = z.infer<typeof CommentOpenPointBody>

const PersonName = z.string().max(200).nullable()

/** A document as a point names it, with what its address needs. */
export const OpenPointDocument = z.strictObject({
  id: Id,
  kind: z.string().max(40),
  /** A product, steering, design, skill or feature document's name; null for a spec's document. */
  name: z.string().max(200).nullable(),
  title: z.string().max(4000),
  specSlug: z.string().max(200).nullable(),
  specTitle: z.string().max(4000).nullable(),
})
export type OpenPointDocument = z.infer<typeof OpenPointDocument>

export const OpenPointSide = z.strictObject({
  id: Id,
  kind: z.enum(OPEN_POINT_SIDE_KINDS),
  /** Whether the reader may open its source. When not, everything below is null. */
  readable: z.boolean(),
  /** What it says: the file's own words, the person's, or the comment as it is now. */
  says: z.string().max(L.saysChars).nullable(),
  /** The file's name, the page's title, the work item's key and title, the comment's author, the document's title. */
  name: z.string().max(4000).nullable(),
  fileId: Id.nullable(),
  fileVersion: z.number().int().min(1).nullable(),
  /** The file's version now, to say that a newer one exists. */
  fileCurrentVersion: z.number().int().min(1).nullable(),
  fileState: z.enum(REQUIREMENT_SOURCE_FILE_STATES).nullable(),
  /** SRC-11: that version's text alone is kept here: nothing to download, the file is there. Absent while its bytes are here. */
  atSource: KnowledgeOriginalPlace.optional(),
  /** SRC-19: since when the words of a `removed` file are gone from here. */
  passageRemovedAt: Timestamp.nullable(),
  refId: Id.nullable(),
  url: z.string().max(REQUIREMENT_SOURCE_LIMITS.urlChars).nullable(),
  headingPath: z.array(z.string().max(REQUIREMENT_SOURCE_LIMITS.headingChars)).max(REQUIREMENT_SOURCE_LIMITS.headings).nullable(),
  /** Of the kind `comment`: whether its author wrote it, or a program for them. Absent for another kind. */
  comment: RequirementSourceComment.optional(),
  /** Of the kind `document`; null once it is deleted. */
  document: OpenPointDocument.nullable(),
  /** The day a person gave, else the day the file's version was added. */
  date: Day.nullable(),
})
export type OpenPointSide = z.infer<typeof OpenPointSide>

export const OpenPointLink = z.strictObject({
  id: Id,
  kind: z.enum(['spec', 'document', 'place']),
  spec: z.strictObject({ id: Id, slug: z.string().max(200), title: z.string().max(4000) }).nullable(),
  document: OpenPointDocument.nullable(),
  anchor: z.string().max(REQUIREMENT_SOURCE_LIMITS.anchorChars).nullable(),
  /** The words of the place, as last read. */
  anchorText: z.string().max(1000).nullable(),
  /** The place is no longer in the document. */
  anchorGone: z.boolean(),
})
export type OpenPointLink = z.infer<typeof OpenPointLink>

export const OpenPointDecision = z.strictObject({
  /** The side it follows; null for a third answer, for an assumption and for a dismissed point. */
  sideId: Id.nullable(),
  /** What holds. Null for a dismissed point. */
  decision: z.string().max(L.decisionChars * 4).nullable(),
  reason: z.string().max(L.reasonChars * 4).nullable(),
  by: Id.nullable(),
  byName: PersonName,
  at: Timestamp,
})
export type OpenPointDecision = z.infer<typeof OpenPointDecision>

export const OpenPointBug = z.strictObject({
  id: Id,
  number: z.number().int().min(1),
  /** `BUG-31`. */
  key: z.string().max(20),
  title: z.string().max(400),
  status: z.enum(TEST_BUG_STATUSES),
  /** The work items it is planned in. */
  workItems: z.array(z.strictObject({ id: Id, key: z.string().max(40) })).max(20),
})
export type OpenPointBug = z.infer<typeof OpenPointBug>

/** RUL-4: the rule of a feature that looks wrong: what the product does today. */
export const OpenPointRule = z.strictObject({
  /** Null once its line left the document for good. */
  id: Id.nullable(),
  ref: z.string().max(80).nullable(),
  /** Its words when the point was made; since a decision, those the decision is about. */
  text: SeenRule,
  /** Its words now; null when it is not in the document. */
  now: SeenRule.nullable(),
  document: OpenPointDocument.nullable(),
  /** The lines of code it rests on now. */
  evidence: z.array(RequirementSourceCode).max(L.ruleEvidence),
  /** Its words or its lines of code are no longer those the decision is about. */
  changed: z.boolean(),
  /** QAL-2: why it is not to be read as what the code does today; absent when nothing speaks against it. */
  codeToday: z.array(CodeToday).min(1).max(CODE_TODAY_LIMITS.reasons).optional(),
})
export type OpenPointRule = z.infer<typeof OpenPointRule>

/** IMP-7: where an oddity is in the code, as it was read when somebody named it. */
export const OpenPointCode = z.strictObject({
  repository: z.string().max(REQUIREMENT_SOURCE_LIMITS.codeRepositoryChars),
  /** Whether the project is connected to it: without that nobody can be warned. */
  isConnected: z.boolean(),
  path: z.string().max(REQUIREMENT_SOURCE_LIMITS.codePathChars),
  /** Null for the whole file. */
  lineFrom: z.number().int().min(1).nullable(),
  lineTo: z.number().int().min(1).nullable(),
  /** Null while the host has not answered. */
  commit: z.string().max(64).nullable(),
  /** The file's own lines, credentials masked; null for a whole file, and when nobody could read them. */
  text: z.string().max(REQUIREMENT_SOURCE_LIMITS.codeChars + 1000).nullable(),
  url: z.string().max(2048).nullable(),
})
export type OpenPointCode = z.infer<typeof OpenPointCode>

export const OpenPoint = z.strictObject({
  id: Id,
  projectId: Id,
  number: z.number().int().min(1),
  key: z.string().max(20),
  kind: z.enum(OPEN_POINT_KINDS),
  state: z.enum(OPEN_POINT_STATES),
  title: z.string().max(L.titleChars * 4),
  note: z.string().max(L.noteChars * 4).nullable(),
  /** REG-4: what an assumption goes on with, how to check it and what changes when it is wrong; null while nobody wrote it, and for a contradiction. */
  assumed: z.string().max(L.assumptionChars * 4).nullable(),
  howToCheck: z.string().max(L.assumptionChars * 4).nullable(),
  ifWrong: z.string().max(L.assumptionChars * 4).nullable(),
  /** RUL-4: the rule that looks wrong, what a person said of it, and of `fix` what it waits for and its bug (null without one, and for who may not read bugs). Null for the other kinds. */
  rule: OpenPointRule.nullable(),
  verdict: z.enum(RULE_VERDICTS).nullable(),
  fix: z.strictObject({ stage: z.enum(RULE_FIX_STAGES), bug: OpenPointBug.nullable() }).nullable(),
  /** IMP-7, of a rule that looks wrong and of an oddity: who relies on it. */
  reliedOnBy: z.string().max(L.reliedOnByChars * 4).nullable(),
  /** IMP-7, of an oddity: its files and lines; empty for the other kinds (a rule has its own, `rule.evidence`). */
  code: z.array(OpenPointCode).max(L.codePlaces),
  /** It has a place in the code (of its rule, or of its own) that this reader does not see: a guest of the project sees no code. */
  hidesCode: z.literal(true).optional(),
  /** IMP-7: the work item that holds it with a test, unless that was canceled. */
  test: z.strictObject({ item: z.string().regex(WORK_ITEM_KEY_PATTERN), status: z.enum(WORK_ITEM_STATUSES) }).nullable(),
  ownerId: Id.nullable(),
  ownerName: PersonName,
  dueOn: Day.nullable(),
  /** What a decided or dismissed point came to; null while it is open. */
  decision: OpenPointDecision.nullable(),
  sides: z.array(OpenPointSide).max(L.sidesMax),
  /** In a list: the numbers of other points about the same sentence of a source; absent without any. */
  alike: z.array(z.number().int().min(1)).max(ALIKE_POINTS_MAX).optional(),
  /** QAL-2, in a list: those of `alike` that somebody has decided; absent without any. */
  alikeDecided: z.array(z.number().int().min(1)).max(ALIKE_POINTS_MAX).optional(),
  links: z.array(OpenPointLink).max(L.links),
  source: z.enum(SUGGESTION_SOURCES),
  createdBy: Id.nullable(),
  createdByName: PersonName,
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type OpenPoint = z.infer<typeof OpenPoint>

export const OpenPointEvent = z.strictObject({
  id: Id,
  event: z.enum(OPEN_POINT_EVENTS),
  /** Null for the system, and once their account is gone. */
  by: Id.nullable(),
  byName: PersonName,
  source: z.enum([...SUGGESTION_SOURCES, 'system']),
  at: Timestamp,
  /** The comment, or the decision. */
  body: z.string().max(L.commentChars * 4).nullable(),
  reason: z.string().max(L.reasonChars * 4).nullable(),
  sideId: Id.nullable(),
  /** `assigned`: to whom (null: nobody). */
  personId: Id.nullable(),
  personName: PersonName,
  dueOn: Day.nullable(),
})
export type OpenPointEvent = z.infer<typeof OpenPointEvent>

/** One point with everything that happened to it, oldest first. */
export const OpenPointDetail = z.strictObject({
  point: OpenPoint,
  history: z.array(OpenPointEvent).max(L.events),
  /** The document of the project's decision log that has the decision: one it concerns, made since; null while there is none. */
  log: OpenPointDocument.nullable(),
  /** RUL-8: of a rule, the cases that did not pass on the system that runs today; empty for who may not read tests. */
  tests: z.array(OpenPointTest).max(OPEN_POINT_TESTS_LISTED),
  /** So many older ones are not among them. */
  moreTests: z.number().int().min(1).optional(),
  /** OLD-4: the difference between code and an old handbook that waits for the same decision, in the newest comparison that has it: it is decided in the words of that list (`specs.oldSpecs.decide`). Null without one, and while it cannot be decided there: a side that the reader may not open, a rule with other words by now, or several old statements that say different things. */
  oldDifference: z.strictObject({ planId: Id, id: Id }).nullable(),
  /** Other points about the same sentence of a source, those that wait first; absent without any. */
  alike: z.array(OpenPointAlike).max(ALIKE_POINTS_MAX).optional(),
})
export type OpenPointDetail = z.infer<typeof OpenPointDetail>

export const ListOpenPointsQuery = z.strictObject({
  kind: z.enum(OPEN_POINT_KINDS).optional(),
  /** IMP-7: rules that look wrong and oddities together. Without it and without a kind, an oddity without a decision is left out until it is 30 days old. */
  view: z.enum(['oddities']).optional(),
  state: z.enum([...OPEN_POINT_STATES, 'all']).default('open'),
  /** `me`, `none`, or a person's id. */
  owner: z.union([z.enum(['me', 'none']), Id]).optional(),
  /** RUL-4, IMP-7: of what looks wrong, that with this answer: `keep` is what stays. */
  verdict: z.enum(RULE_VERDICTS).optional(),
  /** Points that concern this spec, one of its documents or a place in one. */
  specId: Id.optional(),
  documentId: Id.optional(),
  /** Points with all of these words in their title, note, rule, assumption, decision or its reason, in any order; or the point with this key or number (`OP-12`, `12`). */
  q: z.string().trim().max(L.queryChars).optional(),
  /** What the agent proposed in this chat of the reader's own; another chat answers 404. */
  chatId: Id.optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(L.page),
  cursor: z.string().min(1).max(200).optional(),
})
export type ListOpenPointsQuery = z.input<typeof ListOpenPointsQuery>

export const OpenPointList = z.strictObject({
  /** Open ones: those with the next due date first, then those without one, the newest first; others: the newest first. */
  items: z.array(OpenPoint).max(L.page),
  nextCursor: z.string().min(1).max(200).nullable(),
  /** How many the project has in each state (of the kind, the owner, the spec or document and the words asked for). */
  counts: z.strictObject({
    proposed: z.number().int().min(0),
    open: z.number().int().min(0),
    decided: z.number().int().min(0),
    confirmed: z.number().int().min(0),
    wrong: z.number().int().min(0),
    dismissed: z.number().int().min(0),
  }),
})
export type OpenPointList = z.infer<typeof OpenPointList>

/** REG-4: what became of a chat's unanswered questions: the assumptions made of them, and those that were there already. */
export const KeptQuestions = z.strictObject({
  created: z.array(z.strictObject({ number: z.number().int().min(1), title: z.string().max(L.titleChars * 4) })).max(L.keptQuestions),
  /** Questions that an assumption, whatever its state, is there for already: their numbers. */
  existing: z.array(z.number().int().min(1)).max(L.keptQuestions),
})
export type KeptQuestions = z.infer<typeof KeptQuestions>

/** A place of a document that rests on a point: a criterion, a requirement or a section. */
export const RestingPlace = z.strictObject({
  document: OpenPointDocument,
  anchor: z.string().max(REQUIREMENT_SOURCE_LIMITS.anchorChars),
  /** Its words now. */
  text: z.string().max(1000),
  /** Whether the document is approved: it is opened again before it changes. */
  approved: z.boolean(),
  /** It says what holds already: the point's outcome is its source. */
  changed: z.boolean(),
})
export type RestingPlace = z.infer<typeof RestingPlace>

export const RestingItem = z.strictObject({
  id: Id,
  key: z.string().max(40),
  title: z.string().max(4000),
  /** Its status as the project calls it (null: the built-in name of its category), and the category. */
  status: z.string().max(200).nullable(),
  category: z.enum(WORK_ITEM_STATUSES),
  specId: Id,
  /** Its requirements that rest on the point. */
  requirements: z.array(z.string().max(32)).max(200),
})
export type RestingItem = z.infer<typeof RestingItem>

/** What the agent proposes for a finished work item, once it wrote the changes (`specs.openPoints.changes`). */
export const PointFollowUp = z.strictObject({
  itemId: Id,
  itemKey: z.string().max(40),
  title: z.string().max(300),
  purpose: z.string().max(4000),
  /** The work item made of it; null while nobody made one. */
  createdKey: z.string().max(40).nullable(),
})
export type PointFollowUp = z.infer<typeof PointFollowUp>

/** REG-4: what rests on a point: its places (TRC-1's sources), the designs that name those requirements, and the work items that build them. */
export const RestsOnPoint = z.strictObject({
  requirements: z.array(RestingPlace).max(L.restsOnIt),
  designs: z.array(RestingPlace).max(L.restsOnIt),
  items: z.array(RestingItem).max(L.restsOnIt),
  /** The newest agent job that writes the changes a wrong assumption asks for; null while nobody asked. */
  job: z
    .strictObject({
      id: Id,
      status: z.string().max(40),
      errorCode: z.string().max(60).nullable(),
      suggestions: z.number().int().min(0),
      /** Changes it wrote that found their place no more: the text was another one by then. */
      skipped: z.number().int().min(0),
      /** Documents with suggestions of it. */
      documents: z.array(z.strictObject({ document: OpenPointDocument, suggestions: z.number().int().min(0) })).max(50),
      followUps: z.array(PointFollowUp).max(L.restsOnIt),
      by: Id.nullable(),
      byName: PersonName,
      at: Timestamp,
    })
    .nullable(),
})
export type RestsOnPoint = z.infer<typeof RestsOnPoint>

/** RUL-4: the new words of a rule, written into the document as a suggestion. */
export const SuggestedWording = z.strictObject({ point: OpenPointDetail, suggestionId: Id, documentId: Id })
export type SuggestedWording = z.infer<typeof SuggestedWording>

export const PointFollowUpBody = z.strictObject({ itemId: Id })
export type PointFollowUpBody = z.infer<typeof PointFollowUpBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PointParams = z.strictObject({ orgId: Id, projectId: Id, number: z.coerce.number().int().min(1).max(999_999_999) })
const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/open-points' as const

export const SPECS_OPEN_POINT_ROUTES = {
  'specs.openPoints.list': defineRoute({
    id: 'specs.openPoints.list',
    method: 'GET',
    path: BASE,
    params: ProjectParams,
    query: ListOpenPointsQuery,
    response: OpenPointList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.create': defineRoute({
    id: 'specs.openPoints.create',
    method: 'POST',
    path: BASE,
    params: ProjectParams,
    body: CreateOpenPointBody,
    response: OpenPointDetail,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.get': defineRoute({
    id: 'specs.openPoints.get',
    method: 'GET',
    path: `${BASE}/:number`,
    params: PointParams,
    response: OpenPointDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.update': defineRoute({
    id: 'specs.openPoints.update',
    method: 'PATCH',
    path: `${BASE}/:number`,
    params: PointParams,
    body: UpdateOpenPointBody,
    response: OpenPointDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.decide': defineRoute({
    id: 'specs.openPoints.decide',
    method: 'POST',
    path: `${BASE}/:number/decisions`,
    params: PointParams,
    body: DecideOpenPointBody,
    response: OpenPointDetail,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.log': defineRoute({
    id: 'specs.openPoints.log',
    method: 'POST',
    path: `${BASE}/:number/decision-log`,
    params: PointParams,
    body: LogOpenPointBody,
    response: OpenPointDetail,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.holdTest': defineRoute({
    id: 'specs.openPoints.holdTest',
    method: 'POST',
    path: `${BASE}/:number/test`,
    params: PointParams,
    body: HoldOpenPointBody,
    response: OpenPointDetail,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.comment': defineRoute({
    id: 'specs.openPoints.comment',
    method: 'POST',
    path: `${BASE}/:number/comments`,
    params: PointParams,
    body: CommentOpenPointBody,
    response: OpenPointDetail,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.link': defineRoute({
    id: 'specs.openPoints.link',
    method: 'POST',
    path: `${BASE}/:number/links`,
    params: PointParams,
    body: OpenPointLinkBody,
    response: OpenPointDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.unlink': defineRoute({
    id: 'specs.openPoints.unlink',
    method: 'DELETE',
    path: `${BASE}/:number/links/:linkId`,
    params: PointParams.extend({ linkId: Id }),
    response: OpenPointDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.keepQuestions': defineRoute({
    id: 'specs.openPoints.keepQuestions',
    method: 'POST',
    path: `${BASE}/from-questions`,
    params: ProjectParams,
    body: KeepQuestionsBody,
    response: KeptQuestions,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.restsOnIt': defineRoute({
    id: 'specs.openPoints.restsOnIt',
    method: 'GET',
    path: `${BASE}/:number/rests-on-it`,
    params: PointParams,
    response: RestsOnPoint,
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.changes': defineRoute({
    id: 'specs.openPoints.changes',
    method: 'POST',
    path: `${BASE}/:number/changes`,
    params: PointParams,
    response: RestsOnPoint,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.openPoints.followUp': defineRoute({
    id: 'specs.openPoints.followUp',
    method: 'POST',
    path: `${BASE}/:number/follow-ups`,
    params: PointParams,
    body: PointFollowUpBody,
    response: PointFollowUp,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  /** RUL-4: files the bug of a rule that is to be fixed, where there is none: it was deleted, or could not be filed. */
  'specs.openPoints.fileBug': defineRoute({
    id: 'specs.openPoints.fileBug',
    method: 'POST',
    path: `${BASE}/:number/bug`,
    params: PointParams,
    body: LogOpenPointBody,
    response: OpenPointDetail,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  /** RUL-4: suggests the words that were decided as right in the feature, once the bug is resolved and the code changed. */
  'specs.openPoints.suggestWording': defineRoute({
    id: 'specs.openPoints.suggestWording',
    method: 'POST',
    path: `${BASE}/:number/wording`,
    params: PointParams,
    response: SuggestedWording,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
} as const
