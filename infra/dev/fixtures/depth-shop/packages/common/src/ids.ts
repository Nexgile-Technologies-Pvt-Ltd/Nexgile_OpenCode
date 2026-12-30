import { randomBytes, randomUUID } from 'node:crypto'

export const newId = (): string => randomUUID()

/** Long enough that nobody guesses it: for sessions, links and visitors. */
export const newToken = (): string => randomBytes(24).toString('base64url')
