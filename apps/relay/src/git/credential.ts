/**
 * RPO-9 (#983): the credential for a Git server stays in this network. No request to Nexgile is made with it, and an answer of the
 * server that repeats it, as a page for finding errors can, is not passed on: each answer is searched for it, as text, in base64 and as it
 * is written in an address.
 *
 * This finds what a server says by accident. A server that wants to give its own credential away can write it in a way that nobody
 * searches for, and could do so without a relay.
 */
import { GitFailure } from './failure.ts'

/** Shorter ones are found in anything. */
const SHORTEST = 6

/** The ways a text stands in base64: what is before it moves it by a byte or two. The letters that depend on what is around it are left out. */
function inBase64(text: string): string[] {
  const bytes = Buffer.from(text)
  return [0, 1, 2].map((before) => {
    const all = Buffer.concat([Buffer.alloc(before), bytes]).toString('base64').replace(/=+$/, '')
    const from = Math.ceil((before * 8) / 6)
    const to = Math.floor(((before + bytes.byteLength) * 8) / 6)
    return all.slice(from, to)
  })
}

/** Looks through an answer for the secrets, however it was cut into pieces. */
export class SecretSearch {
  private readonly wanted: readonly Buffer[]
  private readonly longest: number
  private held = Buffer.alloc(0)

  constructor(secrets: readonly string[]) {
    const forms = secrets.filter((s) => s.length >= SHORTEST).flatMap((s) => [s, encodeURIComponent(s), ...inBase64(s)].flatMap((form) => [form, form.replaceAll('+', '-').replaceAll('/', '_')]))
    this.wanted = [...new Set(forms)].map((form) => Buffer.from(form))
    this.longest = Math.max(1, ...this.wanted.map((w) => w.byteLength))
  }

  /** What can be passed on now: an end that may be the beginning of a secret waits for what follows. */
  pass(chunk: Uint8Array): Uint8Array {
    const all = this.held.byteLength === 0 ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength) : Buffer.concat([this.held, chunk])
    if (this.wanted.some((w) => all.includes(w))) throw new GitFailure('wrong_answer', 'credential_in_answer')
    let keep = Math.min(this.longest - 1, all.byteLength)
    while (keep > 0 && !this.wanted.some((w) => w.byteLength > keep && w.subarray(0, keep).equals(all.subarray(all.byteLength - keep)))) keep--
    this.held = Buffer.from(all.subarray(all.byteLength - keep))
    return all.subarray(0, all.byteLength - keep)
  }

  /** The answer is over: what waited is no secret. */
  rest(): Uint8Array {
    const { held } = this
    this.held = Buffer.alloc(0)
    return held
  }

  /** A text that is there as a whole, such as a header. */
  check(text: string): void {
    if (this.wanted.some((w) => text.includes(w.toString()))) throw new GitFailure('wrong_answer', 'credential_in_answer')
  }
}
