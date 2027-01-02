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

const KEPT = 'kept:'
/** A key that the secret had before, and that still opens what was locked with it (STP-1). `id`: the number of the key, as it stands in the locked texts. */
export const rowOfKept = (secret: string, id: string): string => `${KEPT}${secret}:${id}`
export const isKeptRow = (row: string): boolean => row.startsWith(KEPT)
export const idOfKept = (row: string): string => row.slice(row.lastIndexOf(':') + 1)

/** Said wherever a place names a secret that is a key. */
/** `isKey`: `files` of a password with which files open. */
export const isAKey = (secret: string, isKey: boolean | 'files' = true): string => `The secret "${secret}" is ${isKey === 'files' ? 'a password of files' : 'a key for steps that encrypt and sign'}. It never leaves the Runtime, so nothing signs in with it.`
