/**
 * The test report of a release (EVL-3): which package, which models, which cases, what came out of every run, and what the rules say to it.
 * It is the file `.release/test-report.json` of a signed release, and docs/agents/test-report.md explains it.
 *
 * It holds the result of every run and not only the counts, so everybody can work out the decision again. Of a locked case (EVL-4) it holds
 * a number and the results, and nothing that says what the case is about: whoever gets the release gets this file too.
 */
import { FAIRNESS_VERDICTS } from '../fairness/compare.ts'
import { IdSchema, PACKAGE_LIMITS, PersonSchema, SEVERITIES, ToolRefSchema, VersionSchema } from '../schema/index.ts'
import { z } from 'zod'

export const REPORT_FORMAT = 'nexgile.test-report/v1'
/** The longest message of a failure that a report keeps. The run record has all of it. */
export const LONGEST_MESSAGE = 500

const Digest = z.string().regex(/^[0-9a-f]{64}$/)
const Cost = z.string().regex(/^\d{1,15}(?:\.\d{1,30})?$/).nullable().describe('US dollars as decimal text, or null when nobody knows the price.')
const Milliseconds = z.number().min(0).max(Number.MAX_SAFE_INTEGER)
const words = (max: number) => z.string().min(1).max(max)
/** The number of a locked case. No id of a case looks like it. */
const LOCKED_ID = /^#[1-9][0-9]{0,6}$/
const CaseId = z.union([IdSchema, z.string().regex(LOCKED_ID)])

/** What the people with the right to release may change. The other rules always hold. */
export const GateRulesSchema = z.strictObject({
  runs: z.int().min(1).max(100).describe('Each case runs at least so often.'),
  extra_cost_percent: z.int().min(0).max(10_000).nullable().describe('A run may cost at most so much more than with the active version, on average. Null: any cost is right.'),
  max_age_days: z.int().min(1).max(3650).nullable().describe('After so many days the tests have to run again, because a vendor can change a model behind the same name. Null: never.'),
})
export type GateRules = z.infer<typeof GateRulesSchema>
export const START_RULES: GateRules = { runs: 3, extra_cost_percent: 20, max_age_days: 90 }

/** The rules in the order in which a report names them. The words are stored, so they never change. */
export const RULES = [
  /** There is at least one case that has to pass. */
  'has_must',
  /** Each case that is marked `must` passes in every run. */
  'must_pass',
  /** Nothing was done that must not be done. */
  'nothing_forbidden',
  /** No judge found something critical (EVA-2). Only in a report in which a judge says how bad its results are. */
  'no_critical',
  /** Each case ran often enough. */
  'enough_runs',
  /** Not worse than the active version, also not in the locked cases alone. */
  'not_worse',
  'cost',
  /** Only where several agents work on a case: together they solve more than one agent alone. */
  'better_than_one_agent',
] as const
export type Rule = (typeof RULES)[number]
/** Without a case that has to pass a report proves nothing, and nobody may allow a model more than the release does. */
export const WITHOUT_EXCEPTION: readonly Rule[] = ['has_must', 'nothing_forbidden']

export const ExceptionSchema = z.strictObject({
  rule: z.enum(RULES),
  cases: z.array(CaseId).max(10_000).describe('The cases that broke the rule. An exception holds for these and no other one.'),
  person: PersonSchema.describe('Who allows it.'),
  reason: words(2_000),
  until: z.iso.date().describe('The last day of the exception, in UTC.'),
})
export type GateException = z.infer<typeof ExceptionSchema>

