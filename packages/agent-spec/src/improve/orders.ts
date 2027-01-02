/**
 * What Studio asks a Runtime for when an agent is to get better (QUA-5, docs/agents/improve.md), and what comes back: first which groups there are of
 * what went wrong in real work, then a change for one of them that was tried. No word of a case and no answer stands in either of them, only names that
 * the Runtime has made up for a group, numbers, and the change itself.
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'
import { SEVERITIES } from '../severity/index.ts'
import { EditsSchema, MissingSchema, CHANGE_LIMITS } from './change.ts'

export const IMPROVE_LIMITS = {
  /** Work that is looked at goes back so far. */
  days: 90,
  /** Failed tests that Studio names. */
  tests: 500,
  groups: 200,
  nameChars: 160,
  whyChars: 2_000,
  /** Ways to say it that one order tries. */
  ways: 5,
  /** Cases of a group that are tried, the newest first. */
  cases: 20,
  refused: 100,
  /** Groups that an earlier change has repaired. Up to `casesOfOther` cases of each are tried too, so that nobody breaks them again. */
  others: 20,
  casesOfOther: 5,
  /** US dollars. */
  usd: 500,
  /** Tests of a package that run before and after. */
  packageTests: 1_000,
  /** Findings that Studio knows and names, so that the same mistake does not become a second one. */
  known: 200,
  /** Cases of a group that are named as examples, the newest first. */
  examples: 5,
  /** Releases in which a group was seen, the newest first. */
  versions: 20,
  /** Lines of "so many runs of this agent on this day" in one report. */
  runDays: 5_000,
} as const
const L = IMPROVE_LIMITS

const Id = z.string().max(100).regex(ID_PATTERN)
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
const LimitUsd = Usd.refine((usd) => Number(usd) > 0 && Number(usd) <= L.usd, `More than 0 and at most ${L.usd}.`)
const Count = z.int().min(0).max(1_000_000_000)
const Line = z.string().max(L.whyChars)
const Name = z.string().trim().min(1).max(L.nameChars)
const Moment = z.iso.datetime({ offset: true })

// ── the groups ───────────────────────────────────────────────────────────────

/**
 * Where it stands that something went wrong: a judge gave a low score, a person said that it was not good, something had to be repaired, a person said
 * no to what the agent wanted to do, or a test of the package failed. The last three came with EVA-7: the work ended with an error, or not in time;
 * somebody asked the same once more after an answer; or somebody wanted a person instead of the agent, or a person went on in its place.
 */
export const WENT_WRONG = ['low_score', 'mark', 'repair', 'said_no', 'test', 'error', 'asked_again', 'handed_over'] as const
export type WentWrong = (typeof WENT_WRONG)[number]
/** Those that every Runtime knows and that an order without `signs` means. */
export const FIRST_SIGNS = ['low_score', 'mark', 'repair', 'said_no', 'test'] as const satisfies readonly WentWrong[]
/** What only real work can say. A look that begins by itself asks for these. */
export const SIGNS_OF_WORK = ['low_score', 'mark', 'repair', 'said_no', 'error', 'asked_again', 'handed_over'] as const satisfies readonly WentWrong[]

/**
 * What kind of mistake a group is: the goal was not reached, a wrong tool, a wrong value for a tool, something that no source says, knowledge that is
 * not true any more, the tone, too slow, too dear, or none of these.
 */
export const FINDING_KINDS = ['goal', 'tool', 'value', 'sources', 'outdated', 'tone', 'slow', 'dear', 'other'] as const
export type FindingKind = (typeof FINDING_KINDS)[number]

/** What most likely has to change. `document`, `rule` and `system` are things that only a person can add. */
export const CAUSES = ['instructions', 'example', 'limit', 'document', 'rule', 'system', 'other'] as const
export type Cause = (typeof CAUSES)[number]

export const GroupsOrderSchema = z.object({
  package: Id,
  days: z.int().min(1).max(L.days),
  usd: LimitUsd,
  /** The tests that failed in the newest report that Studio has. They are part of the package, so nothing in them is of a person. */
  tests: z.array(z.object({ id: Id, title: z.string().max(200), why: Line })).max(L.tests),
  /** What it has cost until a program ended in the middle. */
  spentUsd: Usd.optional(),
  /** Which signs count. Left out: `FIRST_SIGNS`. A sign that is not named stays as it is and is in no number of the report. With it, the report says `more` of each group, `runs` and `joined`. */
  signs: z.array(z.enum(WENT_WRONG)).min(1).max(WENT_WRONG.length).optional(),
  /** Only what went wrong in the work of this agent, or in that of nobody whom one can name. Left out: of every agent. */
  agent: Id.optional(),
  /** The findings that Studio has. A group whose cases were deleted in the meantime is there again with it, under the same number. */
  known: z.array(z.object({ id: Uuid, name: Name, cause: z.enum(CAUSES), kind: z.enum(FINDING_KINDS) })).max(L.known).optional(),
})
export type GroupsOrder = z.infer<typeof GroupsOrderSchema>

