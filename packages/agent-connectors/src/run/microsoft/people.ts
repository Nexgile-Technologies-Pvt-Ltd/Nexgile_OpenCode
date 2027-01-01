/** People of the company by their mail addresses, and back: https://learn.microsoft.com/en-us/graph/api/user-list */
import { BadInput } from '../../calls/fill.ts'
import { type Asks } from '../asking.ts'
import { listed, quoted } from './common.ts'
import { withId } from '../common.ts'

export interface User { id: string; displayName?: string | null; mail?: string | null; userPrincipalName?: string | null }
/** "By default, the in operator supports up to 15 expressions": https://learn.microsoft.com/en-us/graph/filter-query-parameter */
const MOST = 15
const WHAT = 'id,displayName,mail,userPrincipalName'

async function usersBy(parts: Asks, all: readonly string[], filterOf: (some: string) => string): Promise<User[]> {
  const found: User[] = []
  for (let at = 0; at < all.length; at += MOST) {
    const some = all.slice(at, at + MOST)
    // the same person can be found by the address and by the name of the account
    found.push(...(await listed<User>(parts, '/users', 2 * MOST, { query: { $filter: filterOf(some.map(quoted).join(',')), $select: WHAT } })).all)
  }
  return found
}

/** Those with these addresses, in the same order. */
export async function peopleWith(parts: Asks, mails: readonly string[]): Promise<User[]> {
  const found = await usersBy(parts, mails, (some) => `mail in (${some}) or userPrincipalName in (${some})`)
  return mails.map((mail) => {
    const is = (other: string | null | undefined) => other?.toLowerCase() === mail.toLowerCase()
    const one = found.find((user) => is(user.mail)) ?? found.find((user) => is(user.userPrincipalName))
    if (one === undefined) throw new BadInput(`Nobody in the company has the mail address "${mail}".`)
    return withId(one, 'the number of a person')
  })
}

/** Those with these numbers, in the same order. */
export async function peopleBy(parts: Asks, ids: readonly string[]): Promise<User[]> {
  const found = await usersBy(parts, ids, (some) => `id in (${some})`)
  return ids.map((id) => {
    const one = found.find((user) => user.id?.toLowerCase() === id.toLowerCase())
    if (one === undefined) throw new BadInput(`Nobody in the company has the number "${id}".`)
    return one
  })
}

export const calledAs = ({ mail, userPrincipalName, displayName, id }: User): string => mail ?? userPrincipalName ?? displayName ?? id
/** What people read in place of their numbers. Somebody who has left the company keeps the number. */
export async function namesOf(parts: Asks, ids: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const all = [...new Set(ids.filter((one): one is string => typeof one === 'string' && one !== ''))]
  const names = new Map(all.map((id) => [id, id]))
  for (const user of await usersBy(parts, all, (some) => `id in (${some})`)) names.set(user.id, calledAs(user))
  return names
}
