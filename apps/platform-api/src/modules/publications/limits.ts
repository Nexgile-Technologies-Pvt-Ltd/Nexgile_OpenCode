/** Requests that write into one page, from all of its visitors together (SHW-3). The other limits are `PUBLICATION_LIMITS`. */
export const WRITES_OF_A_PAGE = { limit: 300, windowSeconds: 60 } as const
