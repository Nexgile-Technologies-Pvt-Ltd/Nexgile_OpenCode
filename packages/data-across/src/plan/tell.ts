/** A plan in the words of a person: "First support: Ticket. Then erp: Invoice, only what belongs to Ticket." For the record of an answer and for the model. A page says it in its own language. */
import { listed } from './expand.ts'
import type { Plan, PlanPart } from './types.ts'

/** The plans of a question about numbers that are made of several sources: each of their sums has one. */
export function tellPlans(plans: readonly Plan[], nameOf?: (connection: string) => string): string[] {
  const each = plans.flatMap((plan) => { const all = tellPlan(plan, nameOf); return plan.last === null ? all : all.slice(0, -1) })
  return [...new Set(each), 'Each sum is worked out by itself, so that no row counts twice. At the end a program puts the sums together, and nothing of the rows is kept.']
}

/** One sentence for each part, in the order in which they are asked. `nameOf`: what people call a connection. */
export function tellPlan({ parts, steps, last }: Plan, nameOf: (connection: string) => string = (connection) => connection): string[] {
  const byId = new Map(parts.map((part) => [part.id, part]))
  const named = ({ connection, title }: PlanPart): string => `${nameOf(connection)}: ${title}`
  if (last === null) return parts.map((part) => `${named(part)}. This source answers alone.`)
  const sentences = steps.flatMap((step, at) => step.map((id, place) => {
    const part = byId.get(id)!
    const begin = place > 0 ? 'At the same time' : at === 0 ? 'First' : 'Then'
    const only = part.keys === null ? (part.isFirstLines ? ', only the first lines' : '') : `, only what belongs to ${byId.get(part.keys.part)!.title}`
    return `${begin} ${named(part)}${part.asks.isGrouped ? ', already added up' : ''}${only}.`
  }))
  return [...sentences, `At the end the rows of ${listed([...new Set(parts.map(({ connection }) => nameOf(connection)))])} are put together, and nothing of them is kept.`]
}
