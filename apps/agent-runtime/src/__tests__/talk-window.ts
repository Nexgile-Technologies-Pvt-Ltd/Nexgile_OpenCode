/** What a page of the Console sees of a conversation while an answer is written: it reads the stream as a browser does, and comes back after a cut. */
import type { Program } from '../program.ts'
import type { TestCaller } from './callers.ts'

export interface Heard {
  type: string
  number?: number
  turn?: number
  [more: string]: any
}

export class TalkWindow {
  /** Everything but the signs of life, as it came. */
  readonly events: Heard[] = []
  /** Every text of an answer that ever stood there, by its turn. */
  readonly seen = new Map<number, string[]>()
  /** All bytes that ever came. */
  raw = ''
  signs = 0
  /** How often it was opened. */
  times = 0
  /** Null: the answer that stays open is over. */
  response: Response | null = null
  private last: number | null = null
  private cutNow = new AbortController()
  private isClosed = false
  private problem: unknown = null

  constructor(private readonly program: () => Pick<Program, 'url'>, private readonly who: TestCaller, private readonly path: string) {}

  /** Opens it once. Gives the status. */
  async open(query = ''): Promise<number> {
    this.times++
    this.cutNow = new AbortController()
    const response = await fetch(`${this.program().url}${this.path}${query}`, { headers: { ...this.who.headers, accept: 'text/event-stream', ...(this.last !== null && { 'last-event-id': String(this.last) }) }, signal: this.cutNow.signal })
    if (response.status !== 200) {
      this.raw += await response.text()
      return response.status
    }
    this.response = response
    void this.read(response)
    return 200
  }

  /** Opens it, and again each time that it ends, as a browser does. */
  async stay(): Promise<void> {
    while (!this.isClosed) {
      if (this.response === null) await this.open().catch(() => {})
      await Bun.sleep(this.response === null ? 100 : 20)
    }
  }

  cut(): void {
    this.response = null
    this.cutNow.abort()
  }

  close(): void {
    this.isClosed = true
    this.cut()
  }

  private async read(response: Response): Promise<void> {
    const decoder = new TextDecoder()
    let rest = ''
    try {
      for await (const bytes of response.body!) {
        // cut by the reader: what still comes is read by nobody
        if (this.response !== response) return
        const text = decoder.decode(bytes, { stream: true })
        this.raw += text
        rest += text
        const parts = rest.split('\n\n')
        rest = parts.pop()!
        try {
          parts.forEach(this.take)
        } catch (error) {
          this.problem = error
        }
      }
    } catch {
      // the connection is gone
    }
    if (this.response === response) this.response = null
  }

  private take = (text: string): void => {
    const field = (name: string) => new RegExp(`^${name}: (.*)$`, 'm').exec(text)?.[1]
    const [id, type, data] = [field('id'), field('event'), field('data')]
    if (type === undefined) return
    if (type === 'alive') return void this.signs++
    const event = JSON.parse(data!) as Heard
    if (event.type !== type || (event.number === undefined) !== (id === undefined) || (id !== undefined && Number(id) !== event.number)) throw new Error(`The event does not fit its own words: ${text}`)
    if (event.number !== undefined && type !== 'again' && this.last !== null && event.number <= this.last) throw new Error(`The event ${event.number} came again behind ${this.last}`)
    if (event.number !== undefined) this.last = event.number
    this.events.push(event)
    if (type !== 'text') return
    const seen = this.seen.get(event.turn!) ?? []
    const before = seen.at(-1) ?? ''
    if (event.from > before.length) throw new Error(`There is a hole before ${JSON.stringify(event.text)}`)
    this.seen.set(event.turn!, [...seen, before.slice(0, event.from) + event.text])
  }

  text(turn = 1): string {
    if (this.problem) throw this.problem as Error
    return this.seen.get(turn)?.at(-1) ?? ''
  }
  /** What happened, but for the words and for how it stands in between. */
  types = (): string[] => this.events.filter(({ type }) => type !== 'text' && type !== 'state').map(({ type, state }) => (state === undefined ? type : `${type} ${state}`))
  isOver = (turn = 1): boolean => this.events.some((event) => event.turn === turn && ['turn.ended', 'turn.failed'].includes(event.type))
}
