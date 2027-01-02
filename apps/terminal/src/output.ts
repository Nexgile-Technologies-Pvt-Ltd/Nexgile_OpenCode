/**
 * What the program writes when it has no screen of its own: the answer to the output, everything else to the error output.
 *
 * An answer, an error of a server, the name of a source: words of others go out here, and a terminal obeys what stands in them (it writes
 * the clipboard, moves the cursor, hides a line). So nothing that steers it gets there. Only the answer for a pipe stays as it is.
 */
import type { Style } from './screen/colors'
import { colorDepth, isLightGround, styler } from './screen/colors'
import { harmless, type Line } from './screen/text'

export interface Output {
  /** One line for the reader of the output */
  out(text: string): void
  /** Words for a person beside it */
  note(text: string): void
  lines(lines: Line[]): void
  /** The same as text, with its colours where the output is a terminal */
  text(lines: Line[]): string
  /** The width that lines may have; a pipe has none */
  readonly cells: number
  readonly isTerminal: boolean
}

/** Words for a person, beside the answer */
export const note = (text: string): void => { process.stderr.write(`${harmless(text)}\n`) }

export function openOutput(env: Record<string, string>): Output {
  const isTerminal = process.stdout.isTTY === true
  const paint: (text: string, style?: Style) => string = styler(colorDepth(env, isTerminal), isLightGround(null, env) === true ? 'light' : 'dark')
  // A reader that has enough (`| head -1`) closes its end; there is nobody left to write to
  process.stdout.on('error', () => {})
  process.stderr.on('error', () => {})
  const text = (lines: Line[]): string => lines.map((line) => line.map(({ text, style }) => (isTerminal ? paint(harmless(text), style) : harmless(text))).join('')).join('\n')
  return {
    text,
    out: (text) => { process.stdout.write(`${isTerminal ? harmless(text) : text}\n`) },
    note,
    lines: (lines) => { if (lines.length) process.stdout.write(`${text(lines)}\n`) },
    get cells() { return isTerminal ? Math.min(process.stdout.columns || 80, 100) : 100 },
    isTerminal,
  }
}

/** Everything that was written has left the program: a pipe takes 64 KB at once, and `process.exit` waits for nothing. */
export async function flushed(): Promise<void> {
  await Promise.all([process.stdout, process.stderr].map((stream) => new Promise<void>((done) => {
    if (stream.destroyed || !stream.writable) { done(); return }
    const timer = setTimeout(done, 10_000)
    stream.write('', () => { clearTimeout(timer); done() })
  })))
}
