/**
 * ArangoDB over its HTTP API. How it is asked, and what of it was read: `arangodb-ask.ts`. The view for words, and its order:
 * https://docs.arango.ai/arangodb/stable/aql/functions/arangosearch/
 *
 * An index is a collection here. Its documents have no form that somebody has written down, so the first ones show which fields there are. What
 * lies in another field is named with points: `metadata.source`.
 */
import { type Back, ask, Beside, check, countOf, MEASURES, nearest, ONE_BY_ONE, rows, TITLE, type VectorIndex, vectorIndexes } from './arangodb-ask.ts'
import { ownInArango } from './arangodb-own.ts'
import { type Filter, type Writer, written } from './filter.ts'
import { type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexPlace, type IndexStore, inRange, kindOf, listOf, loose, numberOf, telling, textOf, wanted } from './store.ts'

/** With more parts than this, a word that stands in so many of them is left out, because each one is looked at to put them in order. */
const MOST_RANKED = 20_000
/** Without an index over it, a list of so many numbers is taken for a vector. */
const LEAST_NUMBERS = 32

/** Here an empty field, a flag, a number and a text have an order among each other, so what is compared has to be of one kind first. */
const writerFor = (beside: Beside): Writer<string> => ({
  all: (parts) => `(${parts.join(' AND ')})`,
  any: (parts) => `(${parts.join(' OR ')})`,
  not: (part) => `NOT (${part})`,
  in({ name }, values) {
    const [field, those] = [beside.field(name), beside.value([...values])]
    // the first documents do not say whether another one has a list there
    return `(${field} IN ${those} OR (IS_ARRAY(${field}) AND ${field} ANY IN ${those}))`
  },
  is({ name }, sign, value) {
    const field = beside.field(name)
    return `(${typeof value === 'number' ? 'IS_NUMBER' : 'IS_STRING'}(${field}) AND ${field} ${{ less: '<', at_most: '<=', more: '>', at_least: '>=' }[sign]} ${beside.value(value)})`
  },
  begins({ name }, text) {
    const field = beside.field(name)
    return `(IS_STRING(${field}) AND LEFT(${field}, ${[...text].length}) == ${beside.value(text)})`
  },
  isThere: ({ name }) => `${beside.field(name)} != null`,
})
const fits = (filter: Filter | null, beside: Beside): string => (filter ? written(filter, TITLE, writerFor(beside)) : 'true')

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
const wordsField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, words }) => name === fields.text && words) ?? null

/** What comes back of a part `p`: its key, its likeness, and the fields under short names. */
function back(place: IndexPlace, beside: Beside, likeness = 'null'): Back<IndexHit> {
  const names = wanted(place)
  return {
    text: `{ id: p._key, likeness: ${likeness}, values: [${names.map((name) => beside.field(name)).join(', ')}] }`,
    hits: (found) =>
      found.map(loose).map(({ id, likeness: its, values }) => {
        const like = numberOf(its)
        return { id: textOf(id) ?? '', likeness: like === null ? null : inRange(like), values: flat(Object.fromEntries(listOf(values).map((value, at) => [names[at]!, value]))) }
      }),
  }
}

/** Which words a view knows of a field, by the analyzer that cut them. Null: the field is not in it, or as a whole. */
function analyzerOf(link: unknown, path: readonly string[]): string | null {
  let [here, names] = [loose(link), listOf(loose(link).analyzers)]
  for (const step of path) {
    const next = loose(here.fields)[step]
    if (next === undefined && here.includeAllFields !== true) return null
    here = loose(next)
    if (listOf(here.analyzers).length > 0) names = listOf(here.analyzers)
  }
  return names.map(String).find((name) => name !== 'identity') ?? null
}
const MOST_VIEWS = 50
/** The views in which the words of this collection are. */
async function viewsOf(line: HttpLine, index: string, signal: AbortSignal): Promise<Array<{ name: string; link: unknown }>> {
  const views = listOf(loose(await ask(line, { method: 'GET', path: 'view' }, signal)).result).map(loose).filter(({ type }) => type === 'arangosearch').slice(0, MOST_VIEWS)
  const all = await Promise.all(views.map(async ({ name }) => ({ name: String(name), links: loose(loose(await ask(line, { method: 'GET', path: `view/${encodeURIComponent(String(name))}/properties` }, signal)).links) })))
  return all.flatMap(({ name, links }) => (links[index] === undefined ? [] : [{ name, link: links[index] }]))
}

const isVector = (value: unknown): value is number[] => Array.isArray(value) && value.length >= LEAST_NUMBERS && value.every((one) => typeof one === 'number')

