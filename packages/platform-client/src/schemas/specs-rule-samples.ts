/**
 * OLD-5: how sure a team can be that the rules read in the code of an old system are right (docs/specs/rule-checks.md; service:
 * `apps/platform-api/src/specs/rule-samples`). Nobody can read thousands of rules, so the server draws some by chance, experts
 * grade them, and the share of right ones comes with the range in which that of all rules lies. Below
 * `/orgs/:orgId/spec-projects/:projectId/rule-samples`:
 *
 * GET    /                              specs.ruleSamples.get      specs.document.read: the samples of an old system (OLD-1), and one of them
 * GET    /plan                          specs.ruleSamples.plan     specs.document.edit: how many rules a goal asks for
 * POST   /                              specs.ruleSamples.create   specs.document.edit (201): draws one
 * PATCH  /:sampleId                     specs.ruleSamples.update   specs.document.edit: who grades, or that it ends
 * POST   /:sampleId/next                specs.ruleSamples.next     specs.document.suggest, and asked to grade: the next rule, kept for this person for a while
 * POST   /:sampleId/rules/:ruleId/grade specs.ruleSamples.grade    specs.document.suggest, and asked to grade
 * GET    /:sampleId/rules               specs.ruleSamples.rules    specs.document.read: what was graded; of others only for who edits documents
 *
 * Verdicts in Excel (EAS-6), for experts without an account: the table goes out by hand and comes back by hand.
 * GET    /:sampleId/workbook            specs.ruleSamples.workbook    specs.document.suggest: the rules as a table to fill in (xlsx), without what anybody answered
 * GET    /:sampleId/files               specs.ruleSamples.files       specs.document.edit: the tables that came back
 * POST   /:sampleId/files               specs.ruleSamples.bringFile   specs.document.edit: reads one (the file as the body); nothing counts yet
 * GET    /:sampleId/files/:fileId       specs.ruleSamples.file        specs.document.edit: what it says, and what becomes of it
 * PATCH  /:sampleId/files/:fileId       specs.ruleSamples.decideFile  specs.document.edit: who filled it in, and what single rows mean
 * POST   /:sampleId/files/:fileId/take  specs.ruleSamples.takeFile    specs.document.edit: its verdicts count from now on
 * POST   /:sampleId/files/:fileId/back  specs.ruleSamples.takeFileBack  specs.document.edit: everything as it was before
 * DELETE /:sampleId/files/:fileId       specs.ruleSamples.dropFile    specs.document.edit (204): one that was not taken over
 *
 * No route puts a rule into a sample or takes one out. 409 `conflict` has `details.reason` (`RULE_SAMPLE_REFUSALS`). Every
 * route answers 403 `feature_disabled` while `specs.rule_samples`, `specs.rule_checks` or `specs.rule_certainty` is off.
 */
import { z } from 'zod'
import { SPEC_LANGUAGES } from './specs-templates.ts'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { FEATURE_RULE_LIMITS } from './specs-feature-rules.ts'
import { AcceptRestricted } from './specs-restricted.ts'

export const RULE_SAMPLE_LIMITS = {
  /** Samples that an answer names, the newest first. */
  samples: 100,
  /** People who grade one. */
  people: 100,
  /** The goal: the share of right rules, and how many points around it are narrow enough. */
  shareMin: 0.5,
  shareMax: 0.99,
  withinMin: 0.02,
  withinMax: 0.1,
  /** Rules that are drawn at once; a goal asks for fewer. */
  drawn: 2_500,
  /** A rule is kept for the person who has it before them for so long. */
  heldMinutes: 15,
  /** Rules of one answer. */
  page: 50,
  rightChars: FEATURE_RULE_LIMITS.ruleChars,
} as const
const L = RULE_SAMPLE_LIMITS

/**
 * What an expert says of a rule. `nearly`: it is not quite right, and this is; `handbook`: the code does it wrong, and the old handbook
 * says how it is meant. Only `right` counts as right; `unknown` leaves the rule to somebody else.
 */
