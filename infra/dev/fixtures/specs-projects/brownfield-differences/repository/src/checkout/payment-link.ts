const HOUR = 60 * 60 * 1000

export const LINK_IS_GOOD_FOR = 24 * HOUR

export function isGood(sentAt: Date, now: Date): boolean {
  return now.getTime() - sentAt.getTime() <= LINK_IS_GOOD_FOR
}
