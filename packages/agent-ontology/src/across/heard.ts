/** What a source says, or why it says nothing: then the others go on. */
import type { Answer, NoAnswer } from '../checks/rows.ts'
import { SqlFailed } from '../from-sql/connection.ts'
import { ConnectionLost } from '../from-sql/describe.ts'

/** `lost`: it is away or stopped in the middle. `no_login`: its account or password does not count any more. */
export type NotHeard = NoAnswer | 'lost' | 'no_login'
/** PostgreSQL and Redshift, MySQL and MariaDB, SQL Server, Oracle. */
const NO_LOGIN: ReadonlySet<string> = new Set(['28000', '28P01', '1045', 'ER_ACCESS_DENIED_ERROR', '18456', '1017', 'ORA-01017'])

export async function heard<T>(asked: Promise<Answer<T>>): Promise<{ ok: true; value: T } | { ok: false; why: NotHeard }> {
  try {
    return await asked
  } catch (error) {
    if (error instanceof ConnectionLost) return { ok: false, why: 'lost' }
    if (error instanceof SqlFailed && NO_LOGIN.has(String(error.code))) return { ok: false, why: 'no_login' }
    throw error
  }
}
