/** The line to a PostgreSQL, and to a database that speaks as it does. */
import pg from 'pg'
import { IndexAway, type SqlLine, StoreProblem } from '../../search/stores/index.ts'
import { CallFailure, SIGN_IN_NEEDED } from '../failure.ts'
import { SqlFailure } from '../sql/failure.ts'
import { connect } from '../sql/postgres.ts'
import { secretOf } from '../sql/secret.ts'
import { type Around, readOnly } from './line.ts'
import { asDatabase, type Database, type Opening, Pool, USUAL_AT_ONCE } from './pool.ts'
import type { StoreName } from './settings.ts'

type Session = Awaited<ReturnType<typeof connect>> & { isCut: boolean }

/**
 * Vectors are asked for with a filter. Without this, an index gives what is nearest first and then takes out what does not fit, until next to
 * nothing is left. It is said in each transaction: behind a pooler the next one has another connection. A pgvector before 0.8.0 does not have
 * it, and refuses the name as soon as a connection has used a vector.
 */
const WITH_FILTERS = [['hnsw', 'ef_search', 'strict_order'], ['ivfflat', 'probes', 'relaxed_order']]
  .map(([index, always, order]) => `select set_config('${index}.iterative_scan', '${order}', true) where current_setting('${index}.${always}', true) is null or current_setting('${index}.iterative_scan', true) is not null`).join('; ')

/** YugabyteDB goes on by itself until it has enough. It looks at 40 parts at a time as it comes, and with so few it misses near ones. */
const LOOKS_AT = "select set_config('hnsw.ef_search', '200', true)"

/** Where it listens when the settings name no port. PostgreSQL has its own in its driver. */
const USUAL_PORTS: Partial<Record<StoreName, number>> = { yugabytedb: 5433 }

export class PostgresPool extends Pool<Session> implements Database<SqlLine> {
  private readonly begins: string

  constructor(private readonly opening: Opening) {
    super(opening.settings.at_once ?? USUAL_AT_ONCE)
    this.begins = opening.settings.store === 'yugabytedb' ? LOOKS_AT : WITH_FILTERS
  }
  protected async make(signal: AbortSignal): Promise<Session> {
    const { settings, password } = this.opening
    const secret = secretOf(asDatabase(settings), await password())
    const session: Session = { ...(await connect({ host: settings.host!, port: settings.port ?? USUAL_PORTS[settings.store], database: settings.database!, user: settings.user!, tls: settings.tls, ca: settings.ca }, secret, signal, {}, 'nexgile-runtime')), isCut: false }
    session.client.on('error', () => { session.isCut = true })
    session.client.on('end', () => { session.isCut = true })
    return session
  }
  protected stands({ isCut }: Session): boolean {
    return !isCut
  }
  protected end({ destroy }: Session): void {
    destroy()
  }

  with<T>(signal: AbortSignal, around: Around, title: string, work: (line: SqlLine) => Promise<T>): Promise<T> {
    return this.lent(signal, title, ({ client }) =>
      work({
        rows: async (text, values, asked, writes) => {
          if (writes && !around.mayWrite) throw readOnly(title)
          asked.throwIfAborted()
          // the database itself stops what goes on after nobody waits for it, and lets nothing be changed that was not said to change something
          await client.query(`begin${writes ? '' : ' read only'}; set local statement_timeout = ${Math.max(1, Math.round(around.timeoutMs))}; ${this.begins}`)
          try {
            const { rows } = await client.query<Record<string, unknown>>({ text, values: [...values], types: pg.types })
            await client.query('commit')
            return rows
          } catch (error) {
            await client.query('rollback').catch(() => undefined)
            throw writes && (error as { code?: unknown }).code === '42501' ? new StoreProblem('strange', `The account may not make a table in ${title}, or not change this one. Give it USAGE and CREATE on the schema in which it writes.`) : this.problem(error, title)
          }
        },
      }),
    )
  }
  problem(error: unknown, title: string): Error {
    return sqlProblem(error, title)
  }
}

/** Classes of PostgreSQL that can pass by themselves: the line, no more room, a program that ends it, and a restart. */
const PASSES = /^(08|53|57P0|55P03|40)/
const WORDS: Readonly<Record<string, (title: string) => string>> = {
  '42501': (title) => `The account may not read this table of ${title}. Give it SELECT on it.`,
  '42P01': (title) => `${title} has no such table, or it has gone.`,
  '42703': (title) => `A column that the settings name is not in the table of ${title} any more.`,
  '42704': (title) => `${title} has no type for vectors in this database. Its administrator switches it on there: create extension vector.`,
  '22000': (title) => `${title} cannot compare the vector: the ones in the table have another number of numbers.`,
}
function sqlProblem(error: unknown, title: string): Error {
  if (error instanceof SqlFailure && error.code === 'no_login') return new IndexAway(SIGN_IN_NEEDED, error.message, false)
  if (error instanceof SqlFailure || error instanceof CallFailure) return new IndexAway(error.code, error.message, !['bad_connection', 'no_login'].includes(error.code))
  const { code } = error as { code?: unknown }
  if (typeof code !== 'string' || !/^[0-9A-Z]{5}$/.test(code)) return error as Error
  if (code === '57014') return new IndexAway('timeout', `${title} took too long for the search, and ended it.`, true)
  if (code === '28P01' || code === '28000') return new IndexAway('sign_in_needed', `${title} does not accept the account or its password.`, false)
  if (PASSES.test(code)) return new IndexAway('away', `${title} takes no question at the moment (${code}).`, true)
  // its own message can hold a value that was searched
  const words = WORDS[code]?.(title) ?? `${title} refused the question (${code}). Its own log says why.`
  return new StoreProblem(code === '42P01' ? 'no_index' : code === '42703' ? 'no_field' : 'strange', words)
}
