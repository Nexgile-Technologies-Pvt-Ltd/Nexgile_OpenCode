/** Who somebody is at the Git host of a pull request, and whether it is their own (PRQ-5). */
import type { OrgTx } from '@nexgile/db'
import type { PullRequestAccount, PullRequestOwnReviewAnswer } from '@nexgile/platform-client'
import { mayApproveOwn } from '../../modules/git/git-settings.ts'
import { serversOf } from '../../modules/git/person/places.ts'
import type { NoAccess } from '../../modules/git/person/service.ts'
import type { HostPerson } from '../../specs/repo-sync/request-to-read.ts'
import { isOneOf, ownAccounts } from '../people.ts'
import { agentOf, type RepositoryRow } from '../store.ts'
import { HostRefused } from '../talk/host.ts'
import type { AtHost } from '../talk/index.ts'
import type { PeopleReviewsEnv } from './env.ts'

export type Me = PullRequestOwnReviewAnswer['me']

/** The transaction has to be the person's (`userId`). */
export async function meAt(env: Pick<PeopleReviewsEnv, 'people' | 'botLogin' | 'gitHubUrl'>, tx: OrgTx, userId: string, repository: RepositoryRow, of: { pullRequestId: string; author: HostPerson | null }): Promise<Me> {
  const mine = (await env.people.accountsOf(tx, userId)).find((a) => a.baseUrl === repository.baseUrl)
  const account = async (): Promise<PullRequestAccount> => {
    if ((await env.people.choiceOf(tx, userId)).identity !== 'person') return 'turned_off'
    if (!(await serversOf(tx, env.gitHubUrl)).some((s) => s.baseUrl === repository.baseUrl) || !(await env.people.signInsOf(tx)).has(repository.baseUrl)) return 'no_sign_in'
    if (!mine || mine.state === 'identity') return 'not_linked'
    return mine.state === 'valid' ? 'linked' : mine.state === 'sso' ? 'sso' : 'ended'
  }
  const isAuthor = isOneOf((await ownAccounts(tx, userId, env.gitHubUrl)).accounts, repository, of.author)
  return {
    account: await account(), login: mine?.login ?? null,
    own: isAuthor ? 'author' : (await agentOf(tx, of.pullRequestId, env.botLogin))?.userId === userId ? 'agent' : null,
    mayApproveOwn: await mayApproveOwn(tx),
  }
}

/** The person's own account gives no access now. */
export class NoAccount extends Error {
  override readonly name = 'NoAccount'
  constructor(readonly needs: NoAccess) {
    super(`The person's account gives no access: ${needs}`)
  }
}

/**
 * Does something at the host with the account of the person, whose access is renewed once when the host does not take it. An access that is over is noted, and the
 * person is told. Nothing is ever done as somebody else instead.
 */
export async function asPersonAt<T>(env: Pick<PeopleReviewsEnv, 'people'>, who: { orgId: string; userId: string }, repository: Pick<RepositoryRow, 'baseUrl'>, signal: AbortSignal, run: (as: AtHost) => Promise<T>): Promise<T> {
  let refused: string | null = null
  for (;;) {
    const access = await env.people.accessOf(who, repository.baseUrl, signal, refused)
    if ('needs' in access) throw new NoAccount(access.needs)
    try {
      return await run({ id: access.account.id, login: access.account.login, token: access.token })
    } catch (err) {
      if (!(err instanceof HostRefused) || (err.refusal !== 'ended' && err.refusal !== 'sso')) throw err
      if (err.refusal === 'ended' && refused === null) {
        refused = access.token
        continue
      }
      await env.people.noteRefused(who, repository.baseUrl, access.token, err.refusal)
      throw new NoAccount(err.refusal)
    }
  }
}