export const RULE_GRADES = ['right', 'nearly', 'wrong', 'handbook', 'unknown'] as const
export type RuleGrade = (typeof RULE_GRADES)[number]

/** `enough`: the range is as narrow as the goal asks; `all`: every rule there is was graded; `ended`: a person ended it before. */
export const RULE_SAMPLE_STATES = ['open', 'enough', 'all', 'ended'] as const
export type RuleSampleState = (typeof RULE_SAMPLE_STATES)[number]

/** How the goal lies to the range: the share is at least the goal's; it is below it and the range still reaches it; the range is below it. */
export const RULE_SAMPLE_STANDS = ['met', 'possible', 'missed'] as const
export type RuleSampleStand = (typeof RULE_SAMPLE_STANDS)[number]

/** Tables of verdicts (EAS-6). */
export const RULE_SAMPLE_FILE_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  /** Of one sheet, unpacked. */
  partBytes: 60 * 1024 * 1024,
  rows: 5_000,
  cells: 200_000,
  nameChars: 255,
  expertChars: 100,
  /** Of the cell with the verdict. */
  saidChars: 200,
  rightChars: FEATURE_RULE_LIMITS.ruleChars,
  remarkChars: 2_000,
  /** That one sample keeps. */
  files: 200,
  filesPerMinute: 20,
  /** Rows of one answer, and rows that one change decides. */
  page: 50,
  decisions: 200,
} as const
const F = RULE_SAMPLE_FILE_LIMITS

/** Why a file is not read. `picture`: a photo or a PDF; `not_verdicts`: it is a table, but none of ours; `no_verdict_column`: ours, without its verdicts. */
export const VERDICT_FILE_FAULTS = ['empty', 'unreadable', 'picture', 'not_verdicts', 'no_verdict_column', 'old_excel', 'open_document', 'locked', 'too_large', 'too_many_rows', 'other_sample'] as const
export type VerdictFileFault = (typeof VERDICT_FILE_FAULTS)[number]

/**
 * Why a row is not taken over by itself. The person who brought the file says what the first ones mean: the word is not on the list; something is written,
 * but no verdict; one person gives the same rule two; the words of the rule were changed in the file; it says right and what is right instead; what is right
 * is longer than a rule can be. The last two belong to no rule of this sample.
 */
export const VERDICT_ROW_PROBLEMS = ['unknown_word', 'no_verdict', 'two_verdicts', 'words_changed', 'contradicts', 'too_long', 'no_rule', 'other_sample'] as const
export type VerdictRowProblem = (typeof VERDICT_ROW_PROBLEMS)[number]
export const VERDICT_SURE = ['sure', 'fairly', 'unsure'] as const
export type VerdictSure = (typeof VERDICT_SURE)[number]

export const RULE_SAMPLE_REFUSALS = [
  /** The old system has no business rule with code yet. */
  'no_rules',
  /** Another sample of the system is graded (`details.sampleId`): say that it ends (`instead`). */
  'sample_open',
  'sample_ended',
  /** The rule is none that the person was given: whoever chose what to grade would no longer grade by chance. */
  'rule_not_given',
  /** A table of verdicts: it was taken over, or taken back, already (`details.state`); the rules, or what others said of them, changed since it was looked at; it has nothing to take over; nobody said who filled it in; its verdicts are being written right now; the sample keeps no more of them. */
  'file_state',
  'file_changed',
  'file_nothing',
  'file_expert',
  'file_busy',
  'file_many',
] as const
export type RuleSampleRefusal = (typeof RULE_SAMPLE_REFUSALS)[number]

/** What the audit entry `specs.rule_sample.changed` says happened. */
export const RULE_SAMPLE_CHANGES = ['drawn', 'people', 'graded', 'enough', 'all', 'ended', 'file_taken', 'file_taken_back', 'reopened'] as const
export type RuleSampleChange = (typeof RULE_SAMPLE_CHANGES)[number]

