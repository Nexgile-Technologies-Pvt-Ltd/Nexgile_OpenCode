import { after, isPast, MINUTE, type Clock } from '../../../packages/common/src/clock.ts'
import { Refused } from '../../../packages/common/src/refused.ts'
import { accountOf, type Account, type AccountTables } from './account.ts'
import { isRight } from './passwords.ts'

export const MOST_WRONG_TRIES = 5
export const BLOCKED_MINUTES = 10

/** The same words for an unknown address and a wrong password: nobody learns here who has an account. */
const wrong = (): Refused => new Refused('wrong_sign_in', 'The email address or the password is not right.', 401)

export async function signIn(tables: AccountTables, clock: Clock, email: string, password: string): Promise<Account> {
  const account = await accountOf(tables, email)
  if (!account) throw wrong()
  if (account.blockedUntil && !isPast(account.blockedUntil, clock)) throw new Refused('blocked', `There were ${MOST_WRONG_TRIES} wrong passwords in a row. Please wait ${BLOCKED_MINUTES} minutes.`, 429)
  if (await isRight(password, account.passwordHash)) {
    if (account.wrongTries > 0) await tables.accounts.change(account.id, a => ({ ...a, wrongTries: 0, blockedUntil: null }))
    return account
  }
  await tables.accounts.change(account.id, a => {
    const wrongTries = a.wrongTries + 1
    return wrongTries >= MOST_WRONG_TRIES ? { ...a, wrongTries: 0, blockedUntil: after(clock, BLOCKED_MINUTES * MINUTE) } : { ...a, wrongTries }
  })
  throw wrong()
}
