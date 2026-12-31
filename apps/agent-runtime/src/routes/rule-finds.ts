/** What the rules of an area found in texts (GRD-4, docs/agents/checks-by-a-model.md): one line for each rule, with how bad it is, how often, and the last run. No word of a text. */
import { FIND_KINDS } from '@nexgile/agent-runtime/content-checks'
import { dayAfter, dayOf, startOfDay } from '@nexgile/agent-runtime/ledger'
import { getArea, listFoundByRules } from '@nexgile/agent-runtime/store'
import { FOLLOWS, isQuestionId, nameOfQuestion, QUESTION_SETS, questionOf, SEVERITIES } from '@nexgile/agent-spec/content-rules'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { severities } from './troubles.ts'

const MOST = 500
const DAYS = 400

const Found = z.object({
  /** `value`: a kind of value, such as `iban`. `own`: words or a pattern of the area. `mark`: a sign of a hidden order. `topic`, `harm`: a subject, or what can hurt people. `rule`: a sentence that a model judged. `server`: a check of the company. */
  what: z.enum(FIND_KINDS),
  /** `iban`, `promises-return`, or the name that somebody has given to a rule. With `what` in front of it, `runs.rows` finds its runs: `rule=value/iban`. */
  rule: z.string(),
  /** Of a ready question: what people call it, by language, and the laws and standards that it is for. Null: `rule` is the name. */
  question: z.object({ names: z.object({ en: z.string(), de: z.string() }), sets: z.array(z.string()) }).nullable(),
  severity: z.enum(SEVERITIES),
  /** The strictest of what followed. */
  follows: z.enum(FOLLOWS),
  /** How often. Of what was not let in, each text counts once. */
  times: z.int(),
  runs: z.int(),
  /** Texts that were not let in, so there is no run. */
  notLetIn: z.int(),
  firstAt: Time,
  lastAt: Time,
  /** The last run in which it was found. Null: it only kept something out. */
  lastRun: Id.nullable(),
})

export const ruleFindRoutes = [
  route({
    id: 'rule_finds.list',
    method: 'GET',
    path: '/api/v1/areas/:area/rule-finds',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: `What the rules for texts found in the last days, one line for each rule, ${MOST} at most. \`severity\`: only what is as bad as one of these. \`order\`: the worst first, the last first, or what was found most often first.`,
    query: z.object({
      /** With today, in the time zone of the area. */
      days: z.coerce.number().int().min(1).max(DAYS).default(30),
      severity: severities.optional(),
      package: Id.optional(),
      /** One of the package. */
      agent: Id.optional(),
      order: z.enum(['worst', 'newest', 'most']).default('worst'),
    }),
    answer: z.object({ from: Time, timeZone: z.string(), finds: z.array(Found), more: z.boolean() }),
    async handle({ runtime, area, query: { days, severity, package: name, agent, order } }) {
      const now = runtime.clock.now()
      return runtime.store.inArea(area, async (tx) => {
        const { timeZone } = (await getArea(tx))!
        const [year, month, date] = dayAfter(dayOf(now, timeZone), 1 - days).split('-').map(Number) as [number, number, number]
        const from = startOfDay(year, month, date, timeZone)
        const found = await listFoundByRules(tx, { from, to: now, severities: severity, package: name, agent, by: order, limit: MOST + 1 })
        return {
          from, timeZone, more: found.length > MOST,
          finds: found.slice(0, MOST).map((one) => ({ ...one, question: one.what === 'rule' && isQuestionId(one.rule) ? { names: { en: questionOf(one.rule).name, de: nameOfQuestion(one.rule, 'de') }, sets: QUESTION_SETS.filter((set) => questionOf(one.rule as never).sets[set] !== undefined) } : null })),
        }
      }, 'rule_finds.list')
    },
  }),
]
