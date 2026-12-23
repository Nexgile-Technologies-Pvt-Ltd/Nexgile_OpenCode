import { accountById, checkPassword, type Account } from './accounts.ts'

/** セッションは最後の操作から30分で切れる。 */
export const SESSION_IDLE_MINUTES = 30

const sessions = new Map<string, { accountId: string; lastUsed: Date }>()

export async function signIn(email: string, password: string, now = new Date()): Promise<string> {
  const account = await checkPassword(email, password)
  if (!account) throw new Error('wrong_email_or_password')
  const id = crypto.randomUUID()
  sessions.set(id, { accountId: account.id, lastUsed: now })
  return id
}

/** セッションの会員を返す。切れていれば null。使うたびに期限が延びる。 */
export function currentAccount(sessionId: string, now = new Date()): Account | null {
  const session = sessions.get(sessionId)
  if (!session) return null
  if (now.getTime() - session.lastUsed.getTime() > SESSION_IDLE_MINUTES * 60_000) {
    sessions.delete(sessionId)
    return null
  }
  session.lastUsed = now
  return accountById(session.accountId) ?? null
}

export function signOut(sessionId: string): void {
  sessions.delete(sessionId)
}
