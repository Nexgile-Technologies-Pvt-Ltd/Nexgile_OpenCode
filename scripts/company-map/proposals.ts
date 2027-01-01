/**
 * PRV-2 (#2477): what the programs propose for the map of Lumina Lamps before a person looks, held against the right map (`infra/dev/company/right-map`): the tables and links of each
 * system (`lookInside`, DRF-1), the things that several systems know with the rules of their keys and the links between systems (`proposeThings`, ONE-1 and ONE-2), and the records without
 * a common number (`decide`, ONE-3). A program counts, and no model judges.
 *
 * `right`: nothing has to be changed. `wrong`: it is not true, or it belongs in no map (`left-out.yaml`). `missing`: nobody proposed it.
 */
import { proposeThings, keyBy, keyQuestions, type Proposals, type SideRule, type Source } from '@nexgile/agent-ontology/across'
import { type DraftSource, type Inside, lookInside, without } from '@nexgile/agent-ontology/drafting'
import { placeOf, type DatabaseReader, type SqlConnection, type TableName } from '@nexgile/agent-ontology/from-sql'
import { commonKeyMaker, type KeyReading } from '@nexgile/agent-spec/key-rules'
import { cleanRecord, decide, FIELDS, type Field, type MatchRow } from '../../packages/data-across/src/match/index.ts'
import { openDatabase } from '../../packages/agent-runtime/src/connectors/sql/index.ts'
import { SYSTEMS, type SystemName } from '../../infra/dev/company/install.ts'
import { entriesOf, readLeftOut, readMatches, rightPairs } from '../../infra/dev/company/right-map.ts'
import type { Company } from '../../infra/dev/company/truth.ts'

const TODAY = '2026-12-31'
export const PROPOSED = ['tables', 'links', 'things', 'keys', 'links_across', 'pairs'] as const
export type Proposed = (typeof PROPOSED)[number]
export interface ProposalCount { proposed: number; right: number; /** Of the right map, so many are there. */ found: number; of: number; wrong: string[]; missing: string[] }
export interface ProposalCounts { counts: Record<Proposed, ProposalCount>; /** Of all entries that a person gets to see, without the pairs of records. */ right: number; proposed: number; seconds: number }

/** All keys of a place, as its system writes them. */
export type KeysOf = (place: Place) => Promise<Array<Array<string | null>>>
/** One side of a link, or a part of a thing: `crm.accounts(account_no)` of the CRM. */
export interface Place { system: SystemName; table: string; columns: string[] }
export interface DraftedLink { from: Place; to: Place }
/** `rule`: as the programs find it, or `reading`: as an entry of the map has it. */
export interface DraftedThing { parts: Array<Place & ({ rule: SideRule } | { reading: KeyReading })> }
export interface Drafted {
  tables: Array<Omit<Place, 'columns'>>
  links: DraftedLink[]
  things: DraftedThing[]
  across: DraftedLink[]
  /** For each match: the pairs that are sure by themselves. */
  pairs: Record<string, Array<{ from: string; to: string }>>
}

type Entry = Record<string, any>
const say = ({ system, table, columns }: Place): string => `${system}: ${table}(${columns.join(', ')})`
const sayTable = ({ system, table }: Omit<Place, 'columns'>): string => `${system}: ${table}`
const count = (right: number, proposed: number, found: number, of: number, wrong: string[], missing: string[]): ProposalCount => ({ proposed, right, found, of, wrong: wrong.sort(), missing: missing.sort() })

