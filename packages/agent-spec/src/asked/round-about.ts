/**
 * "How many customers ordered for the first time in 2026 and sent a claim in the same year?" looked for the claims by way of the orders that they name (#2556). Some name none, or a wrong one, so their
 * customers were missing, and the number was too small by one. The map knows who sent each claim without any order, so the answer says what such a way leaves out, and the model hears of the nearer one.
 */
import { columnsIn } from '../meanings/index.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion, CheckedTable } from './check.ts'
import { LEFT_OUT } from './slips.ts'

/** `on`: the link of the map between what is looked for and the table that it belongs to, without the one between them. */
export interface RoundAbout { looked: AskableTable; by: AskableTable; to: AskableTable; on: string }

const sideOf = (path: string): string => path.slice(0, path.lastIndexOf('.'))
const isBetween = (one: CheckedTable, other: CheckedTable): boolean => (one.on?.pairs ?? []).some(([, path]) => sideOf(path) === other.as) || (other.on?.pairs ?? []).some(([, path]) => sideOf(path) === one.as)

/** Null: nothing is looked for in this way, or the table between the two is looked at as well, and then it is needed. */
export function roundAbout({ tables, chosen = [] }: CheckedQuestion, askable: Askable): RoundAbout | null {
  for (const { tables: inside, where } of chosen) {
    const named = new Set([where, ...inside.map(({ on }) => on?.only ?? null)].flatMap((one) => (one === null ? [] : columnsIn(one).map(sideOf))))
    for (const by of inside) {
      const others = inside.filter((one) => one !== by && isBetween(one, by))
      const to = tables.find((one) => isBetween(by, one))
      const [looked] = others
      if (named.has(by.as) || to === undefined || looked === undefined || others.length > 1) continue
      // each claim names one order at most. The lines of an order have nothing but it
      const leads = (from: string, other: string) => askable.links.flatMap((link) => [
        ...(link.many === 'from' && link.from.table === from && link.to.table === other ? [[link.from, link.to] as const] : []), ...(link.many === 'to' && link.to.table === from && link.from.table === other ? [[link.to, link.from] as const] : []),
      ])
      const [own] = leads(looked.id, to.id)
      const [a, b, c] = [looked, by, to].map(({ id }) => askable.tables.find((one) => one.id === id))
      const way = leads(looked.id, by.id)
      if (own === undefined || a === undefined || b === undefined || c === undefined) continue
      // in one source, a column that is never empty always has its order
      if (!way.some(([{ fields }]) => a.connection !== b.connection || fields.some((name) => a.fields[name]?.nullable === true))) continue
      return { looked: a, by: b, to: c, on: own[0].fields.map((name, at) => `${a.name}.${name} = ${c.name}.${own[1].fields[at]}`).join(' AND ') }
    }
  }
  return null
}

export const BY_WAY_OF = 'because they are looked for by way of it.'
/** What the answer says of it. */
export function saysRoundAbout(question: CheckedQuestion, askable: Askable): string[] {
  const found = roundAbout(question, askable)
  return found === null ? [] : [`${LEFT_OUT}: rows of "${found.looked.title}" without an entry in "${found.by.title}", ${BY_WAY_OF}`]
}
