/**
 * pgvector, the PostgreSQL extension search by meaning needs (LNG-1, docs/adr/0021-search-by-meaning.md).
 *
 * Its control file does not mark it as trusted, so only a superuser (on a managed service, the admin user) may create
 * it, and no migration can: `nexgile_migrator` is neither. Each environment's setup creates it (infra/db/bootstrap-roles.sql;
 * in development and test the migration runner, whose user is a superuser there). A database without it, or with one
 * older than VECTOR_MIN_VERSION, stays correct: every migration runs, search by meaning is off, and `vectorAdvice` is
 * what the migration task, the service and `bun run local:dev` say about it.
 */

export const VECTOR_EXTENSION = 'vector'
/** The first version with iterative index scans, which a search needs that leaves out rows the person may not read. */
export const VECTOR_MIN_VERSION = '0.8.0'
/** The guide `vectorAdvice` names. */
export const VECTOR_GUIDE = 'docs/cloud/database.md, "Search by meaning"'

export type VectorState =
  /** Created in this database, new enough. */
  | 'ready'
  /** Created in this database, older than VECTOR_MIN_VERSION. */
  | 'too_old'
  /** The server has a version new enough, and this database does not use it yet. */
  | 'not_created'
  /** The server has none, or only one that is too old. */
  | 'not_installed'

export interface VectorSupport {
  state: VectorState
  /** The version this database uses; null when the extension is not created in it. */
  created: string | null
  /** The version the server's files offer; null when it has none. */
  offered: string | null
}

/** Whether version `a` is `min` or later ('0.10.0' is later than '0.8.0'). What is no number counts as 0. */
export function versionAtLeast(a: string, min: string): boolean {
  const parts = (v: string) => v.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0)
  const [x, y] = [parts(a), parts(min)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d > 0
  }
  return true
}

export function vectorSupportOf(row: { created: string | null; offered: string | null }): VectorSupport {
  const { created, offered } = row
  if (created !== null) return { state: versionAtLeast(created, VECTOR_MIN_VERSION) ? 'ready' : 'too_old', created, offered }
  return { state: offered !== null && versionAtLeast(offered, VECTOR_MIN_VERSION) ? 'not_created' : 'not_installed', created, offered }
}

/** A connection or a transaction to ask on: both catalog views are readable by every role. */
type Ask = (strings: TemplateStringsArray, ...values: never[]) => PromiseLike<unknown>

export async function readVectorSupport(sql: Ask): Promise<VectorSupport> {
  const [row] = (await sql`
    select (select extversion from pg_extension where extname = 'vector') as created,
      (select default_version from pg_available_extensions where name = 'vector') as offered`) as Array<{ created: string | null; offered: string | null }>
  return vectorSupportOf(row ?? { created: null, offered: null })
}

/** What a search does without pgvector, and the guide that says how to get it. */
export interface WithoutVector {
  off: string
  guide: string
}
const OF_SPECS: WithoutVector = { off: 'search by meaning stays off and Knowledge is searched by words', guide: VECTOR_GUIDE }

/** What is missing and what to do about it, as one sentence for a log line; null when nothing is. */
export function vectorAdvice(support: VectorSupport, { off, guide }: WithoutVector = OF_SPECS): string | null {
  if (support.state === 'ready') return null
  if (support.state === 'not_created')
    return `${off}: this database does not use the server's pgvector ${support.offered} yet; as a superuser (on a managed service, its admin user) run CREATE EXTENSION vector in it (${guide})`
  const update = `ALTER EXTENSION vector UPDATE`
  if (support.state === 'too_old')
    return support.offered !== null && versionAtLeast(support.offered, VECTOR_MIN_VERSION)
      ? `${off}: this database uses pgvector ${support.created}, and ${VECTOR_MIN_VERSION} or later is needed; as a superuser run ${update} in it (${guide})`
      : `${off}: this database uses pgvector ${support.created}, and ${VECTOR_MIN_VERSION} or later is needed; install it on the server, then as a superuser run ${update} in this database (${guide})`
  return `${off}: the server has ${support.offered === null ? 'no pgvector' : `only pgvector ${support.offered}`}; install pgvector ${VECTOR_MIN_VERSION} or later on it, then as a superuser run CREATE EXTENSION vector in this database (${guide})`
}

