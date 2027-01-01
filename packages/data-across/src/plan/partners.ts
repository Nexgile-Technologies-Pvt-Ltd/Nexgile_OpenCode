/**
 * Whose rows find no partner in another source (#2461, docs/agents/questions-across.md). "Claims by region" over Support and the ERP leaves out a claim whose customer the ERP does not know, and
 * the number looks as right as with it. So these rows are counted beside the answer, in the same closed process and out of the same rows: of those that are in the question whatever the partner
 * says, how many are there, and how many of them have none.
 *
 * Mostly the parts have all that it takes. They do not where the partners were chosen ("customers of the north": nobody knows then whether another one is there), or where the rows were asked for
 * the keys of their partners only. Then a source is asked once more, for keys and counts alone, and the answer does not hang on it.
 *
 * Nothing is counted where somebody may see only some of the partners: that one is missing would tell them of a row that is not for them.
 */
import { type CheckedChoice, type CheckedColumn, type CheckedQuestion, type CheckedTable, everyTableOf } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import { bordersOf } from '@nexgile/agent-spec/schema'
import { isAlone, sourceTable, type UsedTable } from './expand.ts'
import type { Group } from './groups.ts'
import { type Divided, onceOf, pairsIn, Part } from './parts.ts'
import { sizeOf } from './size.ts'
import { call, everyOf, type OverRows, ref, tableOf, together } from './trees.ts'
import type { Partners, PartnerSide } from './types.ts'

/** A part that is asked for this alone. `from`: the part that gives it its keys, and what is the same in both. */
export interface Extra {
  part: Part
  once: Divided['once'][number] | null
  from: { id: string; pairs: ReadonlyArray<readonly [own: string, other: string]> } | null
}
export interface Found { partners: Partners[]; also: CheckedQuestion[]; extra: Extra[] }
export interface ToFind {
  extraParts: number
  /** How many parts there are already. */
  parts: number
  /** The names of the tables that stand in the question as it was asked. */
  named: ReadonlySet<string>
  groups: readonly Group[]
  divided: Divided
  /** Who is asked for the keys of whom. */
  keys: ReadonlyMap<string, string>
  rowsOf: (object: string) => number | null
  /** Whether a source can say by itself which of its rows have a partner there. */
  canChoose: (connection: string) => boolean
  /** Whether whoever asks sees only some rows of an object. */
  seesSome: (object: string) => boolean
}

/** A table with more rows is not read a second time for this. */
const MOST_ROWS = 500_000
const NO_TIME: ReadonlySet<string> = new Set()
type Pairs = ReadonlyArray<readonly [partner: string, many: string]>
const turned = (pairs: Pairs): Pairs => pairs.map(([own, other]) => [other, own] as const)

