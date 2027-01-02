/**
 * Who else looks at the graph, and which entry they have open (GRF-5). The page says the same of itself: when it opens, when another entry is open, and each half minute, so that nobody is
 * shown who is gone. It says it with the name of its stream, and when that ends nobody knows who looks until the next one is there.
 */
import { useEffect, useRef, useState } from 'react'

export interface Looker {
  id: string
  name: string | null
  /** Keys of entries that this person may see too, the newest first. */
  open: readonly string[]
}
export interface Lookers {
  people: readonly Looker[]
  /** So many more than are named. */
  more: number
}
export const NOBODY: Lookers = { people: [], more: 0 }
/** What the service is told, and how somebody hears of the others. */
export interface LookersLine {
  say(here: { window: string; entry: string | null; gone?: true }): Promise<unknown>
  hear(listener: { onLine(window: string | null): void; onPeople(people: Lookers): void }): () => void
}

const AGAIN_MS = 30_000
/** Whoever goes through the entries with the arrow keys is not followed at each of them. */
const RESTS_MS = 250

export class LooksToo {
  private window: string | null = null
  private entry: string | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private saying: Promise<void> | null = null
  private isNew = false
  private readonly ends: (() => void)[]

  constructor(private readonly line: LookersLine, onPeople: (people: Lookers) => void) {
    const beat = setInterval(() => this.soon(0), AGAIN_MS)
    this.ends = [() => clearInterval(beat), line.hear({
      onLine: (window) => {
        this.window = window
        if (window === null) onPeople(NOBODY)
        else this.soon(0)
      },
      onPeople: ({ people, more }) => onPeople({ people, more }),
    })]
  }
  has(entry: string | null): void {
    if (this.entry === entry) return
    this.entry = entry
    this.soon(RESTS_MS)
  }
  close(): void {
    for (const end of this.ends) end()
    if (this.timer) clearTimeout(this.timer)
    const { window } = this
    this.window = null
    // after what is on its way, so that it is the last word
    if (window !== null) void (this.saying ?? Promise.resolve()).then(() => this.line.say({ window, entry: null, gone: true })).catch(() => undefined)
  }

  private soon(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.say(), ms)
  }
  /** One after the other. What could not be said is said again with the next one. */
  private async say(): Promise<void> {
    this.isNew = true
    if (this.saying) return
    this.saying = (async () => {
      while (this.isNew && this.window !== null) {
        this.isNew = false
        await this.line.say({ window: this.window, entry: this.entry }).catch(() => undefined)
      }
    })()
    await this.saying
    this.saying = null
  }
}

/** Nobody where there is no line, as on a page with made-up entries. */
export function useLookers(line: LookersLine | undefined, entry: string | null): Lookers {
  const [lookers, setLookers] = useState<Lookers>(NOBODY)
  const own = useRef<LooksToo | null>(null)
  useEffect(() => {
    if (!line) return
    const looks = (own.current = new LooksToo(line, (next) => setLookers((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next))))
    return () => { looks.close(); own.current = null; setLookers(NOBODY) }
  }, [line])
  useEffect(() => own.current?.has(entry), [line, entry])
  return lookers
}
