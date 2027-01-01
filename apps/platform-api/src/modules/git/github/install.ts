/**
 * The install flow (PLT-05 step 4).
 *
 * 1. `POST …/git/github/install` (`git.installation.manage`): 32 random bytes of state, stored as their SHA-256 in
 *    `git_install_attempts` for 15 minutes, single use, bound to the organisation and the person; the answer is
 *    `<GITHUB_WEB_URL>/apps/<slug>/installations/new?state=<state>`. For an existing installation,
 *    authorize directly instead. GitHub's Configure page does not run the install callback.
 * 2. GitHub installs the App and, with "Request user authorization (OAuth) during installation", sends the person to
 *    the callback with a user-authorization `code`, and (what GitHub and the fake send) `installation_id`,
 *    `setup_action` and `state`. None of these is trusted.
 * 3. `GET /api/v1/git/github/callback` (the signed-in person): the attempt of this person (by `state`; without one,
 *    their single open new team install younger than 15 minutes), still allowed to manage installations; the code exchanged
 *    for a user token (`POST <GITHUB_WEB_URL>/login/oauth/access_token`) that lists the installations the person can
 *    see (`GET /user/installations`), which must hold `installation_id` (or match the id from `GET /user` for an
 *    existing personal installation, or prove ownership of the team admin's chosen account on reconnect).
 *    The user token is dropped and the installation read with the App JWT
 *    (`GET /app/installations/{id}`); refused when another
 *    organisation holds it; else attached, the attempt consumed and a repository sync queued in one transaction.
 *
 * It ends at `/o/<orgSlug>/settings/git?installed=1&account=<login>`, or `?error=<code>` (GIT_INSTALL_ERRORS), with `&account=<login>`
 * for `already_attached` (the account the App is installed on, never the organisation that has it). When GitHub
 * does not answer (timeout, 5xx, rate limit) it is `github_unavailable` and the attempt stays usable for its 15
 * minutes. Every refusal writes `git.installation.attach_refused` and logs `github_install_refused` with the
 * parameter names that arrived (never their values).
 */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { GIT_INSTALL_ATTEMPT_MINUTES, type GitInstallError } from '@nexgile/platform-client'
import type { Authorizer } from '../../../authz/authorize.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { GitServices } from '../index.ts'
import { GitHubAuthError, GitHubNotFoundError, isGitHubUnavailable, type GitHubClient } from './client.ts'
import { enqueueSync } from './sync.ts'
import { AlreadyAttachedError, attachedOrgOf, attachInstallation, consumeAttempt, createAttempt, findAttempts, type AttemptRow } from './store.ts'

export const ATTEMPT_MS = GIT_INSTALL_ATTEMPT_MINUTES * 60_000
// The dot cannot occur in a normal base64url state. Hash the entire value, including the purpose.
const PERSONAL_STATE = 'personal.'

export interface InstallActor {
  userId: string
  requestId: string
  ip: string | null
  userAgent: string | null
}

export function stateHashOf(state: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(state, 'utf8').digest())
}

export function userAuthorizationUrl(webUrl: string, clientId: string, state: string): string {
  const url = new URL('/login/oauth/authorize', webUrl)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('state', state)
  url.searchParams.set('allow_signup', 'false')
  return url.toString()
}

/** Starts an install in the organisation's transaction; returns the URL to open on GitHub. */
export async function startInstall(git: GitServices, tx: OrgTx, actor: InstallActor, { existing, teamAccount }: { existing?: 'personal' | undefined; teamAccount?: string | undefined } = {}): Promise<string> {
  const { app } = git.requireApp()
  const nonce = randomBytes(32).toString('base64url')
  const state = existing === 'personal' ? PERSONAL_STATE + nonce : nonce
  const now = git.now()
  await createAttempt(tx, stateHashOf(state), actor.userId, new Date(now), new Date(now + ATTEMPT_MS), teamAccount)
  await git.auditSink.record(
    {
      action: 'git.installation.started',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'organization', id: tx.orgId },
      outcome: 'success',
      details: { provider: 'github' },
      requestId: actor.requestId,
      ip: actor.ip,
      userAgent: actor.userAgent,
    },
    tx,
  )
  if (existing === 'personal' || teamAccount) return userAuthorizationUrl(git.github.webUrl, app.clientId, state)
  return `${git.github.webUrl}/apps/${encodeURIComponent(app.slug)}/installations/new?state=${state}`
}

