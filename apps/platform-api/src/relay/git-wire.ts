/**
 * RPO-9 (#983): how a Git client hears that something went wrong. A stream that only stops leaves it with `early EOF` or `unexpected
 * disconnect`, from which nobody can tell what to do. So an answer that breaks off ends with a line that Git prints:
 *
 * - `git-upload-pack` and `git-receive-pack` answer in lines (gitprotocol-common, "pkt-line"). Only whole ones are passed on, so there is
 *   always room for one more: on the third band of the side band once that is in use, else as `ERR` (gitprotocol-pack).
 * - Anything else, such as a file of the REST API, is reset: an end that looks like one would pass for the whole.
 */
import { pktLine } from '../specs/code-imports/git-http.ts'
import { GitRelayError } from './git-errors.ts'
import type { GitService } from './git-requests.ts'

const encoder = new TextEncoder()
/** The band of an error; Git prints `fatal: remote error: …` or `error: …` with what it says, and ends. */
const ERROR_BAND = 3

const bandLine = (text: string) => pktLine(new Uint8Array(Buffer.concat([Uint8Array.of(ERROR_BAND), encoder.encode(`${text}\n`)])))
/** The last line of an answer. `git-receive-pack` is asked for the side band by every Git since 2012, and reads nothing else. */
const lastLine = (service: GitService, hasBands: boolean, text: string) => (hasBands || service === 'git-receive-pack' ? bandLine(text) : pktLine(`ERR ${text}\n`))

const HEX = /^[0-9a-f]{4}$/i

/** Cuts a stream into whole lines. What is no such stream is passed on as it is. */
export class PktLines {
  private rest: Uint8Array = new Uint8Array()
  /** Whether lines of the side band were seen. */
  hasBands = false
  isRaw = false

  /** The whole lines there are now; the beginning of the next one is kept. */
  push(chunk: Uint8Array): Uint8Array {
    if (this.isRaw) return chunk
    const all = this.rest.byteLength === 0 ? chunk : new Uint8Array(Buffer.concat([this.rest, chunk]))
    let at = 0
    while (at + 4 <= all.byteLength) {
      const head = String.fromCharCode(all[at]!, all[at + 1]!, all[at + 2]!, all[at + 3]!)
      if (!HEX.test(head)) return this.raw(all)
      // 0000, 0001 and 0002 are marks without anything after them
      const length = Number.parseInt(head, 16)
      if (length === 3) return this.raw(all)
      const end = at + Math.max(4, length)
      if (end > all.byteLength) break
      if (length > 4 && all[at + 4]! >= 1 && all[at + 4]! <= 3) this.hasBands = true
      at = end
    }
    this.rest = all.slice(at)
    return all.subarray(0, at)
  }

  /** What was kept and is no whole line. */
  end(): Uint8Array {
    const { rest } = this
    this.rest = new Uint8Array()
    return rest
  }

  private raw(all: Uint8Array): Uint8Array {
    this.isRaw = true
    this.rest = new Uint8Array()
    return all
  }
}

const said = (err: unknown): string => (err instanceof GitRelayError ? err : new GitRelayError('cut')).message

/** Git's answer, whose end says why when it breaks off (`words`: for whoever is no relay). */
export function withLastWord(body: ReadableStream<Uint8Array>, service: GitService, words: (err: unknown) => string = said): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  const lines = new PktLines()
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        for (;;) {
          let read: Awaited<ReturnType<typeof reader.read>>
          try {
            read = await reader.read()
          } catch (err) {
            if (lines.isRaw) return controller.error(err)
            controller.enqueue(lastLine(service, lines.hasBands, words(err)))
            return controller.close()
          }
          if (read.done) {
            const rest = lines.end()
            if (rest.byteLength > 0) controller.enqueue(rest)
            return controller.close()
          }
          const whole = lines.push(read.value)
          if (whole.byteLength > 0) return controller.enqueue(whole)
        }
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  )
}

const TEXT = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }

/**
 * A no to Git, in the way that it prints. Of the first request of an exchange (`info/refs`) it prints the text of an answer that is no
 * success; of the second only what a success says in its own lines.
 */
export function gitRefusal(service: GitService, isFirst: boolean, status: number, text: string, headers: Record<string, string> = {}): Response {
  if (isFirst) return new Response(`${text}\n`, { status, headers: { ...TEXT, ...headers } })
  return new Response(new Uint8Array(Buffer.concat([lastLine(service, false, text), encoder.encode('0000')])), { status: 200, headers: { 'Content-Type': `application/x-${service}-result`, 'Cache-Control': 'no-store', ...headers } })
}
