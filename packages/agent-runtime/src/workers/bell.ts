/**
 * What the programs of one database tell each other about workers: something was asked, or has ended. It only wakes who waits, and each
 * looks into the database then. Behind a pooler that cannot listen, and when a message was lost, the look every two seconds is enough.
 */
import { Client } from 'pg'
import { WORKERS_CHANNEL } from '../store/index.ts'

export interface BellDeps {
  databaseUrl: string
  /** How long after one look the next one begins. */
  lookEveryMs: number
  /** What another program or this one said. */
  heard(message: unknown): void
  /** Looks for everything that somebody waits for. */
  look(): Promise<void>
}

export class Bell {
  private client: Client | null = null
  private timer: NodeJS.Timeout | undefined
  private looking: Promise<void> = Promise.resolve()
  private isStopped = false

  constructor(private readonly deps: BellDeps) {}

  start(): void {
    this.looking = this.next()
  }

  private async next(): Promise<void> {
    // one without the other: behind a pooler that cannot listen, the look is what is left. What fails is tried again by the next one
    await this.deps.look().catch(() => {})
    if (!this.client) await this.listen().catch(() => {})
    if (!this.isStopped) this.timer = setTimeout(() => (this.looking = this.next()), this.deps.lookEveryMs)
  }

  private async listen(): Promise<void> {
    const client = new Client({ connectionString: this.deps.databaseUrl, application_name: 'agent-workers', connectionTimeoutMillis: 5_000 })
    const lost = (): void => {
      if (this.client === client) this.client = null
      void client.end().catch(() => {})
    }
    client.on('error', lost)
    client.on('end', lost)
    client.on('notification', ({ payload }) => {
      try {
        this.deps.heard(JSON.parse(payload ?? 'null'))
      } catch {
        // not one of ours
      }
    })
    await client.connect()
    await client.query(`listen ${WORKERS_CHANNEL}`)
    if (this.isStopped) return lost()
    this.client = client
  }

  async stop(): Promise<void> {
    this.isStopped = true
    clearTimeout(this.timer)
    await this.looking
    clearTimeout(this.timer)
    const { client } = this
    this.client = null
    await client?.end().catch(() => {})
  }
}