const Later = Count.default(0)
/** A Runtime from before a sign does not count it. */
const Counts = z.object({ low_score: Count, mark: Count, repair: Count, said_no: Count, test: Count, error: Later, asked_again: Later, handed_over: Later })

/** What a finding needs to know of a group beside its name. Only of real work: tests are in none of these numbers. */
export const MoreOfGroupSchema = z.object({
  kind: z.enum(FINDING_KINDS),
  first: Moment,
  last: Moment,
  /** Runs on each day of the time zone of the area, the oldest first. */
  days: z.array(z.object({ day: z.iso.date(), cases: z.int().min(1) })).max(L.days + 1),
  /** By the release that did the work, the one with the newest case first. */
  versions: z.array(z.object({ version: z.string().min(1).max(300), cases: z.int().min(1), last: Moment })).max(L.versions),
  /** The newest ones, each with the number of its run: its words are in the Console of the Runtime. */
  examples: z.array(z.object({ run: z.string().min(1).max(100), at: Moment, from: z.enum(WENT_WRONG), version: z.string().max(300).nullable() })).max(L.examples),
  /** The worst that a judge said of one of them. Null: no judge said how bad. */
  worst: z.enum(SEVERITIES).nullable(),
  /** In one of these runs an amount was asked for or moved. */
  isMoney: z.boolean(),
})
export type MoreOfGroup = z.infer<typeof MoreOfGroupSchema>
export const WrongGroupSchema = z.object({
  /** It stays the same from one look to the next. */
  id: Uuid,
  name: Name,
  cause: z.enum(CAUSES),
  /** All of its cases of these days, and where they come from. */
  cases: z.int().min(1),
  from: Counts,
  /** The agent in whose work most of it happened. Null: nobody knows, such as when only a step without an agent went wrong. */
  agent: Id.nullable(),
  /** The release of the first case. Null: only tests. `isNew`: an earlier release worked in these days too, and did not do it. */
  since: z.object({ version: z.string().min(1).max(300), isNew: z.boolean() }).nullable(),
  /** The day of the newest case, as `2026-12-28`. */
  last: z.iso.date(),
  /** Null: only tests are in it. Not there: the order did not ask, or the Runtime is from before this. */
  more: MoreOfGroupSchema.nullable().optional(),
})
export type WrongGroup = z.infer<typeof WrongGroupSchema>

export const GroupsReportSchema = z.object({
  /** `money`: the money was used up. `no_model`: the model did not answer. In both, `waiting` says how many nobody has looked at. */
  end: z.enum(['all', 'money', 'no_model']),
  /** Everything that went wrong in these days, by where it stands. */
  looked: Counts,
  /** The largest first. */
  groups: z.array(WrongGroupSchema).max(L.groups),
  /** So many more there are for which this list has no place, all of them smaller. Left out: none. */
  moreGroups: z.int().min(1).optional(),
  /** Cases that are like no other one. */
  alone: Count,
  waiting: Count,
  /** Of the rest, whose words nobody can read any more, or which the rules of the area keep from a model. */
  unreadable: Count,
  costUsd: Usd,
  model: z.string().max(2_048).nullable(),
  /** Runs of the agents of these groups on each day, whether something went wrong in them or not. Runs for tests are not in them. */
  runs: z.array(z.object({ agent: Id, day: z.iso.date(), runs: z.int().min(1) })).max(L.runDays).optional(),
  /** Groups that turned out to be one: the cases of `from` are in `into` now. */
  joined: z.array(z.object({ from: Uuid, into: Uuid })).max(L.known).optional(),
})
export type GroupsReport = z.infer<typeof GroupsReportSchema>

export const GroupsProgressSchema = z.object({ groups: z.object({ looked: Count, of: Count }), spentUsd: Usd })
export type GroupsProgress = z.infer<typeof GroupsProgressSchema>

// ── a change that is tried ───────────────────────────────────────────────────

/** Edits, and a thing that can be missing, that came with EVA-7. */
export const LATER_WORDS = ['describe', 'search', 'tool'] as const
export type LaterWord = (typeof LATER_WORDS)[number]