/** The right map, as places. */
function theRightOne(objects = entriesOf('objects'), things = entriesOf('things'), links = entriesOf('links')) {
  const systemOf = (object: Entry): SystemName => object.questions.connection
  // the map leaves out the folder of a system that has only one
  const tableOf = (object: Entry): string => object.table.split('.').at(-1)
  const columnOf = (object: Entry, field: string): string => object.fields[field]?.column ?? field
  const placeIn = (id: string, fields: string | string[]): Place => { const object = objects.get(id)!; return { system: systemOf(object), table: tableOf(object), columns: [fields].flat().map((field) => columnOf(object, field)) } }
  const parts = new Map([...things].map(([id, thing]) => [id, Object.values(thing.in as Record<string, Entry>).map(({ object, key, ...reading }) => ({ place: placeIn(object, key), fields: [key].flat() as string[], reading: reading as KeyReading }))]))
  const sameThing = (place: Place): Place[] => [...parts.values()].find((some) => some.some((one) => say(one.place) === say(place)))?.map((one) => one.place) ?? [place]
  return {
    tables: [...objects.values()].map((object) => ({ system: systemOf(object), table: tableOf(object) })),
    parts,
    links: [...links].map(([id, { from, to }]) => ({ id, from: placeIn(from.object, from.fields), to: to.thing ? parts.get(to.thing)!.map((one) => one.place) : sameThing(placeIn(to.object, to.fields)) })),
  }
}
/** A table as the right map writes it: `"LOGISTICS"."SHIPMENTS"` of the warehouse is `SHIPMENTS`. */
const short = (table: string): string => table.replaceAll('"', '').split('.').at(-1)!

