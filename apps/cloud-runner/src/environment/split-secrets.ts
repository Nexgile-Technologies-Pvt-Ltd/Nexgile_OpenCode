/**
 * Secrets that a program breaks over two lines or more (MCH-4): one that wraps what it prints at 40 characters puts half of a key at the end of a
 * line and the rest on the next one, and neither half is the value that the mask looks for. So the lines of an output are looked at together: what
 * belongs to a value in several of them is replaced in each. A line whose end may be the beginning of one waits for the next line.
 *
 * Only the breaks of lines and the spaces around them are seen through. This is against accidents, as the mask itself is (`secret-output.ts`).
 */
import type { SecretForm } from '@nexgile/shared/agent/secret-output'

/** So many characters at the end of a line are taken for the beginning of a secret, so that a line hardly ever has to wait. */
const BEGINNING = 4
/** Lines that wait at most: a value of 500 characters, one below the other, is not a break of lines any more. */
const HELD_LINES = 200

export class SplitSecrets {
  /** The end of what went before the lines that wait, without breaks: a value may have begun there. */
  private before = ''
  private held: string[] = []
  private given: readonly SecretForm[] | null = null
  private forms: readonly SecretForm[] = []
  private longest = 0

  /** `forms` is asked at each line: a token may be renewed while a step runs. The same list as before costs nothing. */
  constructor(private readonly formsOf: () => readonly SecretForm[]) {
    this.look()
  }

  private look(): void {
    const given = this.formsOf()
    if (given === this.given) return
    this.given = given
    this.forms = given.filter(({ text }) => !text.includes('\n'))
    this.longest = Math.max(0, ...this.forms.map(({ text }) => text.length))
  }

  /** The lines that can be shown now, this one or some that waited for it. */
  next(line: string): string[] {
    this.look()
    if (this.longest === 0) return [line]
    this.held.push(line)
    const shown = this.masked()
    const waits = this.held.length > HELD_LINES ? 0 : this.waiting()
    return this.release(shown, this.held.length - waits)
  }

  /** What still waits, at the end of the output. */
  end(): string[] {
    return this.release(this.masked(), this.held.length)
  }

  /** What was printed and is not shown: a value may begin in it. */
  skip(text: string): void {
    this.held = []
    this.before = text.slice(-4 * this.longest - 1_000).split('\n').map((line) => line.trim()).join('').slice(-this.longest)
  }

  private release(shown: readonly string[], count: number): string[] {
    const gone = this.held.splice(0, count)
    if (gone.length > 0) this.before = (this.before + gone.map((line) => line.trim()).join('')).slice(-this.longest)
    return shown.slice(0, count)
  }

  /** The lines that wait, each without its part of a value that stands in several. */
  private masked(): string[] {
    const lines = this.held
    const parts = lines.map((line) => line.trim())
    const joined = this.before + parts.join('')
    // Where each line begins in it
    const starts: number[] = []
    let at = this.before.length
    for (const part of parts) {
      starts.push(at)
      at += part.length
    }
    const covered: Array<{ from: number; to: number; mark: string }> = []
    for (const { text, mark } of this.forms) {
      for (let from = this.first(joined, text, lines.length); from !== -1; from = joined.indexOf(text, from + 1)) {
        const to = from + text.length
        const isBroken = starts.some((start) => start > from && start < to)
        if (isBroken && !covered.some((c) => from < c.to && c.from < to)) covered.push({ from, to, mark })
      }
    }
    if (covered.length === 0) return [...lines]
    covered.sort((a, b) => b.from - a.from)
    return lines.map((line, i) => {
      const [start, length] = [starts[i]!, parts[i]!.length]
      const indent = line.length - line.trimStart().length
      let out = line
      for (const { from, to, mark } of covered) {
        const [a, b] = [Math.max(from, start) - start, Math.min(to, start + length) - start]
        if (a < b) out = out.slice(0, indent + a) + mark + out.slice(indent + b)
      }
      return out
    })
  }

  /** With one line there is only the place where it meets what went before; nothing further in is broken. */
  private first(joined: string, text: string, lines: number): number {
    const from = joined.indexOf(text, Math.max(0, this.before.length - text.length + 1))
    return lines === 1 && from >= this.before.length ? -1 : from
  }

  /** How many of the last lines may hold the beginning of a value. */
  private waiting(): number {
    const parts = this.held.map((line) => line.trim())
    const joined = parts.join('')
    let begins = 0
    for (const { text } of this.forms) {
      const end = joined.slice(-(text.length - 1))
      const start = text.slice(0, BEGINNING)
      for (let at = end.indexOf(start); at !== -1; at = end.indexOf(start, at + 1)) {
        if (!text.startsWith(end.slice(at))) continue
        begins = Math.max(begins, end.length - at)
        break
      }
    }
    if (begins === 0) return 0
    let [count, length] = [0, 0]
    while (length < begins) length += parts[parts.length - ++count]!.length
    return count
  }
}