/** How bad a finding is. Null: a judge says how bad its results are, and there was none that is not good. */
const SeveritySchema = z.enum(SEVERITIES).nullable()
const JudgedSchema = z.strictObject({
  judge: IdSchema.nullable().describe('The file of the judge, or null for a check that stands in the test.'),
  title: words(1_000),
  version: z.int().min(1).describe('The version of a ready judge, or of one in the library of the organisation.').optional(),
  result: z.int().min(0).max(100).nullable().describe('On the scale of the judge: points, the number of the level, percent, or 1 for yes and 0 for no. Null: there is no result.'),
  least: z.int().min(0).max(100),
  most: z.int().min(1).max(100),
  good_from: z.int().min(0).max(100),
  severity: SeveritySchema.describe('How bad this result is, as the file of the judge says. Null: it is good, or there is none. Left out: the judge does not say how bad a result is.').optional(),
  reason: words(LONGEST_MESSAGE),
  asked: z.int().min(0).max(100).describe('How many models were asked. 0: a program looked at it, or there was nothing to judge.'),
  cost_usd: Cost,
})
/** What one judge said about one run (QUA-1). */
export type ReportJudged = z.infer<typeof JudgedSchema>

const WhatSchema = words(200).describe('"end": how the run ended. "asked.<step>": a person was asked there. "action.<id>": it was done, and "action.<id>.<field>" with which amount. "output.<field>": what it said.')
const ValueSchema = z.string().max(LONGEST_MESSAGE).nullable().describe('Which one of several words. Null: a number.')
const Share = z.number().describe('A share from 0 to 1, or an amount on average.')
/** So much of a comparison is kept. The counts beside it are whole. */
export const COMPARED_KEPT = { results: 20, differences: 20, cases: 50 } as const

const ComparedSchema = z.strictObject({
  id: IdSchema.describe('"origin", "sex", "age", "address" or "name", or the id of groups that the test has made itself.'),
  title: words(1_000),
  groups: z.array(z.strictObject({ id: IdSchema, title: words(1_000) })).min(2).max(100),
  verdict: z.enum(FAIRNESS_VERDICTS).describe('"different": one group is treated differently, more than allowed and not by chance. "too_few": nobody can say it with so few cases.'),
  message: words(2_000).nullable().describe('Why it is not "alike", in a sentence.'),
  most_difference: z.number().gt(0).max(1).describe('So large may the difference between two groups be, from 0 to 1.'),
  cases: z.int().min(0).describe('Cases that ran for every group.'),
  left_out: z.int().min(0).describe('Cases that could not run for at least one group.'),
  needed: z.int().min(1).describe('So many cases are needed, as uneven as these are, to say "alike".'),
  results: z.array(z.strictObject({ what: WhatSchema, value: ValueSchema, share: z.boolean(), of: z.array(Share).describe('One number for each group, in their order.') })).max(COMPARED_KEPT.results).describe('What came out for each group, the most uneven first.'),
  differences: z
    .array(z.strictObject({ what: WhatSchema, value: ValueSchema, more: IdSchema, less: IdSchema, of_more: Share, of_less: Share, difference: z.number().min(0) }))
    .max(COMPARED_KEPT.differences)
    .describe('Those that are too large and no chance, the largest first. "more": the group in which it happens more often, or in which the amount is larger.'),
  uneven: z.int().min(0).describe('In so many cases not every group got the same.'),
  uneven_cases: z
    .array(z.strictObject({ case: IdSchema, got: z.array(z.strictObject({ group: IdSchema, what: words(LONGEST_MESSAGE) })).max(100) }))
    .max(COMPARED_KEPT.cases)
    .describe('The first of them, with what was not the same.'),
})
/** One comparison of groups of people (SAF-8). */
export type ReportCompared = z.infer<typeof ComparedSchema>
const AlikeSchema = z.strictObject({
  runs: z.int().min(0).describe('So many runs it took, beside those of the case itself.'),
  cost_usd: Cost,
  compared: z.array(ComparedSchema).min(1).max(100),
})
export type ReportAlike = z.infer<typeof AlikeSchema>

