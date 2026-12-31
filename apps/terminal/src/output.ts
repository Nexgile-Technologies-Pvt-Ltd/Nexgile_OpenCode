/** What the program writes when it has no screen of its own: the answer to the output, everything else to the error output. */
import type { Style } from './screen/colors'
import { colorDepth, isLightGround, styler } from './screen/colors'
import { plain, type Line } from './screen/text'

export interface Output {
  /** One line for the reader of the output */
  out(text: string): void
  /** Words for a person beside it */
  note(text: string): void
  lines(lines: Line[]): void
  /** The width that lines may have; a pipe has none */
  readonly cells: number
  readonly isTerminal: boolean
}

export function openOutput(env: Record<string, string>): Output {
  const isTerminal = process.stdout.isTTY === true
  const paint: (text: string, style?: Style) => string = styler(colorDepth(env, isTerminal), isLightGround(null, env) === true ? 'light' : 'dark')
  // A reader that has enough (`| head -1`) closes its end; there is nobody left to write to
  process.stdout.on('error', () => {})
  process.stderr.on('error', () => {})
  return {
    out: (text) => { process.stdout.write(`${text}\n`) },
    note: (text) => { process.stderr.write(`${text}\n`) },
    lines: (lines) => { process.stdout.write(lines.map((line) => `${isTerminal ? line.map((piece) => paint(piece.text, piece.style)).join('') : plain(line)}\n`).join('')) },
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
