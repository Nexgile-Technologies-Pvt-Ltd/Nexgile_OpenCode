/**
 * What must be so, before anybody asks which model is best (BLD-2): a program goes through the list, one condition after the other, and says how many are left. No model and no
 * sentence of the instructions can change it.
 */
import type { ModelNeeds } from './needs.ts'

/** A model of an area, by its role there. Null: nobody has said it, neither the settings, nor a list, nor a test. */
export interface OfferedModel {
  /** The role by which an agent asks for it. */
  role: string
  /** The exact name, as the area says it. */
  model: string
  /** False: it makes vectors or pictures, or sorts what a search found. */
  writes: boolean
  /** US dollars for a million tokens. */
  price: { input: number; output: number } | null
  /** The most tokens that it reads at once, and that it writes in one answer. */
  reads: number | null
  answers: number | null
  tools: boolean | null
  pictures: boolean | null
  /** What an administrator says of its connection, such as `eu`. Null: nobody lets Studio know it, so nobody can promise one. */
  labels: readonly string[] | null
  /** The day on which its maker turns it off, as "2027-03-31". */
  ends: string | null
  /** Models with the same number work through the same connection. Null: nobody said. */
  line: number | null
  /** The time until the first word in the middle of the calls that the Runtime has seen. */
  firstWordMs: number | null
}

/** In the order of the page. The words of the page hang on them. */
export const CONDITIONS = ['writes', 'allowed', 'labels', 'tools', 'pictures', 'reads', 'answers', 'still_there'] as const
export type Condition = (typeof CONDITIONS)[number]

export interface RulesOfModels {
  /** The exact names that hold for this project. Null: every model may be used. */
  allowed: readonly string[] | null
  /** The day, as "2026-12-31". */
  today: string
  /** What one of another currency is in US dollars, as the Runtime counts it. Without the currency of a budget nobody knows whether a model is too dear for it. */
  rates?: Readonly<Record<string, number>>
}

/** One that ends within so many days is no choice for something new. */
export const DAYS_BEFORE_END = 60

const plusDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** Whether the condition says anything about this agent. A row that says "0 tools" helps nobody. */
const asks: Record<Condition, (needs: ModelNeeds, rules: RulesOfModels) => boolean> = {
  writes: () => true,
  allowed: (_, { allowed }) => allowed !== null,
  labels: ({ labels }) => labels.length > 0,
  tools: ({ callsTools }) => callsTools,
  pictures: ({ pictures }) => pictures === 'must',
  reads: () => true,
  answers: () => true,
  still_there: () => true,
}

/** What nobody has said is no reason against it: `unsaid` names it, and the page says so. Only a place, a rule and the kind have to be known. */
const holds: Record<Condition, (model: OfferedModel, needs: ModelNeeds, rules: RulesOfModels) => boolean | null> = {
  writes: ({ writes }) => writes,
  allowed: ({ model }, _, { allowed }) => allowed === null || allowed.includes(model),
  labels: ({ labels }, needs) => needs.labels.every((label) => labels?.includes(label)),
  tools: ({ tools }) => tools,
  pictures: ({ pictures }) => pictures,
  reads: ({ reads }, { readsTokens }) => (reads === null ? null : reads >= readsTokens),
  answers: ({ answers }, needs) => (answers === null ? null : answers >= needs.answers.tokens),
  still_there: ({ ends }, _, { today }) => ends === null || ends > today,
}

export interface Funnel {
  /** Each condition that says something about this agent, and how many models are left after it. */
  steps: Array<{ condition: Condition; left: number }>
  left: OfferedModel[]
  /** The first condition that each of the others breaks. */
  out: Array<{ role: string; condition: Condition }>
  /** What nobody has said of one that is left, by its role. */
  unsaid: Array<{ role: string; conditions: Condition[] }>
}

export function whatIsLeft(models: readonly OfferedModel[], needs: ModelNeeds, rules: RulesOfModels): Funnel {
  let left = [...models]
  const out: Funnel['out'] = []
  const asked = CONDITIONS.filter((condition) => asks[condition](needs, rules))
  const steps = asked.map((condition) => {
    const [stays, goes] = [left.filter((model) => holds[condition](model, needs, rules) !== false), left.filter((model) => holds[condition](model, needs, rules) === false)]
    out.push(...goes.map(({ role }) => ({ role, condition })))
    left = stays
    return { condition, left: left.length }
  })
  return {
    steps, left, out,
    unsaid: left.flatMap((model) => {
      const conditions = asked.filter((condition) => holds[condition](model, needs, rules) === null)
      return conditions.length === 0 ? [] : [{ role: model.role, conditions }]
    }),
  }
}

/** Whether a model may do the work of the agent, whatever anybody says of it. */
export const mayDoIt = (model: OfferedModel, needs: ModelNeeds, rules: RulesOfModels): boolean => CONDITIONS.every((condition) => !asks[condition](needs, rules) || holds[condition](model, needs, rules) !== false)

/** The Runtime ends a step before the call that could pass its budget. With this model that is so in a usual piece of work already. Nobody has counted that one, so this is no condition. */
export function isOverBudget({ price }: Pick<OfferedModel, 'price'>, { budget: { amount, currency, reads, writes } }: Pick<ModelNeeds, 'budget'>, { rates }: Pick<RulesOfModels, 'rates'>): boolean {
  const rate = currency === 'USD' ? 1 : rates !== undefined && Object.hasOwn(rates, currency) ? rates[currency]! : null
  return price !== null && rate !== null && (price.input * reads + price.output * writes) / 1_000_000 > Number(amount) * rate
}

/** It works today, and its maker turns it off soon. */
export const endsSoon = ({ ends }: Pick<OfferedModel, 'ends'>, today: string): boolean => ends !== null && ends <= plusDays(today, DAYS_BEFORE_END)