export function partnersOf({ named, groups, divided: { last, parts }, keys, rowsOf, canChoose, seesSome, extraParts, parts: known }: ToFind): Found {
  const found: Found = { partners: [], also: [], extra: [] }
  const [groupAt, partAt] = [new Map(groups.map((one) => [one.id, one])), new Map(parts.map((one) => [one.group.id, one]))]
  const inLast = new Map(everyTableOf(last).map((table) => [table.as, table]))
  const counts = (table: string, where: readonly Expr[], chosen: readonly CheckedChoice[], formulas: readonly Expr[]): number => found.also.push({
    tables: [{ as: table, id: table, isOptional: false, on: null }], where: together(where), ...(chosen.length > 0 && { chosen: [...chosen] }), keys: [], isGrouped: true, columns: formulas.map(counted), having: null, order: [], limit: 1,
    today: last.today, used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
  }) - 1

  for (const own of groups) {
    const on = own.tables[0]!.on
    if (own.other === null || on === null || on.finds === null) continue
    const parent = groupAt.get(own.other)!
    // who asks for the rows without a partner is told of nothing else
    if (own.connection === parent.connection || (on.finds === 'own' && own.isNot)) continue
    const other = parent.tables.find(({ as }) => as === on.other)!
    const behind = on.finds === 'own' ? under(own, groups) : null
    // a question about what is empty there asks for it itself
    const isAsked = behind !== null && everyOf(last.where).some((expr) => columnsIn(expr).some((path) => behind.has(tableOf(path))))
    const by = behind && choosesBy(own, behind, groups)
    if (own.isOptional && on.finds === 'own' && isAsked) continue
    /** The thing as the source of the parent knows it, where the question chooses by what lies behind this part. Then those that were chosen look for it, and not the other way round. */
    const thing = by === 'with' || (by === 'without' && own.isOptional) ? thingIn(parent, other, own.tables[0]!) : null
    if (by === 'without' && !thing) continue
    const isOwn = on.finds === 'own' && thing === null
    const [of, partner, looking, sought] = isOwn ? [parent, own, other, own.tables[0]!] : [own, parent, own.tables[0]!, thing?.table ?? other]
    // a row that is there only together with its partner is gone without it
    const kind = isOwn && own.isOptional && !own.isWith ? 'empty' : 'lost'
    const side = (group: Group, table: UsedTable): PartnerSide => {
      const asked = table.called === undefined && !thing ? (group.tables.find(({ as }) => named.has(as)) ?? table) : table
      return { connection: group.connection, object: asked.table.id, title: asked.called ?? asked.table.title }
    }
    const said = { kind, of: side(of, thing ? looking : finest(of)), partner: side(partner, sought), ...(on.link !== undefined && { link: on.link }), missing: bordersOf(on.missing) } as const
    const not = (notCounted: NonNullable<Partners['notCounted']>): void => { found.partners.push({ ...said, counts: null, notCounted, extra: [] }) }

    // a match finds the partners of somebody who sees them, and no others
    const byMatch = on.keys ? [on.keys.own, on.keys.other].flatMap(({ paired }) => (paired ? [paired.partner.object] : [])) : []
    if ((thing ? [sought] : partner.tables).some(({ table }) => table.seen.where !== null) || byMatch.some(seesSome)) { not('rights'); continue }
    if (looking.needs.length + of.tables[0]!.needs.length + sought.needs.length > 0) { not('not_possible'); continue }
    const isAll = keys.get(of.id) !== partner.id
    // who was chosen is only known where nobody asked for some of them alone, or where their own source can say it
    const many = thing && !isAll ? chosenThere(of, groups, last, canChoose) : of
    if (many === null) { if (by === 'with') not('not_possible'); continue }
    const link = inLast.get(own.id)!
    const isEvery = partner.where.length + partner.chosen.length === 0 && link.on!.only === null && partner.tables[0] === sought && partner.tables.slice(1).every(({ isOptional }) => isOptional) && [undefined, many.id].includes(keys.get(partner.id))
    if (!isAll && (sizeOf(many, rowsOf).rows ?? 0) > MOST_ROWS) { not('too_large'); continue }
    if (found.extra.length + Number(!isAll) + Number(!isEvery) > extraParts) { not('too_large'); continue }

    const which = isAll ? whoCounts(many, partner, groups, last, by === 'without') : { where: [], chosen: [] }
    if (which === null) { not('not_possible'); continue }

    const extra: string[] = []
    const add = (group: Group, mode: Part['mode'], from: (part: Part) => Extra['from']): Part => {
      const part = new Part({ ...group, id: `p${known + found.extra.length}`, other: null, isOptional: false, choice: null, isNot: false, only: [] }, mode, NO_TIME)
      extra.push(part.group.id)
      found.extra.push({ part, from: from(part), once: onceOf(part) })
      return part
    }
    const [lead, ...others] = many.tables as [UsedTable, ...UsedTable[]]
    const rows = isAll ? partAt.get(many.id)! : add({ ...many, tables: [{ ...lead, on: null, isOptional: false }, ...others] }, isAlone(lead) ? 'rows' : 'sums', () => null)
    let pairs: Pairs = isOwn ? link.on!.pairs : turned(link.on!.pairs)
    if (!isAll || !isEvery) {
      const same = (there: Part): Pairs => (isOwn ? pairsIn(there, own.tables[0]!.as, rows, on) : turned(pairsIn(rows, own.tables[0]!.as, there, thing?.on ?? on)))
      if (isEvery) pairs = same(partAt.get(partner.id)!)
      else add({ ...partner, tables: [{ ...sought, on: null, isOptional: false, own: [], once: null }], where: [], chosen: [] }, 'different', (there) => { pairs = same(there); return { id: rows.group.id, pairs } })
    }
    const weight = rows.mode === 'rows' ? call('count', []) : call('sum', [ref(rows.over(call('count', []) as OverRows, 'rows', true))])
    const there = tableOf(pairs[0]![0])
    const without: CheckedChoice = { isNot: true, tables: [{ as: there, id: there, isOptional: false, on: { pairs: [...pairs], only: null } }], where: null }
    found.partners.push({
      ...said, extra, by: there,
      counts: { all: counts(rows.group.id, which.where, which.chosen, [weight]), without: counts(rows.group.id, which.where, [...which.chosen, without], [weight, call('count_different', [ref(pairs[0]![1])])]) },
    })
  }
  return found
}

