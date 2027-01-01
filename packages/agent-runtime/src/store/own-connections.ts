/**
 * Whether a program at this address has connections of its own. A pooler in transaction mode, such as the one of Azure at port 6432, gives
 * each transaction any free connection of the server. The locks of an update, the role of the engine and its promise that a commit is on the
 * disk belong to a connection: they would be lost or go to somebody else, and nothing would fail.
 */
import { SQL, type TransactionSQL } from 'bun'
import { openingError, StoreError } from './errors.ts'

/**
 * One client writes a mark on its connection, and a second one takes a connection for a transaction. Behind such a pooler that is the one with
 * the mark, or the first client gets another one then, or at one of the next two questions: also when the pooler has just two that are free,
 * and whether it gives out the one that became free first or last. While many others ask at the same moment, each answer can be as it would be
 * without a pooler once in a while. So it is looked at three times.
 */
export async function assertOwnConnections(url: string): Promise<void> {
  const [one, other] = [url, url].map((address) => new SQL(address, { max: 1, connectionTimeout: 5 })) as [SQL, SQL]
  // `simple`: such a pooler may not know the statements that the driver prepares for every other question
  const markOf = async (sql: SQL | TransactionSQL) => ((await sql`select current_setting('agent_runtime.connection', true) as mark`.simple()) as Array<{ mark: string | null }>)[0]!.mark
  try {
    const [{ mark }] = (await one`select set_config('agent_runtime.connection', gen_random_uuid()::text, false) as mark`.simple()) as [{ mark: string }]
    const isElsewhere = async () => (await markOf(one)) !== mark
    let areShared = false
    for (let look = 0; look < 3 && !areShared; look++) {
      areShared = (await other.begin(async (tx) => (await markOf(tx)) === mark || (await isElsewhere()))) || (await isElsewhere()) || (await isElsewhere())
    }
    if (areShared) {
      throw new StoreError(
        'shared_connections',
        'The address of the database leads to a pooler that gives each transaction another connection, such as PgBouncer in transaction mode. Then the locks and the settings of a connection are lost. Take the address of the server itself (on Azure port 5432, not 6432), or a pooler in session mode.',
      )
    }
  } catch (err) {
    throw openingError(err, 'open')
  } finally {
    await Promise.all([one, other].map((sql) => sql.close().catch(() => {})))
  }
}