/** `keysOf`: all keys of a place, for the question whether two rules put the same records together. */
export async function countProposals(drafted: Drafted, company: Company, keysOf: KeysOf): Promise<Omit<ProposalCounts, 'seconds'>> {
  const right = theRightOne()
  const counts = {} as Record<Proposed, ProposalCount>

  const wanted = new Set(right.tables.map(sayTable))
  const made = drafted.tables.map(sayTable)
  counts.tables = count(made.filter((one) => wanted.has(one)).length, made.length, [...wanted].filter((one) => made.includes(one)).length, wanted.size, made.filter((one) => !wanted.has(one)), [...wanted].filter((one) => !made.includes(one)))

  // a link to any part of a thing leads to the thing, and it may be written from either side
  const isLink = (link: DraftedLink, { from, to }: (typeof right.links)[number]): boolean => {
    const ends = new Set(to.map(say))
    return (say(link.from) === say(from) && ends.has(say(link.to))) || (say(link.to) === say(from) && ends.has(say(link.from)))
  }
  // two parts of one thing that know each other by their key say the same as the thing does
  const isSameThing = ({ from, to }: DraftedLink): boolean => [...right.parts.values()].some((some) => [from, to].every((end) => some.some(({ place }) => say(place) === say(end))))
  const linksOf = (some: readonly DraftedLink[], goal: typeof right.links): ProposalCount => {
    const good = some.filter((link) => right.links.some((one) => isLink(link, one)) || isSameThing(link))
    const there = goal.filter((one) => some.some((link) => isLink(link, one)))
    return count(good.length, some.length, there.length, goal.length, some.filter((link) => !good.includes(link)).map(({ from, to }) => `${say(from)} → ${say(to)}`), goal.filter((one) => !there.includes(one)).map(({ id }) => id))
  }
  const isInside = ({ from, to }: (typeof right.links)[number]): boolean => to.some(({ system }) => system === from.system)
  counts.links = linksOf(drafted.links, right.links.filter(isInside))
  counts.links_across = linksOf(drafted.across, right.links.filter((link) => !isInside(link)))

  // a thing is right when its tables are those of one thing of the right map, and no other
  const several = [...right.parts].filter(([, parts]) => parts.length > 1)
  const thingOf = (thing: DraftedThing) => [...right.parts].find(([, parts]) => thing.parts.every((part) => parts.some(({ place }) => sayTable(place) === sayTable(part))))
  const goodThings = drafted.things.filter((thing) => { const one = thingOf(thing); return one !== undefined && one[1].length === thing.parts.length })
  counts.things = count(goodThings.length, drafted.things.length, several.filter(([id]) => goodThings.some((thing) => thingOf(thing)![0] === id)).length, several.length,
    drafted.things.filter((thing) => !goodThings.includes(thing)).map(({ parts }) => parts.map(sayTable).join(' = ')), several.filter(([id]) => !goodThings.some((thing) => thingOf(thing)![0] === id)).map(([id]) => id))

  // the rule of a key is right when it puts the same records together as the right one, whatever its steps are called
  const keys = { proposed: 0, right: 0, wrong: [] as string[], missing: [] as string[], of: several.reduce((sum, [, parts]) => sum + parts.length - 1, 0) }
  const meet = (left: Array<string | null>, other: Array<string | null>): string => {
    const at = new Map<string, number[]>()
    left.forEach((key, row) => { if (key !== null) at.set(key, [...(at.get(key) ?? []), row]) })
    return JSON.stringify(other.map((key) => (key === null ? [] : at.get(key) ?? [])))
  }
  for (const [id, parts] of several) {
    const thing = goodThings.find((one) => thingOf(one)![0] === id)
    const [first] = thing?.parts ?? []
    for (const part of thing?.parts.slice(1) ?? []) {
      keys.proposed += 1
      const [lead, other] = [first!, part].map((one) => parts.find(({ place }) => sayTable(place) === sayTable(one))!) as [(typeof parts)[number], (typeof parts)[number]]
      // with the columns of the right map: another column is another key
      const isSameColumn = say(first!) === say(lead.place) && say(part) === say(other.place)
      const [leadKeys, otherKeys] = [await keysOf(lead.place), await keysOf(other.place)]
      const common = (one: DraftedThing['parts'][number]) => ('rule' in one ? (key: Array<string | null>) => keyBy(one.rule, key) : commonKeyMaker(one.columns, one.reading))
      const byRight = (one: typeof lead) => commonKeyMaker(one.fields, one.reading)
      if (isSameColumn && meet(leadKeys.map(common(first!)), otherKeys.map(common(part))) === meet(leadKeys.map(byRight(lead)), otherKeys.map(byRight(other)))) keys.right += 1
      else keys.wrong.push(`${say(first!)} and ${say(part)}`)
    }
    if (!thing) keys.missing.push(id)
  }
  counts.keys = count(keys.right, keys.proposed, keys.right, keys.of, keys.wrong, keys.missing)

  const truth = rightPairs(company)
  const sides = { sure: 0, right: 0, of: 0, wrong: [] as string[] }
  for (const [id, pairs] of Object.entries(drafted.pairs)) {
    const partner = new Map(truth[id as keyof typeof truth].map((one) => [one.from, one.to]))
    sides.of += [...partner.values()].filter((to) => to !== null).length
    sides.sure += pairs.length
    for (const { from, to } of pairs) if (partner.get(from) === to) sides.right += 1; else sides.wrong.push(`${id}: ${from} is not ${to}`)
  }
  counts.pairs = count(sides.right, sides.sure, sides.right, sides.of, sides.wrong, [])

  const entries = (['tables', 'links', 'things', 'keys', 'links_across'] as const).map((part) => counts[part])
  return { counts, right: entries.reduce((sum, one) => sum + one.right, 0), proposed: entries.reduce((sum, one) => sum + one.proposed, 0) }
}