/**
 * "Turnover of customers with an open claim": nobody misses the orders of a customer whom Support does not know, for whoever has no record there has no claim. What is missing is the customer with an
 * open claim whom the ERP does not know. `with`: some of these groups choose by who is there. `without`: they are there for a choice by who is not there.
 */
function choosesBy(own: Group, behind: ReadonlySet<string>, groups: readonly Group[]): 'with' | 'without' | null {
  if (own.choice !== null) return null
  const inside = groups.filter(({ id }) => behind.has(id))
  const roots = [...inside.filter(({ choice, other }) => choice !== null && inside.some((one) => one.id === other && one.choice === null)), ...inside.flatMap(({ chosen }) => chosen)]
  return roots.some(({ isNot }) => !isNot) ? 'with' : roots.length > 0 ? 'without' : null
}
/** The same rows, and their own source looks at which of them are chosen: "clients with an open claim" when Support has both. Null: it cannot. */
function chosenThere(own: Group, groups: readonly Group[], { chosen = [] }: CheckedQuestion, canChoose: (connection: string) => boolean): Group | null {
  const behind = under(own, groups)
  const others = groups.filter(({ id }) => id !== own.id && behind.has(id))
  const isThere = others.every((one) => one.choice !== null && one.other === own.id && one.connection === own.connection && one.tables[0]!.on!.keys === null && !one.tables.some(isAlone) && chosen.some(({ tables, where }) => where === null && tables.length === 1 && tables[0]!.as === one.id))
  return isThere && canChoose(own.connection) ? { ...own, chosen: [...own.chosen, ...others.map((one) => ({ ...one, isNot: false }))] } : null
}
/** The table in which the source of this group has each of them once: the one by which it is put together, or the part of the thing there. Null: it only has rows about them. */
function thingIn({ id, connection }: Group, other: UsedTable, own: UsedTable): { table: UsedTable; on: NonNullable<UsedTable['on']> } | null {
  const on = own.on!
  if (on.keys === null) return null
  const { fields } = on.keys.other
  const isIts = (key: readonly string[]): boolean => key.length === fields.length && key.every((name) => fields.includes(name))
  // a claim is a thing too, and it is found by its order here: that says nothing of who else has this order
  if ([other.table.key, other.once?.fields, other.parts?.find(({ table }) => table.id === other.table.id)?.key.fields].some((key) => key !== undefined && isIts(key))) return { table: other, on }
  const part = own.parts?.find(({ table }) => table.connection === connection && table.seen)
  if (!part) return null
  const as = `${id}_thing`
  return { table: { as, table: sourceTable(part.table), isOptional: false, on: null, own: [], choice: null, once: null, needs: [], ...(own.called !== undefined && { called: own.called }) }, on: { ...on, other: as, keys: { own: on.keys.own, other: part.key } } }
}

/** The table whose rows are the rows of a group: of a ticket and its client the ticket. */
const finest = ({ tables: [first, ...others] }: Group): UsedTable => others.findLast(({ on, isWith }) => on?.finds === 'other' || isWith) ?? first!
/** This group and all that were found by it. */
function under(group: Group, groups: readonly Group[]): Set<string> {
  const all = new Set([group.id])
  for (const one of groups) if (one.other !== null && all.has(one.other)) all.add(one.id)
  return all
}

/**
 * Which rows of a part are in the question whatever one partner says: those that fit what is asked of them, and that have all their other partners. "Claims of 2026 about lamps, by region" over
 * three sources: a claim about something else is missing nowhere. Null: it takes more than these parts to say which rows they are.
 */