/** `draw`: a new sample, who grades, and its end. */
export const RULE_SAMPLE_ACTIONS = ['draw', 'grade'] as const
export type RuleSampleAction = (typeof RULE_SAMPLE_ACTIONS)[number]

const Count = z.number().int().min(0)
const Share = z.number().min(0).max(1)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const RuleText = z.string().max(FEATURE_RULE_LIMITS.ruleChars)

/** Never one number alone: the share of right rules, and the range that holds the one of all rules in 95 of 100 samples. */
export const RuleSampleFigure = z.strictObject({ share: Share, from: Share, to: Share })
export type RuleSampleFigure = z.infer<typeof RuleSampleFigure>

export const RuleSampleGoal = z.strictObject({ share: z.number().min(L.shareMin).max(L.shareMax), within: z.number().min(L.withinMin).max(L.withinMax) })
export type RuleSampleGoal = z.infer<typeof RuleSampleGoal>

const head = {
  id: Id,
  number: z.number().int().min(1),
  createdAt: Timestamp,
  state: z.enum(RULE_SAMPLE_STATES),
  goal: z.strictObject({ share: Share, within: Share }),
  /** Rules to grade, by what is known now. */
  size: Count,
  /** Rules with an answer that counts. */
  graded: Count,
  /** Null before enough rules are graded to say one. */
  figure: RuleSampleFigure.nullable(),
}
export const RuleSampleHead = z.strictObject(head)
export type RuleSampleHead = z.infer<typeof RuleSampleHead>

export const RuleSampleLayer = z.strictObject({
  /** The feature; null: small ones together. */
  title: z.string().max(400).nullable(),
  /** Money moves in its rules: they have more places. */
  money: z.boolean(),
  /** All its rules, those to grade by what is known now, and those graded. */
  rules: Count,
  size: Count,
  graded: Count,
  figure: RuleSampleFigure.nullable(),
})
export type RuleSampleLayer = z.infer<typeof RuleSampleLayer>

export const RuleSample = z.strictObject({
  ...head,
  createdBy: Person.nullable(),
  endedAt: Timestamp.nullable(),
  endedBy: Person.nullable(),
  /** What the draw follows from: with the same rules it gives the same sample again. */
  seed: z.string(),
  /** Business rules with code that it was drawn from. */
  population: Count,
  /** Rules to grade, before anything was known. */
  firstSize: Count,
  /** Rules that are still to be graded for the goal, and whether money moves in most of them. */
  more: Count,
  moreOfMoney: z.boolean(),
  /** Rules that nobody who grades knows. */
  unknown: Count,
  /** Of the rules that are still to be graded, those that have other words in their documents by now, or are gone: an open sample is about the words of its draw. 0 for who may not draw. */
  reworded: Count.default(0),
  stand: z.enum(RULE_SAMPLE_STANDS).nullable(),
  answers: z.strictObject({ right: Count, nearly: Count, wrong: Count, handbook: Count }),
  layers: z.array(RuleSampleLayer),
  /** Rules that two experts graded without knowing of each other, and those of which both say that they are right, or both that they are not. */
  twice: z.strictObject({ graded: Count, agree: Count }),
  /** Who grades; empty for who may not draw. */
  people: z.array(Person.extend({ graded: Count, mayGrade: z.boolean() })),
  /** Who gave verdicts in a table (EAS-6), and how many rules they graded; empty for who may not draw. */
  experts: z.array(z.strictObject({ name: z.string(), graded: Count })).default([]),
  /** The reader is asked to grade, how many rules they graded, and how many they can be given now, as their home says it. */
  mine: z.strictObject({ isAsked: z.boolean(), graded: Count, left: Count.default(0) }),
})
export type RuleSample = z.infer<typeof RuleSample>

export const RuleSampleView = z.strictObject({
  /** Of the old system, the newest first. */
  samples: z.array(RuleSampleHead).max(L.samples),
  /** The one that was asked for, or the newest. */
  sample: RuleSample.nullable(),
  allowed: z.array(z.enum(RULE_SAMPLE_ACTIONS)),
})
export type RuleSampleView = z.infer<typeof RuleSampleView>

