import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Neighbour } from '../../../packages/common/src/neighbour.ts'
import { need, notFound } from '../../../packages/common/src/refused.ts'
import { bodyOf, Router } from '../../../packages/common/src/router.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { shownAccount, type AccountTables, type HomeAddress } from './account.ts'
import { deleteAccount } from './delete-account.ts'
import type { Outbox } from './messages/outbox.ts'
import { register, type Registration } from './register.ts'
import { askForReset, resetPassword, type ResetLink } from './reset-password.ts'
import { accountIdOf, openSession, type Session } from './sessions.ts'
import { signIn } from './sign-in.ts'

export interface AccountDeps extends AccountTables {
  sessions: Table<Session>
  links: Table<ResetLink>
  outbox: Outbox
  orders: Neighbour
  clock: Clock
}

export function accountRoutes(deps: AccountDeps): Router {
  const { accounts, sessions, links, outbox, orders, clock } = deps
  const signedIn = async (request: Request): Promise<string> => {
    const id = await accountIdOf(sessions, clock, request.headers.get('x-session') ?? '')
    if (!id) throw notFound('session')
    return id
  }
  const opened = async (accountId: string) => ({ token: (await openSession(sessions, clock, accountId)).id, account: shownAccount(need(await accounts.get(accountId), 'account')) })
  return new Router()
    .on('POST', '/accounts', async ({ request }) => opened((await register(deps, clock, await bodyOf<Partial<Registration>>(request))).id))
    .on('POST', '/sessions', async ({ request }) => {
      const { email, password } = await bodyOf<{ email: string; password: string }>(request)
      return opened((await signIn(deps, clock, email ?? '', password ?? '')).id)
    })
    .on('GET', '/me', async ({ request }) => shownAccount(need(await accounts.get(await signedIn(request)), 'account')))
    .on('DELETE', '/sessions', async ({ request }) => {
      await sessions.remove(request.headers.get('x-session') ?? '')
      return { signedOut: true }
    })
    .on('PUT', '/me/address', async ({ request }) => {
      const address = await bodyOf<HomeAddress>(request)
      return shownAccount(need(await accounts.change(await signedIn(request), a => ({ ...a, address })), 'account'))
    })
    .on('POST', '/me/delete', async ({ request }) => {
      await deleteAccount(deps, sessions, orders, await signedIn(request), (await bodyOf<{ password: string }>(request)).password ?? '')
      return { deleted: true }
    })
    .on('POST', '/password/forgotten', async ({ request }) => {
      await askForReset(deps, links, outbox, clock, (await bodyOf<{ email: string }>(request)).email ?? '')
      return { sent: true }
    })
    .on('POST', '/password/new', async ({ request }) => {
      const { token, password } = await bodyOf<{ token: string; password: string }>(request)
      await resetPassword(deps, links, sessions, clock, token ?? '', password ?? '')
      return { changed: true }
    })
    .on('GET', '/messages', async ({ request, url }) => {
      if (!request.headers.get('x-colleague')) throw notFound('page')
      return outbox.to(url.searchParams.get('to') ?? '')
    })
}