export interface CallbackQuery {
  code?: string | undefined
  installation_id?: string | undefined
  setup_action?: string | undefined
  state?: string | undefined
  error?: string | undefined
  error_description?: string | undefined
}

export class Refusal extends Error {
  constructor(
    readonly reason: GitInstallError,
    readonly detail: string,
    readonly account?: string,
  ) {
    super(detail)
  }
}

interface AppInstallation {
  id?: unknown
  account?: { id?: unknown; login?: unknown; type?: unknown }
  repository_selection?: unknown
  permissions?: unknown
  suspended_at?: unknown
}

const settingsPath = (slug: string, query: string) => `/o/${encodeURIComponent(slug)}/settings/git?${query}`

/** `github_unavailable` when GitHub did not answer usefully; the error otherwise. */
function unavailableOr(err: unknown, step: string): never {
  if (isGitHubUnavailable(err)) throw new Refusal('github_unavailable', `GitHub did not answer the ${step}`)
  throw err
}

export async function exchangeCode(client: GitHubClient, clientId: string, clientSecret: string, code: string): Promise<string> {
  let res
  try {
    res = await client.request<{ access_token?: unknown; error?: unknown }>({
      endpoint: 'oauth.access_token',
      method: 'POST',
      base: 'web',
      path: '/login/oauth/access_token',
      auth: { kind: 'none' },
      json: { client_id: clientId, client_secret: clientSecret, code },
    })
  } catch (err) {
    unavailableOr(err, 'code exchange')
  }
  const token = res.data?.access_token
  if (typeof token === 'string' && token.length > 0) return token
  const error = typeof res.data?.error === 'string' ? res.data.error : 'no_token'
  // An expired or used code: the person starts again. Wrong client credentials are this service's configuration.
  if (error === 'bad_verification_code') throw new Refusal('state_invalid', 'GitHub refused the code (expired or used)')
  throw new Refusal('github_unavailable', `GitHub refused the code exchange (${error.slice(0, 64)})`)
}

/** GitHub's own answer about the account whose user token this is. */
export async function githubAccountOf(client: GitHubClient, userToken: string): Promise<{ id: number; login: string }> {
  let res
  try {
    res = await client.request<{ id?: unknown; login?: unknown }>({ endpoint: 'user.get', path: '/user', auth: { kind: 'token', token: userToken } })
  } catch (err) {
    if (err instanceof GitHubAuthError || isGitHubUnavailable(err)) throw new Refusal('github_unavailable', 'GitHub did not answer GET /user')
    throw err
  }
  const id = res.data?.id
  const login = res.data?.login
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof login !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(login)) {
    throw new Refusal('github_unavailable', 'GitHub answered GET /user without an id and a login')
  }
  return { id, login }
}

async function visibleInstallations(client: GitHubClient, userToken: string): Promise<AppInstallation[]> {
  try {
    return await client.paginate<{ installations?: AppInstallation[] }, AppInstallation>(
      { endpoint: 'user.installations', path: '/user/installations', query: { per_page: 100 }, auth: { kind: 'token', token: userToken } },
      (page) => page?.installations,
    )
  } catch (err) {
    // A user token GitHub just made and now refuses: GitHub is not answering usefully.
    if (err instanceof GitHubAuthError) throw new Refusal('github_unavailable', 'GitHub refused the user token it issued')
    unavailableOr(err, 'installation list')
  }
}

type VerifiedInstallation = { id: string; accountId: number; type: 'User' | 'Organization' }
type PersonsRepository = { id?: unknown; permissions?: { admin?: unknown } }
type Membership = { state?: unknown; role?: unknown; organization?: { id?: unknown } }

