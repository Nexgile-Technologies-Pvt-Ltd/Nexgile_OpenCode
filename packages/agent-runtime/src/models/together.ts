/**
 * Sums that are written together. Whoever counts something waits for nothing: it goes to what is waiting already, one transaction at a time writes that, and
 * what comes meanwhile goes with the next one. So a thousand calls in a minute are a few rows and not a thousand transactions. When the database is away,
 * the sums wait for it in the memory of this program.
 */
import { isAway } from '../store/index.ts'

export interface TogetherOptions<Line> {
  /** Two lines with one key. */
  join(before: Line, more: Line): Line
  write(areaId: string, lines: readonly Line[]): Promise<void>
  /** These are lost: the database has answered, and did not take them. */
  onLost(err: unknown, areaId: string, lines: readonly Line[]): void
  againAfterMs?: number
}

const AGAIN_AFTER_MS = 15_000

export class Together<Line> {
  private waiting = new Map<string, Map<string, Line>>()
  private writing: Promise<void> | null = null
  private again: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly options: TogetherOptions<Line>) {}

  /** `key`: which line it is, within the area. */
  add(areaId: string, key: string, line: Line): void {
    this.join(areaId, key, line)
    // while the database is away, the next try stands already
    if (this.again === null) this.begin()
  }

  /** Until all that was counted so far is written. While the database is away, it tries once. */
  async settled(): Promise<void> {
    if (this.again !== null) clearTimeout(this.again)
    this.again = null
    await this.writing
    if (this.waiting.size > 0) {
      this.begin()
      await this.writing
    }
    if (this.again !== null) clearTimeout(this.again)
    this.again = null
  }

  private join(areaId: string, key: string, line: Line): void {
    const lines = this.waiting.get(areaId) ?? new Map<string, Line>()
    const before = lines.get(key)
    lines.set(key, before === undefined ? line : this.options.join(before, line))
    this.waiting.set(areaId, lines)
  }

  private begin(): void {
    this.writing ??= this.write().finally(() => {
      this.writing = null
    })
  }

  private async write(): Promise<void> {
    // what is counted at the same moment goes together
    await Promise.resolve()
    while (this.waiting.size > 0) {
      const taken = this.waiting
      this.waiting = new Map()
      let isStopped = false
      for (const [areaId, lines] of taken) {
        try {
          await this.options.write(areaId, [...lines.values()])
        } catch (err) {
          if (!isAway(err)) {
            this.options.onLost(err, areaId, [...lines.values()])
            continue
          }
          for (const [key, line] of lines) this.join(areaId, key, line)
          isStopped = true
        }
      }
      if (!isStopped) continue
      this.again = setTimeout(() => {
        this.again = null
        this.begin()
      }, this.options.againAfterMs ?? AGAIN_AFTER_MS)
      this.again.unref()
      return
    }
  }
}
