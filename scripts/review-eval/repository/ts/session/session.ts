import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export interface Session {
  userId: string
  tokenHash: string
  /** Milliseconds since 1970. */
  expiresAt: number
}

export interface SessionStore {
  read(userId: string): Promise<Session | null>
  write(session: Session): Promise<void>
  remove(userId: string): Promise<void>
}

const HOURS_12 = 12 * 60 * 60 * 1000
const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

export async function begin(store: SessionStore, userId: string, now: number): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await store.write({ userId, tokenHash: hashOf(token), expiresAt: now + HOURS_12 })
  return token
}

/** The session of this token, or null. One that ended is removed. */
export async function check(store: SessionStore, userId: string, token: string, now: number): Promise<Session | null> {
  const session = await store.read(userId)
  if (!session) return null
  if (session.expiresAt <= now) {
    await store.remove(userId)
    return null
  }
  const [a, b] = [Buffer.from(session.tokenHash), Buffer.from(hashOf(token))]
  return a.length === b.length && timingSafeEqual(a, b) ? session : null
}

export async function end(store: SessionStore, userId: string): Promise<void> {
  await store.remove(userId)
}
