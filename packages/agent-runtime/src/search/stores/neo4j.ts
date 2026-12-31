/**
 * Neo4j in Cypher, over Bolt: https://neo4j.com/docs/cypher-manual/current/indexes/semantic-indexes/vector-indexes/. How it is asked, and what of it was
 * read: `neo4j-ask.ts`. An index is a label here: the nodes that have it are the parts. Nobody has written down which fields they have, so the first
 * ones show it, and those of a neighbour such as the document of a part belong to it, too.
 */
import { back, Beside, byWay, check, fits, idOf, indexesOf, kindOfType, nearest, quoted, rows, TITLE, type VectorIndex, versionOf } from './neo4j-ask.ts'
import { ownInNeo4j } from './neo4j-own.ts'
import { type GraphLine, type IndexField, type IndexPlace, type IndexStore, listOf, loose, numberOf, StoreProblem } from './store.ts'

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
const wordsField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, words }) => name === fields.text && words) ?? null

/** So many of the best are compared with the conditions first, and all of them only when that was too few. */
const MOST_RANKED = 1_000
/** Words that Lucene reads as words. A sign of its language has a stroke before it. */
const inLucene = (field: string, words: readonly string[]): string => `${field.replace(/[^\p{L}\p{N}_]/gu, String.raw`\$&`)}:(${words.map((word) => `"${word.replace(/["\\]/g, ' ')}"`).join(' OR ')})`

const SEEN = '[key IN keys(of) | { name: key, type: valueType(of[key]), size: CASE WHEN of[key] IS :: LIST<ANY> THEN size(of[key]) ELSE null END }]'
interface Seen { name: string; type: string; size: number | null }
const seenIn = (value: unknown): Seen[] => listOf(value).map(loose).map(({ name, type, size }) => ({ name: String(name), type: String(type), size: numberOf(size) ?? numberOf(/\((\d+)\)/.exec(String(type))?.[1]) }))

export const neo4j: IndexStore<GraphLine> = {
  title: TITLE,
  can: (place) => ({ words: wordsField(place) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
  version: versionOf,
  async look(line, index, signal) {
    await check(line, signal)
    const label = quoted(index)
    const { vectors, words, keys } = await indexesOf(line, index, signal)
    const [count] = await rows(line, `MATCH (p:${label}) RETURN count(p) AS parts`, {}, signal)
    const parts = numberOf(count?.parts) ?? 0
    if (parts === 0 && vectors.length + words.length === 0) throw new StoreProblem('no_index', `${TITLE} has no nodes with the label "${index}", or this account may not see them.`)
    const some = await rows(line, `MATCH (p:${label}) WITH p LIMIT 20
      CALL { WITH p MATCH (p)-[r]->(d) WHERE NOT d:${label} WITH type(r) AS way, d AS of LIMIT 50 RETURN collect({ way: way, its: ${SEEN} }) AS neighbours }
      WITH p AS of, neighbours RETURN ${SEEN} AS own, neighbours`, {}, signal)
    const seen = new Map<string, Seen & { way?: string }>()
    const add = (one: Seen, way?: string): void => {
      const name = way === undefined ? one.name : `${way}.${one.name}`
      if (!seen.has(name)) seen.set(name, { ...one, name, ...(way !== undefined && { way }) })
    }
    for (const { own } of some) for (const one of seenIn(own)) add(one)
    // only what each part has once belongs to it: a document, and not one of the many things that it speaks of
    const ways = some.flatMap(({ neighbours }) => { const all = listOf(neighbours).map((one) => String(loose(one).way)); return all.map((way) => ({ way, isAlone: all.indexOf(way) === all.lastIndexOf(way) })) })
    const several = new Set(ways.filter(({ isAlone }) => !isAlone).map(({ way }) => way))
    for (const { neighbours } of some) for (const { way, its } of listOf(neighbours).map(loose)) if (!several.has(String(way))) for (const one of seenIn(its)) add(one, String(way))
    const key = keys.find((name) => /^(STRING|INTEGER)/.test(seen.get(name)?.type ?? ''))
    return {
      parts, isWhole: false, ...(key !== undefined && { key }),
      // it gives them in any order
      fields: [...seen.values()].sort((a, b) => Number(a.way !== undefined) - Number(b.way !== undefined) || (a.name < b.name ? -1 : 1)).map(({ name, type, size, way }): IndexField => {
        const near = way === undefined ? vectors.find(({ field }) => field === name) : undefined
        const kind = near ? 'vector' : kindOfType(type, size)
        if (kind === 'vector') return { name, kind: way === undefined ? kind : 'other', size: near?.size ?? size, measure: near?.measure ?? 'cosine', element: 'float32', filters: false, words: false, shows: false, ...(near?.isReady && { by: JSON.stringify(near) }) }
        const by = way === undefined ? words.find(({ fields }) => kind === 'text' && fields.includes(name))?.name : byWay(way)
        return { name, kind, type, filters: kind !== 'other', words: way === undefined && by !== undefined, shows: true, ...(by !== undefined && { by }) }
      }),
    }
  },
  async some(line, place, most, signal) {
    const { text, hits } = back(place)
    return hits(await rows(line, `MATCH (p:${quoted(place.index)}) WITH p LIMIT ${most} RETURN ${text}`, {}, signal))
  },
  async byWords(line, place, { words, most, filter, signal }) {
    const { name, by } = wordsField(place)!
    const { text, hits } = back(place)
    for (const limit of filter === null ? [most] : [MOST_RANKED, null]) {
      const beside = new Beside()
      const found = await rows(line, `CALL db.index.fulltext.queryNodes(${beside.value(by)}, ${beside.value(inLucene(name, words))}${limit === null ? '' : `, { limit: ${limit} }`}) YIELD node AS p, score WHERE p:${quoted(place.index)} AND ${fits(filter, beside)}
        WITH p, score ORDER BY score DESC LIMIT ${most} RETURN ${text}`, beside, signal)
      if (found.length >= most || limit !== MOST_RANKED) return hits(found)
    }
    return []
  },
  byMeaning(line, place, { vector, most, filter, signal }) {
    const { name, by } = vectorField(place)!
    const index = by === undefined ? null : (JSON.parse(by) as VectorIndex)
    return nearest(line, { label: place.index, field: name, by: index, vector, most, parts: place.look.parts ?? null, where: filter && ((beside) => fits(filter, beside)), signal }, (likeness) => back(place, likeness))
  },
  async one(line, place, id, signal) {
    const { text, hits } = back(place)
    const isNumber = place.look.fields.some(({ name, kind }) => name === place.look.key && kind === 'number')
    // a text is never the same as a number, and a number that is too long is none of theirs
    if (isNumber && !/^-?\d{1,15}$/.test(id)) return null
    const its = place.look.key === undefined ? idOf(place) : `p.${quoted(place.look.key)}`
    return hits(await rows(line, `MATCH (p:${quoted(place.index)}) WHERE ${its} = $id RETURN ${text} LIMIT 1`, { id: isNumber ? Number(id) : id }, signal))[0] ?? null
  },
  own: ownInNeo4j,
}
