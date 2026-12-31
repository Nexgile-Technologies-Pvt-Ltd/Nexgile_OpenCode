/**
 * Amazon Neptune, for facts that a company keeps as a graph. Read on 28 December 2026:
 * - Neptune Analytics, which compares vectors: https://docs.aws.amazon.com/neptune-analytics/latest/userguide/vectors.topK.byEmbedding.html
 * - its address for questions: https://docs.aws.amazon.com/neptune-analytics/latest/apiref/API_ExecuteQuery.html
 * - Neptune Database, which has none: https://docs.aws.amazon.com/neptune/latest/data-api/API_ExecuteOpenCypherQuery.html
 *
 * An index is a label here, and a part is a node with that label. Both only find words that stand in the text, without an order, and the Runtime writes
 * into neither: what is in a graph is more than parts of documents.
 */
import type { Json } from '../../contracts/index.ts'
import { type BothWays, bothWays, type Filter, type Value, type Writer, written } from './filter.ts'
import { cosineFrom, type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexPlace, type IndexStore, inRange, kindOf, listOf, loose, numberOf, numbers, StoreProblem, textOf, theList, wanted } from './store.ts'

/** The vector of a node has no name there. */
const NO_NAME = '(vector)'

/** A name between these signs is only a name, whatever is in it. */
const named = (name: string): string => {
  if (/\p{Cc}/u.test(name) || name === '') throw new StoreProblem('no_field', 'A name in a graph has at least one sign, and none that nobody can see.')
  return `\`${name.replaceAll('`', '``')}\``
}

const SIGNS = { less: '<', at_most: '<=', more: '>', at_least: '>=' } as const
/** For a question with values beside it. */
function whereFor(filter: Filter | null, title: string, parameters: Record<string, unknown>): string {
  if (!filter) return 'true'
  const beside = (value: unknown): string => {
    const name = `p${Object.keys(parameters).length}`
    parameters[name] = value
    return `$${name}`
  }
  const writer: Writer<string> = {
    all: (parts) => `(${parts.join(' AND ')})`,
    any: (parts) => `(${parts.join(' OR ')})`,
    not: (part) => `(NOT ${part})`,
    // the database gives null for a field without a value, and that is neither in the list nor out of it
    in: ({ name }, values) => `coalesce(n.${named(name)} IN ${beside(values)}, false)`,
    is: ({ name }, sign, value) => `coalesce(n.${named(name)} ${SIGNS[sign]} ${beside(value)}, false)`,
    begins: ({ name }, text) => `coalesce(n.${named(name)} STARTS WITH ${beside(text)}, false)`,
    isThere: ({ name }) => `(n.${named(name)} IS NOT NULL)`,
  }
  return written(filter, title, writer)
}

/** Written into the question itself, because the search for vectors takes no value from beside. Every sign that is no letter, digit or space becomes its number. */
const inside = (value: Value): string =>
  typeof value !== 'string' ? String(value) : `"${[...Array(value.length).keys()].map((at) => (/[\p{L}\p{N} ]/u.test(value[at]!) ? value[at]! : `\\u${value.charCodeAt(at).toString(16).padStart(4, '0')}`)).join('')}"`
const single = (operator: string, name: string, value: string): string => `{${operator}: {property: ${inside(name)}, value: ${value}}}`
const joined = (operator: 'andAll' | 'orAll') => (parts: string[]): string => (parts.length === 1 ? parts[0]! : `{${operator}: [${parts.join(', ')}]}`)
const OPPOSITE = { lessThan: 'greaterThanOrEquals', lessThanOrEquals: 'greaterThan', greaterThan: 'lessThanOrEquals', greaterThanOrEquals: 'lessThan' } as const
const vertexFilter = (title: string): Writer<BothWays<string>> =>
  bothWays<string>({
    and: joined('andAll'),
    or: joined('orAll'),
    in: ({ name }, values) => ({ yes: single('in', name, `[${values.map(inside).join(', ')}]`), no: single('notIn', name, `[${values.map(inside).join(', ')}]`) }),
    is({ name }, sign, value) {
      if (typeof value !== 'number') throw new StoreProblem('cannot', `${title} compares only numbers by their size when it looks for the nearest vectors, and a condition does that with the day or the text in "${name}".`)
      const way = ({ less: 'lessThan', at_most: 'lessThanOrEquals', more: 'greaterThan', at_least: 'greaterThanOrEquals' } as const)[sign]
      return { yes: single(way, name, inside(value)), no: single(OPPOSITE[way], name, inside(value)) }
    },
    begins: ({ name }, text) => ({
      yes: single('startsWith', name, inside(text)),
      get no(): string {
        throw new StoreProblem('cannot', `${title} cannot leave out what begins with a text, and a condition wants that of the field "${name}".`)
      },
    }),
  })

interface Kind {
  title: string
  hasVectors: boolean
  /** The engine for analytics says none. */
  saysVersion: boolean
  request(line: HttpLine, query: string, parameters: Record<string, unknown>): Parameters<HttpLine['ask']>[0]
}

