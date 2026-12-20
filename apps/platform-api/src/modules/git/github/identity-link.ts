/**
 * BRN-4: "Link your GitHub account", so that agents can read with the access of the person they work for when an
 * organisation turns on "Agents read only repositories the person can open on the Git host" (person-access.ts).
 *
 * 1. `POST /api/v1/me/git-identities/github` (the signed-in person): 32 random bytes of state, kept as their SHA-256 in
 *    `user_git_link_attempts` for 15 minutes, single use, bound to the person; the answer is the GitHub App's own user
 *    authorization, `<GITHUB_WEB_URL>/login/oauth/authorize?client_id=<the App's>&state=<state>&allow_signup=false`.
 * 2. GitHub sends the person to the App's one callback URL, PLT-05's `GET /api/v1/git/github/callback`, with `code`
 *    and `state` (or `error=access_denied` when they cancelled). The callback asks `isLinkCallback` first: a state that
 *    is one of this person's link attempts is a link, anything else is PLT-05's install, unchanged.
 * 3. `completeLink`: the attempt is consumed; the code is exchanged for a user token (the same exchange as the install),
 *    which reads `GET /user` once and is dropped; GitHub's numeric user id and login are kept in `user_git_identities`
 *    (one GitHub account per person, and per GitHub account one person: `already_linked`). It ends at
 *    `/account/git-accounts?linked=github`, or `?error=<GIT_LINK_ERRORS code>`; every refusal logs
 *    `github_link_refused` with its reason and the parameter names that arrived (never their values).
 *
 * Nothing here is organisation data: the rows belong to the person (`Db.withUser`), and the audit events are on the
 * platform's chain (`orgId: null`), as HND-06's grants are.
 */
import { createHash, randomBytes } from 'node:crypto'
import { sqlState } from '@nexgile/db'
import { GIT_LINK_ATTEMPT_MINUTES, type GitIdentity, type GitLinkError } from '@nexgile/platform-client'
import type { RequestContext } from '../../../http/context.ts'
import type { GitServices } from '../index.ts'
import { GitHubAuthError, isGitHubUnavailable } from './client.ts'
import { exchangeCode, Refusal, type CallbackQuery } from './install.ts'

export const LINK_ATTEMPT_MS = GIT_LINK_ATTEMPT_MINUTES * 60_000
/** Where the callback lands. */
export const GIT_ACCOUNTS_PATH = '/account/git-accounts'

const hashOf = (state: string) => new Uint8Array(createHash('sha256').update(state, 'utf8').digest())

/** A person's linked accounts, newest first. */
export async function gitIdentitiesOf(git: Pick<GitServices, 'db'>, userId: string): Promise<GitIdentity[]> {
  const rows = await git.db.withUser(
    userId,
    (tx) => tx.named('git.identities.list')<{ provider: 'github'; login: string; linkedAt: Date }>`
      select provider, login, linked_at as "linkedAt" from user_git_identities where user_id = ${userId} order by linked_at desc, provider`,
    { name: 'git.identities.list' },
  )
  return rows.map((r) => ({ provider: r.provider, login: r.login, linkedAt: r.linkedAt.toISOString() }))
}

/** The GitHub account a person linked (`user_git_identities`), or null. */
export async function linkedGitHubAccount(git: Pick<GitServices, 'db'>, userId: string): Promise<{ hostUserId: string; login: string } | null> {
  const rows = await git.db.withUser(
    userId,
    (tx) => tx.named('git.identities.github')<{ hostUserId: string; login: string }>`
      select host_user_id::text as "hostUserId", login from user_git_identities where user_id = ${userId} and provider = 'github'`,
    { name: 'git.identities.github' },
  )
  return rows[0] ?? null
}

/** Step 1: the attempt, and the URL to send the person's browser to. 503 without the App. */
export async function startLink(git: GitServices, userId: string): Promise<string> {
  const { app } = git.requireApp()
  const state = randomBytes(32).toString('base64url')
  const now = git.now()
  await git.db.withUser(
    userId,
    async (tx) => {
      // the person's attempts that ended are of no use any more (privacy.retention deletes the rest after 7 days)
      await tx.named('git.link.prune')`delete from user_git_link_attempts where user_id = ${userId} and (consumed_at is not null or expires_at < ${new Date(now)})`
      await tx.named('git.link.start')`
        insert into user_git_link_attempts (state_hash, user_id, provider, created_at, expires_at)
        values (${hashOf(state)}, ${userId}, 'github', ${new Date(now)}, ${new Date(now + LINK_ATTEMPT_MS)})`
    },
    { name: 'git.link.start' },
  )
  const url = new URL('/login/oauth/authorize', `${git.github.webUrl}/`)
  url.searchParams.set('client_id', app.clientId)
  url.searchParams.set('state', state)
  url.searchParams.set('allow_signup', 'false')
  return url.toString()
}

/** Step 2: whether the callback's state is one of this person's link attempts (used or not), so it is no install. */
export async function isLinkCallback(git: Pick<GitServices, 'db'>, userId: string, state: string | undefined): Promise<boolean> {
  if (!state || state.length > 512) return false
  const rows = await git.db.withUser(
    userId,
    (tx) => tx.named('git.link.find')`select 1 from user_git_link_attempts where state_hash = ${hashOf(state)} and user_id = ${userId}`,
    { name: 'git.link.find' },
  )
  return rows.length > 0
}

class LinkRefusal extends Error {
  constructor(
    readonly reason: GitLinkError,
    readonly detail: string,
  ) {
    super(detail)
  }
}

