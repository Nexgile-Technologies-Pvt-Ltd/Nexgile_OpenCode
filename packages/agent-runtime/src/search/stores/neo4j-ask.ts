/**
 * How a Neo4j is asked: https://neo4j.com/docs/cypher-manual/current/. Every text says that it is written in Cypher 5, which stays as it is and which
 * the versions 5.26 and 2026 both speak. What they do with it was seen at the programs on 30 December 2026.
 */
import { type Filter, type Value, type Writer, written } from './filter.ts'
import { type FieldKind, flat, type GraphLine, type IndexField, type IndexHit, type IndexPlace, inRange, listOf, loose, type Measure, numberOf, StoreProblem, textOf, wanted } from './store.ts'

export const TITLE = 'Neo4j'
const FIRST = [5, 26] as const

/** A name between its two strokes. The language reads `\u0060` as such a stroke before it looks at anything else, so a backslash is written as a sign by its number. */
export const quoted = (name: string): string => `\`${name.replaceAll('`', '``').replaceAll('\\', String.raw`\u005C`)}\``

/** The values beside a text, each under a name of its own. */
export class Beside {
  readonly values: Record<string, unknown> = {}
  value(given: unknown): string {
    const name = `v${Object.keys(this.values).length}`
    this.values[name] = given
    return `$${name}`
  }
}
export const rows = (line: GraphLine, text: string, beside: Beside | Readonly<Record<string, unknown>>, signal: AbortSignal, writes?: true): Promise<Array<Record<string, unknown>>> =>
  line.rows(`CYPHER 5 ${text}`, beside instanceof Beside ? beside.values : beside, signal, writes)

export const versionOf = async (line: GraphLine, signal: AbortSignal): Promise<unknown> =>
  (await rows(line, "CALL dbms.components() YIELD name, versions WHERE name = 'Neo4j Kernel' RETURN versions[0] AS version", {}, signal))[0]?.version
export async function check(line: GraphLine, signal: AbortSignal): Promise<void> {
  const version = await versionOf(line, signal)
  if (version === undefined) throw new StoreProblem('cannot', `This database speaks as ${TITLE} does, and it is another one.`)
  const [first = 0, second = 0] = String(version).split(/[.-]/).map(Number)
  if (first < FIRST[0] || (first === FIRST[0] && second < FIRST[1])) throw new StoreProblem('cannot', `This is ${TITLE} ${first}.${second}. The version ${FIRST.join('.')} or a later one is needed.`)
}

/** What a type of the language is for us. A list with so many numbers is taken for a vector. */
const LEAST_NUMBERS = 32
const KINDS: ReadonlyArray<readonly [RegExp, FieldKind]> = [[/^STRING/, 'text'], [/^(INTEGER|FLOAT)/, 'number'], [/^BOOLEAN/, 'yes'], [/^(ZONED DATETIME|LOCAL DATETIME|DATE)/, 'day'], [/^LIST<STRING/, 'texts'], [/^VECTOR/, 'vector']]
export const kindOfType = (type: string, size: number | null): FieldKind => (/^LIST<(INTEGER|FLOAT)/.test(type) && size !== null && size >= LEAST_NUMBERS ? 'vector' : (KINDS.find(([is]) => is.test(type))?.[1] ?? 'other'))

/** What lies at a neighbour of the part, such as its document: `PART_OF.title` is the title of the node to which `PART_OF` leads. */
const TO = '->'
export const byWay = (way: string): string => `${TO}${way}`
export function valueOf({ name, by }: IndexField): string {
  if (!by?.startsWith(TO)) return `p.${quoted(name)}`
  const way = by.slice(TO.length)
  return `head([(p)-[:${quoted(way)}]->(d) | d.${quoted(name.slice(way.length + 1))}])`
}

/** A day in the form that the field has. */
const DAYS: ReadonlyArray<readonly [string, (day: string) => string]> = [['ZONED', (day) => `datetime(${day} + 'T00:00:00Z')`], ['LOCAL', (day) => `localdatetime(${day} + 'T00:00:00')`], ['DATE', (day) => `date(${day})`]]
const writerFor = (beside: Beside): Writer<string> => ({
  all: (parts) => `(${parts.join(' AND ')})`,
  any: (parts) => `(${parts.join(' OR ')})`,
  // what cannot be said of an empty field is no "yes"
  not: (part) => `NOT coalesce(${part}, false)`,
  // the first parts do not say whether another one has a list there, and so each is made into one
  in: (field, values) => `any(one IN [] + ${valueOf(field)} WHERE one IN ${beside.value([...values])})`,
  is(field, sign, value: Value) {
    const way = { less: '<', at_most: '<=', more: '>', at_least: '>=' }[sign]
    const asDay = field.kind === 'day' && typeof value === 'string' ? DAYS.find(([begins]) => field.type?.startsWith(begins))?.[1] : undefined
    return `${valueOf(field)} ${way} ${asDay ? asDay(beside.value(String(value).slice(0, 10))) : beside.value(value)}`
  },
  begins: (field, text) => `${valueOf(field)} STARTS WITH ${beside.value(text)}`,
  isThere: (field) => `${valueOf(field)} IS NOT NULL`,
})
export const fits = (filter: Filter | null, beside: Beside): string => (filter ? `coalesce(${written(filter, TITLE, writerFor(beside))}, false)` : 'true')

