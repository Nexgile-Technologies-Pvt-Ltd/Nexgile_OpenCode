import type { Neighbour } from '../../../packages/common/src/neighbour.ts'
import { need, Refused } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import type { AccountTables } from './account.ts'
import { isRight } from './passwords.ts'
import { endSessions, type Session } from './sessions.ts'

const OPEN = ['submitted', 'checking', 'confirmed', 'refused', 'paid']

/** Takes the account, its address and its sessions away. The orders stay in the orders service. */
export async function deleteAccount(tables: AccountTables, sessions: Table<Session>, orders: Neighbour, accountId: string, password: string): Promise<void> {
  const account = need(await tables.accounts.get(accountId), 'account')
  if (!await isRight(password, account.passwordHash)) throw new Refused('wrong_password', 'The password is not right.', 401)
  for (let page = 1, pages = 1; page <= pages; page++) {
    const answer = await orders.ask<{ orders: Array<{ status: string }>; pages: number }>('GET', `/orders?page=${page}`, undefined, { 'x-customer-id': accountId })
    if (answer.orders.some(o => OPEN.includes(o.status))) throw new Refused('open_orders', 'You have an order that is not finished. The account can be deleted when it has left our hall.')
    pages = answer.pages
  }
  await endSessions(sessions, accountId)
  await tables.accounts.remove(accountId)
  await tables.emails.remove(account.email)
}
