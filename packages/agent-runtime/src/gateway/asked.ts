/**
 * A read whose question a model writes (DAT-5, docs/agents/questions.md). Here the query over the names of the map is read and held against it, with the
 * rows that the roles of the person open, and a tree comes out from which the connector writes the query of the database. Nothing of what the model wrote
 * goes further but values and titles.
 */
import { type AcrossSources, askableOf, checkQuestion, everyTableOf, exampleOf, type Askable, type CheckedQuestion, type InUse, type MapEntries, type QueryProblem, type QuestionCheck, wordsBehind } from '@nexgile/agent-spec/asked'
import { isObjectNumber, objectsAsked, overMapOf, whyNotInUse, type AgentPackage, type Read } from '@nexgile/agent-spec/schema'
import type { AskedOperation } from '../connectors/sql/operation.ts'
import type { JsonObject, MapEntryUsed } from '../contracts/index.ts'
import { type AskableGiven, namesInMap } from '../own-tables/index.ts'
import type { Entry } from './release.ts'

/** What the package says about such a read. */
export interface Asks {
  map: MapEntries
  /** The business objects that a question can be about. */
  ids: readonly string[]
  /** A question may go to several sources: to these, and it can be about these things. Not there: to the one connection of the read. */
  across?: AcrossSources
  limit: number
  person?: 'row_rules'
  behind?: string
  /** The tables of the files that the person has added can be asked too. `taken`: what their names cannot be, because it means something else here. */
  given: { taken: readonly string[] } | null
  /** What else stands in the call. It goes along, as with every other read: a test with recorded answers names the read there. */
  others: JsonObject
  /** Those of the map that a question can use. Unlike the ones that other reads rest on, one that is not in use is only left out. */
  entries: readonly Entry[]
}

export function asksOf(read: Pick<Read, 'call' | 'connection'>, pkg: Pick<AgentPackage, 'objects' | 'links' | 'numbers' | 'examples'> & Partial<Pick<AgentPackage, 'things' | 'matches' | 'words'>>, entryOf: (kind: 'object' | 'link' | 'number' | 'thing' | 'match' | 'word', id: string) => Entry): Asks | null {
  const { call } = read
  if (!('question' in call)) return null
  const { question: ids, limit, person, behind, given_tables: isGiven = false, things = [], across: _, ...others } = call
  const across = overMapOf(read) ?? null
  // the parts of a thing are objects, also when no question can be about them by themselves
  const all = pkg.things ?? {}
  const reached = across ? objectsAsked(read, { objects: pkg.objects, things: all }).map(({ id }) => id) : ids
  const only = <T>(all: Readonly<Record<string, T>>, fits: (one: T) => boolean): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([, one]) => fits(one)))
  const map: MapEntries = {
    objects: Object.fromEntries(reached.flatMap((id) => (Object.hasOwn(pkg.objects, id) ? [[id, pkg.objects[id]!] as const] : []))),
    // one that names a thing counts only where a question can be about this thing
    links: only(pkg.links, ({ from, to }) => [from, to].every(({ object, thing }) => (object === undefined ? thing !== undefined && things.includes(thing) : reached.includes(object)))),
    // one over a thing is worked out where the plan of the question is made. Which of its tables this read may ask is looked at with each question
    numbers: only(pkg.numbers, (number) => (isObjectNumber(number) ? reached.includes(number.object) : across !== null)),
    // no question rests on one: they only say whether it follows one of them
    examples: pkg.examples,
    // only these change what a query counts
    words: only(pkg.words ?? {}, ({ business_year: year, working_days: days }) => year !== undefined || days !== undefined),
    ...(across && { things: Object.fromEntries(things.flatMap((id) => (Object.hasOwn(all, id) ? [[id, all[id]!] as const] : []))), matches: only(pkg.matches ?? {}, ({ from, to }) => [from, to].every(({ object }) => reached.includes(object))) }),
  }
  const entries = [...Object.keys(map.objects).map((id) => entryOf('object', id)), ...Object.keys(map.links).map((id) => entryOf('link', id)), ...Object.keys(map.numbers).map((id) => entryOf('number', id)), ...Object.keys(map.things ?? {}).map((id) => entryOf('thing', id)), ...Object.keys(map.matches ?? {}).map((id) => entryOf('match', id)), ...Object.keys(map.words ?? {}).map((id) => entryOf('word', id))]
  const given = isGiven ? { taken: namesInMap(pkg) } : null
  return { map, ids, ...(across && { across }), limit, ...(person && { person }), ...(behind && { behind }), given, others: others as JsonObject, entries }
}

