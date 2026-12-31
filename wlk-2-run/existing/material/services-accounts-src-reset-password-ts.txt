import { after, HOUR, isPast, type Clock } from '../../../packages/common/src/clock.ts'
import { newToken } from '../../../packages/common/src/ids.ts'
import { Refused } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { accountOf, type AccountTables } from './account.ts'
import type { Outbox } from './messages/outbox.ts'
import { resetMessage } from './messages/texts.ts'
import { hashed } from './passwords.ts'
import { endSessions, type Session } from './sessions.ts'

export const LINK_HOURS = 1

export interface ResetLink {
  /** The secret part of the link. */
  id: string
  accountId: string
  endsAt: string
}

/** Sends a link when there is such an account. The page says the same in both cases. */
export async function askForReset(tables: AccountTables, links: Table<ResetLink>, outbox: Outbox, clock: Clock, email: string): Promise<void> {
  const account = await accountOf(tables, email)
  if (!account) return
  const link: ResetLink = { id: newToken(), accountId: account.id, endsAt: after(clock, LINK_HOURS * HOUR) }
  await links.put(link)
  await outbox.send(account.email, resetMessage(link.id))
}

/** A link works once. Every device is signed out. */
export async function resetPassword(tables: AccountTables, links: Table<ResetLink>, sessions: Table<Session>, clock: Clock, token: string, password: string): Promise<void> {
  const passwordHash = await hashed(password)
  const link = await links.remove(token)
  if (!link || isPast(link.endsAt, clock)) throw new Refused('link_ended', 'This link has ended. Please ask for a new one.')
  await tables.accounts.change(link.accountId, a => ({ ...a, passwordHash, wrongTries: 0, blockedUntil: null }))
  await endSessions(sessions, link.accountId)
}
