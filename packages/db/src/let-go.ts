/**
 * A machine that loses its power says no goodbye. PostgreSQL waits for its next statement and keeps what its transactions have locked, for two
 * hours where nobody has set anything else, and whoever needs one of those rows waits as long. So a connection tells the server to let go sooner.
 * The other half, a server that vanished, is in pool.ts.
 */
import type { SQL } from 'bun'

/** How long a transaction may wait for its program: longer than one waits for anything while it holds a transaction. */
export const LET_GO_MS = 30_000

/**
 * What says it, as a part of a statement that runs once for each connection. What is stricter in the settings of the server stays.
 *
 * A session that waits for a row has to end sooner than the one that holds it. Otherwise it gets the row, for a program that is gone as well,
 * and holds it for the same time again.
 */
export const letGoSql = (ms = LET_GO_MS): string => {
  if (!Number.isSafeInteger(ms) || ms < 1) throw new TypeError(`A time to wait is a whole number of milliseconds, not ${ms}`)
  return `
  with ours (name, most) as (values
    ('idle_in_transaction_session_timeout', ${ms}),
    -- a sign of life after 10 seconds without a word, then every 5, and the end after 20 without an answer
    ('tcp_keepalives_idle', 10), ('tcp_keepalives_interval', 5), ('tcp_keepalives_count', 3), ('tcp_user_timeout', 20000),
    -- a session at work, or in line for a row, looks every 5 seconds whether its connection has ended. PostgreSQL on Windows cannot,
    -- and refuses the value. It calls itself "compiled by Visual C++" up to 16 and "on x86_64-windows, compiled by msvc" from 17 on
    ('client_connection_check_interval', case when version() ~* 'visual|mingw|windows|msvc' then null else 5000 end)
  ), looser as materialized (
    select ours.name, ours.most from ours join pg_settings s on s.name = ours.name where s.setting::bigint not between 1 and ours.most
  )
  select count(set_config(name, most::text, false)) from looser`
}

export const tellToLetGo = (connection: SQL, ms?: number): PromiseLike<unknown> => connection.unsafe(letGoSql(ms))
/** The name under which a connection keeps what the server itself says for a silent transaction: `pg_settings` takes about 4 ms to read, for each who asks. */
const SERVERS_OWN = 'app.server_lets_go'

/** The same as parts of another statement, which then also keeps what `staySilent` needs. */
export const letGoPart = (connection: SQL, ms?: number): SQL.Query<unknown> =>
  // The text is a constant of the program with one whole number in it, which `letGoSql` checks (OPS-05 custom rules).
  // nosemgrep: sql-built-from-strings
  connection.unsafe(`(${letGoSql(ms)}), set_config('${SERVERS_OWN}', (select reset_val from pg_settings where name = 'idle_in_transaction_session_timeout'), false)`)

/** For one transaction that is silent for longer than the others, on a connection that ran `letGoPart`. What is stricter in the settings of the server stays here too. */
export const staySilent = (tx: SQL, ms: number): PromiseLike<unknown> => tx`
  select set_config('idle_in_transaction_session_timeout',
    case when current_setting(${SERVERS_OWN})::bigint between 1 and ${ms} then current_setting(${SERVERS_OWN}) else ${String(ms)} end, true)`
