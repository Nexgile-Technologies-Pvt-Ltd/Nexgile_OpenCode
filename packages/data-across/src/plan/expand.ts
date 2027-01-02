/**
 * A question names things and objects, and a source knows tables. Here each thing becomes the tables of its parts: the one that leads says which ones there are, and each other part that the
 * question needs is put beside it by the common key. What comes out names tables of sources alone.
 */
import { type AskablePart, type AskableTable, type CheckedQuestion, type CommonKey, everyTableOf, type History, historyOf, ledNote, openNote, saysWhichRow } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn, rightsOf } from '@nexgile/agent-spec/meanings'
import type { Missing } from '@nexgile/agent-spec/schema'
import { everyOf, fieldOf, fitsWithout, formulasOf, type Gone, pathsOfKey, renamed, renamedQuestion, tableOf } from './trees.ts'
import { NoPlan, type PlanTable } from './types.ts'

/** A table of a source in the question. */
export interface UsedTable {
  /** Its name in the trees: `t0`. */
  as: string
  table: PlanTable & { connection: string }
  /** A line stays when this table has no row for it. */
  isOptional: boolean
  on: {
    /** The table before it with which it is put together. */
    other: string
    /** The columns that are equal, with the names of their tables in front. */
    pairs: ReadonlyArray<readonly [own: string, other: string]>
    /** In place of them: the keys that are the same. */
    keys: { own: CommonKey; other: CommonKey } | null
    only: Expr[]
    /** On which side each row of the other one should have a partner (partners.ts). Null: on neither of them. */
    finds: 'own' | 'other' | null
    link?: string
    missing?: Missing
  } | null
  /** Conditions that its rows have to fit, whatever becomes of the line. */
  own: Expr[]
  /** It only says which rows count, and this is the place of its choice in the question. Null: its rows are in the lines. */
  choice: number | null
  /** The key of the thing of which it is a part. A thing is there once, whatever its source says, so of two rows with this key one counts. */
  once: OnceKey | null
  /** What people call the thing of which it is a part, and all of its parts. Not there: it is none. */
  called?: string
  parts?: readonly AskablePart[]
  /** A row counts only when each of these tables has one with the same key. */
  needs: Array<{ as: string; own: CommonKey; other: CommonKey }>
  /** It is there together with the table of `on`, or neither of them is. That one is in the question for this alone. */
  isWith?: true
}
/** `now`: its rows say what held from a day until another one, and the one of today counts. */
export type OnceKey = CommonKey & { now?: Pick<History, 'from' | 'until'> }
/** The map says which of its rows with one key counts. So none of its rows may be missing when that is looked at, and a condition is about the row that counts. */
export const isChosen = ({ once }: Pick<UsedTable, 'once'>): boolean => once !== null && (saysWhichRow(once) || once.now !== undefined)
/** Something happens to its rows before they are put together, so no other table can be put to it in its source. */
export const isAlone = ({ once, needs }: UsedTable): boolean => once !== null || needs.length > 0

export interface Expanded {
  tables: UsedTable[]
  /** Its `tables` are those of the question as it was asked. Everything else names the tables above. */
  question: CheckedQuestion
  notes: string[]
}

