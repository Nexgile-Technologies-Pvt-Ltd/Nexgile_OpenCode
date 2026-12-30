/** What the settings say about the scores of an agent (QUA-2, #2042): who judges its work, how much of it, for how much money, and from which score on somebody is warned. */
import { isReadyCheck, judgeOf, readyJudge, severityScale, uselessIn } from '@nexgile/agent-spec/judges'
import { IdSchema, JudgeSeveritySchema, READY_JUDGES } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { isAmount } from '../ledger/amount.ts'

const AMOUNT = 'write an amount as text, such as "1.00"'
const isMoney = (text: string): boolean => isAmount(text) && Number(text) > 0 && Number(text) < 1_000_000
/** Nobody looks through more a day, and each of them costs money. */
export const MOST_A_DAY = 1_000
/** So many judges can look at one run. An agent with tools, documents and people to talk with has nine that fit it (EVA-2). */
export const MOST_JUDGES = 10

const judgeSchema = z
  .strictObject({
    /** A file in `judges/` of the package. */
    judge: IdSchema.optional(),
    /** One that comes with the program, with its version. */
    ready: z.enum(READY_JUDGES).optional(),
    version: z.number().int().min(1).optional(),
    /** Up to which result a finding is how bad (EVA-2). Of a judge of the package, its file has a word too, and the worse one of the two counts. */
    severity: JudgeSeveritySchema.optional(),
  })
  .superRefine((one, ctx) => {
    const wrong = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path })
    if ((one.judge === undefined) === (one.ready === undefined)) return wrong('names one judge: "judge" with a file of the package, or "ready" with its "version"')
    if (one.judge !== undefined) return one.version === undefined ? undefined : wrong('belongs only to a ready judge: a file of the package goes with its release', 'version')
    if (one.version === undefined) return wrong('is missing. An update of the program then changes no score', 'version')
    const how = readyJudge(one.ready!, one.version)
    if (!how) return wrong(`is not a version of "${one.ready}" that this program knows`, 'version')
    if (!isReadyCheck(how) && how.needsKnown) wrong('compares with an answer that is known to be right, and of a real case nobody knows one', 'ready')
    if (one.severity === undefined) return
    const [useless] = uselessIn(one.severity, severityScale(judgeOf({ id: how.id, title: how.title, ready: how.id, version: how.version })!))
    if (useless) wrong('is no result of this judge that is not good', 'severity', useless)
  })

export const qualitySchema = z
  .strictObject({
    package: IdSchema,
    agent: IdSchema,
    judges: z.array(judgeSchema).min(1, 'names no judge').max(MOST_JUDGES),
    /** Of the runs of a day. */
    percent: z.number().min(0).max(100),
    atLeast: z.number().int().min(0).max(MOST_A_DAY).default(0),
    atMost: z.number().int().min(1).max(MOST_A_DAY),
    /** For the judges, for a day, in US dollars like the prices of the models. */
    money: z.string({ error: AMOUNT }).refine(isMoney, 'write an amount between 0.000001 and 999999.99, such as "1.00"'),
    /** From 1 to 5. Left out: nobody is warned for a low score. After a release that makes the work worse somebody always is. */
    warnUnder: z.number().min(1).max(5).optional(),
  })
  .superRefine(({ atLeast, atMost, judges }, ctx) => {
    if (atLeast > atMost) ctx.addIssue({ code: 'custom', message: `is more than "atMost", which is ${atMost}`, path: ['atLeast'] })
    judges.forEach((one, index) => {
      if (judges.findIndex((other) => keyOfJudge(other as JudgeOfSetting) === keyOfJudge(one as JudgeOfSetting)) < index) ctx.addIssue({ code: 'custom', message: 'is there twice', path: ['judges', index] })
    })
  })
export type Quality = z.output<typeof qualitySchema>
export type JudgeOfSetting = Quality['judges'][number]
export type QualityOfArea = Readonly<Record<string, Quality>>

/** The name of an agent whose work is judged, in the settings. */
export const QUALITY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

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
