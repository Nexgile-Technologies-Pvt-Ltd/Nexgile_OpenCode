/** One connection to a database that does one thing at a time. It is opened when it is needed, and again after it broke. */
import { SqlFailed, type SqlConnection } from '@nexgile/agent-ontology/from-sql'

export interface Way<Driver> {
  connect(): Promise<Driver>
  close(driver: Driver): Promise<unknown> | void
  /** One query between the begin and the end of a transaction. Rejects with `SqlFailed` when the database refused it, and the connection is good. */
  run(driver: Driver, text: string, values: readonly (string | number)[]): Promise<Record<string, unknown>[]>
}

export function oneConnection<Driver>({ connect, close, run }: Way<Driver>): { connection: SqlConnection; close(): Promise<void> } {
  let open: Driver | null = null
  const end = async (): Promise<void> => {
    const last = open
    open = null
    if (last !== null) await Promise.resolve(close(last)).catch(() => {})
  }
  const ask = async (text: string, values: readonly (string | number)[]): Promise<Record<string, unknown>[]> => {
    open ??= await connect()
    try {
      return await run(open, text, values)
    } catch (error) {
      if (!(error instanceof SqlFailed)) await end()
      throw error
    }
  }
  let last: Promise<unknown> = Promise.resolve()
  return {
    connection: {
      query(text, values) {
        const next = last.then(() => ask(text, values), () => ask(text, values))
        last = next
        return next
      },
    },
    close: end,
  }
}
