/**
 * Where a base keeps its vectors in Neo4j, SingleStore, YugabyteDB and ArangoDB (KNW-2), over the lines of the real program. Usually the made-up ones answer. With
 * `NEXGILE_INDEX_PROGRAMS` it is the programs of this machine, and only those that it names (`scripts/test-agent-indexes.ts`). The sister of `parts-at-google.ts`.
 */
import pg from 'pg'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { DATABASE } from '../../../../../infra/dev/fake-indexes/company-databases.ts'
import { startArango, startNeo4j, startSingleStore, startYugabyte } from '../../../../../infra/dev/fake-indexes/index.ts'
import { type CompanyIndexSettings, CompanyIndexLines, ownNamesOf } from '../../connectors/company-index/index.ts'
import type { OwnIndexPlace, OwnWork } from '../../search/index.ts'

const STORES = { neo4j: 'Neo4j', singlestore: 'SingleStore', yugabytedb: 'YugabyteDB', arangodb: 'ArangoDB' } as const
export type DatabaseStore = keyof typeof STORES
/** Another program can get it, too. */
export interface InDatabase {
  store: DatabaseStore
  settings: Record<string, unknown>
  secret: string
}
export const titleOf = ({ store }: Pick<InDatabase, 'store'>): string => STORES[store]
const PROGRAMS = (process.env.NEXGILE_INDEX_PROGRAMS ?? '').split(/[\s,]+/).filter((one) => one !== '')
export const areReal = PROGRAMS.length > 0

/** `url`: as the store says it, with the account in it. */
function inDatabase(store: DatabaseStore, url: string, account?: { user: string; password: string }): InDatabase {
  const { hostname, port, username, password, pathname, origin } = new URL(url)
  const common = { base: 'any', use: 'write', store, sign_in: 'password', user: account?.user ?? decodeURIComponent(username), at_once: 8 }
  const secret = account?.password ?? decodeURIComponent(password)
  if (store === 'arangodb') return { store, secret, settings: { ...common, url: origin, database: DATABASE, per_second: 1_000 } }
  return { store, secret, settings: { ...common, host: hostname, port: Number(port), database: store === 'yugabytedb' ? pathname.slice(1) : areReal && store === 'neo4j' ? 'neo4j' : DATABASE, tls: 'off' } }
}
/** The database in which the tests of an ArangoDB and a SingleStore work has to be there. */
async function makeDatabase(url: string, { user, password }: { user: string; password: string }): Promise<void> {
  await fetch(`${url}/_db/_system/_api/database`, { method: 'POST', headers: { authorization: `Basic ${btoa(`${user}:${password}`)}` }, body: JSON.stringify({ name: DATABASE }) })
}

export interface Databases {
  all: InDatabase[]
  close(): Promise<void>
}
async function theReal(): Promise<Databases> {
  const all: InDatabase[] = []
  for (const one of PROGRAMS) {
    const [store, url] = [one.slice(0, one.indexOf('=')) as DatabaseStore, one.slice(one.indexOf('=') + 1)]
    if (!Object.hasOwn(STORES, store)) continue
    const root = { user: 'root', password: 'local-word' }
    if (store === 'arangodb') await makeDatabase(url, root)
    if (store === 'singlestore') {
      const mysql = await import('mysql2/promise')
      const client = await mysql.createConnection({ uri: url })
      await client.query(`create database if not exists ${DATABASE}`).finally(() => client.end())
    }
    if (store === 'yugabytedb') await say(url, 'create extension if not exists vector')
    all.push(inDatabase(store, url, store === 'arangodb' ? root : undefined))
  }
  return { all, close: () => Promise.resolve() }
}
async function say(url: string, ...texts: string[]): Promise<void> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    for (const text of texts) await client.query(text)
  } finally {
    await client.end()
  }
}

/** A database in the PostgreSQL of the tests that belongs to an account of its own, and has pgvector. */
export async function databaseWithVectors(password: string): Promise<{ url: string; name: string; drop(): Promise<void> }> {
  const admin = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://127.0.0.1/postgres')
  const name = `nexgile_test_index_${crypto.randomUUID().slice(0, 8)}`
  await say(admin.href, `create role ${name} login password '${password}'`, `create database ${name} owner ${name}`)
  await say(Object.assign(new URL(admin), { pathname: `/${name}` }).href, 'create extension vector')
  return { name, url: `postgres://${name}:${encodeURIComponent(password)}@${admin.host}/${name}`, drop: () => say(admin.href, `drop database if exists ${name} with (force)`, `drop role if exists ${name}`) }
}

/** YugabyteDB is made of the PostgreSQL of the tests, and only where that has pgvector. */
export async function openDatabases(): Promise<Databases> {
  if (areReal) return theReal()
  const reader = { user: 'reader', password: 'made-up:word' }
  const [neo4j, singlestore, arangodb] = await Promise.all([startNeo4j(reader), startSingleStore(reader), startArango({ authorization: `Basic ${btoa(`${reader.user}:${reader.password}`)}` })])
  await makeDatabase(arangodb.url, reader)
  const all = [inDatabase('neo4j', neo4j.url), inDatabase('singlestore', singlestore.url), inDatabase('arangodb', arangodb.url, reader)]
  const closing: Array<() => unknown> = [() => neo4j.close(), () => singlestore.close(), () => arangodb.close()]
  if (await serverHasVector()) {
    const own = await databaseWithVectors(reader.password)
    const yugabytedb = await startYugabyte({ database: own.url })
    all.push(inDatabase('yugabytedb', yugabytedb.url))
    closing.push(async () => {
      await yugabytedb.close()
      await own.drop()
    })
  }
  return { all, async close() { for (const one of closing) await one() } }
}

export interface Placed {
  place: OwnIndexPlace
  /** How many searches have asked it. */
  asked(): number
  /** Every part of an index as it lies there. Null: there is no such index. */
  partsOf(index: string): Promise<Array<{ id: string; document: string; number: number; since: number; until: number; readers: string[] }> | null>
  close(): void
}
export function placeIn({ store, settings, secret }: InDatabase, areaId: string): Placed {
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: settings as unknown as CompanyIndexSettings, secret }) })
  let count = 0
  const around = { areaId, connection: 'vectors', timeoutMs: 60_000 }
  return {
    place: {
      connection: 'vectors', title: STORES[store], whose: `${STORES[store]} of the company`, place: `${store}/${String(settings.host ?? settings.url)}:${String(settings.port ?? '')}`, texts: false, names: ownNamesOf(store)!,
      run: <T>({ timeoutMs, signal, mayWrite }: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }, work: OwnWork<T>): Promise<T> => {
        if (!mayWrite) count++
        return lines.with(store, { ...around, timeoutMs, ...(signal && { signal }), ...(mayWrite && { mayWrite }) }, (one, line, ends) => work(one.own!, line, ends))
      },
    },
    asked: () => count,
    partsOf: (index) =>
      lines.with(store, around, async (one, line, signal) => {
        const look = await one.look(line, index, signal)
        const all = await one.some(line, { index, look, fields: { text: 'document' }, also: ['number', 'since', 'until', 'readers'] }, 20_000, signal)
        return all.map(({ id, values }) => ({ id, document: String(values.document), number: Number(values.number), since: Number(values.since), until: Number(values.until), readers: values.readers as string[] }))
      }).catch((error: { code?: string }) => {
        if (error.code === 'no_index') return null
        throw error
      }),
    close: () => lines.close(),
  }
}
