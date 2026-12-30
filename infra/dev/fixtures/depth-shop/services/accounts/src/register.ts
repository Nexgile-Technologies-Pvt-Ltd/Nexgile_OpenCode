import type { Clock } from '../../../packages/common/src/clock.ts'
import { newId } from '../../../packages/common/src/ids.ts'
import { isEmail } from '../../../packages/common/src/plain-text.ts'
import { Refused, wrongInput } from '../../../packages/common/src/refused.ts'
import { emailKey, type Account, type AccountTables } from './account.ts'
import { hashed } from './passwords.ts'

export interface Registration {
  email: string
  name: string
  password: string
}

export async function register(tables: AccountTables, clock: Clock, given: Partial<Registration>): Promise<Account> {
  const email = emailKey(given.email ?? '')
  const name = (given.name ?? '').trim()
  if (!isEmail(email)) throw wrongInput('Please enter an email address.')
  if (!name) throw wrongInput('Please enter your name.')
  const passwordHash = await hashed(given.password)
  const account: Account = { id: newId(), email, name, passwordHash, address: null, madeAt: clock.now().toISOString(), wrongTries: 0, blockedUntil: null }
  if (!await tables.emails.add({ id: email, accountId: account.id })) throw new Refused('known_email', 'There is an account with this email address already. You can sign in, or ask for a new password.')
  await tables.accounts.put(account)
  return account
}
