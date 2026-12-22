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

/** What is missing and what to do about it, as one sentence for a log line; null when nothing is. */
export function vectorAdvice(support: VectorSupport): string | null {
  const off = 'search by meaning stays off and Knowledge is searched by words'
  if (support.state === 'ready') return null
  if (support.state === 'not_created')
    return `${off}: this database does not use the server's pgvector ${support.offered} yet; as a superuser (on a managed service, its admin user) run CREATE EXTENSION vector in it (${VECTOR_GUIDE})`
  const update = `ALTER EXTENSION vector UPDATE`
  if (support.state === 'too_old')
    return support.offered !== null && versionAtLeast(support.offered, VECTOR_MIN_VERSION)
      ? `${off}: this database uses pgvector ${support.created}, and ${VECTOR_MIN_VERSION} or later is needed; as a superuser run ${update} in it (${VECTOR_GUIDE})`
      : `${off}: this database uses pgvector ${support.created}, and ${VECTOR_MIN_VERSION} or later is needed; install it on the server, then as a superuser run ${update} in this database (${VECTOR_GUIDE})`
  return `${off}: the server has ${support.offered === null ? 'no pgvector' : `only pgvector ${support.offered}`}; install pgvector ${VECTOR_MIN_VERSION} or later on it, then as a superuser run CREATE EXTENSION vector in this database (${VECTOR_GUIDE})`
}
