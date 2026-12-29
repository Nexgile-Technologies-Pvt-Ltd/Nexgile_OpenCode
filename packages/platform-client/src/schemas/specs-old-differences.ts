/**
 * OLD-4: where the code and the old handbooks differ, sorted by kind (docs/specs/old-specs.md; service:
 * `apps/platform-api/src/specs/old-specs/differences.ts`). The routes are those of `specs-old-specs.ts`:
 *
 * GET    …/old-specs/:planId/differences  specs.oldSpecs.differences  specs.document.read: numbers by kind, and one list of them
 * POST   …/old-specs/:planId/decisions    specs.oldSpecs.decide       specs.document.edit: decides up to 100 of them at once
 * GET    …/old-specs-of/rules/:ruleId     specs.oldSpecs.ofRule       specs.document.read: what the old files say about one rule
 * GET    …/old-specs-of/files/:fileId     specs.oldSpecs.ofFile       specs.document.read: what was decided about statements of a file
 *
 * Everybody who reads the project's documents sees every difference with its kind and today's side. What the old file says, and which file
 * it is, see those who may read the file (`handbook.hidden`); only they decide about it. A decision that is refused has
 * `details.reason` (`OLD_SPEC_DECISION_REFUSALS`), and `details.differences`: of which. Then nothing of the request is written.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { AnsweredToo } from './specs-open-point-alike.ts'
import { CODE_TODAY_LIMITS, CodeToday } from './specs-code-today.ts'
import { OPEN_POINT_STATES, RULE_VERDICTS } from './specs-open-point-kinds.ts'

export const OLD_SPEC_DIFFERENCE_LIMITS = {
  /** Differences that are decided at once. */
  atOnce: 100,
  /** Differences of one page. */
  page: 50,
  reasonChars: 2_000,
  /** What a rule or a passage of today says, as it is shown. */
  todayChars: 4_000,
  /** Lines of code shown of one side. */
  places: 5,
  /** Decisions shown at one file. */
  ofFile: 200,
  /** Characters of what is looked for in them, and how many words of it count. */
  search: 200,
  words: 10,
  /** Documents of today that they are about, as the filter offers them. */
  documents: 200,
} as const
const L = OLD_SPEC_DIFFERENCE_LIMITS

/**
 * - `value`: another number or value. `condition`: another field or condition. `period`: another date or period.
 * - `only_code`: a rule of the code that no old file speaks of. `only_handbook`: a statement that neither a document nor the
 *   code has.
 */
export const OLD_SPEC_DIFFERENCE_KINDS = ['value', 'condition', 'period', 'only_code', 'only_handbook'] as const
export type OldSpecDifferenceKind = (typeof OLD_SPEC_DIFFERENCE_KINDS)[number]
/** `open`: a person has to decide. `asked`: an expert was asked. `decided`: a person said who is right. */
export const OLD_SPEC_DIFFERENCE_STATES = ['open', 'asked', 'decided'] as const
export type OldSpecDifferenceState = (typeof OLD_SPEC_DIFFERENCE_STATES)[number]
/** What a person says: the code is right, the handbook is right, or an expert is to say it. */
export const OLD_SPEC_OUTCOMES = ['code', 'handbook', 'expert'] as const
export type OldSpecOutcome = (typeof OLD_SPEC_OUTCOMES)[number]
export const OLD_SPEC_DECISION_REFUSALS = [
  /** The difference is not there any more: the files were compared again, or one of them is gone. */
  'difference_gone',
  /** The person may not read the old file that says it (403 `forbidden`). */
  'difference_hidden',
  /** The rule has other words by now than those that the old file was compared with. */
  'rule_changed',
  /** Some of them are about one rule and say different things: only one of them can be right. */
  'statements_differ',
  /** Everybody of the project reads what an expert is asked, and not everybody may read the old file. */
  'expert_reads_not',
  /** A rule that somebody confirmed goes into nobody's queue again, and nobody is asked twice about the same words. */
  'rule_answered',
] as const
export type OldSpecDecisionRefusal = (typeof OLD_SPEC_DECISION_REFUSALS)[number]

const Count = z.number().int().min(0)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const DocumentRef = z.strictObject({ id: Id, kind: z.string().max(40), name: z.string().max(200).nullable(), title: z.string().max(4_000), specSlug: z.string().max(200).nullable(), specTitle: z.string().max(4_000).nullable() })
const CodePlace = z.strictObject({ repository: z.string().max(512), path: z.string().max(1_024), from: z.number().int().min(1), to: z.number().int().min(1), commit: z.string().max(64).nullable(), url: z.string().max(2_048).nullable() })

