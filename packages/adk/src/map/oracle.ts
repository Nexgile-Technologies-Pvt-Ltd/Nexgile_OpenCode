/** Opens an Oracle for the drafts, in Node.js. It is only read: how, says docs/agents/business-map.md. No program of Oracle is needed on this machine. */
import { oracleRows } from '@nexgile/agent-ontology/checks'
import { ConnectionLost, hostAddress, ORACLE_FORMS, oracleConnectText, oracleFailure, oracleReader, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { KEPT_IN_ORACLE, lostInOracle } from '@nexgile/agent-ontology/questions'
import type { BindParameters, Connection, ExecuteOptions } from 'oracledb'
import { whyNoAnswer } from '../why-no-answer.ts'
import type { OpenedDatabase } from './database.ts'
import { oneConnection } from './one-connection.ts'

type FetchTypeHandler = NonNullable<ExecuteOptions['fetchTypeHandler']>
/** For a second after a table was made or emptied, Oracle gives none of its rows to a transaction that only reads. So often it is asked again. */
const SETTLED_WITHIN = 6

const load = async () => (await import('oracledb')).default

export function openOracle(url: string, name: string, timeoutMs: number): OpenedDatabase {
  const { user, password, ...address } = hostAddress(url)
  // one connection after the other, and what the database does with a letter stays the same
  let now: Connection | undefined
  const lost = lostInOracle(async (signs) => (await now!.execute<[string]>(KEPT_IN_ORACLE, [signs])).rows![0]![0])
  const { connection, close } = oneConnection<Connection>({
    async connect() {
      const { getConnection } = await load()
      try {
        const made = await getConnection({ user, password, connectString: oracleConnectText(address, timeoutMs / 1000) })
        made.callTimeout = timeoutMs
        made.module = 'nexgile-agents'
        await made.execute(ORACLE_FORMS)
        return made
      } catch (err) {
        const failure = oracleFailure(err as Error)
        if (!(failure instanceof ConnectionLost)) throw failure
        const code = /\b(?:E[A-Z]{5,}|(?:[A-Z]+_)*(?:CERT|SELF_SIGNED|UNABLE_TO)[A-Z_]*)\b/.exec((err as Error).message)?.[0] ?? (err as { code?: string }).code ?? 'no code'
        throw new ConnectionLost(`Cannot reach the database: ${whyNoAnswer(code)} (${code}).`, { cause: err })
      }
    },
    close: (made) => made.close({ drop: true }),
    async run(made, text, values) {
      const { OUT_FORMAT_OBJECT, DB_TYPE_NUMBER, DB_TYPE_CLOB, DB_TYPE_NCLOB, DB_TYPE_LONG, DB_TYPE_NVARCHAR, STRING } = await load()
      // a number keeps each of its digits as a text, and a long text comes as one
      const texts = new Set<unknown>([DB_TYPE_NUMBER, DB_TYPE_CLOB, DB_TYPE_NCLOB, DB_TYPE_LONG])
      const fetchTypeHandler: FetchTypeHandler = ({ dbType }) => (texts.has(dbType) ? { type: STRING } : undefined) as ReturnType<FetchTypeHandler>
      now = made
      for (let left = SETTLED_WITHIN; ; left--) {
        try {
          await made.execute('set transaction read only')
          const isLost = await lost(values)
          const beside = values.map((value) => (isLost(value) ? { val: value, type: DB_TYPE_NVARCHAR } : value)) as BindParameters
          return (await made.execute<Record<string, unknown>>(text, beside, { outFormat: OUT_FORMAT_OBJECT, maxRows: 0, fetchArraySize: 500, fetchTypeHandler })).rows ?? []
        } catch (err) {
          const failure = oracleFailure(err as Error)
          if (left === 0 || !(failure instanceof SqlFailed) || failure.code !== 'ORA-01466') throw failure
        } finally {
          await made.rollback().catch(() => {})
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    },
  })
  return { reader: oracleReader(connection, name), rows: oracleRows(connection), close }
}