/** What comes back of a part `p`, as text, and what is made of it. */
export interface Back<T> {
  text: string
  hits(found: ReadonlyArray<Record<string, unknown>>): T[]
}
const namedIn = ({ look }: IndexPlace, name: string): IndexField => look.fields.find((one) => one.name === name) ?? { name, kind: 'unknown', filters: true, words: false, shows: true }
export const idOf = ({ look: { key } }: IndexPlace): string => (key === undefined ? 'elementId(p)' : `toString(p.${quoted(key)})`)
export function back(place: IndexPlace, likeness = 'null'): Back<IndexHit> {
  const names = wanted(place)
  return {
    text: `${idOf(place)} AS id, ${likeness} AS likeness, [${names.map((name) => valueOf(namedIn(place, name))).join(', ')}] AS values`,
    hits: (found) =>
      found.map(({ id, likeness: its, values }) => {
        const like = numberOf(its)
        return { id: textOf(id) ?? '', likeness: like === null ? null : inRange(like), values: flat(Object.fromEntries(listOf(values).map((value, at) => [names[at]!, value]))) }
      }),
  }
}

export interface VectorIndex { name: string; field: string; size: number | null; measure: Measure; /** It is not being built any more. */ isReady: boolean }
export interface WordIndex { name: string; fields: string[] }
/** The indexes over the nodes with this label, and which field no two of them have the same of. */
export async function indexesOf(line: GraphLine, label: string, signal: AbortSignal): Promise<{ vectors: VectorIndex[]; words: WordIndex[]; keys: string[] }> {
  const found = await rows(line, `SHOW INDEXES YIELD name, type, state, entityType, labelsOrTypes, properties, options, owningConstraint WHERE entityType = 'NODE' AND state IN ['ONLINE', 'POPULATING'] AND $label IN labelsOrTypes RETURN name, type, state, properties, options, owningConstraint`, { label }, signal)
  const all = found.map((one) => ({ name: String(one.name), type: one.type, isReady: one.state === 'ONLINE', fields: listOf(one.properties).map(String), its: loose(loose(one.options).indexConfig), isKey: one.owningConstraint !== null }))
  return {
    vectors: all.filter(({ type }) => type === 'VECTOR').map(({ name, fields, its, isReady }) => ({ name, isReady, field: fields[0]!, size: numberOf(its['vector.dimensions']), measure: /^euclid/i.test(String(its['vector.similarity_function'])) ? 'euclid' : 'cosine' })),
    words: all.filter(({ type, isReady }) => type === 'FULLTEXT' && isReady).map(({ name, fields }) => ({ name, fields })),
    keys: all.filter(({ isKey, fields }) => isKey && fields.length === 1).map(({ fields }) => fields[0]!),
  }
}

/** So many of the nearest are compared with the conditions. When too few of them fit, so many more, and after that all. */
const LOOKS_AT = [200, 5_000] as const
/** Up to so many are compared one by one, which misses none. */
const ONE_BY_ONE = 2_000
export interface Nearest {
  label: string
  /** The field with the vector. */
  field: string
  /** The index over it. */
  by: Pick<VectorIndex, 'name' | 'measure'> | null
  vector: ArrayLike<number>
  most: number
  /** How many parts there are. Null: nobody has counted them. */
  parts: number | null
  /** Which parts fit. Null: all of them. */
  where: ((beside: Beside) => string) | null
  signal: AbortSignal
}
/**
 * What the index says lies near is measured once more: one that shortens the numbers of a vector is only about right. One vector of another size, or
 * without a length, would end the question for all of them. A list says its size in one way, and the newer type for vectors in another.
 */
export async function nearest<T>(line: GraphLine, { label, field, by, vector, most, parts, where, signal }: Nearest, make: (likeness: string) => Back<T>): Promise<T[]> {
  const column = `p.${quoted(field)}`
  const alike = (question: string): string => {
    const it = `vector.similarity.cosine(v, ${question})`
    return `CASE WHEN v IS :: LIST<ANY> THEN CASE WHEN size(v) = ${vector.length} AND any(one IN v WHERE one <> 0) THEN ${it} END WHEN valueType(v) CONTAINS '(${vector.length})' THEN ${it} END AS alike WHERE alike IS NOT NULL`
  }
  const { text, hits } = make('2 * alike - 1')
  const asked = Float64Array.from(vector)
  if (by && (parts === null || parts > ONE_BY_ONE)) {
    for (const looks of LOOKS_AT) {
      const beside = new Beside()
      const [index, question] = [beside.value(by.name), beside.value(asked)]
      const found = await rows(line, `CALL db.index.vector.queryNodes(${index}, ${Math.max(looks, most)}, ${question}) YIELD node AS p, score WHERE p:${quoted(label)} AND ${where?.(beside) ?? 'true'}
        WITH p, score, ${column} AS v WITH p, score, ${alike(question)} WITH p, score, alike ORDER BY ${by.measure === 'euclid' ? 'score' : 'alike'} DESC LIMIT ${most} RETURN ${text}`, beside, signal)
      if (found.length >= most || where === null) return hits(found)
    }
  }
  const beside = new Beside()
  const question = beside.value(asked)
  return hits(await rows(line, `MATCH (p:${quoted(label)}) WHERE ${where?.(beside) ?? 'true'} WITH p, ${column} AS v WITH p, ${alike(question)}
    WITH p, alike ORDER BY alike DESC LIMIT ${most} RETURN ${text}`, beside, signal))
}