/** An owner of the organisation, by GitHub's own list. */
async function ownsOrganization(client: GitHubClient, userToken: string, id: number): Promise<boolean> {
  try {
    const memberships = await client.paginate<Membership[], Membership>(
      { endpoint: 'user.memberships', path: '/user/memberships/orgs', query: { state: 'active', per_page: 100 }, auth: { kind: 'token', token: userToken } },
      page => Array.isArray(page) ? page : [],
    )
    return memberships.some(m => m.state === 'active' && m.role === 'admin' && m.organization?.id === id)
  } catch (err) {
    if (err instanceof GitHubAuthError || err instanceof GitHubNotFoundError) return false
    unavailableOr(err, 'organisation membership list')
  }
}

/**
 * Whether every repository that the installation reaches is one this person administers. GitHub lets the administrator of
 * a repository install an App that asks for no right over the organisation, as ours does, for the repositories they
 * administer: https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party. The App says
 * how many there are, and the person's own list which of them they administer.
 */
async function administersAll(git: GitServices, userToken: string, installationId: string): Promise<boolean> {
  const { signer } = git.requireApp()
  try {
    const made = await git.client.request<{ token?: unknown }>({
      endpoint: 'app.installation.access_tokens', method: 'POST', path: `/app/installations/${installationId}/access_tokens`,
      auth: await signer.auth(), json: { permissions: { metadata: 'read' } }, rateLimitKey: 'app',
    })
    if (typeof made.data?.token !== 'string' || !made.data.token) return false
    const all = (await git.client.request<{ total_count?: unknown }>({
      endpoint: 'installation.repositories', path: '/installation/repositories', query: { per_page: 1 }, auth: { kind: 'token', token: made.data.token },
    })).data?.total_count
    if (typeof all !== 'number' || !Number.isSafeInteger(all) || all < 1) return false
    const theirs = await git.client.paginate<{ repositories?: PersonsRepository[] }, PersonsRepository>(
      { endpoint: 'user.installation.repositories', path: `/user/installations/${installationId}/repositories`, query: { per_page: 100 }, auth: { kind: 'token', token: userToken } },
      page => page?.repositories,
    )
    return new Set(theirs.filter(r => r.permissions?.admin === true).map(r => r.id)).size >= all
  } catch (err) {
    if (err instanceof GitHubAuthError || err instanceof GitHubNotFoundError) return false
    unavailableOr(err, 'repository list of the installation')
  }
}

/**
 * Whether the installation is this person's to hand to an organisation here. GitHub lists an installation to everybody who
 * can read one of its repositories (`GET /user/installations`), so that alone would let any member of a GitHub
 * organisation, or a guest in one of its repositories, attach all that it shares with the App to an organisation of their own.
 */
async function mayHandOver(git: GitServices, userToken: string, installationId: string, installation: AppInstallation | null): Promise<boolean> {
  const id = installation?.account?.id
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return false
  if (installation?.account?.type === 'User') return (await githubAccountOf(git.client, userToken)).id === id
  if (await ownsOrganization(git.client, userToken, id)) return true
  // "All repositories" takes in the ones to come, which only an owner of the organisation can give.
  return installation?.repository_selection === 'selected' && await administersAll(git, userToken, installationId)
}

async function verifyReconnect(client: GitHubClient, token: string, visible: AppInstallation[], teamAccount: string | null): Promise<VerifiedInstallation | null> {
  const user = await githubAccountOf(client, token)
  const matches = visible.filter(({ account }) => teamAccount
    ? typeof account?.login === 'string' && account.login.toLowerCase() === teamAccount
    : account?.type === 'User' && account.id === user.id)
  const match = matches[0]
  if (matches.length !== 1 || !match || typeof match.id !== 'number' || !Number.isSafeInteger(match.id) || match.id <= 0) return null
  const accountId = match.account?.id
  const type = match.account?.type
  if (typeof accountId !== 'number' || !Number.isSafeInteger(accountId) || accountId <= 0) return null
  if (type === 'User' && accountId === user.id) return { id: String(match.id), accountId, type }
  if (teamAccount && type === 'Organization' && await ownsOrganization(client, token, accountId)) return { id: String(match.id), accountId, type }
  return null
}

