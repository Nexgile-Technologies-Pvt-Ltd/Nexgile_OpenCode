/** The lines to a customer's database that are kept for the next question: each one is ended once, whoever gives up first. */
import { afterEach, describe, expect, test } from 'bun:test'
import { Pool } from '../pool.ts'

interface Line { id: number }
class Lines extends Pool<Line> {
  made = 0
  ended: number[] = []
  /** A maker of a line that takes its time. */
  before: Promise<void> = Promise.resolve()
  constructor() {
    super(1)
  }
  protected async make(): Promise<Line> {
    await this.before
    return { id: ++this.made }
  }
  // the line says that it is over only later, so nothing here knows that it was ended
  protected stands(): boolean {
    return true
  }
  protected end({ id }: Line): void {
    this.ended.push(id)
  }
  ask = <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> => this.lent(signal, 'the index', work)
}
let lines = new Lines()
afterEach(() => {
  lines.close()
  lines = new Lines()
})
const never = () => new Promise<never>(() => {})

describe('a line', () => {
  test('of a question that nobody waits for any more is ended once, and the next question gets a new one', async () => {
    const stop = new AbortController()
    const asked = lines.ask(stop.signal, never).catch((error: unknown) => error)
    await Bun.sleep(1)
    stop.abort()
    await asked
    expect(lines.ended).toEqual([1])
    expect(await lines.ask(AbortSignal.timeout(1_000), async () => 'found')).toBe('found')
    expect([lines.made, lines.ended]).toEqual([2, [1]])
  })
  test('that is made only after everybody has gone is ended too', async () => {
    const stop = new AbortController()
    let open = () => {}
    lines.before = new Promise((resolve) => { open = resolve })
    const asked = lines.ask(stop.signal, never).catch((error: unknown) => error)
    await Bun.sleep(1)
    stop.abort()
    open()
    await asked
    expect(lines.ended).toEqual([1])
  })
  test('stays for the next question after an answer, and is ended after a mistake', async () => {
    const { signal } = new AbortController()
    for (const _ of [1, 2, 3]) await lines.ask(signal, async () => 'found')
    expect([lines.made, lines.ended]).toEqual([1, []])
    await expect(lines.ask(signal, async () => { throw new Error('a mistake') })).rejects.toThrow('a mistake')
    expect([lines.made, lines.ended]).toEqual([1, [1]])
  })
})
