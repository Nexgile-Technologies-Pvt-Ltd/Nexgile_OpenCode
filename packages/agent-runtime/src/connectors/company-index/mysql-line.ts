/** The line to a SingleStore, which speaks as MySQL does. */
import type { Connection, RowDataPacket } from 'mysql2'
import { IndexAway, type SqlLine, StoreProblem } from '../../search/stores/index.ts'
import { CallFailure, SIGN_IN_NEEDED } from '../failure.ts'
import { SqlFailure } from '../sql/failure.ts'
import { close, connect, connectFailure } from '../sql/mysql.ts'
import { secretOf } from '../sql/secret.ts'
import { type Around, readOnly } from './line.ts'
import { asDatabase, cutOff, type Database, type Opening, Pool, USUAL_AT_ONCE } from './pool.ts'

/** What the driver takes beside a text. */
type Asked = Array<string | number | Buffer | null>
interface Session { connection: Connection; /** It works on a question at the moment. */ isBusy: boolean; isCut: boolean }

/** Every answer as rows with names, a day as its text, and JSON as what it says. */
const AS_ROWS = { rowsAsArray: false, jsonStrings: false, bigNumberStrings: false, multipleStatements: false, maxPreparedStatements: 100 }
/** For the helper that ends a question over there. */
const CANCEL_MS = 2_000

export class MysqlPool extends Pool<Session> implements Database<SqlLine> {
  constructor(private readonly opening: Opening) {
    super(opening.settings.at_once ?? USUAL_AT_ONCE)
  }
  private async another(signal: AbortSignal): Promise<Connection> {
    const { settings: { host, port, database, user, tls, ca }, password } = this.opening
    return connect({ host: host!, database: database!, user: user!, ...(port !== undefined && { port }), ...(tls !== undefined && { tls }), ...(ca !== undefined && { ca }) }, secretOf(asDatabase(this.opening.settings), await password()), signal, AS_ROWS)
  }
  protected async make(signal: AbortSignal): Promise<Session> {
    const session: Session = { connection: await this.another(signal), isBusy: false, isCut: false }
    for (const event of ['error', 'end']) session.connection.on(event, () => { session.isCut = true })
    return session
  }
  protected stands({ isCut }: Session): boolean {
    return !isCut
  }
  protected end({ connection, isBusy, isCut }: Session): void {
    // it would go on with a question although nobody hears the answer
    if (isBusy && !isCut) void this.stop(connection.threadId)
    close(connection)
  }
  private async stop(id: number | null): Promise<void> {
    if (id === null) return
    try {
      const helper = await this.another(AbortSignal.timeout(CANCEL_MS))
      const timer = setTimeout(() => close(helper), CANCEL_MS)
      await new Promise<void>((resolve) => helper.query(`kill query ${Number(id)}`, () => resolve()))
      clearTimeout(timer)
      close(helper)
    } catch {
      // then it comes to its end by itself
    }
  }

  with<T>(signal: AbortSignal, around: Around, title: string, work: (line: SqlLine) => Promise<T>): Promise<T> {
    return this.lent(signal, title, (session) =>
      work({
        rows: async (text, values, asked, writes) => {
          if (writes && !around.mayWrite) throw readOnly(title)
          asked.throwIfAborted()
          session.isBusy = true
          try {
            return await new Promise<RowDataPacket[]>((resolve, reject) => {
              const done = (error: Error | null, rows: RowDataPacket[]): void => (error ? reject(error) : resolve(Array.isArray(rows) ? rows : []))
              // the text goes there first, and the values behind it. What changes a table can only be sent as it is, and has no values
              if (values.length > 0) session.connection.execute<RowDataPacket[]>({ sql: text, values: values.map((value) => (value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value)) as Asked }, done)
              else session.connection.query<RowDataPacket[]>({ sql: text }, done)
            })
          } catch (error) {
            throw this.problem(error, title)
          } finally {
            if (!asked.aborted) session.isBusy = false
          }
        },
      }),
    )
  }
  problem(error: unknown, title: string): Error {
    return mysqlProblem(error, title)
  }
}

/** What passes by itself: too many connections, a lock, a machine of the cluster that is away or comes back, no more room for the moment, and a restart. */
const PASSES: readonly number[] = [1040, 1053, 1203, 1205, 1213, 1226, 1712, 1720, 1735, 1772, 1773, 1777]
const WORDS: Readonly<Record<number, readonly [StoreProblem['code'], (title: string) => string]>> = {
  1054: ['no_field', (title) => `A column that the settings name is not in the table of ${title} any more.`],
  1142: ['strange', (title) => `The account may not do this with the table of ${title}. To read it needs SELECT, and to write SELECT, INSERT, UPDATE, DELETE, CREATE and DROP on its database.`],
  1146: ['no_index', (title) => `${title} has no such table, or it has gone.`],
  1940: ['cannot', (title) => `${title} cannot compare the vector: the ones in the table have another number of numbers.`],
  1193: ['cannot', (title) => `This is a MySQL and not a ${title}. It has no index over vectors that the Runtime knows.`],
}
function mysqlProblem(error: unknown, title: string): Error {
  if (error instanceof SqlFailure && error.code === 'no_login') return new IndexAway(SIGN_IN_NEEDED, error.message, false)
  if (error instanceof SqlFailure || error instanceof CallFailure) return new IndexAway(error.code, error.message, !['bad_connection', 'no_login'].includes(error.code))
  const { errno, code: name } = error as { errno?: unknown; code?: unknown }
  if (!(error instanceof Error) || error instanceof IndexAway || error instanceof StoreProblem || error.name === 'AbortError' || error.name === 'TimeoutError') return error as Error
  if (['PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'EPIPE'].includes(String(name))) return cutOff(title)
  if (typeof errno !== 'number' || errno < 1000) return 'code' in error ? mysqlProblem(connectFailure(error), title) : error
  if (errno === 1317) return new IndexAway('timeout', `${title} took too long for the search, and ended it.`, true)
  if (PASSES.includes(errno)) return new IndexAway('away', `${title} takes no question at the moment (${errno}).`, true)
  // its own message can hold a value that was searched
  const [code, words] = WORDS[errno] ?? ['strange', () => `${title} refused the question (${errno}). Its own log says why.`]
  return new StoreProblem(code, words(title))
}