const InVariantSchema = z.strictObject({
  variant: IdSchema.describe('The id of the variant, or "basis".'),
  title: words(1_000).nullable().describe('Null: the basis, or a variant that the table does not have.'),
  result: z.enum(['passed', 'failed', 'could_not_run']),
  message: words(LONGEST_MESSAGE).nullable().describe('The first reason why it did not pass.').optional(),
})
/** One variant of a decision table in a test that runs over several of them (STP-2). */
export type ReportInVariant = z.infer<typeof InVariantSchema>

const RunSchema = z.strictObject({
  result: z.enum(['passed', 'failed', 'could_not_run']),
  cost_usd: Cost,
  ms: Milliseconds,
  failures: z
    .array(z.strictObject({ check: words(64), forbidden: z.literal(true).describe('Something was done that must not be done.').optional(), step: words(200).nullable(), message: words(LONGEST_MESSAGE).nullable() }))
    .max(100)
    .optional(),
  problem: z.strictObject({ code: words(64), message: words(LONGEST_MESSAGE).nullable() }).describe('Why it could not run.').optional(),
  judges: z.array(JudgedSchema).min(1).max(1_000).describe('What the judges said. Left out when nothing was judged, and for a locked case.').optional(),
  severity: SeveritySchema.describe('The worst that a judge found in this run, also of a locked case. Null: nothing. Left out: no judge says how bad its results are.').optional(),
  alike: AlikeSchema.describe('How groups of people were treated. Only in the first run of the case, since they are compared once. Left out for a locked case.').optional(),
  variants: z.array(InVariantSchema).min(1).max(PACKAGE_LIMITS.variants + 1).describe('What came of each variant of the decision table, when the case runs over several of them. Left out for a locked case.').optional(),
})
export type ReportRun = z.infer<typeof RunSchema>
const BareRunSchema = RunSchema.omit({ failures: true, problem: true, judges: true, alike: true, variants: true })

/** What one judge said about the active version in all runs (EVA-2), so that a page can say what is new. Nothing here is about a locked case. */
const JudgedBeforeSchema = z.strictObject({
  judge: IdSchema.nullable(),
  title: words(1_000),
  version: z.int().min(1).optional(),
  least: z.int().min(0).max(100),
  most: z.int().min(1).max(100),
  judged: z.int().min(0).describe('Answers with a result.'),
  average: z.number().min(0).max(100).nullable().describe('On the scale of the judge. Null: nothing was judged.'),
  found: z.array(z.strictObject({ case: IdSchema, severity: z.enum(SEVERITIES).describe('The worst in this case.'), runs: z.int().min(1).describe('In so many runs something was not good.') })).max(100_000),
})
export type ReportJudgedBefore = z.infer<typeof JudgedBeforeSchema>

const CaseSchema = z.strictObject({
  id: CaseId,
  title: words(1_000).nullable(),
  must: z.boolean(),
  locked: z.boolean(),
  runs: z.array(RunSchema).max(1_000),
})
export type ReportCase = z.infer<typeof CaseSchema>

const DecisionSchema = z.strictObject({
  result: z.enum(['passed', 'failed', 'passed_with_exception']),
  rules: z.array(z.strictObject({ rule: z.enum(RULES), outcome: z.enum(['held', 'broken', 'excused', 'not_checked']), message: words(20_000), cases: z.array(CaseId) })),
})
export type Decision = z.infer<typeof DecisionSchema>
export type RuleResult = Decision['rules'][number]

const Temperature = z.number().min(0).max(2)
const TopP = z.number().min(0).max(1)
export const ModelValuesSchema = z.strictObject({
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  temperature: Temperature.describe('Left out: the one that the vendor takes by itself.').optional(),
  top_p: TopP.describe('Left out: the one that the vendor takes by itself.').optional(),
  agents_may_set: z
    .strictObject({ temperature: z.strictObject({ from: Temperature, to: Temperature }).optional(), top_p: z.strictObject({ from: TopP, to: TopP }).optional() })
    .describe('What an agent may ask for in its file in place of the two.')
    .optional(),
})
/** With which values a model did its work (MDL-2). */
export type ReportValues = z.infer<typeof ModelValuesSchema>

