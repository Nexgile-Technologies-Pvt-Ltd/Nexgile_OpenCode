/** What the settings say about the scores of an agent (QUA-2, #2042): who judges its work, how much of it, for how much money, and from which score on somebody is warned. */
import { isReadyCheck, judgeOf, READY_KINDS, readyJudge, severityScale, uselessIn } from '@nexgile/agent-spec/judges'
import { IdSchema, JudgeSeveritySchema, JudgeValuesSchema, READY_JUDGES } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import { z } from 'zod'
import { isAmount } from '../ledger/amount.ts'
import type { CallsLookedAt, LotOfWork } from '../store/index.ts'

const AMOUNT = 'write an amount as text, such as "1.00"'
const isMoney = (text: string): boolean => isAmount(text) && Number(text) > 0 && Number(text) < 1_000_000
/** Nobody looks through more a day, and each of them costs money. */
export const MOST_A_DAY = 1_000
/** So many judges can look at one run. An agent with tools, documents and people to talk with has nine that fit it (EVA-2). */
export const MOST_JUDGES = 10

/** One judge, as a setting and a round name it. */
export const judgeSchema = z
  .strictObject({
    /** A file in `judges/` of the package. */
    judge: IdSchema.optional(),
    /** One that comes with the program, with its version. */
    ready: z.enum(READY_JUDGES).optional(),
    version: z.number().int().min(1).optional(),
    /** Up to which result a finding is how bad (EVA-2). Of a judge of the package, its file has a word too, and the worse one of the two counts. */
    severity: JudgeSeveritySchema.optional(),
    /** The own values of a judge that is a program, for this agent here (EVA-5): `tolerance: "0.05"`. What is left out is as in the file of the package. */
    values: JudgeValuesSchema.optional(),
  })
  .superRefine((one, ctx) => {
    const wrong = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path })
    if ((one.judge === undefined) === (one.ready === undefined)) return wrong('names one judge: "judge" with a file of the package, or "ready" with its "version"')
    if (one.judge !== undefined) return one.version === undefined ? undefined : wrong('belongs only to a ready judge: a file of the package goes with its release', 'version')
    if (one.values !== undefined) wrong('belong only to a program of the package. A ready judge has none', 'values')
    if (one.version === undefined) return wrong('is missing. An update of the program then changes no score', 'version')
    const how = readyJudge(one.ready!, one.version)
    if (!how) return wrong(`is not a version of "${one.ready}" that this program knows`, 'version')
    if (!isReadyCheck(how) && how.needsKnown) wrong('compares with an answer that is known to be right, and of a real case nobody knows one', 'ready')
    if (one.severity === undefined) return
    const [useless] = uselessIn(one.severity, severityScale(judgeOf({ id: how.id, title: how.title, ready: how.id, version: how.version })!))
    if (useless) wrong('is no result of this judge that is not good', 'severity', useless)
  })

const NO_JUDGE = 'names no judge'
const moneySchema = z.string({ error: AMOUNT }).refine(isMoney, 'write an amount between 0.000001 and 999999.99, such as "1.00"')
/** From 1 to 5. Left out: nobody is warned for a low score. After a release that makes the work worse somebody always is. */
const limitSchema = z.number().min(1).max(5)
const sampleShape = {
  judges: z.array(judgeSchema).min(1, NO_JUDGE).max(MOST_JUDGES),
  /** Of the work of a day. */
  percent: z.number().min(0).max(100),
  atLeast: z.number().int().min(0).max(MOST_A_DAY).default(0),
  atMost: z.number().int().min(1).max(MOST_A_DAY),
}
/** One more kind of work, with a lot of its own (EVA-3). */
const kindShape = {
  ...sampleShape,
  /** A part of the money of the day that this kind may use at most. Left out: all of it. */
  money: moneySchema.optional(),
  warnUnder: limitSchema.optional(),
}

type Sample = { judges: JudgeOfSetting[]; atLeast: number; atMost: number }
function checkSample({ judges, atLeast, atMost }: Sample, ctx: z.RefinementCtx, kind?: WorkKind): void {
  if (atLeast > atMost) ctx.addIssue({ code: 'custom', message: `is more than "atMost", which is ${atMost}`, path: ['atLeast'] })
  judges.forEach((one, index) => {
    const wrong = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path: ['judges', index, ...path] })
    if (judges.findIndex((other) => keyOfJudge(other) === keyOfJudge(one)) < index) wrong('is there twice')
    if (kind !== undefined && one.ready !== undefined && READY_KINDS[one.ready].length > 0 && !READY_KINDS[one.ready].includes(kind)) wrong(`does not look at ${NAMES[kind]}. It looks at ${new Intl.ListFormat('en').format(READY_KINDS[one.ready].map((kind) => NAMES[kind]))}`, 'ready')
  })
}
const NAMES: Readonly<Record<WorkKind, string>> = { run: 'runs', answer: 'single answers', talk: 'whole conversations', call: 'calls of tools' }

/** The shortest time of quiet after which nobody is expected to write any more, and the longest: a week. */
export const QUIET_MINUTES = { least: 5, usual: 30, most: 7 * 24 * 60 } as const
const answersSchema = z.strictObject(kindShape).superRefine((one, ctx) => checkSample(one as Sample, ctx, 'answer'))
const talksSchema = z
  .strictObject({ ...kindShape, /** After so many minutes in which nobody wrote, a conversation is over. */ quietMinutes: z.number().int().min(QUIET_MINUTES.least).max(QUIET_MINUTES.most).default(QUIET_MINUTES.usual) })
  .superRefine((one, ctx) => checkSample(one as Sample, ctx, 'talk'))