/** The entries of the map on which a question over several sources rests, each with its version, for the record. `objects`, `matches`: those that were asked, or would be. */
export function entriesOf({ map }: Pick<Asks, 'map'>, { used, ...question }: Pick<CheckedQuestion, 'used' | 'tables' | 'chosen'>, objects: readonly string[], matches: readonly string[]): MapEntryUsed[] {
  const tables = everyTableOf(question).map(({ id }) => id)
  return ([['thing', map.things ?? {}, tables], ['object', map.objects, [...tables, ...objects]], ['link', map.links, used.links], ['number', map.numbers, used.numbers], ['match', map.matches ?? {}, matches], ['word', map.words ?? {}, wordsBehind(used)]] as const)
    .flatMap(([kind, all, ids]) => [...new Set(ids)].flatMap((id) => {
      if (!Object.hasOwn(all, id)) return []
      const { title, company_map: from = null } = (all as Record<string, { title: string; company_map?: string }>)[id]!
      return [{ entry: `${kind}/${id}`, title, from }]
    }))
}

export interface Asker {
  id: string
  email: string | null
  roles: readonly string[]
}
const KIND = { objects: 'object', links: 'link', numbers: 'number', things: 'thing', matches: 'match', words: 'word' } as const

/** What this person may ask about on this day. `isOff`: the entries that nobody may use today, such as `number/turnover`. */
export function askableFor({ map, ids, across }: Pick<Asks, 'map' | 'ids' | 'across'>, isOff: ReadonlySet<string>, roles: readonly string[], day: string): Askable {
  const isInUse: InUse = (part, id) => (part === 'examples' ? whyNotInUse(map.examples[id]!, day) === null : !isOff.has(`${KIND[part]}/${id}`))
  return askableOf(map, ids, isInUse, roles, across)
}

export interface AskedQuery {
  /** The query with the true values, and as the model wrote it, with signs in the place of what it may not see. */
  true: string
  shown: string
}

/** `example`: the one whose query this is, with other values. */
export type Made = { ok: true; operation: AskedOperation; question: CheckedQuestion; example: string | null } | { ok: false; message: string }

/** `today`: the day by a clock, or by that of the area. `places`: where those of the tables lie that came as files into the case. */
export function askedOperation(asks: Asks, askable: Askable, query: AskedQuery, asker: Asker, today: (zone: string | null) => string, places: AskableGiven['places'] = new Map()): Made {
  // a source gives no more lines than the read lets through, also when a program makes one number of them
  const options = { today, limit: asks.limit, overLines: asks.limit }
  const found = checkQuestion(query.true, askable, options)
  if (!found.ok) return { ok: false, message: wrongIn(query, found.problems, () => checkQuestion(query.shown, askable, options)) }
  const { question, toAsk } = found
  const operation: AskedOperation = {
    ...asks.others,
    asks: toAsk,
    tables: [...new Set(everyTableOf(question).map(({ id }) => id))].map((id) => {
      const { place, key, fields, zone, seen } = askable.tables.find((one) => one.id === id)!
      // the check lets no question through to a table of which this person sees nothing
      if (!seen) throw new Error(`Nobody has said which rows of "${id}" this person sees.`)
      const given = places.get(id)
      return { id, place, key, fields, zone, seen: { where: seen.where }, ...(given && { given }) }
    }),
    asker: { id: asker.id, email: asker.email },
    limit: asks.limit,
    ...(asks.person && { person: asks.person }),
    ...(asks.behind && { behind: asks.behind }),
  }
  return { ok: true, operation, question, example: exampleOf(askable, question, options) }
}

/** For the model that wrote it. The words quote the query, so they are those about the text that the model knows: no hidden value stands in them. */
function wrongIn({ true: real, shown }: AskedQuery, problems: readonly QueryProblem[], checkShown: () => QuestionCheck): string {
  if (shown === real) return problemWords(problems)
  const said = checkShown()
  return said.ok ? 'A hidden value in the query does not fit where it stands.' : problemWords(said.problems)
}
/** The code of a query that the check of the map refuses, or the database. The model may write another one. */
export const BAD_QUERY = 'bad_query'
export const problemWords = (problems: readonly QueryProblem[]): string => `The query cannot be asked. ${problems.map(({ message }) => message).join(' ')}`

/** What stands in the record in the place of a value that the model has not seen either. */
export const HIDDEN = '(hidden)'

/**
 * The values beside the query as the record may have them. What the model wrote stands there as it wrote it, what is hidden from it does not, and the person
 * who asks has the name that the rules of the map have for them.
 */
export function recordedValues(values: readonly string[], { tables, asker }: Pick<AskedOperation, 'tables' | 'asker'>, { true: real, shown }: AskedQuery): string[] {
  const known = new Map([[fold(asker.id), 'person.id'], ...(asker.email ? [[fold(asker.email), 'person.email'] as const] : [])])
  // only a text that the model saw, or that stands in the map, says nothing new
  const open = shown === real ? null : fold([shown, shown.replaceAll("''", "'"), ...textsIn(tables)].join('\n'))
  return values.map((value) => known.get(fold(value)) ?? (open === null || open.includes(fold(value)) ? value : HIDDEN))
}
const fold = (text: string): string => text.normalize('NFKC').toLowerCase()
const textsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [])