/** `isOnce`: whether it is known that no two rows of an object have the same key. */
export function expand(question: CheckedQuestion, askable: readonly AskableTable[], isOnce: (object: string) => boolean): Expanded {
  const byId = new Map(askable.map((table) => [table.id, table]))
  const every = everyTableOf(question)
  const choiceOf = new Map((question.chosen ?? []).flatMap(({ tables }, at) => tables.map(({ as }) => [as, at] as const)))
  const used = new Map(every.map(({ as, id }) => {
    const table = byId.get(id)
    if (!table) throw new Error(`The question names "${id}", and nobody gave this table to the planner.`)
    return [as, table] as const
  }))
  const notes = new Set<string>()
  /** The tables of the parts that are needed, by the name of the thing in the question and the name of the part. */
  const parts = new Map<string, string>()
  // one of them can have been left out again, so their number says nothing about their names
  let free = Math.max(...every.map(({ as }) => Number(as.slice(1)))) + 1
  /** The key by which one row of a part counts. Null: its source has no second one. */
  const onceOf = ({ table, key }: AskablePart): OnceKey | null =>
    key.moved === undefined && key.paired === undefined && (isOnce(table.id) || (Object.keys(key.rule).length === 0 && table.key.length > 0 && table.key.every((name) => key.fields.includes(name)))) ? null : ofToday(table, key)
  const nameOf = (as: string, part: string): string => {
    const key = `${as} ${part}`
    const known = parts.get(key)
    if (known !== undefined) return known
    const own = part === used.get(as)!.thing!.parts[0]!.name ? as : `t${free++}`
    parts.set(key, own)
    return own
  }
  const pathOf = (path: string): string => {
    const [as, field] = [tableOf(path), fieldOf(path)]
    const table = used.get(as)!
    if (!table.thing) return path
    const from = table.thing.from[field]
    if (!from) throw new Error(`No part of "${table.id}" has the field "${field}".`)
    const note = openNote(table, field)
    if (note !== null) notes.add(note)
    return `${nameOf(as, from.part)}.${from.field}`
  }

  // the parts of a thing are found in the order in which the question needs them, so the same question gives the same names
  const made = renamedQuestion(question, pathOf)
  /** Of each thing in the question: the table that leads, and the one by which a link finds it. */
  const things = new Map<string, { as: string; found: string }>()
  /** The keys of those that lead, and of the other parts. */
  const leads = new Map<string, CommonKey>()
  const keys = new Map<string, CommonKey>()
  const empty = { own: [], once: null, needs: [] }
  const tables = every.flatMap(({ as, isOptional, on, once }): UsedTable[] => {
    const table = used.get(as)!
    const plain = { ...empty, choice: choiceOf.get(as) ?? null }
    /** Where the partner is, as the link says it, and the borders of the link or of the part behind it. */
    const partnerAt = (finds: 'own' | 'other', missing = on!.missing): Pick<NonNullable<UsedTable['on']>, 'finds' | 'link' | 'missing'> => ({ finds: on!.finds === undefined ? null : finds, ...(on!.link !== undefined && { link: on!.link }), ...(missing && { missing }) })
    /** Where these columns stand. All of them have to be in one table. */
    const placeOf = (owner: string, paths: readonly string[]): { of: string; fields: string[] } => {
      const all = paths.map(pathOf)
      const of = tableOf(all[0]!)
      if (all.some((path) => tableOf(path) !== of)) throw new NoPlan('not_possible', `The key of a link of "${used.get(owner)!.title}" lies in two sources, so nobody can follow it. Correct this link in the map.`)
      return { of, fields: all.map(fieldOf) }
    }
    const keyIn = (owner: string, { fields, rule, ...more }: CommonKey): { of: string; key: CommonKey } => {
      const { of, fields: names } = placeOf(owner, fields.map((field) => `${owner}.${field}`))
      // by its common key a thing is found in the row that stands for it
      const part = used.get(owner)!.thing?.parts.find(({ name, key }) => parts.get(`${owner} ${name}`) === of && key.fields.length === names.length && key.fields.every((name, at) => name === names[at]))
      const which = part ? { ...(part.key.moved !== undefined && { moved: part.key.moved }), ...(part.key.firstBy !== undefined && { firstBy: part.key.firstBy }), ...(part.key.paired && { paired: part.key.paired }) } : more
      return { of, key: { ...which, fields: names, rule: rule.by_field ? { ...rule, by_field: Object.fromEntries(Object.entries(rule.by_field).map(([name, one]) => [names[fields.indexOf(name)] ?? name, one])) } : rule } }
    }
    const lead: UsedTable = { as, table: sourceTable(table.thing ? table.thing.parts[0]!.table : table), ...plain, needs: [], own: [], once: table.thing ? onceOf(table.thing.parts[0]!) : on?.keys && on.isOne ? onceOf({ name: as, table, key: on.keys.own }) : once ? onceOf({ name: as, table, key: once }) : null, isOptional, on: null, ...(table.thing && { called: table.title, parts: table.thing!.parts }) }
    if (table.thing) {
      const note = ledNote(table)
      if (note !== null) notes.add(note)
      things.set(as, { as, found: as })
      leads.set(as, table.thing.parts[0]!.key)
    }
    if (on === null) return [{ ...lead, isOptional: false }]
    const only = everyOf(on.only).map((one) => renamed(one, pathOf))
    const other = tableOf(on.pairs[0]![1])
    // a claim is a thing too, and names its client as a ticket does
    const naming = on.keys ? null : partWith(table, on.pairs.map(([one]) => fieldOf(one)))
    const record = naming && recordOf(used.get(other)!, on.pairs.map(([, one]) => fieldOf(one)), naming.connection)
    if (record) {
      // only now: to ask where a field stands brings its part into the question
      const own = placeOf(as, on.pairs.map(([one]) => one))
      const ownPart = own.of === as ? null : table.thing!.parts.find(({ name }) => parts.get(`${as} ${name}`) === own.of)!
      const name = `t${free++}`
      if (record.part.table.seen?.where) notes.add(`"${table.title}" stands here only for the rows of "${record.part.table.title}" that the person who asks may see. Say so.`)
      const first: UsedTable = { ...plain, needs: [], own: [], as: name, table: sourceTable(record.part.table), isOptional, on: { other, pairs: [], keys: { own: record.part.key, other: leads.get(other)! }, only: [], ...partnerAt('other', record.part.missing ?? on.missing) } }
      const pairs = own.fields.map((field, at) => [`${own.of}.${field}`, `${name}.${record.fields[at]!}`] as const)
      if (!ownPart) return [first, { ...lead, on: { other: name, pairs, keys: null, only, finds: null }, isWith: true }]
      // the field is in another part of the thing than the one that leads, so this part is found first
      things.set(as, { as, found: own.of })
      return [
        first,
        { ...plain, needs: [], own: [], as: own.of, table: sourceTable(ownPart.table), once: onceOf(ownPart), isOptional, on: { other: name, pairs, keys: null, only: [], finds: null }, called: table.title, parts: table.thing!.parts, isWith: true },
        { ...lead, on: { other: own.of, pairs: [], keys: { own: leads.get(as)!, other: ownPart.key }, only, ...partnerAt(on.finds ?? 'own', ownPart.missing) }, isWith: true },
      ]
    }
    const named = table.thing && !on.keys ? namedRow(table, on.pairs.map(([own]) => fieldOf(own))) : null
    if (named) {
      // an order names the row of a customer who has another number by now: first this row is found, and then the one that counts
      const [name, theirs] = [`t${free++}`, placeOf(other, on.pairs.map(([, one]) => one))]
      things.set(as, { as, found: name })
      keys.set(name, named.part.key)
      return [
        { ...plain, needs: [], own: [], as: name, table: sourceTable(named.part.table), isOptional, on: { other: theirs.of, pairs: named.fields.map((field, at) => [`${name}.${field}`, `${theirs.of}.${theirs.fields[at]!}`] as const), keys: null, only: [], ...partnerAt(on.finds ?? 'own') }, called: table.title, parts: table.thing!.parts },
        { ...lead, on: { other: name, pairs: [], keys: { own: leads.get(as)!, other: named.part.key }, only, ...partnerAt(on.finds ?? 'own', named.part.missing) } },
      ]
    }
    const link = ((): { of: string; on: NonNullable<UsedTable['on']>; fields: readonly string[] } => {
      if (on.keys) {
        const [mine, theirs] = [keyIn(as, on.keys.own), keyIn(other, on.keys.other)]
        return { of: mine.of, fields: mine.key.fields, on: { other: theirs.of, pairs: [], keys: { own: mine.key, other: theirs.key }, only: [], ...partnerAt(on.finds ?? 'own') } }
      }
      const [mine, theirs] = [placeOf(as, on.pairs.map(([own]) => own)), placeOf(other, on.pairs.map(([, one]) => one))]
      return { of: mine.of, fields: mine.fields, on: { other: theirs.of, pairs: mine.fields.map((field, at) => [`${mine.of}.${field}`, `${theirs.of}.${theirs.fields[at]!}`] as const), keys: null, only: [], ...partnerAt(on.finds ?? 'own') } }
    })()
    if (link.of === as) return [{ ...lead, on: { ...link.on, only } }]
    // a link by a field that another part of the thing has: this part is found first, and the one that leads by it
    const part = table.thing!.parts.find(({ name }) => parts.get(`${as} ${name}`) === link.of)!
    things.set(as, { as, found: link.of })
    // who is found by the key that its source gives each row finds one row, and never a second one of the same thing
    const isOneRow = part.table.key.length > 0 && part.table.key.every((name) => link.fields.includes(name))
    return [
      { ...plain, needs: [], own: [], as: link.of, table: sourceTable(part.table), once: isOneRow ? null : onceOf(part), isOptional, on: link.on, called: table.title, parts: table.thing!.parts },
      { ...lead, on: { other: link.of, pairs: [], keys: { own: leads.get(as)!, other: part.key }, only, ...partnerAt(on.finds ?? 'own', part.missing) } },
    ]
  })
  // behind the table that leads, each part that somebody needed
  const isThere = new Set(tables.map(({ as }) => as))
  const all = tables.flatMap((lead): UsedTable[] => {
    const thing = used.get(lead.as)?.thing
    if (!thing) return [lead]
    const others = thing.parts.slice(1).flatMap((part): UsedTable[] => {
      const as = parts.get(`${lead.as} ${part.name}`)
      if (as === undefined) return []
      keys.set(as, part.key)
      if (part.table.seen?.where) notes.add(`What "${part.name}" says about ${used.get(lead.as)!.title} stands here only for the rows that the person who asks may see there. For the others it is empty. Say so.`)
      return isThere.has(as) ? [] : [{ as, table: sourceTable(part.table), isOptional: true, on: { other: lead.as, pairs: [], keys: { own: part.key, other: thing.parts[0]!.key }, only: [], finds: 'own', ...(part.missing && { missing: part.missing }) }, called: used.get(lead.as)!.title, parts: thing.parts, own: [], once: onceOf(part), needs: [], choice: lead.choice }]
    })
    return [lead, ...others]
  })
  const sure = inner(chosenByDay(all, made), made, things)
  whole(sure, things, { leads, parts: keys }, (as) => used.get(as)!.title)
  return { tables: sure, question: made, notes: [...notes] }
}