/** Where the old files say it: near-copies of each other say the same. */
export const OldSpecPassageFile = z.strictObject({
  id: Id,
  name: z.string().max(1_000),
  headingPath: z.array(z.string().max(1_000)).max(50),
  page: z.number().int().min(1).nullable(),
  /** The year from which the file holds, or was last changed; null: nobody knows. */
  year: z.number().int().min(1).max(9_999).nullable(),
})
export type OldSpecPassageFile = z.infer<typeof OldSpecPassageFile>

export const OldSpecHandbookSide = z.strictObject({
  /** The person may not read the file: then nothing else is said of it. */
  hidden: z.boolean(),
  quote: z.string().max(1_000).nullable(),
  /** What it says nothing about: "the age of the customer". */
  silent: z.string().max(200).nullable(),
  files: z.array(OldSpecPassageFile).max(1_000),
})
export type OldSpecHandbookSide = z.infer<typeof OldSpecHandbookSide>

export const OldSpecTodaySide = z.strictObject({
  /** `rule`: a rule of a feature. `passage`: of another document. `code`: lines that decide it. `none`: only the old file says it. */
  side: z.enum(['rule', 'passage', 'code', 'none']),
  text: z.string().max(L.todayChars).nullable(),
  heading: z.string().max(300).nullable(),
  ruleId: Id.nullable(),
  /** The rule has other words by now than those that were compared: `text` are the ones of then. */
  changed: z.boolean(),
  /** Of a changed one, why the comparison does not come to it again when it goes on: `no_code`, no lines of code are named for the words of now; `gone`, the
   * rule is not in the documents any more. Absent where going on compares it. */
  stuck: z.enum(['no_code', 'gone']).optional(),
  /** Null: it was deleted, or there is none. */
  document: DocumentRef.nullable(),
  places: z.array(CodePlace).max(L.places),
  /** QAL-2, of a `rule`: why it is not what the code does today; absent when nothing speaks against it. */
  codeToday: z.array(CodeToday).min(1).max(CODE_TODAY_LIMITS.reasons).optional(),
})
export type OldSpecTodaySide = z.infer<typeof OldSpecTodaySide>

export const OldSpecDecision = z.strictObject({
  outcome: z.enum(OLD_SPEC_OUTCOMES),
  reason: z.string().max(L.reasonChars).nullable(),
  by: Person.nullable(),
  at: Timestamp,
  /** Who was asked. */
  expert: Person.nullable(),
  /** What the expert said of the rule; null: nothing yet, or nobody was asked about a rule. */
  answer: z.enum(['confirmed', 'corrected', 'rejected', 'unknown']).nullable(),
  /** What is to be changed in the code. */
  bug: z.strictObject({ id: Id, key: z.string().max(80) }).nullable(),
})
export type OldSpecDecision = z.infer<typeof OldSpecDecision>

export const OldSpecDifference = z.strictObject({
  id: Id,
  kind: z.enum(OLD_SPEC_DIFFERENCE_KINDS),
  state: z.enum(OLD_SPEC_DIFFERENCE_STATES),
  /** The question both answer; null when nobody wrote it, or when the old side is hidden. */
  title: z.string().max(300).nullable(),
  /** The largest amount of money that either side names. */
  amount: z.number().min(0).nullable(),
  today: OldSpecTodaySide,
  /** Null: no old file speaks of it. */
  handbook: OldSpecHandbookSide.nullable(),
  /** The open point about it, with what was said there. */
  point: z.strictObject({ number: Count, status: z.enum(OPEN_POINT_STATES), verdict: z.enum(RULE_VERDICTS).nullable() }).nullable(),
  /** Of one that is open: another open point where a person said already that this sentence of the old file is out of date; absent without one. */
  outdated: z.strictObject({ number: Count, byName: z.string().max(200).nullable(), at: Timestamp }).optional(),
  /** What was said here; null while nobody did, and when it was decided at the open point. */
  decision: OldSpecDecision.nullable(),
})
export type OldSpecDifference = z.infer<typeof OldSpecDifference>

/** Each kind once, in the order of `OLD_SPEC_DIFFERENCE_KINDS`. */
export const OldSpecKindCounts = z.array(z.strictObject({ kind: z.enum(OLD_SPEC_DIFFERENCE_KINDS), open: Count, asked: Count, decided: Count })).length(OLD_SPEC_DIFFERENCE_KINDS.length)
export type OldSpecKindCounts = z.infer<typeof OldSpecKindCounts>