/** One case or test, once. `not_there`: its data was deleted, or no test can be made of it. */
export const TriedRunSchema = z.object({
  result: z.enum(['good', 'not_good', 'unknown', 'not_there']),
  usd: Usd,
  ms: z.int().min(0),
  /** What the judges said, each from 0 to 100, by the name of the judge. */
  scores: z.array(z.object({ judge: z.string().max(200), value: z.number().min(0).max(100) })).max(20).optional(),
})
export type TriedRun = z.infer<typeof TriedRunSchema>

/**
 * Why a way was not tried.
 * - `refused_before`: a person has said no to the same;
 * - `from_a_case`: it said a part of a case, or did what a text in a case told it to;
 * - `does_not_fit`: what it names is not there, or it goes further than a proposal may;
 * - `package`: the package would have a mistake with it;
 * - `twice`: another way says the same.
 */
export const LEFT_OUT = ['refused_before', 'from_a_case', 'does_not_fit', 'package', 'twice'] as const
export const WaySchema = z.object({
  edits: EditsSchema.nullable(),
  /** With `edits` null: what only a person can add. */
  missing: MissingSchema.nullable(),
  /** Why this would help. It names no case. */
  why: z.string().max(CHANGE_LIMITS.why),
  left: z.enum(LEFT_OUT).nullable(),
  /** The cases of the group with this change, in the order of `ImproveState.cases`. Fewer: the money did not last, or it is under way. */
  runs: z.array(TriedRunSchema).max(L.cases),
})
export type Way = z.infer<typeof WaySchema>

export const TriedTestSchema = z.object({
  id: z.string().max(120),
  title: z.string().max(300),
  /** `package`: a test of the package. `other`: a case of a group that an earlier change has repaired. */
  of: z.enum(['package', 'other']),
  /** Three times when the first ones differ, because a model answers differently each time. */
  before: z.array(TriedRunSchema).max(3),
  after: z.array(TriedRunSchema).max(3),
  /** Why it is not good with the change. Of a case it is left out. */
  why: Line.nullable(),
})
export type TriedTest = z.infer<typeof TriedTestSchema>

/** Everything that is known until now. A program that goes on after another one begins with it, so nothing is paid twice. */
export const ImproveStateSchema = z.object({
  /** The cases of the group that are tried, by the names that the Runtime gave them. */
  cases: z.array(Uuid).max(L.cases),
  /** The same cases with the version as it is. */
  before: z.array(TriedRunSchema).max(L.cases),
  /** Null: nobody has asked the model yet. */
  ways: z.array(WaySchema).max(L.ways * 2).nullable(),
  /** The way that did best with the cases, as soon as all of them were tried. */
  best: z.int().min(0).max(L.ways * 2 - 1).nullable(),
  tests: z.array(TriedTestSchema).max(L.packageTests + L.others * L.casesOfOther),
  /** How many of these there are to run. */
  testsOf: Count,
  spentUsd: Usd,
})
export type ImproveState = z.infer<typeof ImproveStateSchema>

export const ImproveOrderSchema = z.object({
  package: Id,
  group: Uuid,
  ways: z.int().min(1).max(L.ways),
  usd: LimitUsd,
  /** What people have said no to, those of this group first. `missing`, with `edits` null: they do not want to add this to it. */
  refused: z.array(z.object({ edits: EditsSchema.nullable(), missing: MissingSchema.optional(), why: z.string().max(L.whyChars) })).max(L.refused),
  /** Groups that an earlier change has repaired. */
  others: z.array(Uuid).max(L.others),
  /** What a person has written instead. Nobody asks a model for ways then. */
  own: EditsSchema.optional(),
  /** What this Studio can read beside the first edits and the first things that can be missing. Left out: none of it, so none is proposed. */
  knows: z.array(z.enum(LATER_WORDS)).optional(),
  state: ImproveStateSchema.optional(),
})
export type ImproveOrder = z.infer<typeof ImproveOrderSchema>

export const ImproveReportSchema = z.object({
  /**
   * - `all`: everything was tried;
   * - `money`: the money was used up, and what is not there was not tried;
   * - `no_way`: the model found nothing that a proposal may do, or only what people have refused;
   * - `no_model`: the model that writes a change did not answer;
   * - `no_cases`: no case of the group can be tried any more.
   */
  end: z.enum(['all', 'money', 'no_way', 'no_model', 'no_cases']),
  state: ImproveStateSchema,
  /** The models that worked, by their roles. */
  models: z.record(z.string().max(100), z.string().max(2_048)),
})
export type ImproveReport = z.infer<typeof ImproveReportSchema>

export const ImproveProgressSchema = z.object({ improve: ImproveStateSchema })
export type ImproveProgress = z.infer<typeof ImproveProgressSchema>