/** The addresses of a partner, each from a day until another one: nobody has written down which of them counts, and it is the one of today. */
function ofToday(table: Pick<AskableTable, 'key' | 'fields'>, key: CommonKey): OnceKey {
  const history = saysWhichRow(key) || key.paired ? null : historyOf(table)
  const isOfKey = history !== null && history.of.length === key.fields.length && history.of.every((name) => key.fields.includes(name))
  return isOfKey && [history.from, history.until].every((name) => rightsOf(table.fields[name]).length > 0) ? { ...key, now: { from: history.from, until: history.until } } : key
}
/**
 * "The town in which they lived on 30 June" says itself which row counts: then its source chooses among the rows by these days. The day of each bill cannot do that here: by then one row of each
 * partner is left, and whoever has moved since would be gone without a word.
 */
function chosenByDay(tables: readonly UsedTable[], question: CheckedQuestion): UsedTable[] {
  const conditions = [question.where, ...(question.chosen ?? []).map(({ where }) => where), ...tables.flatMap(({ on, own }) => [...(on?.only ?? []), ...own])].flatMap(everyOf)
  return tables.map((one) => {
    const { as, once, table } = one
    if (!once?.now) return one
    const { from, until } = once.now
    const asked = conditions.map((expr) => columnsIn(expr)).filter((paths) => paths.some((path) => tableOf(path) === as && [from, until].includes(fieldOf(path))))
    if (asked.length === 0) return one
    if (asked.some((paths) => paths.some((path) => tableOf(path) !== as))) {
      throw new NoPlan('not_possible', `"${table.title}" has a row for each time, and one row of each counts here. This question chooses it by a day of another table, and whoever has changed since would be lost. Leave the condition with ${from} and ${until} out: then the row of today counts. Or choose one day for all of them, such as ${from} <= '${question.today}' AND (${until} IS NULL OR ${until} >= '${question.today}').`)
    }
    const { now: _, ...key } = once
    return { ...one, once: key }
  })
}