export const OldSpecDifferences = z.strictObject({
  kinds: OldSpecKindCounts,
  /** Rules that the old files have too, in the same or in other words: they are counted and not shown. */
  same: Count,
  mayDecide: z.boolean(),
  /**
   * The documents of today that those of the kind and the state are about, most differences first; `document` null: those about
   * none. Neither what is searched for nor the chosen document counts here.
   */
  documents: z.array(z.strictObject({ document: z.strictObject({ id: Id, title: z.string(), specTitle: z.string().nullable() }).nullable(), count: Count })).max(L.documents + 1),
  /** How many the query asks for, on all pages. */
  found: Count,
  /** Those that the query asks for, the largest amounts of money first. */
  differences: z.array(OldSpecDifference).max(L.page),
  nextCursor: z.string().max(200).nullable(),
})
export type OldSpecDifferences = z.infer<typeof OldSpecDifferences>

export const ListOldSpecDifferencesQuery = z.strictObject({
  kind: z.enum(OLD_SPEC_DIFFERENCE_KINDS).optional(),
  state: z.enum(OLD_SPEC_DIFFERENCE_STATES).optional(),
  /** Each of these words stands in the question, on one of the sides, or in the name of the file or the document. */
  q: z.string().max(L.search).optional(),
  /** Those about this document of today; `none`: about none. */
  document: z.union([Id, z.literal('none')]).optional(),
  cursor: z.string().min(1).max(200).optional(),
})
export type ListOldSpecDifferencesQuery = z.input<typeof ListOldSpecDifferencesQuery>

const Reason = z.string().max(L.reasonChars).refine((s) => /[\p{L}\p{N}]/u.test(s), 'must not be empty')
const differences = z.array(Id).min(1).max(L.atOnce)
export const DecideOldSpecDifferencesBody = z.discriminatedUnion('outcome', [
  /** `points`: open points about the same sentence as the one difference that are answered with it (`specs-open-point-alike.ts`). */
  z.strictObject({ outcome: z.literal('code'), differences, reason: Reason, points: AnsweredToo.optional() }),
  z.strictObject({ outcome: z.literal('handbook'), differences, reason: Reason, points: AnsweredToo.optional() }),
  z.strictObject({ outcome: z.literal('expert'), differences, personId: Id }),
  /** Takes back what was said: the differences wait again. */
  z.strictObject({ outcome: z.literal('open'), differences }),
])
export type DecideOldSpecDifferencesBody = z.input<typeof DecideOldSpecDifferencesBody>

export const OldSpecDecided = z.strictObject({
  /** The differences that have the decision now, also those that had it before. */
  decided: z.array(Id).max(L.atOnce),
  /** Those of which somebody else said something else meanwhile: that stands. */
  others: z.array(Id).max(L.atOnce),
})
export type OldSpecDecided = z.infer<typeof OldSpecDecided>

/** A decision as the page of the old file shows it, at the sentence of the file that it is about. */
export const OldSpecFileDecision = z.strictObject({
  id: Id,
  kind: z.enum(OLD_SPEC_DIFFERENCE_KINDS),
  outcome: z.enum(['code', 'handbook']),
  /** The sentence of the file. */
  quote: z.string().max(1_000),
  headingPath: z.array(z.string().max(1_000)).max(50),
  /** What holds today, in the words that were read. */
  today: z.string().max(L.todayChars).nullable(),
  document: DocumentRef.nullable(),
  reason: z.string().max(L.reasonChars),
  by: Person.nullable(),
  at: Timestamp,
  bug: z.strictObject({ id: Id, key: z.string().max(80) }).nullable(),
})
export type OldSpecFileDecision = z.infer<typeof OldSpecFileDecision>
export const OldSpecFileDecisions = z.strictObject({ decisions: z.array(OldSpecFileDecision).max(L.ofFile) })
export type OldSpecFileDecisions = z.infer<typeof OldSpecFileDecisions>

/** What the old files say about one rule. */
export const OldSpecsOfRule = z.strictObject({
  /** Whether the rule was looked for in old files; false: nothing can be said. */
  looked: z.boolean(),
  /** Passages that say the same, one of each comparison. */
  same: z.array(OldSpecHandbookSide).max(50),
  differences: z.array(z.strictObject({ planId: Id, difference: OldSpecDifference })).max(100),
})
export type OldSpecsOfRule = z.infer<typeof OldSpecsOfRule>