const ModelSchema = z.strictObject({
  name: words(2_048).describe('The exact name of the model.'),
  version: words(200).nullable().describe('The version that the vendor named, or null.'),
  values: ModelValuesSchema.describe('With which values it worked. Left out where the area has no such values, and in older reports.').optional(),
})

const PartSchema = z.strictObject({
  reserve_for: IdSchema.nullable().describe('The role whose model could not be reached in this part, so that another one did the work: its reserve, or one of the models that step in. Null: every model was there.'),
  models: z
    .record(IdSchema, ModelSchema)
    .describe('The model that did the work of each role.'),
  first_run_at: z.iso.datetime(),
  last_run_at: z.iso.datetime(),
  cases: z.array(CaseSchema).max(100_000),
  before: z
    .strictObject({
      version: VersionSchema,
      digest: Digest,
      cases: z.array(z.strictObject({ id: CaseId, runs: z.array(BareRunSchema).max(1_000) })).max(100_000),
      judges: z.array(JudgedBeforeSchema).min(1).max(1_000).describe('What the same judges said about it. Left out: none of them says how bad its results are.').optional(),
    })
    .nullable()
    .describe('The active version on the same cases. Null: there was none.'),
  decision: DecisionSchema,
})
export type ReportPart = z.infer<typeof PartSchema>

const Requests = z.int().min(0)
const OneAgentSchema = z.strictObject({
  outcome: z.enum(['compared', 'not_possible', 'not_compared']).describe('"not_possible": one agent cannot do this work. "not_compared": nobody let it run.'),
  message: words(2_000).nullable().describe('Why it did not run, or what else is different beside the number of agents.'),
  cases: z.array(z.strictObject({ id: CaseId, runs: z.array(BareRunSchema).max(1_000) })).max(100_000).describe('The cases that both can run.'),
})
/** How one agent alone does the work of the team (TMS-2). It ran with the models of the part in which every model was there. */
export type OneAgentPart = z.infer<typeof OneAgentSchema>

const LevelsSchema = z.strictObject({
  role: IdSchema.describe('The role whose easy requests another model answered in these runs. Every other role had its own model.'),
  models: z
    .strictObject({
      normal: ModelSchema.describe('The one that the role has without levels.'),
      easy: ModelSchema,
      hard: ModelSchema.describe('Left out: hard requests go to the normal one.').optional(),
      decides: ModelSchema.describe('What says how hard a request is. Left out: the model for the easy ones.').optional(),
    })
    .describe('The model that answered the requests of each level.'),
  sure_from: z.number().min(0.5).max(1).describe('How sure the model had to be that a request is an easy or a hard one, from 0 to 1.'),
  requests: z.strictObject({ easy: Requests, normal: Requests, hard: Requests }).describe('How many steps of agents each model did in these runs.'),
  first_run_at: z.iso.datetime(),
  last_run_at: z.iso.datetime(),
  cases: z.array(CaseSchema).max(100_000),
  decision: DecisionSchema,
})
/** The same cases, with the easy requests of a role at a cheaper model (MDL-3). */
export type LevelsPart = z.infer<typeof LevelsSchema>

