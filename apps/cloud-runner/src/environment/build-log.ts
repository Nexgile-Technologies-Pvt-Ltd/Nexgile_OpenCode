/**
 * The log of a build (MCH-3): lines with their number, their step and their time, asked for piece by piece. The secrets of
 * the build are replaced by their names before a line is kept, also one that is broken over several lines. A step that prints without an end costs nothing: its
 * beginning is kept, and its end once it is over.
 */
import type { SecretForm } from '@nexgile/shared/agent/secret-output'
import { ENVIRONMENT_BUILD_LIMITS as LIMITS, type EnvironmentLogLine } from '@nexgile/shared/protocol'
import { SplitSecrets } from './split-secrets.ts'

export type Mask = (text: string) => string

const NO_FORMS: readonly SecretForm[] = []

/** What colours and moves the cursor in a terminal, and characters that no page can show. */
const CONTROL = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/** No secret and no line that is shown is longer: what stands before it at the cut of a flood is not shown. */
const FLOOD_MARGIN = 128 * 1024

/**
 * The end of an output that goes on and on, as it came: taking 200 MB apart line by line would hold the runner up for half
 * a minute, so only what may still be shown is kept, and the lines of the rest are counted.
 */
class Flood {
  private readonly chunks: Uint8Array[] = []
  private size = 0
  /** Lines that are gone, and whether anything is. */
  lines = 0
  isCut = false

  constructor(private readonly keep: number) {}

  add(chunk: Uint8Array): void {
    // The reader may use its buffer again
    this.chunks.push(new Uint8Array(chunk))
    this.size += chunk.length
    while (this.size - this.chunks[0]!.length >= this.keep) {
      const gone = this.chunks.shift()!
      this.size -= gone.length
      this.isCut = true
      for (let at = gone.indexOf(10); at !== -1; at = gone.indexOf(10, at + 1)) this.lines++
    }
  }

  take(): Uint8Array[] {
    return this.chunks.splice(0)
  }
}

export class BuildLog {
  private readonly lines: EnvironmentLogLine[] = []
  private seq = 0

  constructor(private readonly o: { mask: () => Mask | null; /** For values that are broken over lines. */ forms?: () => readonly SecretForm[]; now?: () => Date; headChars?: number; tailChars?: number }) {}

  /** What the build itself says. */
  say(text: string, step: number | null = null): void {
    this.push(step, text)
  }

  /** What one step prints. `write` takes its output as it comes; `end` closes the last line and says what was left out. */
  output(step: number): { write(chunk: Uint8Array): void; end(): void; last(): string; text(): string } {
    let decoder = new TextDecoder()
    const headChars = this.o.headChars ?? LIMITS.stepHeadChars
    const tailChars = this.o.tailChars ?? LIMITS.stepTailChars
    let rest = ''
    let printed = 0
    let left = 0
    let tail: string[] = []
    let tailSize = 0
    let last = ''
    let flood: Flood | null = null
    const split = new SplitSecrets(this.o.forms ?? (() => NO_FORMS))
    /** The end of the output, to read out of it why a step failed. */
    let end = ''
    // A bar that is drawn again and again in one line: only what stands there in the end
    const plainOf = (raw: string) => raw.replace(/\r+$/, '').replace(/^.*\r/s, '').replace(CONTROL, '').trimEnd()
    const line = (raw: string) => {
      for (const plain of split.next(plainOf(raw))) keep(plain)
    }
    const keep = (plain: string) => {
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
    /** What the flood kept, read as any other output. */
    const settle = () => {
      if (!flood) return
      const { isCut, lines } = flood
      const chunks = flood.take()
      flood = null
      if (!isCut) {
        for (const chunk of chunks) feed(decoder.decode(chunk, { stream: true }))
        return
      }
      // What it began with is cut off somewhere, perhaps in the middle of a secret: that part goes, up to the end of its line
      if (rest) line(rest)
      rest = ''
      const joined = Buffer.concat(chunks)
      const lineEnd = joined.indexOf(10, FLOOD_MARGIN)
      const from = lineEnd === -1 || lineEnd > FLOOD_MARGIN * 2 ? FLOOD_MARGIN : lineEnd + 1
      left += lines
      for (let at = joined.indexOf(10); at !== -1 && at < from; at = joined.indexOf(10, at + 1)) left++
      for (const plain of split.end()) keep(plain)
      split.skip(new TextDecoder().decode(joined.subarray(0, from)).split('\n').map(plainOf).join('\n'))
      decoder = new TextDecoder()
      for (let at = from; at < joined.length; at += 64 * 1024) feed(decoder.decode(joined.subarray(at, at + 64 * 1024), { stream: true }))
    }
    return {
      write: (chunk) => {
        if (flood) flood.add(chunk)
        else feed(decoder.decode(chunk, { stream: true }))
        if (!flood && printed > headChars) flood = new Flood(tailChars * 4 + FLOOD_MARGIN * 2)
      },
      end: () => {
        settle()
        feed(decoder.decode())
        if (rest) line(rest)
        rest = ''
        for (const plain of split.end()) keep(plain)
        if (left > 0) this.push(step, `… ${left} lines are left out here: a step keeps its first ${Math.round(headChars / 1024)} KB and its last ${Math.round(tailChars / 1024)} KB.`)
        for (const one of tail) this.push(step, one)
        tail = []
        tailSize = 0
        left = 0
      },
      last: () => {
        settle()
        return rest.trim() ? rest.replace(CONTROL, '') : last
      },
      text: () => {
        settle()
        return `${end}\n${rest.slice(-2_000)}`
      },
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