/** The table of a source in which these fields of it stand. Null: they stand in several. */
function partWith(table: AskableTable, fields: readonly string[]): AskableTable | null {
  if (!table.thing) return table
  const [part, ...others] = new Set(fields.map((field) => table.thing!.from[field]!.part))
  return others.length > 0 ? null : table.thing.parts.find(({ name }) => name === part)!.table
}
/**
 * A ticket names a record of Support, and Support may have two records of one customer. The tickets of both are those of this customer, so the record is looked for beside the ticket, and not
 * beside the customer, where one of the two stands for both. Null: the link names the customer in another way.
 */
function recordOf(table: AskableTable, fields: readonly string[], connection: string): NamedRow | null {
  const named = namedRow(table, fields)
  if (named) return named
  const { thing } = table
  if (!thing) return null
  const from = fields.map((field) => thing.from[field])
  const part = thing.parts.slice(1).find(({ name }) => name === from[0]?.part)
  if (!part || part.table.connection !== connection || from.some((one) => one?.part !== part.name)) return null
  const names = from.map((one) => one!.field)
  return part.table.key.length > 0 && part.table.key.every((name) => names.includes(name)) ? { part, fields: names } : null
}

interface NamedRow { part: AskablePart; fields: string[] }
/** The one row of a part that these fields of a thing name by its own key, where the map says that another row can count in its place. Null: they name none, or nothing counts in its place. */
function namedRow({ thing }: AskableTable, fields: readonly string[]): NamedRow | null {
  const from = fields.map((field) => thing?.from[field])
  const part = thing?.parts.find(({ name }) => name === from[0]?.part)
  if (!part || !saysWhichRow(part.key) || from.some((one) => one?.part !== part.name)) return null
  const names = from.map((one) => one!.field)
  return part.table.key.length > 0 && part.table.key.every((name) => names.includes(name)) ? { part, fields: names } : null
}

