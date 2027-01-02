/**
 * What an answer has to say because whoever asks may see only some rows of one table and all rows of another one (#2461, docs/agents/questions-across.md). Their rights are kept: no row that is not
 * for them is in the answer. But what is worked out of both then looks as right as every other number, and it is not about the same:
 *
 * - **Two numbers beside each other.** The shipping costs of all regions, divided by the turnover of the north, is the share of nobody.
 * - **A number that looks at a second table for each of its rows.** "Returns that were paid back on time" has every return, and the money of the north alone: nearly all look as if nobody had paid.
 * - **Something that is not there.** "Returns without an order", or a return with an empty day of its order: there can be one that they may not see.
 *
 * It says what the person knows already: that they see only some rows of a table. Whether another row is there is said nowhere.
 */
import { type Askable, type CheckedQuestion, type CheckedTable, objectsOfNumber } from '@nexgile/agent-spec/asked'
import type { NumberPart } from '@nexgile/agent-spec/meanings'
import { tableOf } from './trees.ts'
import type { Partners, Plan, PlanPart, PlanTable } from './types.ts'

/** Whether whoever asks sees only some rows of this table. */
export type SeesSome = (part: PlanPart, table: PlanTable) => boolean

type Counted = ReadonlyArray<Pick<Partners, 'of' | 'partner'> & { notCounted?: string | undefined }>
type Titles = { number(id: string): string; object(id: string): string }
/** All of it, the worst first. `map`: how the numbers of several sources are called. */
export function sayRights(question: CheckedQuestion, map: Pick<NonNullable<Askable['overThings']>['map'], 'numbers' | 'objects'> | undefined, plans: ReadonlyArray<{ plan: Pick<Plan, 'parts' | 'last'>; seesSome: SeesSome }>, counted: Counted = []): string[] {
  const some = new Set(plans.flatMap(({ plan, seesSome }) => plan.parts.flatMap((part) => part.tables.flatMap((table) => (seesSome(part, table) ? [table.id] : [])))))
  if (some.size === 0) return []
  const titles: Titles = { number: (id) => map?.numbers[id]?.title ?? id, object: (id) => map?.objects[id]?.title ?? id }
  const apart = notTheSame(question, titles, (object) => some.has(object))
  return [...new Set([...(apart === null ? [] : [apart]), ...halfSeen(question, titles, (object) => some.has(object)), ...plans.flatMap(({ plan, seesSome }) => looksEmpty(plan, seesSome, counted))])]
}

/** In the order of the plan, each sentence once. `counted`: what was found out about rows without a partner. Where it says already that nobody counts them because of a right, nothing is added. */
export function looksEmpty({ parts, last }: Pick<Plan, 'parts' | 'last'>, seesSome: SeesSome, counted: Counted = []): string[] {
  const all = new Set<string>()
  const say = (of: string, partner: string): void => { all.add(`Where a row of "${of}" has no "${partner}" here, there can be one that the person who asks may not see: they see only some rows of "${partner}".`) }
  for (const part of parts) {
    if (part.isExtra || part.isForPairs || part.isForKeys) continue
    const table = ({ id }: Pick<CheckedTable, 'id'>): PlanTable => part.tables.find((one) => one.id === id)!
    for (const { of, partner } of lookedFor(part.asks)) if (seesSome(part, table(partner)) && !seesSome(part, table(of))) say(table(of).title, table(partner).title)
  }
  const partAt = new Map(parts.map((part) => [part.id, part]))
  for (const { of, partner } of last ? lookedFor(last) : []) {
    const [own, other] = [partAt.get(of.id)!, partAt.get(partner.id)!]
    const unseen = other.tables.filter((table) => seesSome(other, table))
    const isSaid = counted.some(({ notCounted, ...one }) => notCounted === 'rights' && one.partner.connection === other.connection && one.of.connection === own.connection && other.tables.some(({ id }) => id === one.partner.object))
    if (unseen.length > 0 && !isSaid) say(own.title, unseen[0]!.title)
  }
  return [...all]
}

/** Each table without whose row a line stays, or for which it is there, and the one whose row looks for it. */
function lookedFor({ tables, chosen = [] }: Pick<CheckedQuestion, 'tables' | 'chosen'>): Array<{ of: CheckedTable; partner: CheckedTable }> {
  const at = new Map(tables.map((table) => [table.as, table]))
  const ofOn = ({ on }: CheckedTable, among: ReadonlyMap<string, CheckedTable>): CheckedTable | undefined => on?.pairs.flat().map((path) => among.get(tableOf(path))).find((one) => one !== undefined)
  return [
    ...tables.flatMap((partner) => {
      const of = partner.isOptional ? ofOn(partner, new Map([...at].filter(([as]) => as !== partner.as))) : undefined
      return of ? [{ of, partner }] : []
    }),
    // of "without an order whose customer is …" somebody can miss the order or its customer
    ...chosen.filter(({ isNot }) => isNot).flatMap((choice) => {
      const of = ofOn(choice.tables[0]!, at)
      return of ? choice.tables.map((partner) => ({ of, partner })) : []
    }),
  ]
}

/** Of numbers that one answer has beside each other or works out of each other: those of all rows, and those of the rows alone that the person sees. Null: all of them are of one kind. */
export function notTheSame({ across }: CheckedQuestion, titleOf: Titles, seesSome: (object: string) => boolean): string | null {
  const sums = (across?.asked ?? []).flatMap(({ number, wanted }) => number.parts.map((part) => ({
    part, isSome: [...objectsOfNumber({ parts: [part] }), ...(wanted.chosen ?? []).flatMap(({ at, choice }) => [at.object, ...choice.tables.map(({ id }) => id)])].some(seesSome),
  })))
  const [some, every] = [sums.filter(({ isSome }) => isSome), sums.filter(({ isSome }) => !isSome)]
  if (some.length === 0 || every.length === 0) return null
  const titles = (of: typeof sums, by: (part: NumberPart) => string): string[] => [...new Set(of.map(({ part }) => by(part)))]
  const byNumber = (part: NumberPart): string => titleOf.number(part.number)
  // one number that adds up rows of two tables
  const isApart = !titles(some, byNumber).some((title) => titles(every, byNumber).includes(title))
  const named = (of: typeof sums): string => titles(of, isApart ? byNumber : ({ object }) => titleOf.object(object)).map((title) => `"${title}"`).join(' and ')
  return `${named(every)} ${titles(every, byNumber).length > 1 ? 'count' : 'counts'} all rows, and ${named(some)} only those that the person who asks may see. So they are not about the same, and what is worked out of both can be wrong. Say this right beside the number.`
}

/** Of numbers that count every row of their own table and look for each of them into another one, of which the person sees only some rows. */
export function halfSeen({ across }: CheckedQuestion, titleOf: Titles, seesSome: (object: string) => boolean): string[] {
  return [...new Set((across?.asked ?? []).flatMap(({ number }) => number.parts).flatMap((part) => {
    const others = seesSome(part.object) ? [] : objectsOfNumber({ parts: [part] }).filter(seesSome)
    if (others.length === 0) return []
    const named = others.map((id) => `"${titleOf.object(id)}"`).join(' and ')
    return [`"${titleOf.number(part.number)}" counts all rows of "${titleOf.object(part.object)}", and the person who asks may see only some rows of ${named}. What they may not see counts here as if it were not there, so this number can be wrong. Say this right beside the number.`]
  }))]
}
