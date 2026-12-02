/**
 * The reconnect backoff of the co-editing provider and the project event stream (SPC-02), in a module of its own so
 * that `events.ts` (which the web app's Specs area loads, SPC-16) does not pull in yjs and the provider.
 */

/**
 * The wait before reconnect `attempt` (0 first): a ceiling doubling from `minMs` up to `maxMs`, and a random point
 * in the upper half of it (never under `minMs`), so clients that lost the same server do not all come back at once.
 */
export function backoffDelay(attempt: number, minMs: number, maxMs: number, random: () => number = Math.random): number {
  const ceiling = Math.min(maxMs, minMs * 2 ** Math.min(attempt, 20))
  return Math.max(minMs, Math.round(ceiling / 2 + random() * (ceiling / 2)))
}