function neptuneStore({ title, hasVectors, saysVersion, request }: Kind): IndexStore<HttpLine> {
  const ask = async (line: HttpLine, query: string, parameters: Record<string, unknown>, signal: AbortSignal) =>
    theList(loose((await line.ask(request(line, query, parameters), signal)).answer).results, title, 'list "results"').map(loose)
  /** Each field under a short name, so that its own can have any sign. */
  const back = (names: readonly string[]) => names.map((name, at) => `, n.${named(name)} AS f${at}`).join('')
  const hits = (rows: Array<Record<string, unknown>>, names: readonly string[]): IndexHit[] =>
    rows.map((row) => ({ id: textOf(row.id) ?? '', likeness: null, values: Object.fromEntries(names.flatMap((name, at) => (row[`f${at}`] === null || row[`f${at}`] === undefined ? [] : [[name, row[`f${at}`] as Json]]))) }))
  const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null

  return {
    title,
    can: (place) => ({ words: 'found', meaning: vectorField(place) !== null, write: false }),
    ...(saysVersion && { version: async (line: HttpLine, signal: AbortSignal) => loose((await line.ask({ method: 'GET', path: '/status' }, signal)).answer).dbEngineVersion }),
    async look(line, label, signal) {
      const [[counted], some] = await Promise.all([ask(line, `MATCH (n:${named(label)}) RETURN count(n) AS parts`, {}, signal), ask(line, `MATCH (n:${named(label)}) RETURN properties(n) AS p LIMIT 20`, {}, signal)])
      const parts = numberOf(counted?.parts)
      if (parts === 0) throw new StoreProblem('no_index', `${title} has no node with the label "${label}".`)
      const seen = new Map<string, FieldKind>()
      for (const { p } of some) for (const [name, value] of Object.entries(flat(p))) seen.set(name, kindOf(value))
      const vectors = hasVectors ? await ask(line, `MATCH (n:${named(label)}) WITH n LIMIT 1 CALL neptune.algo.vectors.get(n) YIELD embedding RETURN embedding`, {}, signal) : []
      const size = listOf(vectors[0]?.embedding).length
      return {
        parts,
        fields: [
          ...(size > 0 ? [{ name: NO_NAME, kind: 'vector' as const, size, measure: 'euclid' as const, element: 'float32', filters: false, words: false, shows: false }] : []),
          ...[...seen].map(([name, kind]): IndexField => ({ name, kind, filters: true, words: kind === 'text', shows: true, ...(hasVectors && { knowsEmpty: false as const }) })),
        ],
        isWhole: false,
      }
    },
    async some(line, place, most, signal) {
      const names = wanted(place)
      return hits(await ask(line, `MATCH (n:${named(place.index)}) RETURN id(n) AS id${back(names)} LIMIT ${most}`, {}, signal), names)
    },
    async byWords(line, place, { words, most, filter, signal }) {
      const names = wanted(place)
      const parameters: Record<string, unknown> = { words }
      const where = whereFor(filter, title, parameters)
      // those with the most of the words first; which of them says the most is found out here
      const query = `MATCH (n:${named(place.index)}) WHERE ${where} WITH n, size([w IN $words WHERE toLower(n.${named(place.fields.text)}) CONTAINS w]) AS has WHERE has > 0 RETURN id(n) AS id${back(names)} ORDER BY has DESC LIMIT ${Math.min(most * 4, 200)}`
      return hits(await ask(line, query, parameters, signal), names)
    },
    async byMeaning(line, place, { vector, most, filter, signal }) {
      const names = wanted(place)
      const label = single('equals', '~label', inside(place.index))
      const only = joined('andAll')([label, ...(filter ? [written(filter, title, vertexFilter(title)).yes] : [])])
      const query = `CALL neptune.algo.vectors.topK.byEmbedding({embedding: [${numbers(vector).join(', ')}], topK: ${most}, vertexFilter: ${only}}) YIELD node, score WITH node AS n, score RETURN id(n) AS id, score${back(names)} ORDER BY score`
      const rows = await ask(line, query, {}, signal)
      // the square of the way between the two
      return hits(rows, names).map((hit, at) => ({ ...hit, likeness: numberOf(rows[at]!.score) === null ? null : inRange(cosineFrom.squared(numberOf(rows[at]!.score)!)) }))
    },
    async one(line, place, id, signal) {
      const names = wanted(place)
      return hits(await ask(line, `MATCH (n:${named(place.index)}) WHERE id(n) = $id RETURN id(n) AS id${back(names)} LIMIT 1`, { id }, signal), names)[0] ?? null
    },
  }
}

export const neptuneAnalytics = neptuneStore({
  title: 'Neptune Analytics',
  hasVectors: true, saysVersion: false,
  request: ({ host }, query, parameters) => ({ method: 'POST', path: '/queries', headers: { graphIdentifier: host.split('.')[0]! }, body: { language: 'OPEN_CYPHER', query, ...(Object.keys(parameters).length > 0 && { parameters }) } }),
})
export const neptune = neptuneStore({
  title: 'Neptune Database',
  hasVectors: false, saysVersion: true,
  request: (_, query, parameters) => ({ method: 'POST', path: '/opencypher', body: { query, ...(Object.keys(parameters).length > 0 && { parameters: JSON.stringify(parameters) }) } }),
})
