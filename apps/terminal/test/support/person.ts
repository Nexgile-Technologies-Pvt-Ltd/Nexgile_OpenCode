/** A person at the prompt, for what asks line by line: a test reads what stands there and answers. */
import type { Output } from '../../src/output'
import { plain, type Line } from '../../src/screen/text'
import type { Asking } from '../../src/cloud/watch'

export class MadeUpPerson implements Asking {
  readonly written: string[] = []
  asked: string | null = null
  isForgotten = 0
  dropped = 0
  onInterrupt: () => void = () => {}
  private done: ((line: string | null) => void) | null = null

  write(text: string): void { this.written.push(text) }
  forget(): void { this.isForgotten++ }
  drop(): void { this.dropped++; this.asked = null; this.done = null }
  line(words: string): Promise<string | null> {
    this.asked = words
    return new Promise((done) => { this.done = done })
  }

  get text(): string { return this.written.join('\n') }

  async sees(what: string | RegExp, ms = 15_000): Promise<void> {
    await until(() => (typeof what === 'string' ? this.text.includes(what) : what.test(this.text)), ms, () => `${String(what)} is not in:\n${this.text}`)
  }

  /** Waits for the question and answers it. */
  async answers(line: string | null, to?: string | RegExp): Promise<void> {
    await until(() => this.done !== null && (to === undefined || (typeof to === 'string' ? this.asked!.includes(to) : to.test(this.asked!))), 15_000, () => `Nobody asks ${String(to ?? 'anything')}; it stands there: ${this.asked}\n${this.text}`)
    const { done } = this
    this.done = null
    this.asked = null
    done!(line)
  }
}

export async function until(holds: () => boolean, ms: number, words: () => string): Promise<void> {
  for (const end = Date.now() + ms; !holds(); await Bun.sleep(5)) if (Date.now() > end) throw new Error(words())
}

export interface MadeUpOutput extends Output {
  /** What went to the output, and what stood beside it */
  outs: string[]
  notes: string[]
}

export function madeUpOutput(cells = 100): MadeUpOutput {
  const outs: string[] = []
  const notes: string[] = []
  const text = (lines: Line[]) => lines.map(plain).join('\n')
  return { outs, notes, out: (line) => { outs.push(line) }, note: (line) => { notes.push(line) }, lines: (lines) => { outs.push(text(lines)) }, text, cells, isTerminal: false }
}