export const RuleSamplePlan = z.strictObject({
  /** The rules it is drawn from, and those of them in which money moves. */
  population: Count,
  money: Count,
  /** Rules to grade until the goal is reached, when the share is as the goal says. */
  size: Count,
  /** Rules of the population for which new words, which a check against the code found, wait in their documents: a draw takes the old ones. */
  toAccept: Count.default(0),
})
export type RuleSamplePlan = z.infer<typeof RuleSamplePlan>

/** What the rule is now: other words, other lines of code, or no longer in the document. The grade is about the words of the draw. */
export const RULE_SAMPLE_NOW = ['same', 'words', 'code', 'gone'] as const
export type RuleSampleNow = (typeof RULE_SAMPLE_NOW)[number]

export const RuleGraded = z.strictObject({
  /** Null for an account that is gone, and for somebody without one: `expert` names them and the table their answer stood in. */
  by: Person.nullable(),
  expert: z.strictObject({ name: z.string(), file: z.string(), fileId: Id }).nullable().default(null),
  /** What stood beside the verdict in the table. */
  sure: z.enum(VERDICT_SURE).nullable().default(null),
  remark: z.string().max(F.remarkChars).nullable().default(null),
  answer: z.enum(RULE_GRADES),
  /** What is right, with `nearly` and `handbook`. */
  right: RuleText.nullable(),
  at: Timestamp,
  /** The answer that counts for the figure; of a rule that two graded the first one's. */
  counts: z.boolean(),
  /** The person said something else since. */
  replacedAt: Timestamp.nullable(),
})
export type RuleGraded = z.infer<typeof RuleGraded>

export const RuleToGrade = z.strictObject({
  /** Of the drawn rule, not of the rule in its document. */
  id: Id,
  place: z.number().int().min(1),
  /** As they were when it was drawn. */
  text: RuleText,
  ref: z.string().max(120).nullable(),
  heading: z.string().max(200).nullable(),
  title: z.string().max(400),
  money: z.boolean(),
  /** The rule and its feature as they are now; null when they are gone. */
  ruleId: Id.nullable(),
  feature: z.strictObject({ id: Id, name: z.string(), title: z.string() }).nullable(),
  now: z.enum(RULE_SAMPLE_NOW),
  /** Its words now, where they are others. */
  nowText: RuleText.nullable(),
  /** The words that a check against the code found instead, while they wait in the document for somebody to accept them. */
  newWords: RuleText.nullable().default(null),
  /** The newest first. For who may not draw only their own. */
  answers: z.array(RuleGraded),
})
export type RuleToGrade = z.infer<typeof RuleToGrade>

/** Why there is no next rule: others have the last ones before them; the person said of every one that is left that they do not know; none is left. */
export const RULE_SAMPLE_WAITS = ['others', 'unknown', 'none'] as const
export type RuleSampleWaits = (typeof RULE_SAMPLE_WAITS)[number]

export const RuleSampleNext = z.strictObject({ sample: RuleSample, next: RuleToGrade.nullable(), waits: z.enum(RULE_SAMPLE_WAITS).nullable() })
export type RuleSampleNext = z.infer<typeof RuleSampleNext>

/**
 * What a grade did in the project beside the figure: the rule is confirmed; the correction waits in the document as a suggestion;
 * an open point says that the code is wrong; the answer stands beside the rule (it is not right, or one more person has to confirm it);
 * nothing (the rule has other words by now, or the person does not know).
 */
export const RULE_GRADE_EFFECTS = ['confirmed', 'suggested', 'point', 'marked', 'none'] as const
export type RuleGradeEffect = (typeof RULE_GRADE_EFFECTS)[number]

