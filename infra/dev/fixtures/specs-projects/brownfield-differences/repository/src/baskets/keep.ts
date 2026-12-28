const DAY = 24 * 60 * 60 * 1000

/** How long a basket is kept after the last visit. */
export const KEEP_BASKET_MS = 90 * DAY

export function isOver(lastVisit: Date, now: Date): boolean {
  return now.getTime() - lastVisit.getTime() > KEEP_BASKET_MS
}
