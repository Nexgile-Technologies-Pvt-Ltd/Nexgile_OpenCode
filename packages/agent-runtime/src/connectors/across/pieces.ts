import type { RowsInto } from '../../contracts/index.ts'

type Rows = Array<Array<string | null>>
/** So many rows wait for whoever puts them together. With more of them the source waits, where it can. */
const MOST_WAITING = 20_000

/** From a source that gives its rows when it has them to somebody who takes them when there is room. */
export class Pieces implements RowsInto, AsyncIterable<Rows> {
  /** Everything that came, as the signs of its texts. */
  bytes = 0
  private waiting: Rows[] = []
  private count = 0
  private room: { promise: Promise<void>; resolve(): void } | null = null
  private news: { promise: Promise<void>; resolve(): void } | null = null
  private end: { error?: unknown } | null = null

  constructor(readonly mostBytes: number) {}

  take(rows: Rows): Promise<void> | void {
    // nobody waits for them any more
    if (this.end) return
    for (const row of rows) for (const cell of row) this.bytes += cell?.length ?? 0
    this.waiting.push(rows)
    this.count += rows.length
    this.news?.resolve()
    if (this.count <= MOST_WAITING) return
    this.room ??= Promise.withResolvers<void>()
    return this.room.promise
  }

  /** No other row comes. With an error, whoever takes them gets it after the rows that are there. */
  close(end: { error?: unknown } = {}): void {
    this.end ??= end
    this.news?.resolve()
    this.hasRoom()
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Rows> {
    try {
      for (;;) {
        const piece = this.waiting.shift()
        if (piece) {
          this.count -= piece.length
          if (this.count <= MOST_WAITING / 2) this.hasRoom()
          yield piece
          continue
        }
        if (this.end) {
          if ('error' in this.end) throw this.end.error
          return
        }
        this.news = Promise.withResolvers<void>()
        await this.news.promise
        this.news = null
      }
    } finally {
      this.waiting = []
      this.close()
    }
  }

  private hasRoom(): void {
    this.room?.resolve()
    this.room = null
  }
}