export const GradedRule = RuleSampleNext.extend({
  effect: z.enum(RULE_GRADE_EFFECTS),
  /** The open point (`OP-<n>`). */
  point: z.number().int().min(1).nullable(),
  /** With `unknown`: nobody of those who grade knows the rule, so nobody else gets it. */
  nobodyKnows: z.boolean().optional(),
})
export type GradedRule = z.infer<typeof GradedRule>

export const RuleSampleRules = z.strictObject({ items: z.array(RuleToGrade).max(L.page), nextCursor: z.number().int().min(1).nullable(), total: Count })
export type RuleSampleRules = z.infer<typeof RuleSampleRules>

/** `mine`: graded by the reader; `not_right`: nearly, wrong or the handbook is right; `differ`: two experts do not say the same; `unknown`: nobody knows. */
export const RULE_SAMPLE_SHOWS = ['mine', 'all', 'not_right', 'differ', 'unknown'] as const
export type RuleSampleShow = (typeof RULE_SAMPLE_SHOWS)[number]

// ── verdicts in Excel ───────────────────────────────────────────────────────

export const VERDICT_FILE_STATES = ['read', 'taken', 'taken_back'] as const
export type VerdictFileState = (typeof VERDICT_FILE_STATES)[number]

/**
 * What a row is now. `new`: a verdict that nobody has yet; `changes`: the same person said something else before; `same`: they said this before, so nothing
 * changes; `empty`: no verdict; `problem`: see its `problem`; `left_out`: whoever brought the file leaves it out. Of a file that was taken over, `taken`.
 */
export const VERDICT_ROW_STATES = ['new', 'changes', 'same', 'empty', 'problem', 'left_out', 'taken'] as const
export type VerdictRowState = (typeof VERDICT_ROW_STATES)[number]

/**
 * What becomes of a verdict at its rule. `confirm`: the rule is confirmed; `suggest`: what is right waits as a suggestion; `question`: two people say different
 * things, so an open point asks both; `point`: an open point says that the code does it another way; `mark`: it stands beside the rule; `stays_open`: they do not know;
 * `counts`: it is about the old words of a rule that changed since, or is gone, so it counts for the sample only.
 */
export const VERDICT_ROW_DOES = ['confirm', 'suggest', 'question', 'point', 'mark', 'stays_open', 'counts'] as const
export type VerdictRowDoes = (typeof VERDICT_ROW_DOES)[number]
export const VERDICT_ROW_SHOWS = ['all', 'take', 'differ', 'changed', 'problem', 'changes', 'empty', 'same', 'left_out'] as const
export type VerdictRowShow = (typeof VERDICT_ROW_SHOWS)[number]

const Remark = z.string().max(F.remarkChars)
export const VerdictFileRow = z.strictObject({
  id: Id,
  /** Where it stands in the file. */
  sheet: z.string().max(100).nullable(),
  row: z.number().int().min(1),
  /** Null when it is none of this sample. */
  rule: z.strictObject({ id: Id, place: z.number().int().min(1), ref: z.string().max(120).nullable(), text: RuleText, title: z.string().max(400), feature: z.string().nullable() }).nullable(),
  /** Its words in the file, where they are others than those that went out. */
  words: RuleText.nullable(),
  expert: z.string().max(F.expertChars).nullable(),
  /** The cell of the verdict as it was written, and what it means; null: nothing, or not understood. */
  said: z.string().max(F.saidChars),
  answer: z.enum(RULE_GRADES).nullable(),
  right: RuleText.nullable(),
  sure: z.enum(VERDICT_SURE).nullable(),
  remark: Remark.nullable(),
  state: z.enum(VERDICT_ROW_STATES),
  problem: z.enum(VERDICT_ROW_PROBLEMS).nullable(),
  /** Whoever brought the file said what the row means. */
  decided: z.boolean(),
  /** What the same person said before. */
  before: z.strictObject({ answer: z.enum(RULE_GRADES), right: RuleText.nullable() }).nullable(),
  /** Others who say something else of the rule, in this file or before. */
  others: z.array(z.strictObject({ name: z.string().max(200).nullable(), answer: z.enum(RULE_GRADES), right: RuleText.nullable() })).max(20),
  /** The rule in its document now, and its words there where they are others. */
  now: z.enum(RULE_SAMPLE_NOW),
  nowText: RuleText.nullable(),
  does: z.enum(VERDICT_ROW_DOES).nullable(),
  /** What became of it, and the open point (`OP-<n>`); null before the file is taken over, and while it is being written. */
  effect: z.enum([...RULE_GRADE_EFFECTS, 'taken_back']).nullable(),
  point: z.number().int().min(1).nullable(),
})
export type VerdictFileRow = z.infer<typeof VerdictFileRow>