export function sourceTable({ id, title, place, key, fields, zone, seen, connection }: AskableTable): UsedTable['table'] {
  if (seen === undefined) throw new NoPlan('no_rights', `Nobody knows which rows of "${title}" the one who asks may see, so the question has no answer. Ask whoever looks after the map to check this source.`)
  // the check lets no question through to a table of which this person sees nothing
  if (seen === null) throw new NoPlan('no_rights', `The person who asks may see no row of "${title}".`)
  return { id, title, place, key, fields, zone, seen, connection }
}

const goneIn = (tables: readonly UsedTable[], as: string): Gone => ({
  isGone: (path) => tableOf(path) === as,
  isFlag: (path) => path !== '' && tables.find((one) => one.as === tableOf(path))!.table.fields[fieldOf(path)]?.type === 'boolean',
})

/**
 * A condition that no line without a row of a table can fit makes LEFT JOIN a JOIN: the line would go anyway. So its rows can be chosen in the source, and its keys make the other parts smaller.
 */
function inner(tables: readonly UsedTable[], { where, chosen = [] }: CheckedQuestion, things: ReadonlyMap<string, { as: string; found: string }>): UsedTable[] {
  const isNeeded = new Set<string>()
  const conditions = [where, ...chosen.map((one) => one.where)].flatMap(everyOf)
  const choiceOf = new Map(tables.map(({ as, choice }) => [as, choice]))
  /** A row that has to have no partner needs nobody. */
  const needsOther = ({ choice, on }: UsedTable): boolean => choice === null || choiceOf.get(on!.other) === choice || !chosen[choice]!.isNot
  for (const { as } of tables) {
    const gone = goneIn(tables, as)
    if (conditions.some((part) => columnsIn(part).some(gone.isGone) && !fitsWithout(part, gone))) isNeeded.add(as)
  }
  // the one that leads and the one by which it is found are there together
  for (const { as, found } of things.values()) if (isNeeded.has(found)) isNeeded.add(as)
  const together = tables.filter(({ isWith }) => isWith)
  // who is there needs the one by which it was found
  for (const one of [...tables].reverse()) if (one.on && (isNeeded.has(one.as) || !one.isOptional) && needsOther(one)) isNeeded.add(one.on.other)
  for (const { as, found } of things.values()) if (isNeeded.has(found)) isNeeded.add(as)
  for (const { as, on } of together) if (isNeeded.has(on!.other)) isNeeded.add(as)
  return tables.map((one) => (one.on !== null && one.isOptional && isNeeded.has(one.as) ? { ...one, isOptional: false } : one))
}

