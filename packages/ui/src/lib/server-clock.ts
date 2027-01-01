/**
 * The server's clock, as this page knows it. What counts seconds from a time that the server gave ("Working on the
 * answer… 12 s", "5 minutes ago") must not count with this computer's own clock: a computer that is three minutes ahead
 * showed "3 min 02 s" for an answer that was asked for two seconds ago, and one that is behind "in 3 minutes" for
 * something that just happened. What a page works out and sends, such as the last day of a key, is a moment of the
 * server too.
 *
 * Every answer of the platform and of the Runtime names its time (the `Date` header, in whole seconds; the answers are
 * never cached). `apps/web/src/shell/platform.ts` and the Console's `api/client.ts` note it. Until the first one, and
 * while the two clocks agree, this is the computer's own time.
 */

/** A smaller difference is the header's whole seconds and the way of the answer, no wrong clock. */
export const CLOCKS_AGREE_MS = 3000

let ahead = 0

/**
 * Notes the `Date` of an answer that arrived now. A missing or unreadable one changes nothing, and neither does one that
 * says nearly the same as before: a time that goes back by half a second would turn round what came first.
 */
export function noteServerDate(date: string | null, arrived: number = Date.now()): void {
  const server = date ? Date.parse(date) : Number.NaN
  if (!Number.isFinite(server)) return
  // The header cuts the second off: half of one on average
  const difference = server + 500 - arrived
  if (Math.abs(difference - ahead) < CLOCKS_AGREE_MS) return
  ahead = Math.abs(difference) < CLOCKS_AGREE_MS ? 0 : difference
}

/** What the server's clock shows when this computer's shows `own`. */
export const serverTime = (own: number): number => own + ahead

/** Now, by the server's clock. */
export const serverNow = (): number => serverTime(Date.now())
