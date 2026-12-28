/** A program that follows runs (OPN-2): it reads the answer that stays open, comes back after a cut with the last id, and sees whether something came twice. */
import type { Program } from '../program.ts'
import type { TestCaller } from './callers.ts'

export interface HeardEvent {
  id: string
  type: string
  /** When it was read, as `Date.now()`. */
  heardAt: number
  data: Record<string, any>
}

export class EventReader {
  readonly events: HeardEvent[] = []
  signs = 0
  /** How often it was opened. */
  times = 0
  /** The last id, as a program keeps it. */
  last: string | null = null
  /** What the last request was answered with: 200, 204 when all is over, 410 when something is missing. */
  status = 0
  headers = new Headers()
  /** The words of a refusal. */
  said = ''
  /** All bytes that ever came, when somebody wants them. */
  raw = ''
  private cutNow = new AbortController()
  private isClosed = false
  private reading: Promise<void> = Promise.resolve()

  constructor(
    private readonly program: () => Pick<Program, 'url'> | undefined,
    private readonly who: TestCaller,
    private readonly path: string,
    private readonly options: { keepsText?: boolean; pauseMs?: number } = {},
  ) {}

  /** Opens it once. */
  async open(): Promise<number> {
    this.times++
    this.cutNow = new AbortController()
    const response = await fetch(`${this.program()!.url}${this.path}`, { headers: { ...this.who.headers, accept: 'text/event-stream', ...(this.last !== null && { 'last-event-id': this.last }) }, signal: this.cutNow.signal })
    this.status = response.status
    this.headers = response.headers
    if (response.status === 200) this.reading = this.read(response)
    else this.said = await response.text()
    return response.status
  }

  /** Opens it, and again each time that it ends, until there is nothing more to come. */
  async stay(): Promise<void> {
    while (!this.isClosed) {
      const status = await this.open().catch(() => 0)
      if (status === 204 || status === 410 || (status >= 400 && status < 500 && status !== 429)) return
      await this.reading
      await Bun.sleep(status === 200 ? 5 : 50)
    }
  }

  /** Until the answer ends. */
  async end(): Promise<this> {
    await this.reading
    return this
  }

  /** The connection breaks. */
  cut(): void {
    this.cutNow.abort()
  }

  close(): void {
    this.isClosed = true
    this.cut()
  }

  types = (): string[] => this.events.map(({ type }) => type)

  private async read(response: Response): Promise<void> {
    const decoder = new TextDecoder()
    let rest = ''
    try {
      for await (const bytes of response.body!) {
        const text = decoder.decode(bytes, { stream: true })
        if (this.options.keepsText) this.raw += text
        const parts = (rest + text).split('\n\n')
        rest = parts.pop()!
        parts.forEach(this.take)
        if (this.options.pauseMs) await Bun.sleep(this.options.pauseMs)
      }
    } catch {
      // the connection is gone
    }
  }

  private take = (text: string): void => {
    const field = (name: string) => new RegExp(`^${name}: (.*)$`, 'm').exec(text)?.[1]
    const [id, type, data] = [field('id'), field('event'), field('data')]
    if (id !== undefined) this.last = id
    if (type === undefined) return
    if (type === 'alive') return void this.signs++
    this.events.push({ id: id!, type, heardAt: Date.now(), data: JSON.parse(data!) as HeardEvent['data'] })
  }
}

/** What came more than once, by run and number. */
export function doubles(events: readonly HeardEvent[]): string[] {
  const seen = new Set<string>()
  return events.map(({ data: { run, number } }) => `${run}/${number}`).filter((one) => seen.size === seen.add(one).size)
}