/** Lets the programs of the product look at the five systems, as they look at the systems of a customer: with an account that only reads. */
export async function propose(databases: Readonly<Record<SystemName, string>>, company: Company): Promise<ProposalCounts> {
  const began = performance.now()
  const opened = Object.fromEntries(SYSTEMS.map((system) => [system, openDatabase({ url: databases[system], name: system, timeoutMs: 30_000 })!])) as unknown as Record<SystemName, { reader: DatabaseReader; connection: SqlConnection; close(): Promise<void> }>
  try {
    const own = await Promise.all(SYSTEMS.map(async (system): Promise<DraftSource> => {
      const { reader, connection } = opened[system]
      return { name: system, connection: system, tables: (await reader.describe(await reader.list())).tables, reader, ask: keyQuestions(connection, 'postgresql') }
    }))
    const inside = new Map<string, Inside>(await Promise.all(own.map(async (source) => [source.name, await lookInside(source, { today: TODAY })] as const)))
    // of two tables that hold the same things the one that fits better, as when nobody answers the question
    const sources = own.map((source) => { const { doubles, drafts } = inside.get(source.name)!; return without(source, { drafts }, new Set(doubles.map(({ other }) => placeOf(other)))) })
    const found: Proposals = await proposeThings(sources, { today: TODAY })
    const drafts = Object.fromEntries(sources.map(({ name, tables, links }) => [name, { tables, links: links! }])) as unknown as Record<SystemName, { tables: DraftSource['tables']; links: NonNullable<DraftSource['links']> }>
    const at = (system: string, table: TableName, columns: readonly string[]): Place => ({ system: system as SystemName, table: short(placeOf(table)), columns: [...columns] })
    const ask = async (system: SystemName, text: string): Promise<Array<Record<string, unknown>>> => [...(await opened[system].connection.query(text, []))] as Array<Record<string, unknown>>
    const objects = entriesOf('objects')
    const keysOf = async ({ system, table, columns }: Place): Promise<Array<Array<string | null>>> => {
      const named = drafts[system].tables.find((one) => one.name === table)!
      const list = columns.map((column) => `"${column}"::text`).join(', ')
      return (await ask(system, `select ${list.replaceAll(/("[^"]+")::text/g, '$1::text as $1')} from "${named.schema}"."${named.name}" order by 1`)).map((row) => columns.map((column) => row[column] as string | null))
    }
    const rows = async (id: string, compare: Array<{ as: Field; [side: string]: unknown }>, side: 'from' | 'to'): Promise<{ keys: string[]; rows: MatchRow[] }> => {
      const object = objects.get(id)!
      const system = object.questions.connection as SystemName
      const named = drafts[system].tables.find((one) => one.name === object.table.split('.').at(-1))!
      const column = (field: string): string => `"${object.fields[field].column ?? field}"::text`
      const key = [object.key].flat()[0] as string
      const all = (await ask(system, `select ${[`${column(key)} as k`, ...compare.map((one) => `concat_ws(' ', ${(one[side] as string[]).map(column).join(', ')}) as "${one.as}"`)].join(', ')} from "${named.schema}"."${named.name}" order by 1`)) as Array<Record<string, string>>
      return { keys: all.map(({ k }) => k!), rows: all.map((row, place) => [String(place), ...FIELDS.map((field) => row[field] || null)] as MatchRow) }
    }
    const pairs: Drafted['pairs'] = {}
    for (const { id, from, to, compare } of readMatches()) {
      const [left, right] = [await rows(from.object, compare, 'from'), await rows(to.object, compare, 'to')]
      pairs[id] = decide(left.rows.map(cleanRecord), right.rows.map(cleanRecord)).pairs.filter(({ result }) => result === 'same').map((pair) => ({ from: left.keys[pair.left]!, to: right.keys[pair.right]! }))
    }
    const counted = await countProposals({
      tables: SYSTEMS.flatMap((system) => drafts[system].tables.map((table) => ({ system, table: table.name }))),
      links: SYSTEMS.flatMap((system) => drafts[system].links.map(({ from, to }) => ({ from: at(system, from, from.columns), to: at(system, to, to.columns) }))),
      things: found.things.map(({ parts }) => ({ parts: parts.map(({ source, table, key, rule }) => ({ ...at(source, table, key), rule })) })),
      across: found.links.map(({ from, to }) => ({ from: at(from.source, from.table, from.columns), to: at(to.source, to.table, to.columns) })),
      pairs,
    }, company, keysOf)
    return { ...counted, seconds: Math.round((performance.now() - began) / 100) / 10 }
  } finally { await Promise.all(Object.values(opened).map((one) => one.close())) }
}
/** Tables that are wrong whatever a program says for them, for the test that the right map and its list say the same. */
export const leftOutTables = (): string[] => readLeftOut().map(({ table }) => short(table))
