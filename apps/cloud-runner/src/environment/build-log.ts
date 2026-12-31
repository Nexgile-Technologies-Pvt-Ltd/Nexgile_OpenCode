/**
 * The log of a build (MCH-3): lines with their number, their step and their time, asked for piece by piece. The secrets of
 * the build are replaced by their names before a line is kept. A step that prints without an end costs nothing: its
 * beginning is kept, and its end once it is over.
 */
import { ENVIRONMENT_BUILD_LIMITS as LIMITS, type EnvironmentLogLine } from '@nexgile/shared/protocol'

export type Mask = (text: string) => string

/** What colours and moves the cursor in a terminal, and characters that no page can show. */
const CONTROL = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export class BuildLog {
  private readonly lines: EnvironmentLogLine[] = []
  private seq = 0

  constructor(private readonly o: { mask: () => Mask | null; now?: () => Date; headChars?: number; tailChars?: number }) {}

  /** What the build itself says. */
  say(text: string, step: number | null = null): void {
    this.push(step, text)
  }

  /** What one step prints. `write` takes its output as it comes; `end` closes the last line and says what was left out. */
  output(step: number): { write(chunk: Uint8Array): void; end(): void; last(): string; text(): string } {
    const decoder = new TextDecoder()
    const headChars = this.o.headChars ?? LIMITS.stepHeadChars
    const tailChars = this.o.tailChars ?? LIMITS.stepTailChars
    let rest = ''
    let printed = 0
    let left = 0
    let tail: string[] = []
    let tailSize = 0
    let last = ''
    /** The end of the output, to read out of it why a step failed. */
    let end = ''
    const line = (raw: string) => {
      // A bar that is drawn again and again in one line: only what stands there in the end
      const plain = raw.replace(/\r+$/, '').replace(/^.*\r/s, '').replace(CONTROL, '').trimEnd()
      // Before it is cut into pieces: a secret can stand at the cut
      const text = this.o.mask()?.(plain) ?? plain
      if (text) last = text
      end = `${end}\n${text}`.slice(-8_000)
      for (let at = 0; at === 0 || at < text.length; at += LIMITS.lineChars) {
        const piece = text.slice(at, at + LIMITS.lineChars)
        printed += piece.length + 1
        if (printed <= headChars) this.push(step, piece)
        else {
          tail.push(piece)
          tailSize += piece.length + 1
          while (tailSize > tailChars && tail.length > 1) {
            tailSize -= tail.shift()!.length + 1
            left++
          }
        }
      }
    }
    const feed = (text: string) => {
      rest += text
      const all = rest.split('\n')
      rest = all.pop()!
      for (const one of all) line(one)
      // A line without an end: kept short, with room for a secret that stands at the cut
      if (rest.length > 256 * 1024) {
        const mask = this.o.mask()
        const masked = mask ? mask(rest) : rest
        line(masked.slice(0, -64 * 1024))
        rest = masked.slice(-64 * 1024)
      }
    }
    return {
      write: (chunk) => feed(decoder.decode(chunk, { stream: true })),
      end: () => {
        feed(decoder.decode())
        if (rest) line(rest)
        rest = ''
        if (left > 0) this.push(step, `… ${left} lines are left out here: a step keeps its first ${Math.round(headChars / 1024)} KB and its last ${Math.round(tailChars / 1024)} KB.`)
        for (const one of tail) this.push(step, one)
        tail = []
        tailSize = 0
        left = 0
      },
      last: () => (rest.trim() ? rest.replace(CONTROL, '') : last),
      text: () => `${end}\n${rest.slice(-2_000)}`,
    }
  }

  /** The lines after `after`, as many as fit into one answer. */
  after(after: number, chars: number = LIMITS.answerChars): { lines: EnvironmentLogLine[]; more: boolean } {
    const out: EnvironmentLogLine[] = []
    let size = 0
    // seq is the place in the list plus one
    for (let i = after; i < this.lines.length; i++) {
      const one = this.lines[i]!
      size += one.text.length + 60
      if (size > chars && out.length > 0) return { lines: out, more: true }
      out.push(one)
    }
    return { lines: out, more: false }
  }

  private push(step: number | null, text: string): void {
    const mask = this.o.mask()
    this.lines.push({ seq: ++this.seq, step, at: (this.o.now?.() ?? new Date()).toISOString(), text: (mask ? mask(text) : text).slice(0, LIMITS.lineChars * 2) })
  }
}