/**
 * A thing that a line can be without (LEFT JOIN) is there whole or not at all: with the one that leads, and with what stands behind ON about any of its parts. So a row of one part counts only
 * when the other one is there too, and the line never shows half of a customer.
 */
function whole(tables: readonly UsedTable[], things: ReadonlyMap<string, { as: string; found: string }>, { leads, parts: keys }: Readonly<Record<'leads' | 'parts', ReadonlyMap<string, CommonKey>>>, titleOf: (as: string) => string): void {
  const byName = new Map(tables.map((one) => [one.as, one]))
  for (const { as, found } of things.values()) {
    const [lead, first] = [byName.get(as)!, byName.get(found)!]
    if (lead.on === null || !lead.isOptional) continue
    const parts = new Set([as, found, ...tables.filter((one) => one.on?.other === as && keys.has(one.as)).map((one) => one.as)])
    const left: Expr[] = []
    for (const expr of lead.on.only) {
      const named = [...new Set(columnsIn(expr).map(tableOf))]
      const own = named.filter((name) => parts.has(name))
      const [only, ...others] = own
      if (named.length === 1 && only === as) left.push(expr)
      else if (only === undefined || (others.length === 0 && only === found)) (first === lead ? left : first.on!.only).push(expr)
      else if (named.length === 1 && !isChosen(byName.get(only)!) && !fitsWithout(expr, goneIn(tables, only))) {
        byName.get(only)!.own.push(expr)
        lead.needs.push({ as: only, own: leads.get(as)!, other: keys.get(only)! })
      } else throw new NoPlan('not_possible', `A condition behind ON compares what two sources say about "${titleOf(as)}", or takes the ones of which a source knows nothing. Put this condition behind WHERE, or begin the question with this table.`)
    }
    lead.on.only = left
    if (first !== lead) first.needs.push({ as, own: keys.get(found)!, other: leads.get(as)! })
  }
}

export const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`)
export const pathsIn = (question: CheckedQuestion): string[] => [...new Set([...question.keys.flatMap(pathsOfKey), ...formulasOf(question).flatMap(columnsIn), ...(question.where ? columnsIn(question.where) : [])])]
