/**
 * The standard output of this program. Its disk can be full, and whoever reads a pipe can be gone. A command that was asked for an answer has to say so; the
 * Runtime itself goes on with its work, because no agent stands still for a line of a log.
 */
import type { Writable } from 'node:stream'

type Stream = Pick<Writable, 'write' | 'on'>
type Refused = NodeJS.ErrnoException

const heard = new WeakSet<Stream>()
/** Each write hears of it itself. Without this, the first line that nobody takes ends the whole program. */
function open(stream: Stream): Stream {
  if (!heard.has(stream)) stream.on('error', () => {})
  heard.add(stream)
  return stream
}

export const codeOf = (err: Refused): string => err.code ?? 'unknown error'

/** What a command prints. `end` waits until it is out, and gives why it is not. Null, too, when the reader had seen enough, as in `… | head`. */
export function openAnswer(stream: Stream = process.stdout): { print(text: string): void; end(): Promise<string | null> } {
  let first: Refused | null = null
  let last = Promise.resolve()
  return {
    print(text) {
      last = new Promise((resolve) => {
        open(stream).write(text, (err) => {
          if (err) first ??= err
          resolve()
        })
      })
    },
    async end() {
      await last
      return first === null || codeOf(first) === 'EPIPE' ? null : codeOf(first)
    },
  }
}

export interface LinesOptions {
  stream?: Stream
  /** What a person should know who looks at the other output. */
  complain?(text: string): void
  now?(): Date
  /** It can be written again, and so many lines are missing since then. */
  onBack(lines: number, since: string): void
}

/** The lines of a log. What cannot be written is lost and counted. */
export function logLines({ stream = process.stdout, complain = (text) => console.error(text), now = () => new Date(), onBack }: LinesOptions): (line: string) => void {
  let lost = 0
  let since = ''
  // the disk may have taken the first half of the line before
  return (line) => void open(stream).write(lost > 0 ? `\n${line}` : line, (err) => {
    if (err) {
      if (lost === 0) {
        since = now().toISOString()
        complain(codeOf(err) === 'EPIPE'
          ? 'Nobody reads the log any more (EPIPE). The program goes on without it, until it is started again.'
          : `The log cannot be written (${codeOf(err)}). The program goes on, and says how many lines are missing when it can write again.`)
      }
      lost += 1
    } else if (lost > 0) {
      const lines = lost
      lost = 0
      onBack(lines, since)
    }
  })
}