function whoCounts(root: Group, partner: Group, groups: readonly Group[], last: CheckedQuestion, isTurned = false): { where: Expr[]; chosen: CheckedChoice[] } | null {
  // nobody knows whether a customer "without an open claim" is the one of a claim that has no customer
  const choices = (last.chosen ?? []).map((one) => (isTurned ? { ...one, isNot: false } : one))
  // "customers with an open complaint": the complaints stand in a choice, and what counts for them stands there too
  const lines = groups.filter(({ choice }) => choice === root.choice)
  const inside = root.choice === null ? null : choices.find(({ tables }) => tables.some(({ as }) => as === root.id))!
  const [byId, linkOf] = [new Map(lines.map((one) => [one.id, one])), new Map(everyTableOf(last).map((one) => [one.as, one]))]
  const tableAt = ({ id }: Group, on: CheckedTable['on']): CheckedTable => ({ as: id, id, isOptional: false, on })
  /** From one part to all that a line has to have beside it. */
  const from = (group: Group, came: Group | null): Array<{ group: Group; table: CheckedTable }> => [
    ...lines.filter((one) => one.other === group.id && one !== came && one !== partner && !one.isOptional).map((one) => ({ group: one, table: tableAt(one, linkOf.get(one.id)!.on) })),
    ...[group.other === null ? undefined : byId.get(group.other)].filter((one) => one !== undefined && one !== came && one !== partner).map((one) => {
      const { pairs, only } = linkOf.get(group.id)!.on!
      return { group: one!, table: tableAt(one!, { pairs: pairs.map(([own, other]) => [other, own] as const), only }) }
    }),
  ]
  const ways = from(root, null).map(({ group, table }) => {
    const all = [{ group, table, came: root }]
    for (const one of all) all.push(...from(one.group, one.came).map((next) => ({ ...next, came: one.group })))
    return { tables: all.map((one) => one.table), ids: new Set(all.map(({ group: { id } }) => id)), where: [] as Expr[] }
  })
  // "with an open claim" stands with the part that has the claims
  for (const choice of inside ? [] : choices) {
    const own = new Set(choice.tables.map(({ as }) => as))
    const others = [...new Set(tablesOfChoice(choice))].filter((id) => !own.has(id))
    const way = choice.isNot || others.length === 0 || own.has(partner.id) ? undefined : ways.find(({ ids }) => others.every((id) => ids.has(id)))
    if (!way) continue
    way.tables.push(...choice.tables)
    if (choice.where) way.where.push(choice.where)
  }
  // "left join accounts on … and customer.changed > …" where another source says when a customer changed: only the whole line has both
  if (ways.some(({ tables }) => { const own = new Set([root.id, ...tables.map(({ as }) => as)]); return tablesOfChoice({ tables, where: null }).some((id) => !own.has(id)) })) return null
  const where: Expr[] = []
  for (const expr of everyOf(inside ? inside.where : last.where)) {
    const others = [...new Set(columnsIn(expr).map(tableOf))].filter((id) => id !== root.id)
    if (others.length === 0) where.push(expr)
    else ways.find(({ ids }) => others.every((id) => ids.has(id)))?.where.push(expr)
  }
  const chosen = (inside ? [] : choices).filter((choice) => {
    const own = new Set(choice.tables.map(({ as }) => as))
    return tablesOfChoice(choice).every((id) => id === root.id || own.has(id))
  })
  // what the looked for partner itself has to fit nobody knows of one that is not there
  return { where, chosen: [...chosen.filter((choice) => !choice.tables.some(({ as }) => as === partner.id)), ...ways.map(({ tables, where: own }): CheckedChoice => ({ isNot: false, tables, where: together(own) }))] }
}
/** The names of all tables that a choice speaks of. */
const tablesOfChoice = ({ tables, where }: Pick<CheckedChoice, 'tables' | 'where'>): string[] => [...tables.flatMap(({ on }) => [...(on?.pairs.flat() ?? []), ...(on?.only ? columnsIn(on.only) : [])]), ...(where ? columnsIn(where) : [])].map(tableOf)
const counted = (formula: Expr): CheckedColumn => ({ title: 'count', isOwnTitle: false, how: 'count', kind: 'whole', unit: null, digits: 0, isPersonal: false, number: null, from: { formula } })
