/** The line to a MongoDB, which has a protocol of its own. Its driver keeps the connections. */
import { MongoClient, type MongoClientOptions, MongoServerError } from 'mongodb'
import { type CommandLine, IndexAway, StoreProblem } from '../../search/stores/index.ts'
import { within } from '../deadline.ts'
import { type Around, readOnly } from './line.ts'
import { type Database, IDLE_MS, type Opening, USUAL_AT_ONCE } from './pool.ts'
import { wayOf } from './settings.ts'

export class MongoPool implements Database<CommandLine> {
  private client: Promise<MongoClient> | null = null
  constructor(private readonly opening: Opening) {}

  with<T>(signal: AbortSignal, around: Around, title: string, work: (line: CommandLine) => Promise<T>): Promise<T> {
    const { database: usual } = this.opening.settings
    return within(this.lent((client) =>
      work({
        async run(command, asked, { database = usual, writes, takes = [] } = {}) {
          if (writes && !around.mayWrite) throw readOnly(title)
          try {
            return (await client.db(database).command({ ...command, maxTimeMS: Math.max(1, Math.round(around.timeoutMs)) }, { signal: asked })) as Record<string, unknown>
          } catch (error) {
            const { code } = error as { code?: unknown }
            if (error instanceof MongoServerError && typeof code === 'number' && takes.includes(code)) return { ok: 0, code }
            throw error
          }
        },
      }),
    ), signal)
  }
  problem(error: unknown, title: string): Error {
    return mongoProblem(error, title)
  }

  private async lent<T>(work: (client: MongoClient) => Promise<T>): Promise<T> {
    this.client ??= this.connect()
    const { client } = this
    client.catch(() => {
      if (this.client === client) this.client = null
    })
    return work(await client)
  }

  private async connect(): Promise<MongoClient> {
    const { settings, password } = this.opening
    const isMachine = wayOf(settings.sign_in) === 'machine'
    const options: MongoClientOptions = {
      maxPoolSize: settings.at_once ?? USUAL_AT_ONCE, minPoolSize: 0, maxIdleTimeMS: IDLE_MS, serverSelectionTimeoutMS: 5_000, connectTimeoutMS: 5_000, appName: 'nexgile-runtime', retryReads: true, retryWrites: true,
      ...(isMachine
        ? { authMechanism: 'MONGODB-OIDC' as const, authMechanismProperties: { OIDC_CALLBACK: async () => ({ accessToken: await password() }) } }
        : { auth: { username: settings.user!, password: await password() }, authSource: 'admin' }),
      tls: settings.tls !== 'off',
      ...(settings.ca !== undefined && { ca: settings.ca }),
    }
    // without a port it is the name of a cluster, and its machines stand in the DNS
    const address = settings.port === undefined ? `mongodb+srv://${settings.host!}` : `mongodb://${settings.host!}:${settings.port}/?directConnection=true`
    return new MongoClient(address, options).connect()
  }

  close(): void {
    void this.client?.then((client) => client.close(true)).catch(() => undefined)
    this.client = null
  }
}

/**
 * What a server answers that starts, stops or hands over, and while it has no line to its program that searches: that one is a program of its own, which also starts again
 * by itself. The driver asks once more for some of them; what is left passes in a moment.
 */
const PASSES = new Set([6, 7, 89, 90, 91, 133, 134, 189, 9001, 10107, 11600, 11602, 13435, 13436])

function mongoProblem(error: unknown, title: string): Error {
  if (error instanceof StoreProblem || error instanceof IndexAway || !(error instanceof Error)) return error as Error
  const { code, name, message } = error as Error & { code?: unknown }
  if (code === 18 || code === 8000 || /auth/i.test(name) || /authentication failed|bad auth/i.test(message)) return new IndexAway('sign_in_needed', `${title} does not accept the account or its password.`, false)
  if (code === 13) return new StoreProblem('strange', `The account may not do this in ${title}. It needs the right to read the collection.`)
  if (code === 50 || code === 262) return new IndexAway('timeout', `${title} took too long for the search, and ended it.`, true)
  if (error instanceof MongoServerError && PASSES.has(Number(code))) return new IndexAway('not_reachable', `${title} or its part that searches is just starting or stopping.`, true)
  if (error instanceof MongoServerError) return new StoreProblem('strange', `${title} refused the question (number ${typeof code === 'number' ? code : 'unknown'}). Its own log says why.`)
  if (/ServerSelection|Network|Timeout|Topology/i.test(name)) return new IndexAway('not_reachable', `${title} cannot be reached.`, true)
  return error
}