export const VerdictFileHead = z.strictObject({
  id: Id,
  /** Of the sample, from 1. */
  number: z.number().int().min(1),
  name: z.string().max(F.nameChars),
  state: z.enum(VERDICT_FILE_STATES),
  /** Who filled it in; more than one when its rows name others. */
  experts: z.array(z.string()).max(20),
  broughtBy: Person.nullable(),
  broughtAt: Timestamp,
  takenBy: Person.nullable(),
  takenAt: Timestamp.nullable(),
  takenBackBy: Person.nullable(),
  takenBackAt: Timestamp.nullable(),
  /** Verdicts that count because of it. */
  verdicts: Count,
})
export type VerdictFileHead = z.infer<typeof VerdictFileHead>
export const VerdictFileHeads = z.strictObject({ items: z.array(VerdictFileHead).max(F.files) })

export const VerdictFile = VerdictFileHead.extend({
  sampleId: Id,
  sampleNumber: z.number().int().min(1),
  /** The old system whose rules they are; null: it is there no longer. */
  system: z.strictObject({ id: Id, name: z.string() }).nullable(),
  sampleState: z.enum(RULE_SAMPLE_STATES),
  /** The name for every row that names nobody; null: say it before the file is taken over. */
  expert: z.string().nullable(),
  /** Some row would be nobody's. */
  needsExpert: z.boolean(),
  counts: z.strictObject({ all: Count, take: Count, differ: Count, changed: Count, problem: Count, changes: Count, empty: Count, same: Count, left_out: Count }),
  /** Rows that stood in the file twice with the same words, and were read once. */
  doubled: Count,
  /** Verdicts that are taken over and not written at their rules yet. */
  waiting: Count,
  /** Of a file that was taken back: what stays at the rules, because somebody decided it since. */
  kept: Count,
  /** Somebody writes them right now. */
  isBusy: z.boolean(),
  /** What of it counts for the figure of a sample that has ended: nothing. The verdicts go to the rules all the same. */
  isLate: z.boolean(),
  /** What was seen: taking over asks for it, so that nothing is taken over that looks different by now. */
  seen: z.string().max(64),
})
export type VerdictFile = z.infer<typeof VerdictFile>

export const VerdictFileView = z.strictObject({ file: VerdictFile, rows: z.array(VerdictFileRow).max(F.page), nextCursor: z.number().int().min(1).nullable() })
export type VerdictFileView = z.infer<typeof VerdictFileView>

const Expert = z
  .string()
  .transform((s) => s.replace(/\s+/g, ' ').trim())
  .refine((s) => s !== '' && Array.from(s).length <= F.expertChars && !/\p{Cc}/u.test(s), { message: `must be a name with at most ${F.expertChars} characters` })
const FileName = z
  .string()
  .max(1_000)
  .transform((s) => Array.from(s.replace(/[\p{Cc}\s]+/gu, ' ').trim().toWellFormed()).slice(0, F.nameChars).join(''))
  .refine((s) => s !== '', { message: 'must be the name of the file' })

export const DecideVerdictFileBody = z
  .strictObject({
    expert: Expert.optional(),
    rows: z
      .array(
        z
          .strictObject({
            id: Id,
            /** What the row means; null: as it was read. */
            answer: z.enum(RULE_GRADES).nullable().optional(),
            leftOut: z.boolean().optional(),
          })
          .refine((r) => r.answer !== undefined || r.leftOut !== undefined, { message: 'must say what the row means, or whether it is left out' }),
      )
      .min(1)
      .max(F.decisions)
      .optional(),
  })
  .refine((b) => b.expert !== undefined || b.rows !== undefined, { message: 'must say who filled it in, or decide rows' })
