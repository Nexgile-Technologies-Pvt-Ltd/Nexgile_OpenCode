/** What a company has already in Neo4j, SingleStore and ArangoDB (KNW-2, #2156), for development and for the browser tests: an index with a few parts, made in the words of each store. It is also written with the drivers of the makers, so a made-up store that understands less than the real one is noticed here. */
import mysql from 'mysql2/promise'
import neo4jDriver from 'neo4j-driver-lite'

export interface OwnParts {
  /** The label, the table or the collection. */
  name: string
  /** Every part has the same fields: texts, and lists of texts. A field whose name ends in `_at`, or is `changed`, holds a time. */
  parts: ReadonlyArray<Readonly<Record<string, string | readonly string[]>>>
  /** One for each part, in the field `content_vector`. Null: there are only words. */
  vectors: readonly number[][] | null
  /** In these fields a search by words looks. */
  words: readonly string[]
}
/** SingleStore and ArangoDB have databases, and Neo4j has graphs, with this name. */
export const DATABASE = 'handbooks'
const isTime = (field: string): boolean => field === 'changed' || field.endsWith('_at')
const all = ({ parts, vectors }: OwnParts) => parts.map((part, n) => ({ part, vector: vectors?.[n] ?? null }))

/** `url`: with the account in it, as the made-up store says it. */
export async function bringToNeo4j(url: string, own: OwnParts): Promise<void> {
  const { username, password, host } = new URL(url)
  const driver = neo4jDriver.driver(`bolt://${host}`, neo4jDriver.auth.basic(decodeURIComponent(username), decodeURIComponent(password)), { encrypted: false, telemetryDisabled: true })
  const say = (text: string, values: object = {}) => driver.executeQuery(`CYPHER 5 ${text}`, values, { database: DATABASE })
  const { name, vectors, words } = own
  const fields = Object.keys(own.parts[0] ?? {})
  try {
    const its = fields.map((field) => (isTime(field) ? `p.${field} = datetime(one.part.${field})` : `p.${field} = one.part.${field}`)).join(', ')
    await say(`UNWIND $all AS one CREATE (p:${name}) SET ${its} RETURN count(p)`, { all: all(own) })
    if (vectors) {
      await say(`UNWIND $all AS one MATCH (p:${name} { url: one.part.url }) CALL db.create.setNodeVectorProperty(p, 'content_vector', one.vector) RETURN count(p)`, { all: all(own) })
      await say(`CREATE VECTOR INDEX ${name}_near FOR (p:${name}) ON (p.content_vector) OPTIONS { indexConfig: { \`vector.dimensions\`: ${vectors[0]!.length}, \`vector.similarity_function\`: 'cosine' } }`)
    }
    await say(`CREATE FULLTEXT INDEX ${name}_words FOR (p:${name}) ON EACH [${words.map((field) => `p.${field}`).join(', ')}]`)
  } finally {
    await driver.close()
  }
}

/** A graph that the company keeps for itself (KNW-4, #2158): in which hall each machine stands, and who looks after it. The machines have the names that the parts lists write too. */
const PLANT = [
  "UNWIND [['U-7', 3], ['U-9', 5]] AS one CREATE (:Machine { tag: one[0], built: 2019 })-[:STANDS_IN { since: '2019-04-01' }]->(:Hall { number: one[1], name: 'Hall ' + toString(one[1]) })",
  "MATCH (h:Hall) CREATE (:Person { name: 'Mara Example', phone: 'not for agents' })-[:LOOKS_AFTER]->(h)",
]
/** `says`: what somebody of the company types there, in place of the graph. It answers what comes back. */
export async function bringPlantToNeo4j(url: string, { database = DATABASE, says }: { database?: string; says?: string } = {}): Promise<Array<Record<string, unknown>>> {
  const { username, password, host } = new URL(url)
  const driver = neo4jDriver.driver(`bolt://${host}`, neo4jDriver.auth.basic(decodeURIComponent(username), decodeURIComponent(password)), { encrypted: false, telemetryDisabled: true, disableLosslessIntegers: true })
  const session = driver.session({ database })
  try {
    let rows: Array<Record<string, unknown>> = []
    for (const text of says === undefined ? PLANT : [says]) rows = (await session.run(`CYPHER 5 ${text}`)).records.map((record) => record.toObject())
    return rows
  } finally {
    await driver.close()
  }
}

export async function bringToSingleStore(url: string, own: OwnParts): Promise<void> {
  const { name, parts, vectors, words } = own
  const client = await mysql.createConnection({ uri: url, timezone: 'Z' })
  try {
    await client.query(`create database if not exists ${DATABASE}`)
    await client.query(`use ${DATABASE}`)
    const fields = Object.entries(parts[0] ?? {})
    const columns = fields.map(([field, value]) => `\`${field}\` ${Array.isArray(value) ? 'json not null' : isTime(field) ? 'datetime(6)' : 'text'}`)
    const near = vectors ? `, content_vector vector(${vectors[0]!.length}, F32) not null` : ''
    const byMeaning = vectors ? `, vector index near (content_vector) index_options '{"index_type":"HNSW_FLAT","metric_type":"DOT_PRODUCT"}'` : ''
    await client.query(`create table ${name} (id varchar(64) not null, ${columns.join(', ')}${near}, sort key (), shard key (id), unique key (id) using hash, fulltext using version 2 words (${words.map((field) => `\`${field}\``).join(', ')})${byMeaning})`)
    const rows = all(own).map(({ part, vector }, n) => [String(n + 1), ...Object.entries(part).map(([field, value]) => (Array.isArray(value) ? JSON.stringify(value) : isTime(field) ? new Date(value as string) : value)), ...(vector ? [JSON.stringify(vector)] : [])])
    await client.query(`insert into ${name} (id, ${fields.map(([field]) => `\`${field}\``).join(', ')}${vectors ? ', content_vector' : ''}) values ?`, [rows])
    await client.query(`optimize table ${name} flush`)
  } finally {
    await client.end()
  }
}

/** `authorization`: of the one account that the store knows. */
export async function bringToArango(url: string, authorization: string, own: OwnParts): Promise<void> {
  const { name, vectors, words } = own
  const send = async (path: string, body: unknown, takes: number[] = []): Promise<void> => {
    const answer = await fetch(`${url}/_db/${path}`, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!answer.ok && !takes.includes(answer.status)) throw new Error(`${path}: ${await answer.text()}`)
  }
  await send('_system/_api/database', { name: DATABASE }, [409])
  await send(`${DATABASE}/_api/collection`, { name })
  await send(`${DATABASE}/_api/document/${name}?silent=true`, all(own).map(({ part, vector }, n) => ({ _key: String(n + 1), ...part, ...(vector && { content_vector: vector }) })))
  if (vectors) await send(`${DATABASE}/_api/index?collection=${name}`, { type: 'vector', name: 'near', fields: ['content_vector'], params: { metric: 'cosine', dimension: vectors[0]!.length, nLists: 1 } })
  await send(`${DATABASE}/_api/view`, { name: `${name}_words`, type: 'arangosearch', links: { [name]: { fields: Object.fromEntries(words.map((field) => [field, { analyzers: ['text_en'] }])) } } })
}