const callsSchema = z
  .strictObject({ ...kindShape, /** `atLeast` is of each tool, so one that is used rarely is seen too. */ only: z.enum(['all', 'changes', 'failed']).default('all') })
  .superRefine((one, ctx) => checkSample(one as Sample, ctx, 'call'))

/** The names of the other kinds of work in the settings, and which kind each is. */
const PARTS = { answers: 'answer', talks: 'talk', calls: 'call' } as const satisfies Record<string, WorkKind>

export const qualitySchema = z
  .strictObject({
    package: IdSchema,
    agent: IdSchema,
    /** These four are about the runs, and about the answers in conversations too as long as `answers` is left out. None of them: no run is judged. */
    judges: sampleShape.judges.optional(),
    percent: sampleShape.percent.optional(),
    atLeast: z.number().int().min(0).max(MOST_A_DAY).optional(),
    atMost: sampleShape.atMost.optional(),
    /** For the judges, for a day and all kinds of work together, in US dollars like the prices of the models. */
    money: moneySchema,
    warnUnder: limitSchema.optional(),
    /** Single answers in conversations, each looked at by itself. */
    answers: answersSchema.optional(),
    /** Whole conversations, when they are over. */
    talks: talksSchema.optional(),
    /** Single calls of tools. */
    calls: callsSchema.optional(),
  })
  .superRefine((quality, ctx) => {
    const { judges, percent, atLeast, atMost, warnUnder, money } = quality
    const parts = (Object.keys(PARTS) as Array<keyof typeof PARTS>).filter((part) => quality[part] !== undefined)
    if (parts.length === 0 || [judges, percent, atLeast, atMost, warnUnder].some((one) => one !== undefined)) {
      const missing = Object.entries({ judges, percent, atMost }).filter(([, one]) => one === undefined)
      for (const [key] of missing) ctx.addIssue({ code: 'custom', message: parts.length === 0 ? 'is missing' : 'is missing. Write "judges", "percent" and "atMost" for the runs, or none of them', path: [key] })
      if (missing.length === 0) checkSample({ judges, atMost, atLeast: atLeast ?? 0 } as Sample, ctx)
    }
    for (const part of parts) if (Number(quality[part]!.money ?? 0) > Number(money)) ctx.addIssue({ code: 'custom', message: `is more than the money for all kinds of work together, which is ${money}`, path: [part, 'money'] })
  })
  // as it always was: what is left out is 0
  .transform(({ atLeast, ...one }): typeof one & { atLeast?: number } => (one.judges ? { ...one, atLeast: atLeast ?? 0 } : one))
export type Quality = z.output<typeof qualitySchema>
export type JudgeOfSetting = z.output<typeof judgeSchema>
export type QualityOfArea = Readonly<Record<string, Quality>>

/** One lot of a day, as the settings say it. */
export interface LotOfSetting extends LotOfWork {
  judges: readonly JudgeOfSetting[]
  percent: number
  atLeast: number
  atMost: number
  /** What this kind may cost at most, out of the money for all. Null: there is no such limit. */
  money: string | null
  warnUnder: number | undefined
  /** Only of conversations. */
  quietMinutes: number
  /** Only of calls. */
  only: CallsLookedAt
}
/**
 * The lots of a day. The answers are in one with the runs as long as they have none of their own, as it was before there were kinds. That of the answers comes first: a common one that was drawn
 * already had them in it.
 */
export function lotsOf({ judges, percent, atLeast, atMost, warnUnder, answers, talks, calls }: Quality): LotOfSetting[] {
  const usual = { money: null, warnUnder: undefined, quietMinutes: QUIET_MINUTES.usual, only: 'all' as const }
  const lots: LotOfSetting[] = []
  const of = (kind: WorkKind, { money, warnUnder, ...part }: NonNullable<Quality['answers' | 'talks' | 'calls']>) => lots.push({ ...usual, ...part, kind, covers: [kind], money: money ?? null, warnUnder })
  if (answers) of('answer', answers)
  if (judges) lots.push({ ...usual, kind: 'run', covers: answers ? ['run'] : ['run', 'answer'], judges, percent: percent!, atLeast: atLeast ?? 0, atMost: atMost!, warnUnder })
  if (talks) of('talk', talks)
  if (calls) of('call', calls)
  return lots
}
/** The lot that takes this kind of work. */
export const lotFor = (setting: Quality, kind: WorkKind): LotOfSetting | undefined => lotsOf(setting).find(({ covers }) => covers.includes(kind))

/** The name of an agent whose work is judged, in the settings. */
export const QUALITY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

/** What the rounds that people ask for may cost on a day (EVA-4), all together, in US dollars. It is no part of the money of an agent above: whoever judges many runs once does not take the sample its money. */
export const qualityRoundsSchema = z.strictObject({ money: z.string({ error: AMOUNT }).refine(isMoney, 'write an amount between 0.000001 and 999999.99, such as "5.00"').default('5.00') })
export type QualityRounds = z.output<typeof qualityRoundsSchema>
export const USUAL_QUALITY_ROUNDS: QualityRounds = qualityRoundsSchema.parse({})

/** What names a judge in the database: `judge:refund-letter-complete`, `ready:tone@1`. */
export const keyOfJudge = ({ judge, ready, version }: JudgeOfSetting): string => (judge === undefined ? `ready:${ready}@${version}` : `judge:${judge}`)

/** Each agent has one entry. Of two that name the same one, the message stands at the second. */
export function twiceIn(all: QualityOfArea): Array<{ key: string; other: string }> {
  const seen = new Map<string, string>()
  return Object.entries(all).toSorted(([a], [b]) => (a < b ? -1 : 1)).flatMap(([key, { package: name, agent }]) => {
    const other = seen.get(`${name}/${agent}`)
    if (other === undefined) seen.set(`${name}/${agent}`, key)
    return other === undefined ? [] : [{ key, other }]
  })
}
