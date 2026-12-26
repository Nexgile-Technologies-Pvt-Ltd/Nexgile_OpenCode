/**
 * The server's clock, as this page knows it. What counts seconds from a time that the server gave ("Working on the
 * answer… 12 s", "5 minutes ago") must not count with this computer's own clock: a computer that is three minutes ahead
 * showed "3 min 02 s" for an answer that was asked for two seconds ago, and one that is behind "in 3 minutes" for
 * something that just happened.
 *
 * Every answer of the platform names the server's time (its `Date` header, in whole seconds; the answers are never
 * cached). `platform.ts` notes it. Until the first one, and while the two clocks agree, this is the computer's own time.
 */

/** A smaller difference is the header's whole seconds and the way of the answer, no wrong clock. */
export const CLOCKS_AGREE_MS = 3000

let ahead = 0

/** Notes the `Date` of an answer that arrived now. A missing or unreadable one changes nothing. */
export function noteServerDate(date: string | null, arrived: number = Date.now()): void {
  const server = date ? Date.parse(date) : Number.NaN
  if (!Number.isFinite(server)) return
  // The header cuts the second off: half of one on average
  const difference = server + 500 - arrived
  ahead = Math.abs(difference) < CLOCKS_AGREE_MS ? 0 : difference
}

/** Now, by the server's clock. */
export const serverNow = (): number => Date.now() + ahead
