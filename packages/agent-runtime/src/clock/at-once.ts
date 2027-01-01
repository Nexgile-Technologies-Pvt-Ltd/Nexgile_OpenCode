import { ByTurns } from './by-turns.ts'
import { forWhom } from './for-whom.ts'

/** So many at the same time. Those who wait take turns by whom they work for, and what is for the same one goes in the order in which it came. */
export class AtOnce {
  private inside = 0
  private readonly insideFor = new Map<string, number>()
  private readonly line = new ByTurns<{ go(): void; isGone: boolean }>()

  /** `beside`: of those for whom fewer than `each` are inside, so many more find room. They do not wait until one of somebody else is over, which may take a minute. */
  constructor(private readonly most: number, private readonly beside: { most: number; each: number } = { most: 0, each: 0 }) {}

  /** What to call at the end, when there is room at once. A second call of that does nothing. */
  now(): (() => void) | null {
    const whom = forWhom()
    const count = this.insideFor.get(whom) ?? 0
    if (this.inside >= this.most + (count < this.beside.each ? this.beside.most : 0)) return null
    this.inside++
    return this.ending(whom)
  }

  /** Resolves when it is the turn of whoever asks. Who is told by `signal` that it is not needed any more leaves the line: this resolves at once, without a place. */
  async turn(signal?: AbortSignal): Promise<() => void> {
    const end = signal?.aborted ? () => {} : this.now()
    if (end) return end
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const whom = forWhom()
    const mine = { go: () => resolve(true), isGone: false }
    const leave = (): void => {
      mine.isGone = true
      resolve(false)
    }
    this.line.push(whom, mine)
    signal?.addEventListener('abort', leave, { once: true })
    const hasPlace = await promise
    signal?.removeEventListener('abort', leave)
    return hasPlace ? this.ending(whom) : () => {}
  }

  private ending(whom: string): () => void {
    this.insideFor.set(whom, (this.insideFor.get(whom) ?? 0) + 1)
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      const left = this.insideFor.get(whom)! - 1
      if (left > 0) this.insideFor.set(whom, left)
      else this.insideFor.delete(whom)
      if (this.inside > this.most) return void this.inside--
      // the next one takes the place, so that nobody comes in between
      let next = this.line.shift()
      while (next?.isGone) next = this.line.shift()
      if (next) next.go()
      else this.inside--
    }
  }
}

/** Does it for each of them, so many at the same time. When one fails, nothing else begins, what has begun comes to its end, and then this rejects with the first reason. */
export async function eachOf<T>(items: readonly T[], most: number, work: (item: T) => Promise<void>): Promise<void> {
  const waiting = [...items]
  const failed: unknown[] = []
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, async () => {
    while (waiting.length > 0 && failed.length === 0) await work(waiting.shift()!).catch((err: unknown) => void failed.push(err))
  }))
  if (failed.length > 0) throw failed[0]
}