export const arangodb: IndexStore<HttpLine> = {
  title: TITLE,
  can: (place) => ({ words: wordsField(place) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
  version: async (line, signal) => loose(await ask(line, { method: 'GET', path: 'version' }, signal)).version,
  async look(line, index, signal) {
    await check(line, signal)
    const parts = await countOf(line, index, signal)
    const beside = new Beside()
    const [vectors, views, some] = await Promise.all([
      vectorIndexes(line, index, signal), viewsOf(line, index, signal),
      rows(line, `FOR p IN ${beside.collection(index)} LIMIT 20 RETURN UNSET(p, '_id', '_key', '_rev')`, beside, signal),
    ])
    const seen = new Map<string, { kind: FieldKind; size?: number }>()
    for (const { field, size } of vectors) seen.set(field, { kind: 'vector', ...(size !== null && { size }) })
    for (const part of some) for (const [name, value] of Object.entries(flat(part))) if (value !== null && !seen.has(name)) seen.set(name, isVector(value) ? { kind: 'vector', size: value.length } : { kind: kindOf(value) })
    return {
      parts, isWhole: false, key: '_key',
      fields: [...seen].map(([name, { kind, size = null }]): IndexField => {
        if (kind === 'vector') {
          const by = vectors.find(({ field, groups }) => field === name && groups !== null)
          return { name, kind, size, measure: MEASURES[by?.metric ?? 'cosine']?.measure ?? 'other', element: 'float32', filters: false, words: false, shows: false, ...(by && { by: JSON.stringify(by) }) }
        }
        const words = kind === 'text' ? views.flatMap(({ name: view, link }) => ((analyzer) => (analyzer === null ? [] : [JSON.stringify([view, analyzer])]))(analyzerOf(link, name.split('.'))))[0] : undefined
        return { name, kind, filters: kind !== 'other', words: words !== undefined, shows: true, ...(words !== undefined && { by: words }) }
      }),
    }
  },
  async some(line, place, most, signal) {
    const beside = new Beside()
    const { text, hits } = back(place, beside)
    return hits(await rows(line, `FOR p IN ${beside.collection(place.index)} LIMIT ${most} RETURN ${text}`, beside, signal))
  },
  async byWords(line, place, { words, most, filter, signal }) {
    const [view, analyzer] = JSON.parse(wordsField(place)!.by!) as [string, string]
    const search = (beside: Beside, those: string, each: 'ANY' | 'ALL' = 'ANY'): string => {
      const [name, by, field] = [beside.collection(view), beside.value(analyzer), beside.field(place.fields.text)]
      return `FOR p IN ${name} SEARCH ANALYZER(TOKENS(${those}, ${by}) ${each} == ${field}, ${by}) OPTIONS { collections: [${beside.value(place.index)}] }`
    }
    let chosen = { words, areAll: false }
    if ((place.look.parts ?? 0) > MOST_RANKED) {
      const counting = new Beside()
      const counts = await rows(line, `FOR word IN ${counting.value([...words])} RETURN { word, fitting: LENGTH(${search(counting, 'word')} LIMIT ${MOST_RANKED + 1} RETURN 1) }`, counting, signal)
      chosen = telling(counts.map(loose).map(({ word, fitting }) => ({ word: String(word), fitting: numberOf(fitting) ?? 0 })), MOST_RANKED)
      if (chosen.words.length === 0) return []
    }
    const beside = new Beside()
    const { text, hits } = back(place, beside)
    return hits(await rows(line, `${search(beside, beside.value(chosen.words.join(' ')), chosen.areAll ? 'ALL' : 'ANY')} FILTER ${fits(filter, beside)} SORT BM25(p) DESC LIMIT ${most} RETURN ${text}`, beside, signal))
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const { name, by } = vectorField(place)!
    const known = by === undefined ? null : (JSON.parse(by) as VectorIndex)
    return nearest(line, { index: place.index, field: name, vector, most, known: () => Promise.resolve(known), isAll: filter === null && (place.look.parts ?? 0) > ONE_BY_ONE, where: (beside) => ({ loops: '', only: fits(filter, beside) }), signal }, (beside) => back(place, beside, 'likeness'))
  },
  async one(line, place, id, signal) {
    const beside = new Beside()
    const { text, hits } = back(place, beside)
    return hits(await rows(line, `FOR p IN ${beside.collection(place.index)} FILTER p._key == ${beside.value(id)} LIMIT 1 RETURN ${text}`, beside, signal))[0] ?? null
  },
  own: ownInArango,
}
