/**
 * The handbook of a large company, in a vector store that it runs itself (END-4, #2214): one PostgreSQL with pgvector, and in it up to a million parts with
 * their words, their vectors and who may see them. The Runtime only reads there (docs/agents/company-index.md).
 *
 * It takes about 25 minutes to fill for a million parts, so its container can stay for the next run: `AGENTS_LOAD_KEEP_BASE=1`.
 */
import { SQL } from 'bun'
import { RARE, VECTOR_SIZE, vectorOf } from './company.ts'
import { Container, freePort, IMAGES } from './container.ts'
import { until } from './installation.ts'

const AT_ONCE = 20_000
/** Who reads the handbook. Nobody else is known there. */
const READER = 'reader'
const WORDS_IN_A_PART = 60
export const TABLE = 'handbook'

export interface CompanyBase {
  host: string
  port: number
  user: string
  password: string
  parts: number
  /** It is gone for so long, as when its machine loses the power, and answers again when this is over. */
  away(ms: number): Promise<void>
  close(): Promise<void>
}

/** `keep`: the container stays, and a later run with as many parts takes it. */
export async function openCompanyBase({ parts, keep = false, log = () => {} }: { parts: number; keep?: boolean; log?: (line: string) => void }): Promise<CompanyBase> {
  const name = keep ? `agents-handbook-${parts}` : `agents-handbook-${crypto.randomUUID().slice(0, 8)}`
  // nobody else reaches it, and nothing in it is real
  const password = keep ? 'made-up-handbook' : crypto.randomUUID()
  // all of an index over vectors has to fit in here, or its build takes many times as long: 2.1 GB for a million of them
  const megabytes = Math.max(128, Math.ceil(parts * 0.0023))
  const container = new Container(name)
  if (keep && (await container.isThere())) await container.start()
  else {
    await Container.run(name, [
      '--publish', `127.0.0.1:${await freePort()}:5432`, '--shm-size', `${megabytes + 700}m`, '--env', `POSTGRES_PASSWORD=${password}`, IMAGES.postgres,
      '-c', 'shared_buffers=512MB', '-c', `maintenance_work_mem=${megabytes}MB`, '-c', 'max_wal_size=8GB', '-c', 'synchronous_commit=off',
    ])
  }
  const close = async (): Promise<void> => void (await (keep ? container.stop() : container.remove()))
  try {
    const port = await container.portOf(5432)
    const url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`
    const answers = () =>
      until('the handbook', async () => {
        const sql = new SQL(url, { max: 1, connectionTimeout: 2 })
        return sql`select 1`.then(() => true, () => false).finally(() => sql.close().catch(() => {}))
      }, 120_000)
    await answers()
    const away = async (ms: number): Promise<void> => {
      await container.goneFor(ms)
      await answers()
    }
    const sql = new SQL(url, { max: 1 })
    try {
      const [{ is }] = (await sql`select to_regclass('handbook_is_whole') is not null as is`) as [{ is: boolean }]
      if (!is) await fill(sql, parts, password, log)
    } finally {
      await sql.close()
    }
    return { host: '127.0.0.1', port, user: READER, password, parts, away, close }
  } catch (err) {
    await close()
    throw err
  }
}

/** The server makes the rows itself: nothing travels, and the same number gives the same part each time. */
async function fill(sql: SQL, parts: number, password: string, log: (line: string) => void): Promise<void> {
  await sql.unsafe('create extension if not exists vector')
  await sql.unsafe(`drop table if exists ${TABLE}`)
  await sql.unsafe(`create table ${TABLE} (id bigint primary key, title text not null, content text not null, groups text[] not null, embedding vector(${VECTOR_SIZE}) not null)`)
  await sql.unsafe('select setseed(0.2214)')
  // things lie near to each other as in real texts: 500 middles, and each part lies around one of them
  await sql.unsafe(`create temp table middles as select m, array_agg(random() * 2 - 1 order by n)::real[] as at from generate_series(1, 500) m, generate_series(1, ${VECTOR_SIZE}) n group by m`)
  // and a part with a rare word means what a question with it means
  await sql.unsafe(`create temp table meanings as select m, at::real[] from unnest(array[${RARE.map((word) => `'{${vectorOf(word).join(',')}}'`).join(', ')}]) with ordinality as one (at, m)`)
  for (let from = 1; from <= parts; from += AT_ONCE) {
    const to = Math.min(parts, from + AT_ONCE - 1)
    await sql.unsafe(`
      insert into ${TABLE}
      select n, 'Page ' || (n / 100),
        (select string_agg('w' || floor(20000 ^ random())::int, ' ') from generate_series(1, ${WORDS_IN_A_PART}) where n = n) || case when n % 47 = 0 then ' ' || ('{${RARE.join(',')}}'::text[])[1 + (n / 47) % ${RARE.length}] else '' end,
        array[case when n % 100 = 0 then 'board' else 'everybody' end],
        (select array_agg(one + (random() - 0.5) * 0.6)::real[] from unnest(coalesce(meanings.at, middles.at)) one)::vector(${VECTOR_SIZE})
      from generate_series(${from}, ${to}) n join middles on middles.m = 1 + n % 500 left join meanings on n % 47 = 0 and meanings.m = 1 + (n / 47) % ${RARE.length}`)
    if (to % 100_000 === 0) log(`${to.toLocaleString('en-US')} parts of the handbook are written`)
  }
  await sql.unsafe(`create index on ${TABLE} using gin (to_tsvector('simple', content))`)
  await sql.unsafe(`create index on ${TABLE} using gin (groups)`)
  log('the index over the vectors begins')
  await sql.unsafe(`create index on ${TABLE} using hnsw (embedding vector_cosine_ops)`)
  await sql.unsafe(`create role ${READER} login password '${password}'`)
  await sql.unsafe(`grant select on ${TABLE} to ${READER}`)
  await sql.unsafe(`vacuum analyze ${TABLE}`)
  await sql.unsafe('create table handbook_is_whole ()')
}