export type DecideVerdictFileBody = z.input<typeof DecideVerdictFileBody>
export const TakeVerdictFileBody = z.strictObject({ seen: z.string().min(1).max(64) })
export type TakeVerdictFileBody = z.input<typeof TakeVerdictFileBody>

/** The types of a table that comes back. A browser often knows none for a `.csv`, or names the one of Excel for it. */
const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const VERDICT_FILE_TYPES = [EXCEL_TYPE, 'text/csv', 'application/octet-stream'] as const

const PersonIds = z.array(Id).max(L.people)
/** One line, as rules are. */
const Right = z
  .string()
  .max(L.rightChars)
  .transform((s) => s.replace(/\s+/g, ' ').trim())
  .refine((s) => s !== '' && !/\p{Cc}/u.test(s), { message: 'must be a line of text' })
const goalQuery = { share: z.coerce.number().min(L.shareMin).max(L.shareMax), within: z.coerce.number().min(L.withinMin).max(L.withinMax) }

export const CreateRuleSampleBody = z.strictObject({
  /** The old system (OLD-1) whose rules it is about. */
  systemId: Id,
  goal: RuleSampleGoal,
  /** Who grades: people who may suggest in the project's documents. Nobody: the rules go out as a table (EAS-6). */
  personIds: PersonIds,
  /** The sample that is graded now, and ends with this one. */
  instead: Id.optional(),
})
export type CreateRuleSampleBody = z.input<typeof CreateRuleSampleBody>

/** `personIds`: all who grade from now on; who is taken out keeps their answers. */
export const UpdateRuleSampleBody = z
  .strictObject({
    personIds: PersonIds.optional(),
    end: z.literal(true).optional(),
    /** Who graded when this person opened the list. When somebody else has changed it since, both changes hold. */
    was: z.strictObject({ personIds: PersonIds.optional() }).optional(),
  })
  .refine((b) => (b.personIds === undefined) !== (b.end === undefined), { message: 'must change who grades, or end it' })
export type UpdateRuleSampleBody = z.input<typeof UpdateRuleSampleBody>

export const GradeRuleBody = z.discriminatedUnion('answer', [
  z.strictObject({ answer: z.enum(['right', 'wrong', 'unknown']) }),
  z.strictObject({ answer: z.enum(['nearly', 'handbook']), right: Right }),
])
export type GradeRuleBody = z.input<typeof GradeRuleBody>

const SAMPLES = '/api/v1/orgs/:orgId/spec-projects/:projectId/rule-samples'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SampleParams = ProjectParams.extend({ sampleId: Id })
const session = { auth: 'session', scope: 'org' } as const
const FILES = `${SAMPLES}/:sampleId/files`
const FileParams = SampleParams.extend({ fileId: Id })
const fileRows = { show: z.enum(VERDICT_ROW_SHOWS).default('all'), cursor: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(F.page).default(F.page) }