/** The vectors' table (migration 0175), and the lengths its vectors have: 384 for ADR 0021's model and its smaller one. */
const VECTOR_TABLE = 'knowledge_chunk_vectors'
export const VECTOR_LENGTHS: readonly number[] = [384]

/** A table with vectors in its column `embedding` (real[]), and the lengths of which it holds many. The Runtime of agents has one of its own (#1994). */
export interface VectorTable {
  name: string
  lengths: readonly number[]
  /**
   * How closely the index ties each vector to others: how many neighbours it has, and among how many they are chosen when it is written. Without
   * it, what pgvector takes by itself. An index that was made with other numbers is made again.
   */
  ties?: { neighbours: number; chosenFrom: number }
}
const KNOWLEDGE: VectorTable = { name: VECTOR_TABLE, lengths: VECTOR_LENGTHS }

/** The index that finds the nearest vectors of a length. */
export const vectorIndexName = (length: number, table = VECTOR_TABLE) => `${table}_near_${length}`

/** Reserved connection of the migration runner. */
type Runner = Ask & { unsafe(sql: string): PromiseLike<unknown> }

/** An index that is not there, was left unfinished, or was made with other ties. */
export interface MissingVectorIndex {
  name: string
  table: string
  length: number
  ties?: VectorTable['ties']
  /** One of this name has to go first. */
  isInTheWay: boolean
}

export async function missingVectorIndexes(conn: Ask, { name: table, lengths, ties }: VectorTable = KNOWLEDGE): Promise<MissingVectorIndex[]> {
  const [found] = (await conn`select to_regclass(${`public.${table}` as never}) is not null as there`) as Array<{ there: boolean }>
  if (!found?.there) return []
  const existing = (await conn`
    select c.relname as name, i.indisvalid as valid, coalesce(c.reloptions, '{}')::text[] as options from pg_index i join pg_class c on c.oid = i.indexrelid
    where i.indrelid = to_regclass(${`public.${table}` as never})`) as Array<{ name: string; valid: boolean; options: string[] }>
  const options = optionsOf(ties)
  return lengths.flatMap((length) => {
    const name = vectorIndexName(length, table)
    const known = existing.find((x) => x.name === name)
    if (known?.valid && known.options.join() === options.join()) return []
    return [{ name, table, length, ...(ties && { ties }), isInTheWay: known !== undefined }]
  })
}

const optionsOf = (ties: VectorTable['ties']): string[] => (ties ? [`m=${ties.neighbours}`, `ef_construction=${ties.chosenFrom}`] : [])

/** Makes one that is missing, without holding up anyone who writes. One that is stopped in the middle stays there unfinished, and is missing. */
export async function makeVectorIndex(conn: Runner, { name, table, length, ties, isInTheWay }: MissingVectorIndex): Promise<void> {
  const options = optionsOf(ties)
  // `name`, `table`, `length` and `options` are constants of the program, not input (OPS-05 custom rules).
  // nosemgrep: sql-built-from-strings
  if (isInTheWay) await conn.unsafe(`drop index concurrently if exists public.${name}`)
  // nosemgrep: sql-built-from-strings
  await conn.unsafe(`create index concurrently ${name} on public.${table} using hnsw ((embedding::halfvec(${length})) halfvec_cosine_ops) ${options.length > 0 ? `with (${options.join(', ')}) ` : ''}where cardinality(embedding) = ${length}`)
}

/**
 * Makes the index over the vectors of each length where it is missing, without holding up anyone who writes, and
 * answers which it made. No migration can: it needs pgvector, which may come to a database long after its migrations.
 * So the runner does this at the end of every run; an index a stopped run left unfinished is made again.
 */
export async function ensureVectorIndexes(conn: Runner, table: VectorTable = KNOWLEDGE): Promise<string[]> {
  const missing = await missingVectorIndexes(conn, table)
  for (const one of missing) await makeVectorIndex(conn, one)
  return missing.map(({ name }) => name)
}
