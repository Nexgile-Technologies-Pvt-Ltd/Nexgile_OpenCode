/** A plan in the words of a person: "First support: Ticket. Then erp: Invoice, only what belongs to Ticket." For the record of an answer and for the model. A page says it in its own language. */
import { listed } from './expand.ts'
import type { Plan, PlanPart } from './types.ts'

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