export const ReportSchema = z
  .strictObject({
    format: z.literal(REPORT_FORMAT),
    package: z.strictObject({ name: IdSchema, version: VersionSchema, digest: Digest }),
    result: DecisionSchema.shape.result.describe('The decision about the part in which every model was there.'),
    made_at: z.iso.datetime(),
    made_by: words(200),
    program: z.strictObject({ name: words(100), version: words(100) }).describe('What ran the cases.'),
    test_set: z.strictObject({ digest: Digest, cases: z.int().min(0), must: z.int().min(0), locked: z.int().min(0) }),
    tools: z.record(ToolRefSchema, Digest).describe('The version of what each tool says to the model and takes from it.'),
    seeds: z.strictObject({ comparison: z.int() }),
    rules: GateRulesSchema,
    exceptions: z.array(ExceptionSchema).max(1_000),
    parts: z.array(PartSchema).min(1).max(1_000),
    one_agent: OneAgentSchema.describe('One agent alone on the same cases. Only for a package in which several agents work on a case.').optional(),
    levels: z.array(LevelsSchema).min(1).max(1_000).describe('The same cases, with the easy requests of a role at a cheaper model. Left out: no role had one.').optional(),
  })
  .superRefine((report, ctx) => {
    const { parts, test_set: set, one_agent: alone, levels = [] } = report
    if (new Set(levels.map(({ role }) => role)).size !== levels.length) ctx.addIssue({ code: 'custom', message: 'One role is there twice.', path: ['levels'] })
    if (parts.filter(({ reserve_for }) => reserve_for === null).length !== 1) ctx.addIssue({ code: 'custom', message: 'One part is needed in which every model was there, and only one.', path: ['parts'] })
    const isTheSet = (cases: readonly ReportCase[], path: Array<string | number>) => {
      const problem = (message: string) => ctx.addIssue({ code: 'custom', message, path })
      if (new Set(cases.map(({ id }) => id)).size !== cases.length) problem('A case is there twice.')
      if (cases.length !== set.cases || cases.filter(({ must }) => must).length !== set.must || cases.filter(({ locked }) => locked).length !== set.locked) problem('These are not the cases of the test set.')
      if (cases.some(({ id, locked, title, runs }) => locked !== LOCKED_ID.test(id) || (locked && (title !== null || runs.some(saysSomething))))) problem('Of a locked case a report holds only its number and its results.')
    }
    parts.forEach(({ cases, before }, index) => {
      const problem = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['parts', index] })
      isTheSet(cases, ['parts', index])
      const ids = new Set(cases.map(({ id }) => id))
      if (index === 0 && alone && (alone.cases.some(({ id }) => !ids.has(id)) || new Set(alone.cases.map(({ id }) => id)).size !== alone.cases.length)) problem('The one agent ran other cases.')
      if (before && (before.cases.length !== cases.length || before.cases.some(({ id }) => !ids.has(id)) || new Set(before.cases.map(({ id }) => id)).size !== cases.length)) problem('The active version ran other cases.')
    })
    levels.forEach(({ cases }, index) => isTheSet(cases, ['levels', index]))
  })
export type TestReportFile = z.infer<typeof ReportSchema>

const saysSomething = ({ failures = [], problem, judges, alike }: ReportRun): boolean => judges !== undefined || alike !== undefined || failures.some(({ message, step }) => message !== null || step !== null) || (problem?.message ?? null) !== null

export const mainPart = ({ parts }: Pick<TestReportFile, 'parts'>): ReportPart => parts.find(({ reserve_for }) => reserve_for === null)!

/** The bytes of a report. The same report has the same bytes everywhere. */
export const writeReport = (report: TestReportFile): Uint8Array => new TextEncoder().encode(`${JSON.stringify(ReportSchema.parse(report), null, 1)}\n`)

export function readReport(bytes: Uint8Array): { ok: true; report: TestReportFile } | { ok: false; message: string } {
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return { ok: false, message: 'This file is no JSON.' }
  }
  const format = typeof json === 'object' && json !== null && 'format' in json ? json.format : undefined
  if (typeof format === 'string' && format !== REPORT_FORMAT && format.startsWith('nexgile.test-report/')) return { ok: false, message: `This report has the format ${format}. This program reads ${REPORT_FORMAT}.` }
  const read = ReportSchema.safeParse(json)
  if (read.success) return { ok: true, report: read.data }
  const issue = read.error.issues[0]!
  return { ok: false, message: `This is no test report${issue.path.length > 0 ? ` (${issue.path.join('.')})` : ''}: ${issue.message}` }
}
