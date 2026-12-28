import type { Duplex } from 'node:stream'
import { Client } from 'pg'

/** A quiet connection says something after this time: firewalls and load balancers forget one after some minutes, and tell nobody. */
export const QUIET_MS = 30_000
const ANSWER_MS = 5_000
const GOODBYE_MS = 1_000

/** Waits for `work`, but no longer than this. */
export async function atMost(ms: number, work: Promise<unknown>): Promise<void> {
  const late = Promise.withResolvers<void>()
  const timer = setTimeout(late.resolve, ms)
  try {
    await Promise.race([work, late.promise])
  } finally {
    clearTimeout(timer)
  }
}

/** Ends a connection. On a line that is dead the goodbye gets no answer either. */
export async function hangUp(client: Client): Promise<void> {
  await atMost(GOODBYE_MS, client.end().catch(() => {}))
  ;(client as unknown as { connection: { stream: Duplex } }).connection.stream.destroy()
}

export interface EarOptions {
  databaseUrl: string
  /** Its name in `pg_stat_activity`. */
  name: string
  channel: string
  heard(payload: string | undefined): void
}

/**
 * One connection that hears what is said on a channel of the database. When it ends, somebody has to call `listen` again: who uses it looks into
 * the database from time to time anyway, because nothing is said again to those who were not there.
 */
export class Ear {
  private client: Client | undefined
  private beginning: Promise<void> | undefined
  private isClosed = false

  constructor(private readonly options: EarOptions) {}

  /** Whether it hears what is said now. */
  get isListening(): boolean {
    return this.client !== undefined
  }

  /** Nothing when it listens already. Rejects when the server is away, or lets nobody listen, such as a read-only copy. */
  async listen(): Promise<void> {
    if (this.client || this.isClosed) return
    // who asks while it begins waits for the same connection: of two, each message would be heard twice
    this.beginning ??= this.begin().finally(() => (this.beginning = undefined))
    await this.beginning
  }

  private async begin(): Promise<void> {
    const { databaseUrl, name, channel, heard } = this.options
    const client = new Client({
      connectionString: databaseUrl, application_name: name, connectionTimeoutMillis: ANSWER_MS, query_timeout: ANSWER_MS, keepAlive: true, keepAliveInitialDelayMillis: QUIET_MS,
    })
    let isOver = false
    const over = (): void => {
      if (this.client === client) this.client = undefined
      if (!isOver) void hangUp(client)
      isOver = true
    }
    client.on('error', over)
    client.on('end', over)
    client.on('notification', ({ payload }) => heard(payload))
    try {
      await client.connect()
      await client.query(`listen ${channel}`)
    } catch (err) {
      over()
      throw err
    }
    if (this.isClosed) over()
    else if (!isOver) this.client = client
  }

  async close(): Promise<void> {
    this.isClosed = true
    if (this.client) await hangUp(this.client)
  }
}
