/** A plan in the words of a person: "First support: Ticket. Then erp: Invoice, only what belongs to Ticket." For the record of an answer and for the model. A page says it in its own language. */
import { listed } from './expand.ts'
import type { Plan, PlanPart } from './types.ts'

/** The plans of a question about numbers that are made of several sources: each of their sums has one. */
export function tellPlans(plans: ReadonlyArray<{ plan: Plan; isAsked?: (part: string) => boolean }>, nameOf?: (connection: string) => string): string[] {
  const each = plans.flatMap(({ plan, isAsked }) => { const all = tellPlan(plan, nameOf, isAsked); return plan.last === null ? all : all.slice(0, -1) })
  return [...new Set(each), 'Each sum is worked out by itself, so that no row counts twice. At the end a program puts the sums together, and nothing of the rows is kept.']
}

/** One sentence for each part, in the order in which they are asked. `nameOf`: what people call a connection. `isAsked`: of a part that is asked only when it is needed, whether it was. */
export function tellPlan({ parts: all, steps, last, pairs = [] }: Plan, nameOf: (connection: string) => string = (connection) => connection, isAsked: (part: string) => boolean = () => false): string[] {
  const parts = all.filter(({ id, isIfNeeded }) => !isIfNeeded || isAsked(id))
  const byId = new Map(parts.map((part) => [part.id, part]))
  const named = ({ connection, title }: PlanPart): string => `${nameOf(connection)}: ${title}`
  if (last === null) return parts.map((part) => `${named(part)}. This source answers alone.`)
  const sentences = steps.flatMap((step, at) => step.map((id, place) => {
    const part = byId.get(id)!
    const begin = place > 0 ? 'At the same time' : at === 0 ? 'First' : 'Then'
    const match = part.isForPairs && pairs.find(({ partner }) => partner.part === id)
    if (part.isForKeys) return `${begin} ${named(part)}, for the keys of those that fit.`
    if (match) return `${begin} ${named(part)}, for ${match.partner.isMovedOnly ? 'who has another number by now' : 'the numbers that the others know'}.`
    const only = part.keys === null ? (part.isFirstLines ? ', only the first lines' : '') : `, ${byId.get(part.keys.part)!.isForKeys ? 'every row of these and no other one' : `only what belongs to ${byId.get(part.keys.part)!.title}`}`
    return `${begin} ${named(part)}${part.asks.isGrouped ? ', already added up' : ''}${only}.`
  }))
  const byMatch = pairs.map(({ title }) => `The match "${title}" says which records are the same where a number is missing or wrong.`)
  const extra = parts.filter(({ isExtra }) => isExtra).map((part) => (part.isIfNeeded ? `Many had none, so then ${named(part)} too, keys and counts alone: what is missing has no partner in either of the two.` : `Beside it ${named(part)}, keys and counts alone, to see which rows have no partner.`))
  return [...byMatch, ...sentences, ...extra, `At the end the rows of ${listed([...new Set(parts.filter((part) => !part.isForPairs).map(({ connection }) => nameOf(connection)))])} are put together, and nothing of them is kept.`]
}
