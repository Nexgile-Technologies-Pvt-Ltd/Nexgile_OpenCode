/**
 * The pairs of a match that were made a moment ago (ACR-3 #2458, PRV-4 #2479). Only the two keys of each pair stay, in the memory of this program, for ten minutes at most.
 *
 * On a Monday at eight fifty people ask, and a program compares two lists at a time. So whoever has just read the very same lists as somebody before them, letter by letter, does not wait until they
 * are compared once more. Nobody gets anything by it that does not come out of the records that they have read themselves.
 */
import type { ClosedAnswer, GivenLists, MatchedPair, RowsForMatch } from './closed/index.ts'

export const MADE_MS = 10 * 60_000
/** Of all matches together, about 100 MB. */
const MOST_PAIRS = 1_000_000

type Compared = Extract<ClosedAnswer, { ok: true }>
interface Made { pairs: readonly MatchedPair[]; at: number; answer?: Compared }
interface Comparing { answer: Promise<ClosedAnswer>; waiting: number; stop: AbortController }
export class MadePairs {
  private readonly all = new Map<string, Made>()
  /** The same pairs can be there for several people, and count once. */
  private readonly uses = new Map<readonly MatchedPair[], number>()
  private readonly comparing = new Map<string, Comparing>()
  private count = 0

  find(key: string, now: number): Made | null {
    for (const [one, { at }] of this.all) if (now - at >= MADE_MS || at > now) this.drop(one)
    return this.all.get(key) ?? null
  }
  put(key: string, pairs: readonly MatchedPair[], now: number, answer?: Compared): void {
    this.drop(key)
    if (pairs.length > MOST_PAIRS) return
    const made: Made = { pairs, at: now, ...(answer && { answer }) }
    this.all.set(key, made)
    const uses = this.uses.get(pairs) ?? 0
    this.uses.set(pairs, uses + 1)
    if (uses === 0) this.count += pairs.length
    // also when nobody asks any more
    setTimeout(() => { if (this.all.get(key) === made) this.drop(key) }, MADE_MS).unref()
    // the oldest goes first
    for (const one of this.all.keys()) { if (this.count <= MOST_PAIRS) break; this.drop(one) }
  }
  /** `gist`: a digest of everything that goes into the match, with each letter of both lists. `run` compares them, and is stopped when nobody waits for it any more. */
  async compare(gist: string, run: (signal: AbortSignal) => Promise<ClosedAnswer>, now: () => number, signal: AbortSignal): Promise<ClosedAnswer> {
    for (;;) {
      signal.throwIfAborted()
      const before = this.find(gist, now())
      if (before?.answer) return before.answer
      const other = this.comparing.get(gist)
      if (!other) return this.waits(this.begin(gist, run, now), signal)
      const answer = await this.waits(other, signal).catch(() => null)
      // its process was ended from outside: that says nothing about the lists, so the next one tries it
      if (answer !== null && (answer.ok || answer.why !== 'broken')) return answer
    }
  }
  forget(): void { for (const key of [...this.all.keys()]) this.drop(key) }

  private begin(gist: string, run: (signal: AbortSignal) => Promise<ClosedAnswer>, now: () => number): Comparing {
    const stop = new AbortController()
    const answer = run(stop.signal).then((found) => { if (found.ok) this.put(gist, found.pairs, now(), found); return found }).finally(() => { if (this.comparing.get(gist) === one) this.comparing.delete(gist) })
    const one: Comparing = { answer, waiting: 0, stop }
    this.comparing.set(gist, one)
    return one
  }
  private async waits(one: Comparing, signal: AbortSignal): Promise<ClosedAnswer> {
    one.waiting++
    const { promise, reject } = Promise.withResolvers<never>()
    const stopped = () => reject(signal.reason as Error)
    signal.addEventListener('abort', stopped, { once: true })
    // it can have come while the comparison began, and is said only once
    if (signal.aborted) stopped()
    try {
      return await Promise.race([one.answer, promise])
    } finally {
      signal.removeEventListener('abort', stopped)
      one.waiting--
      if (one.waiting === 0) one.stop.abort()
    }
  }
  private drop(key: string): void {
    const made = this.all.get(key)
    if (!made || !this.all.delete(key)) return
    const uses = this.uses.get(made.pairs)! - 1
    if (uses > 0) { this.uses.set(made.pairs, uses); return }
    this.uses.delete(made.pairs)
    this.count -= made.pairs.length
  }
}

/** A digest of everything that goes into a match, with each letter of both lists, and of whoever shares it with nobody else (`whose`). Nobody can read a record out of it. */
export function gistOfLists(whose: string, given: Omit<GivenLists, 'left' | 'right'>, left: RowsForMatch, right: RowsForMatch): string {
  const hash = new Bun.CryptoHasher('sha256').update(JSON.stringify([whose, left.count, right.count, given]))
  for (const { pieces } of [left, right]) { hash.update('\0'); for (const piece of pieces) hash.update(piece) }
  return hash.digest('hex')
}