/**
 * The callback: returns where to send the browser. Never throws for a refusal (the location says why); throws for
 * a missing App configuration (503) and for unexpected errors (500).
 */
export async function completeInstall(git: GitServices, authorizer: Authorizer, ctx: RequestContext, query: CallbackQuery): Promise<string> {
  const { app, signer } = git.requireApp()
  if (ctx.principal.kind !== 'user') throw new Error('the callback needs a signed-in person')
  const principal = ctx.principal
  const userId = principal.userId
  const params = Object.keys(query)
    .filter((k) => query[k as keyof CallbackQuery] !== undefined)
    .sort()
  const nowMs = git.now()
  const now = new Date(nowMs)
  let attempt: AttemptRow | null = null
  /** The organisation of this person's attempt with this state, even when it is used or expired (where to land). */
  let knownOrgId: string | null = null
  let orgSlug: string | null = null
  let installationId = query.installation_id && /^\d{1,20}$/.test(query.installation_id) ? query.installation_id : null

  const refuse = async (r: Refusal): Promise<string> => {
    ctx.log.warn('GitHub App install refused', { event: 'github_install_refused', reason: r.reason, detail: r.detail, params, org_id: attempt?.orgId })
    const orgId = attempt?.orgId ?? knownOrgId
    if (!orgSlug && orgId) orgSlug = await memberOrgSlug(git, userId, orgId)
    if (!orgSlug) orgSlug = await currentOrgSlug(git, userId, principal.sessionId)
    try {
      await git.auditSink.record(
        {
          action: 'git.installation.attach_refused',
          orgId,
          actor: { type: 'user', id: userId },
          ...(orgId ? { target: { type: 'organization', id: orgId } } : {}),
          outcome: 'denied',
          details: { provider: 'github', reason: r.reason, ...(installationId ? { external_id: installationId } : {}) },
          requestId: ctx.requestId,
          ip: ctx.clientIp,
          userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
        },
      )
    } catch (err) {
      ctx.log.error('The refused install could not be audited', { event: 'audit_failed', err })
    }
    const q = `error=${r.reason}${r.account ? `&account=${encodeURIComponent(r.account)}` : ''}`
    return orgSlug ? settingsPath(orgSlug, q) : `/?${q}`
  }

  try {
    // 1. The attempt: this person's, unconsumed and unexpired (another person's is invisible through withUser).
    const found = await git.db.withUser(userId, (tx) => findAttempts(tx, userId, query.state ? stateHashOf(query.state) : null, new Date(nowMs - ATTEMPT_MS)), { name: 'git.callback.attempt' })
    const usable = found.filter((a) => a.consumedAt === null && a.expiresAt.getTime() > nowMs)
    if (query.state) attempt = usable[0] ?? null
    else attempt = usable.length === 1 ? usable[0]! : null
    // Somebody who does not manage the GitHub organisation can only ask its owners for the App: GitHub then sends them back
    // with `setup_action=request` and no installation. There is nothing to attach, whichever attempt it was.
    const requested = query.setup_action === 'request' && !installationId
    if (!attempt) {
      // Without a state, open attempts of one organisation still say which Git page to land on
      const known = query.state ? found.slice(0, 1) : usable
      knownOrgId = new Set(known.map((a) => a.orgId)).size === 1 ? known[0]!.orgId : null
      if (requested) throw new Refusal('approval_requested', 'the person asked the owners of the GitHub account to install the App')
      throw new Refusal('state_invalid', query.state ? 'no open install of this person has this state (another person, used, or older than 15 minutes)' : `the callback has no state and the person has ${usable.length} open installs`)
    }
    const found1 = attempt
    const personal = query.state?.startsWith(PERSONAL_STATE) === true
    const teamAccount = found1.teamAccount
    const reconnect = personal || teamAccount !== null
    // 2. Still allowed to manage installations of that organisation (a role can change within 15 minutes).
    const allowed = await git.db.withOrg(
      found1.orgId,
      async (tx) => {
        const [org] = await tx.named('git.callback.org')<{ slug: string; personal: boolean; owner: boolean }>`
          select slug, personal, created_by = ${userId} as owner from organizations where id = ${tx.orgId} and deleted_at is null`
        orgSlug = org?.slug ?? null
        if (personal && !(org?.personal && org.owner)) return false
        if (teamAccount && (org?.personal || !query.state)) return false
        // Without state a personal reconnect could be mistaken for a new installation with an injected id.
        if (org?.personal && !query.state && !requested) throw new Refusal('state_invalid', 'personal space requires the original state')
        return orgSlug !== null && (await authorizer.check(tx, principal, 'git.installation.manage', { orgId: found1.orgId }, { handover: ['git'] })).allow
      },
      { userId, name: 'git.callback.authorize' },
    )
    if (!allowed) throw new Refusal('state_invalid', 'the person may no longer manage installations of the organisation')
    if (requested) throw new Refusal('approval_requested', 'the person asked the owners of the GitHub account to install the App')
    if (query.error) throw new Refusal('cancelled', `GitHub answered ${query.error.slice(0, 64)} (the person did not authorize the App)`)
    if (reconnect && query.installation_id !== undefined) throw new Refusal('state_invalid', 'unexpected installation_id for reconnect')
    if (!reconnect && !installationId) throw new Refusal('state_invalid', 'the callback has no installation_id')
    if (!query.code) throw new Refusal('state_invalid', 'the callback has no code')

    // 3. The ownership proof, with the person's user token (used for this check only, then dropped).
    const userToken = await exchangeCode(git.client, app.clientId, app.clientSecret, query.code)
    const visible = await visibleInstallations(git.client, userToken)
    const verified = reconnect ? await verifyReconnect(git.client, userToken, visible, teamAccount) : null
    if (reconnect && !verified) {
      await consume(git, found1, now)
      throw new Refusal(personal ? 'personal_not_installed' : 'not_owner', 'no unique installation owned by the authenticated GitHub user')
    }
    if (verified) installationId = verified.id
    if (!installationId || !visible.some(i => String(i.id) === installationId)) {
      await consume(git, found1, now)
      throw new Refusal('not_owner', 'the installation is not one the person can see')
    }

    // 4. The installation as the App sees it.
    let inst: AppInstallation
    try {
      inst = (await git.client.request<AppInstallation>({ endpoint: 'app.installation', path: `/app/installations/${installationId}`, auth: await signer.auth(), rateLimitKey: 'app' })).data
    } catch (err) {
      if (err instanceof GitHubNotFoundError) {
        await consume(git, found1, now)
        throw new Refusal('not_owner', 'the installation is not one of this App')
      }
      if (err instanceof GitHubAuthError) {
        // GitHub refused the App JWT: this service's App settings (key, client id) or its clock are wrong.
        ctx.log.error('GitHub refused the App JWT', { event: 'github_api_error', endpoint: err.endpoint, status: err.status })
        throw new Refusal('github_unavailable', 'GitHub refused the App JWT')
      }
      unavailableOr(err, 'installation read')
    }
    if (verified && (String(inst?.id) !== verified.id || inst?.account?.type !== verified.type || inst.account.id !== verified.accountId
      || (teamAccount && (typeof inst.account.login !== 'string' || inst.account.login.toLowerCase() !== teamAccount)))) {
      await consume(git, found1, now)
      throw new Refusal('not_owner', 'the installation no longer belongs to the authenticated GitHub account')
    }
    if (!verified && !(await mayHandOver(git, userToken, installationId, inst))) {
      await consume(git, found1, now)
      throw new Refusal('not_owner', 'the person can see the installation, but does not manage it')
    }
    const accountLogin = typeof inst?.account?.login === 'string' ? inst.account.login.slice(0, 255) : null
    if (!accountLogin) throw new Error('GitHub answered the installation without an account')
    const accountType = typeof inst.account?.type === 'string' && inst.account.type ? inst.account.type.toLowerCase().slice(0, 32) : 'organization'
    const selection = inst.repository_selection === 'all' || inst.repository_selection === 'selected' ? inst.repository_selection : null
    const permissions: Record<string, string> = {}
    for (const [k, v] of Object.entries((inst.permissions as Record<string, unknown> | null) ?? {})) if (typeof v === 'string') permissions[k] = v
    const suspendedAt = typeof inst.suspended_at === 'string' && !Number.isNaN(Date.parse(inst.suspended_at)) ? new Date(inst.suspended_at) : null

    // 5. One organisation per installation.
    const holder = await attachedOrgOf(git.db, 'github', installationId)
    if (holder && holder.orgId !== found1.orgId) {
      await consume(git, found1, now)
      throw new Refusal('already_attached', 'another organisation has the installation', accountLogin)
    }

    // 6. Attach, consume and queue the sync in one transaction.
    const externalId = installationId
    const done = await git.db.withOrg(
      found1.orgId,
      async (tx) => {
        if (!(await consumeAttempt(tx, found1.stateHash, now))) throw new Refusal('state_invalid', 'the install was used meanwhile')
        const attached = await attachInstallation(tx, { provider: 'github', externalId, accountLogin, accountType, repositorySelection: selection, permissions, suspendedAt, installedBy: userId, now })
        await enqueueSync(git, tx.orgId, attached.installation.id, 'install', String(nowMs), tx)
        await git.auditSink.record(
          {
            action: 'git.installation.attached',
            orgId: tx.orgId,
            actor: { type: 'user', id: userId },
            target: { type: 'git_installation', id: attached.installation.id },
            outcome: 'success',
            details: { provider: 'github', external_id: externalId, account_type: accountType, repository_selection: selection, reattached: attached.reattached },
            requestId: ctx.requestId,
            ip: ctx.clientIp,
            userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
          },
          tx,
        )
        return attached
      },
      { userId, name: 'git.callback.attach' },
    ).catch(async (err: unknown) => {
      if (err instanceof AlreadyAttachedError) {
        await consume(git, found1, now)
        throw new Refusal('already_attached', 'another organisation attached the installation meanwhile', accountLogin)
      }
      throw err
    })
    // A cached token of an earlier attachment may name permissions the installation no longer has.
    git.tokens?.forgetInstallation(done.installation.id)
    ctx.log.info('GitHub App installation attached', { event: 'github_install_attached', org_id: found1.orgId, installation_id: done.installation.id, reattached: done.reattached })
    return settingsPath(orgSlug!, `installed=1&account=${encodeURIComponent(accountLogin)}`)
  } catch (err) {
    if (err instanceof Refusal) return refuse(err)
    throw err
  }
}

