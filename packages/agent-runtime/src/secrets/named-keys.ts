/**
 * The named secrets of an area (TOL-1) lie among its other secrets, under names that no connection to a business system can have. What several places
 * share stands here once: a connection names the secret, and its own row in the table only says which one (`source` is `named`). docs/agents/named-secrets.md
 */
const FRONT = 'named:'
export const rowOfNamed = (secret: string): string => `${FRONT}${secret}`
/** The named secret with this row. Null: it is the secret of something else. */
export const namedOfRow = (row: string): string | null => (row.startsWith(FRONT) ? row.slice(FRONT.length) : null)

const NEXT = 'next:'
/** The new value that stands beside the one that holds, until every place has taken it. */
export const rowOfNext = (secret: string): string => `${NEXT}${secret}`
export const nextOfRow = (row: string): string | null => (row.startsWith(NEXT) ? row.slice(NEXT.length) : null)
