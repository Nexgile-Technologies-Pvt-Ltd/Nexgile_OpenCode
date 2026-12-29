/** What becomes of an answer whose sentences were held against what was read (SAF-5): how many of them rest on a source, and whether that is enough. */

export interface Share {
  /** Sentences that claim something. */
  claims: number
  /** Those of them that a source says. */
  held: number
}

/** Whether so many are enough. An answer that claims nothing needs no source. `least`: "0.8". */
export const isEnough = ({ claims, held }: Share, least: string): boolean => claims === 0 || held / claims >= Number(least) - 1e-9

/** In whole percent. It never says that the limit is reached when it is not: 79.6 % under a limit of 80 % is 79. */
export function percentOf(share: Share, least?: string): number {
  if (share.claims === 0) return 100
  const exact = (share.held / share.claims) * 100
  const near = Math.round(exact)
  return least !== undefined && !isEnough(share, least) && near >= Number(least) * 100 ? Math.floor(exact) : near
}
