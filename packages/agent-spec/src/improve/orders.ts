/**
 * What Studio asks a Runtime for when an agent is to get better (QUA-5, docs/agents/improve.md), and what comes back: first which groups there are of
 * what went wrong in real work, then a change for one of them that was tried. No word of a case and no answer stands in either of them, only names that
 * the Runtime has made up for a group, numbers, and the change itself.
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'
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
} as const
const L = IMPROVE_LIMITS

const Id = z.string().max(100).regex(ID_PATTERN)
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
const LimitUsd = Usd.refine((usd) => Number(usd) > 0 && Number(usd) <= L.usd, `More than 0 and at most ${L.usd}.`)
const Count = z.int().min(0).max(1_000_000_000)
const Line = z.string().max(L.whyChars)
const Name = z.string().trim().min(1).max(L.nameChars)

// ── the groups ───────────────────────────────────────────────────────────────

/**
 * Where it stands that something went wrong: a judge gave a low score, a person said that it was not good, something had to be repaired, a person said
 * no to what the agent wanted to do, or a test of the package failed.
 */
export const WENT_WRONG = ['low_score', 'mark', 'repair', 'said_no', 'test'] as const
export type WentWrong = (typeof WENT_WRONG)[number]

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
})
export type GroupsOrder = z.infer<typeof GroupsOrderSchema>

const Counts = z.object(Object.fromEntries(WENT_WRONG.map((one) => [one, Count])) as Record<WentWrong, typeof Count>)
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
})
export type WrongGroup = z.infer<typeof WrongGroupSchema>

export const GroupsReportSchema = z.object({
  /** `money`: the money was used up. `no_model`: the model did not answer. In both, `waiting` says how many nobody has looked at. */
  end: z.enum(['all', 'money', 'no_model']),
  /** Everything that went wrong in these days, by where it stands. */
  looked: Counts,
  /** The largest first. */
  groups: z.array(WrongGroupSchema).max(L.groups),
  /** Cases that are like no other one. */
  alone: Count,
  waiting: Count,
  /** Of the rest, whose words nobody can read any more, or which the rules of the area keep from a model. */
  unreadable: Count,
  costUsd: Usd,
  model: z.string().max(2_048).nullable(),
})
export type GroupsReport = z.infer<typeof GroupsReportSchema>

export const GroupsProgressSchema = z.object({ groups: z.object({ looked: Count, of: Count }), spentUsd: Usd })
export type GroupsProgress = z.infer<typeof GroupsProgressSchema>

// ── a change that is tried ───────────────────────────────────────────────────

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
