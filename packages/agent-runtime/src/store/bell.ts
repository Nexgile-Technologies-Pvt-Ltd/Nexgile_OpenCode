/**
 * What the programs of one database tell each other on a channel. It only wakes who waits, and each looks into the database then. Behind a
 * pooler that cannot listen, and when a message was lost, the look from time to time is enough.
 */
import { Ear } from './ear.ts'

export interface BellDeps {
  databaseUrl: string
  /** Its name in `pg_stat_activity`. */
  name: string
  channel: string
  /** How long after one look the next one begins. `alone`: while it cannot listen. Left out: the same. */
  lookEveryMs: number
  aloneEveryMs?: number
  /** What another program or this one said. */
  heard(message: unknown): void
  /** Looks for everything that somebody waits for. */
  look(): Promise<void>
}

export class Bell {
  private readonly ear: Ear
  private timer: NodeJS.Timeout | undefined
  private looking: Promise<void> = Promise.resolve()
  private isStopped = false

  constructor(private readonly deps: BellDeps) {
    this.ear = new Ear({
      databaseUrl: deps.databaseUrl,
      name: deps.name,
      channel: deps.channel,
      heard: (payload) => {
        try {
          deps.heard(JSON.parse(payload ?? 'null'))
        } catch {
          // not one of ours
        }
      },
    })
  }

  start(): void {
    this.looking = this.next()
  }

  private async next(): Promise<void> {
    // one without the other: behind a pooler that cannot listen, the look is what is left. What fails is tried again by the next one
    await this.deps.look().catch(() => {})
    await this.ear.listen().catch(() => {})
    if (this.isStopped) return
    const { lookEveryMs, aloneEveryMs = lookEveryMs } = this.deps
    this.timer = setTimeout(() => (this.looking = this.next()), this.ear.isListening ? lookEveryMs : aloneEveryMs)
  }

  async stop(): Promise<void> {
    this.isStopped = true
    clearTimeout(this.timer)
    await this.looking
    clearTimeout(this.timer)
    await this.ear.close()
  }
}
