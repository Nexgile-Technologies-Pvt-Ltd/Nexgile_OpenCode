/** What the Runtime makes for itself in a Neo4j: a node for each part, with a label of its own, and one for each document to which its parts lead. */
import { type Back, Beside, check, nearest, quoted, rows, TITLE } from './neo4j-ask.ts'
import { type GraphLine, mayRead, numberOf, type OwnIndex, StoreProblem } from './store.ts'

/** The longest vector over which it has an index. */
const LONGEST = 4_096
/** So many nodes go at once, so that no change becomes too large for its memory. */
const GO_AT_ONCE = 10_000
const named = (index: string) => ({ parts: quoted(index), documents: quoted(`${index}_document`), near: `${index}_near`, ids: `${index}_id`, documentIds: `${index}_document_id`, byDocument: `${index}_by_document` })

const PARTS: (likeness: string) => Back<{ document: string; number: number; likeness: number }> = (likeness) => ({
  text: `p.document AS document, p.number AS number, ${likeness} AS likeness`,
  hits: (found) => found.map(({ document, number, likeness: its }) => ({ document: String(document), number: Number(number), likeness: numberOf(its) ?? 0 })),
})

/** The last one that is made, and the first one that goes. */
const isThereIn = async (line: GraphLine, index: string, signal: AbortSignal, writes?: true): Promise<boolean> => (await rows(line, 'SHOW INDEXES YIELD name WHERE name = $name RETURN name', { name: named(index).near }, signal, writes)).length > 0

export const ownInNeo4j: OwnIndex<GraphLine> = {
  atOnce: 500,
  names: { begins: 'nexgile', between: '_' },
  async make(line, index, size, signal, hasBegun = false) {
    await check(line, signal)
    if (size > LONGEST) throw new StoreProblem('cannot', `${TITLE} has an index only over vectors with up to ${LONGEST} numbers, and these have ${size}. Choose a model with fewer.`)
    const { parts, documents, near, ids, documentIds, byDocument } = named(index)
    const isThere = await isThereIn(line, index, signal)
    if (isThere && !hasBegun) return 'there'
    for (const text of [
      `CREATE CONSTRAINT ${quoted(ids)} IF NOT EXISTS FOR (p:${parts}) REQUIRE p.id IS UNIQUE`,
      `CREATE CONSTRAINT ${quoted(documentIds)} IF NOT EXISTS FOR (d:${documents}) REQUIRE d.id IS UNIQUE`,
      `CREATE INDEX ${quoted(byDocument)} IF NOT EXISTS FOR (p:${parts}) ON (p.document)`,
      `CREATE VECTOR INDEX ${quoted(near)} IF NOT EXISTS FOR (p:${parts}) ON (p.vector) OPTIONS { indexConfig: { \`vector.dimensions\`: ${Math.trunc(size)}, \`vector.similarity_function\`: 'cosine', \`vector.quantization.enabled\`: false } }`,
    ]) await rows(line, text, {}, signal, true)
    await rows(line, 'CALL db.awaitIndexes(30)', {}, signal)
    return isThere ? 'there' : 'made'
  },
  async put(line, index, parts, signal) {
    if (parts.length === 0) return
    const { parts: label, documents } = named(index)
    // a label needs nobody who makes it: when somebody has taken the index away, these would stand there alone, and the others would be lost without a word
    if (!(await isThereIn(line, index, signal, true))) throw new StoreProblem('no_index', `${TITLE} has no index "${index}" any more, or this account may not see it.`)
    const those = parts.map(({ id, document, number, since, until, readers, vector }) => ({ its: { id, document, number, since, until, readers: [...readers] }, vector: Float64Array.from(vector) }))
    await rows(line, `UNWIND $parts AS part MERGE (p:${label} { id: part.its.id }) SET p += part.its WITH p, part CALL db.create.setNodeVectorProperty(p, 'vector', part.vector)
      MERGE (d:${documents} { id: part.its.document }) MERGE (p)-[:PART_OF]->(d)`, { parts: those }, signal, true)
  },
  async remove(line, index, ids, signal) {
    if (ids.length === 0) return
    // a document goes with the last of its parts
    await rows(line, `MATCH (p:${named(index).parts}) WHERE p.id IN $ids OPTIONAL MATCH (p)-[:PART_OF]->(d) DETACH DELETE p WITH DISTINCT d WHERE d IS NOT NULL AND NOT EXISTS { (d)<-[:PART_OF]-() } DELETE d`, { ids: [...ids] }, signal, true)
  },
  async drop(line, index, signal) {
    const { parts, documents, near, ids, documentIds, byDocument } = named(index)
    await rows(line, `DROP INDEX ${quoted(near)} IF EXISTS`, {}, signal, true)
    for (const label of [parts, documents]) {
      for (let gone = GO_AT_ONCE; gone === GO_AT_ONCE; ) gone = numberOf((await rows(line, `MATCH (n:${label}) WITH n LIMIT ${GO_AT_ONCE} DETACH DELETE n RETURN count(*) AS gone`, {}, signal, true))[0]?.gone) ?? 0
    }
    await rows(line, `DROP INDEX ${quoted(byDocument)} IF EXISTS`, {}, signal, true)
    for (const name of [ids, documentIds]) await rows(line, `DROP CONSTRAINT ${quoted(name)} IF EXISTS`, {}, signal, true)
  },
  near(line, index, { vector, most, version, readers, documents, signal }) {
    const reader = mayRead(readers)
    if (documents?.length === 0) return Promise.resolve([])
    const where = (beside: Beside): string => {
      const at = beside.value(version)
      return [`p.since <= ${at} AND p.until > ${at}`, ...(documents ? [`p.document IN ${beside.value([...documents])}`] : []), ...(reader ? [`any(one IN p.readers WHERE one IN ${beside.value(reader)})`] : [])].join(' AND ')
    }
    return nearest(line, { label: index, field: 'vector', by: { name: named(index).near, measure: 'cosine' }, vector, most, parts: null, where, signal }, PARTS)
  },
}