/** Marks the attempt used (a refusal that starting again from GitHub would not change). */
async function consume(git: GitServices, attempt: AttemptRow, at: Date): Promise<void> {
  await git.db.withOrg(attempt.orgId, (tx) => consumeAttempt(tx, attempt.stateHash, at), { userId: attempt.userId, name: 'git.callback.consume' })
}

/** The slug of an organisation the person is a member of, or null. */
async function memberOrgSlug(git: GitServices, userId: string, orgId: string): Promise<string | null> {
  try {
    const rows = await git.db.withUser(
      userId,
      (tx) => tx.named('git.callback.member_org')<{ slug: string }>`
        select o.slug from memberships m join organizations o on o.id = m.org_id and o.deleted_at is null
        where m.user_id = ${userId} and m.org_id = ${orgId}`,
      { name: 'git.callback.member_org' },
    )
    return rows[0]?.slug ?? null
  } catch {
    return null
  }
}

/** The slug of the session's current organisation (where a refusal without an attempt lands), or null. */
async function currentOrgSlug(git: GitServices, userId: string, sessionId: string): Promise<string | null> {
  try {
    const rows = await git.db.withUser(
      userId,
      (tx) => tx.named('git.callback.current_org')<{ slug: string }>`
        select o.slug from user_sessions s
        join memberships m on m.org_id = s.current_org_id and m.user_id = s.user_id
        join organizations o on o.id = m.org_id and o.deleted_at is null
        where s.id = ${sessionId} and s.user_id = ${userId}`,
      { name: 'git.callback.current_org' },
    )
    return rows[0]?.slug ?? null
  } catch {
    return null
  }
}