export const SPECS_RULE_SAMPLE_ROUTES = {
  'specs.ruleSamples.get': defineRoute({ id: 'specs.ruleSamples.get', method: 'GET', path: SAMPLES, params: ProjectParams, query: z.strictObject({ system: Id, sample: Id.optional() }), response: RuleSampleView, ...session }),
  'specs.ruleSamples.plan': defineRoute({ id: 'specs.ruleSamples.plan', method: 'GET', path: `${SAMPLES}/plan`, params: ProjectParams, query: z.strictObject({ system: Id, ...goalQuery }), response: RuleSamplePlan, ...session }),
  'specs.ruleSamples.create': defineRoute({ id: 'specs.ruleSamples.create', method: 'POST', path: SAMPLES, params: ProjectParams, body: CreateRuleSampleBody, response: RuleSample, status: 201, idempotency: 'supported', ...session }),
  'specs.ruleSamples.update': defineRoute({ id: 'specs.ruleSamples.update', method: 'PATCH', path: `${SAMPLES}/:sampleId`, params: SampleParams, body: UpdateRuleSampleBody, response: RuleSample, ...session }),
  'specs.ruleSamples.next': defineRoute({ id: 'specs.ruleSamples.next', method: 'POST', path: `${SAMPLES}/:sampleId/next`, params: SampleParams, response: RuleSampleNext, ...session }),
  'specs.ruleSamples.grade': defineRoute({ id: 'specs.ruleSamples.grade', method: 'POST', path: `${SAMPLES}/:sampleId/rules/:ruleId/grade`, params: SampleParams.extend({ ruleId: Id }), body: GradeRuleBody, response: GradedRule, ...session }),
  'specs.ruleSamples.rules': defineRoute({
    id: 'specs.ruleSamples.rules',
    method: 'GET',
    path: `${SAMPLES}/:sampleId/rules`,
    params: SampleParams,
    query: z.strictObject({ show: z.enum(RULE_SAMPLE_SHOWS).default('mine'), cursor: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(L.page).default(25) }),
    response: RuleSampleRules,
    ...session,
  }),
  'specs.ruleSamples.workbook': defineRoute({
    id: 'specs.ruleSamples.workbook',
    method: 'GET',
    path: `${SAMPLES}/:sampleId/workbook`,
    params: SampleParams,
    /** `open`: only the rules that nobody graded yet. `code`: with the lines of the program. `language`: of the headings and the list. */
    query: z.strictObject({ rules: z.enum(['all', 'open']).default('all'), code: z.enum(['true', 'false']).default('false'), language: z.enum(SPEC_LANGUAGES).optional(), acceptRestricted: AcceptRestricted }),
    response: { kind: 'stream', contentTypes: [EXCEL_TYPE] },
    answerSeconds: 60,
    ...session,
  }),
  'specs.ruleSamples.files': defineRoute({ id: 'specs.ruleSamples.files', method: 'GET', path: FILES, params: SampleParams, response: VerdictFileHeads, ...session }),
  'specs.ruleSamples.bringFile': defineRoute({
    id: 'specs.ruleSamples.bringFile',
    method: 'POST',
    path: FILES,
    params: SampleParams,
    query: z.strictObject({ name: FileName, expert: Expert.optional() }),
    rawBody: { contentTypes: VERDICT_FILE_TYPES, timeoutSeconds: 120 },
    maxBodyBytes: F.fileBytes,
    response: VerdictFileView,
    ...session,
  }),
  'specs.ruleSamples.file': defineRoute({ id: 'specs.ruleSamples.file', method: 'GET', path: `${FILES}/:fileId`, params: FileParams, query: z.strictObject(fileRows), response: VerdictFileView, ...session }),
  'specs.ruleSamples.decideFile': defineRoute({ id: 'specs.ruleSamples.decideFile', method: 'PATCH', path: `${FILES}/:fileId`, params: FileParams, body: DecideVerdictFileBody, response: VerdictFile, ...session }),
  'specs.ruleSamples.takeFile': defineRoute({ id: 'specs.ruleSamples.takeFile', method: 'POST', path: `${FILES}/:fileId/take`, params: FileParams, body: TakeVerdictFileBody, response: VerdictFile, answerSeconds: 110, ...session }),
  'specs.ruleSamples.takeFileBack': defineRoute({ id: 'specs.ruleSamples.takeFileBack', method: 'POST', path: `${FILES}/:fileId/back`, params: FileParams, response: VerdictFile, answerSeconds: 110, ...session }),
  'specs.ruleSamples.dropFile': defineRoute({ id: 'specs.ruleSamples.dropFile', method: 'DELETE', path: `${FILES}/:fileId`, params: FileParams, response: z.undefined(), status: 204, ...session }),
} as const