/** GitHub's own answer about the account whose user token this is. */
async function githubAccountOf(git: GitServices, userToken: string): Promise<{ id: number; login: string }> {
  let res
  try {
    res = await git.client.request<{ id?: unknown; login?: unknown }>({ endpoint: 'user.get', path: '/user', auth: { kind: 'token', token: userToken } })
  } catch (err) {
    // a user token GitHub just made and now refuses: GitHub is not answering usefully
    if (err instanceof GitHubAuthError || isGitHubUnavailable(err)) throw new LinkRefusal('github_unavailable', 'GitHub did not answer GET /user')
    throw err
  }
  const id = res.data?.id
  const login = res.data?.login
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof login !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(login)) {
    throw new LinkRefusal('github_unavailable', 'GitHub answered GET /user without an id and a login')
  }
  return { id, login }
}

/**
 * Step 3: returns where to send the browser. Never throws for a refusal (the location says why); throws for a missing
 * App configuration (503) and for unexpected errors (500).
 */
export async function completeLink(git: GitServices, ctx: RequestContext, query: CallbackQuery): Promise<string> {
  const { app } = git.requireApp()
  if (ctx.principal.kind !== 'user') throw new Error('the callback needs a signed-in person')
  const userId = ctx.principal.userId
  const params = Object.keys(query)
    .filter((k) => query[k as keyof CallbackQuery] !== undefined)
    .sort()
  const now = new Date(git.now())
  const stateHash = hashOf(query.state ?? '')
  const audit = {
    actor: { type: 'user' as const, id: userId },
    target: { type: 'user', id: userId },
    requestId: ctx.requestId,
    ip: ctx.clientIp,
    userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  }
  try {
    // the attempt is used once, whatever comes next (a code GitHub refused cannot be tried again either)
    const consumed = await git.db.withUser(
      userId,
      (tx) => tx.named('git.link.consume')`
        update user_git_link_attempts set consumed_at = ${now}
        where state_hash = ${stateHash} and user_id = ${userId} and consumed_at is null and expires_at > ${now} returning provider`,
      { name: 'git.link.consume' },
    )
    if (consumed.length === 0) throw new LinkRefusal('state_invalid', 'no open link of this person has this state (used, or older than 15 minutes)')
    if (query.error) throw new LinkRefusal(query.error === 'access_denied' ? 'cancelled' : 'state_invalid', `GitHub sent the person back with an error (${query.error.slice(0, 64)})`)
    if (!query.code) throw new LinkRefusal('state_invalid', 'the callback has no code')
    let userToken: string
    try {
      userToken = await exchangeCode(git.client, app.clientId, app.clientSecret, query.code)
    } catch (err) {
      if (err instanceof Refusal) throw new LinkRefusal(err.reason === 'github_unavailable' ? 'github_unavailable' : 'state_invalid', err.detail)
      throw err
    }
    const account = await githubAccountOf(git, userToken)
    try {
      await git.db.withUser(
        userId,
        async (tx) => {
          const before = await tx.named('git.identities.before')<{ hostUserId: string }>`
            select host_user_id::text as "hostUserId" from user_git_identities where user_id = ${userId} and provider = 'github' for update`
          await tx.named('git.identities.link')`
            insert into user_git_identities (user_id, provider, host_user_id, login, linked_at, updated_at)
            values (${userId}, 'github', ${account.id}, ${account.login}, ${now}, ${now})
            on conflict (user_id, provider) do update set
              host_user_id = excluded.host_user_id,
              login = excluded.login,
              linked_at = case when user_git_identities.host_user_id = excluded.host_user_id then user_git_identities.linked_at else excluded.linked_at end,
              updated_at = excluded.updated_at`
          const relinked = before.length > 0 && before[0]!.hostUserId !== String(account.id)
          await git.auditSink.record({ action: 'user.git_identity_linked', orgId: null, ...audit, outcome: 'success', details: { provider: 'github', relinked } }, tx)
        },
        { name: 'git.identities.link' },
      )
    } catch (err) {
      // the GitHub account is another person's (the unique index holds across rows row-level security hides)
      if (sqlState(err) === '23505' || sqlState((err as { cause?: unknown }).cause) === '23505') throw new LinkRefusal('already_linked', 'the GitHub account is linked to another person')
      throw err
    }
    ctx.log.info('GitHub account linked', { event: 'github_link_completed' })
    return `${GIT_ACCOUNTS_PATH}?linked=github`
  } catch (err) {
    if (!(err instanceof LinkRefusal)) throw err
    ctx.log.warn('GitHub account link refused', { event: 'github_link_refused', reason: err.reason, detail: err.detail, params })
    return `${GIT_ACCOUNTS_PATH}?error=${err.reason}`
  }
}

/** `DELETE /api/v1/me/git-identities/github`: true when there was one. */
export async function unlinkGitHub(git: Pick<GitServices, 'db' | 'auditSink'>, ctx: RequestContext, userId: string): Promise<boolean> {
  return git.db.withUser(
    userId,
    async (tx) => {
      const gone = await tx.named('git.identities.unlink')`delete from user_git_identities where user_id = ${userId} and provider = 'github' returning user_id`
      if (gone.length === 0) return false
      await git.auditSink.record(
        {
          action: 'user.git_identity_unlinked',
          orgId: null,
          actor: { type: 'user', id: userId },
          target: { type: 'user', id: userId },
          outcome: 'success',
          details: { provider: 'github' },
          requestId: ctx.requestId,
          ip: ctx.clientIp,
          userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
        },
        tx,
      )
      return true
    },
    { name: 'git.identities.unlink' },
  )
}
