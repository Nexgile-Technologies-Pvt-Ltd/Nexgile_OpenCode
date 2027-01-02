/**
 * PRQ-6: a person's own account at a Git server, for commits and pull requests in their name
 * (docs/security/person-git-tokens.md says what this protects against).
 *
 * What an organisation chose (`org_git_settings.commit_identity`) decides what is kept of a person:
 * - `bot`: nothing. No row of anybody is made, and those that there were go with the choice.
 * - `bot_with_person`: name and address, for the `Co-authored-by` line. The access that proved them is given back at once.
 * - `person`: also their access, encrypted with the organisation's key.
 * An organisation that lets each person see what they may read at the host (CTL-5, `org_git_settings.repositories_by`) keeps their access too, to ask with it,
 * whatever stands on commits.
 *
 * **Linking.** The state in the address is `<organisation>.<random>`, so that the way back finds its row without looking in other
 * organisations. Its SHA-256 is kept for 15 minutes with the person, who is the only one it works for, once.
 *
 * **Using it** (`accessOf`). Nothing here hands an access to a runner, a browser or a log line: what calls it is the platform's own
 * Git proxy and the pull requests it opens. Each use reads the row again, so an account that was unlinked is not used once more.
 * An access that ends soon is renewed by one request while others wait for it, because a renewal token works once.
 *
 * **Ending.** Unlinking, leaving the organisation, its deletion, and another choice of the organisation delete the row (or empty
 * it) first, and then tell the Git server, as far as it answers. What is deleted here cannot be used by anybody, so nothing waits
 * for that answer.
 */
import { createHash, randomBytes } from 'node:crypto'
import { sqlState, type Db, type OrgTx } from '@nexgile/db'
import { GIT_LINK_ATTEMPT_MINUTES, type CommitIdentity, type GitLinkError, type GitSignInProvider, type PullRequestHost, type PersonGitState } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../../audit/catalogue.ts'
import type { AuditSink } from '../../../audit/sink.ts'
import type { FlagService } from '../../../flags/flags.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../../notifications/email-data.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import type { Logger } from '../../../observability/logger.ts'
import { isTurnedOff, rulesOf, type GitTokenDeps } from '../connections.ts'
import type { GitServices } from '../index.ts'
import { isByPerson } from '../../repository-rights/rule.ts'
import { azurePeople } from './azure-devops.ts'
import { bitbucketPeople } from './bitbucket.ts'
import { gitHubPeople, noReplyAddress } from './github.ts'
import { gitLabPeople } from './gitlab.ts'
import { commitName, HostAway, HostSaidNo, serverName, type HostAccess, type HostPerson, type PersonHost, type RegisteredHost } from './hosts.ts'
import type { PersonApp, SignInParts } from './oauth.ts'
import { serversOf } from './places.ts'

export const PERSON_COMMITS_FLAG = 'cloud.person_commits' as const
/** The label of `person_git_accounts.tokens_encrypted`, whose id is the row's. */
export const PERSON_GIT_LABEL = 'person-git-account'
const VERIFIER_LABEL = 'person-git-sign-in'
/** The label of `git_person_apps.client_secret_encrypted`, whose id is the row's. */
export const PERSON_APP_LABEL = 'git-person-app'
/** Where a server that is not GitHub sends people back to. */
export const PEOPLE_CALLBACK_PATH = '/api/v1/git/people/callback'

/** An access that ends this soon is renewed before it is used: a large push takes a while to begin. */
const MARGIN_MS = 5 * 60_000
/** Whoever renews has this long, and whoever waits for them looks again this often. */
const RENEW_MS = 20_000
const WAIT_MS = 150
/** An account whose renewal ends within this time is renewed by the daily job, so that somebody who was away finds it as they left it. */
export const RENEW_AHEAD_MS = 14 * 86_400_000

export interface PersonGitDeps {
  db: Db
  git: GitServices
  /** How the other Git servers are reached, and which are switched off. */
  tokens: GitTokenDeps
  /** The address that people have us at. */
  publicUrl: string
  auditSink: AuditSink
  flags: Pick<FlagService, 'isEnabled'>
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  /** For the message that a server takes their access no more. */
  notifier: Notifier
  logger: Logger
  now(): number
}

export interface Who {
  orgId: string
  userId: string
}

/** For the audit row of what a person did themselves. */
export interface Meta {
  requestId: string | null
  ip: string | null
  userAgent: string | null
}

const REGISTERED: Record<GitSignInProvider, (parts: SignInParts) => RegisteredHost> = { gitlab: gitLabPeople, azure_devops: azurePeople, bitbucket: bitbucketPeople }

/** What is kept of an application, without its secret in the open. */
export interface AppRow {
  id: string
  provider: GitSignInProvider
  baseUrl: string
  tenant: string | null
  clientId: string
  sealed: Uint8Array
  updatedAt: Date
}

type GoneReason = AuditDetailsOf<'user.git_account_unlinked'>['reason']
type AuditActor = { type: 'user' | 'system' | 'api_token'; id: string | null }

export interface CommitChoice {
  identity: CommitIdentity
  /** No pull request in another name than the person's; only with `person`. */
  required: boolean
}

/** What is deleted here and is still to be given back at its server (`giveAllBack`). */
export interface Taken {
  host: PersonHost
  access: HostAccess
}

export interface PersonAccount extends HostPerson {
  rowId: string
  provider: PullRequestHost
  baseUrl: string
  state: PersonGitState
  linkedAt: Date
}

/** Why there is no access: nothing is linked; the server took it back; or its organisation wants its own sign-in first. */
export type NoAccess = 'not_linked' | 'ended' | 'sso'
export type PersonAccess = { token: string; account: PersonAccount } | { needs: NoAccess }
/** What an access is used for: commits and pull requests in the person's name (PRQ-6), or the question what they may read and push to (CTL-5). */
export type AccessUse = 'work' | 'rights'
/** Hears that a person's account at a server (`baseUrl` null: at any; `userId` null: everybody's) does not count any more, in the transaction that ends it. */
export type AccountGone = (tx: OrgTx, userId: string | null, baseUrl: string | null, why: NoAccess) => Promise<void>

interface AccountRow {
  id: string
  provider: PullRequestHost
  baseUrl: string
  hostUserId: string
  login: string
  displayName: string
  commitEmail: string
  state: PersonGitState
  sealed: Uint8Array | null
  isRenewed: boolean
  linkedAt: Date
}

const STATE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[\w-]{43}$/
const hashOf = (state: string) => new Uint8Array(createHash('sha256').update(state, 'utf8').digest())
/** RFC 7636, S256. */
const challengeOf = (verifier: string) => createHash('sha256').update(verifier, 'ascii').digest('base64url')
const isTaken = (err: unknown) => sqlState(err) === '23505' || sqlState((err as { cause?: unknown } | null)?.cause) === '23505'

const toAccount = (r: Omit<AccountRow, 'sealed' | 'isRenewed'>): PersonAccount => ({
  rowId: r.id, provider: r.provider, baseUrl: r.baseUrl, id: r.hostUserId, login: r.login, name: r.displayName, email: r.commitEmail, state: r.state, linkedAt: new Date(r.linkedAt),
})

export async function commitChoice(tx: OrgTx): Promise<CommitChoice> {
  const [row] = await tx.named('git.person.choice')<{ identity: CommitIdentity; required: boolean }>`
    select commit_identity as identity, commit_identity_required as required from org_git_settings where org_id = ${tx.orgId}`
  const identity = row?.identity ?? 'bot'
  return { identity, required: identity === 'person' && row?.required === true }
}

/** What came back from the server's sign-in page: where the browser goes, for the page of the person's accounts. */
export type LinkEnd = { linked: PullRequestHost } | { error: GitLinkError; reason: string }

export class PersonGit {
  constructor(private readonly deps: PersonGitDeps) {}

  isOn(who: { orgId: string; userId?: string }): boolean {
    return this.deps.flags.isEnabled(PERSON_COMMITS_FLAG, who)
  }

  /** The organisation's choice as it counts now: `bot` while the feature is switched off. */
  async choiceOf(tx: OrgTx, userId?: string): Promise<CommitChoice> {
    return this.isOn({ orgId: tx.orgId, ...(userId ? { userId } : {}) }) ? commitChoice(tx) : { identity: 'bot', required: false }
  }

  /** What is kept of somebody who links an account here. */
  async keeps(tx: OrgTx, userId?: string): Promise<'access' | 'name' | 'nothing'> {
    if (await isByPerson(tx)) return 'access'
    const { identity } = await this.choiceOf(tx, userId)
    return identity === 'person' ? 'access' : identity === 'bot' ? 'nothing' : 'name'
  }

  /** CTL-5 forgets what a host said to an account that is gone. */
  accountGone: AccountGone = async () => {}
  /** And asks for a new one what it may read, behind the answer. */
  accountLinked: (who: Who, server: { provider: PullRequestHost; baseUrl: string }) => void = () => {}

  gitHubUrl(): string {
    return this.deps.git.github.webUrl.replace(/\/+$/, '')
  }

  callbackUrl(): string {
    return `${this.deps.publicUrl.replace(/\/+$/, '')}${PEOPLE_CALLBACK_PATH}`
  }

  /** A server with the application that is registered there. */
  registered(provider: GitSignInProvider, baseUrl: string, app: PersonApp): RegisteredHost {
    return REGISTERED[provider]({ baseUrl, app, rules: rulesOf(this.deps.tokens), callback: this.callbackUrl(), now: this.deps.now })
  }

  /** The application of a server that is not GitHub; `locked`: it stays the same until the transaction ends. */
  async appAt(tx: OrgTx, baseUrl: string, locked: 'share' | 'update' | null = null): Promise<AppRow | null> {
    const [row] = await tx.named('git.person.app')<AppRow>`
      select id, provider, base_url as "baseUrl", tenant, client_id as "clientId", client_secret_encrypted as sealed, updated_at as "updatedAt"
      from git_person_apps where org_id = ${tx.orgId} and base_url = ${baseUrl} ${locked === null ? tx.fragment`` : locked === 'share' ? tx.fragment`for share` : tx.fragment`for update`}`
    return row ? { ...row, updatedAt: new Date(row.updatedAt) } : null
  }

  async secretOf(tx: OrgTx, { id, sealed }: Pick<AppRow, 'id' | 'sealed'>): Promise<string> {
    return new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label: PERSON_APP_LABEL, id }, unpackEncrypted(new Uint8Array(sealed))))
  }

  isSwitchedOff(orgId: string, provider: PullRequestHost): boolean {
    return provider !== 'github' && isTurnedOff(this.deps.tokens, orgId, provider)
  }

  /**
   * How people sign in at the server; null: this organisation has no way for that yet, or the server's kind is switched off.
   * `evenOff`: to give back what is there, that does not count.
   */
  async hostOf(tx: OrgTx, baseUrl: string, { locked = false, evenOff = false }: { locked?: boolean; evenOff?: boolean } = {}): Promise<PersonHost | null> {
    if (baseUrl === this.gitHubUrl()) return this.deps.git.app ? gitHubPeople(this.deps.git) : null
    const app = await this.appAt(tx, baseUrl, locked ? 'share' : null)
    if (!app || (!evenOff && this.isSwitchedOff(tx.orgId, app.provider))) return null
    return this.registered(app.provider, app.baseUrl, { clientId: app.clientId, tenant: app.tenant, secret: await this.secretOf(tx, app) })
  }

  /** The servers where people can sign in now. */
  async signInsOf(tx: OrgTx): Promise<ReadonlySet<string>> {
    const rows = await tx.named('git.person.apps')<{ provider: GitSignInProvider; baseUrl: string }>`select provider, base_url as "baseUrl" from git_person_apps where org_id = ${tx.orgId}`
    return new Set([...(this.deps.git.app ? [this.gitHubUrl()] : []), ...rows.filter((r) => !this.isSwitchedOff(tx.orgId, r.provider)).map((r) => r.baseUrl)])
  }

  // ── linking ────────────────────────────────────────────────────────────────

  /** The address where the person signs in and allows it; null: nothing is kept of anybody here, or people cannot sign in there. */
  async begin(who: Who, baseUrl: string): Promise<string | null> {
    const { db, encryptForOrg, now } = this.deps
    return db.withOrg(
      who.orgId,
      async (tx) => {
        if ((await this.keeps(tx, who.userId)) === 'nothing') return null
        // a server that only a relay reaches since its application was entered is none where a person's access would be used
        const host = (await serversOf(tx, this.gitHubUrl())).some((server) => server.baseUrl === baseUrl) ? await this.hostOf(tx, baseUrl) : null
        if (!host) return null
        const state = `${who.orgId}.${randomBytes(32).toString('base64url')}`
        const verifier = randomBytes(48).toString('base64url')
        const id = Bun.randomUUIDv7()
        // one at a time for each person, and those that nobody came back from go along
        await tx.named('git.person.sign_ins_clean')`delete from person_git_sign_ins where org_id = ${tx.orgId} and (expires_at <= ${new Date(now())} or (user_id = ${who.userId} and base_url = ${host.baseUrl}))`
        await tx.named('git.person.sign_in_begin')`
          insert into person_git_sign_ins (org_id, id, state_hash, user_id, provider, base_url, verifier_encrypted, expires_at)
          values (${tx.orgId}, ${id}, ${hashOf(state)}, ${who.userId}, ${host.provider}, ${host.baseUrl}, ${packEncrypted(await encryptForOrg(tx, { label: VERIFIER_LABEL, id }, verifier))},
            ${new Date(now() + GIT_LINK_ATTEMPT_MINUTES * 60_000)})`
        return host.signInUrl({ state, challenge: challengeOf(verifier) })
      },
      { userId: who.userId, name: 'git.person.begin' },
    )
  }

  /** Whether the state of a callback is one of these: GitHub's App has one address for all of its callbacks. */
  static isState(state: string | undefined): state is string {
    return state !== undefined && STATE.test(state)
  }

  async finish(userId: string, query: { state?: string | undefined; code?: string | undefined; error?: string | undefined }, meta: Meta): Promise<LinkEnd> {
    const { db, logger } = this.deps
    const orgId = STATE.exec(query.state ?? '')?.[1]
    const begun = orgId ? await db.withOrg(orgId, (tx) => this.takeSignIn(tx, userId, query.state!), { userId, name: 'git.person.sign_in_back' }) : null
    if (!orgId || !begun) return { error: 'state_invalid', reason: 'unknown_state' }
    const who = { orgId, userId }
    if (query.error) return query.error === 'access_denied' ? { error: 'cancelled', reason: 'denied' } : { error: 'state_invalid', reason: 'refused_there' }
    if (!query.code) return { error: 'state_invalid', reason: 'no_code' }
    const { host, keeps } = await db.withOrg(orgId, async (tx) => ({ host: await this.hostOf(tx, begun.baseUrl), keeps: await this.keeps(tx, userId) }), { userId, name: 'git.person.sign_in_place' })
    if (!host || keeps === 'nothing') return { error: 'turned_off', reason: host ? 'nothing_is_kept' : 'no_sign_in' }
    let access: HostAccess
    let person: HostPerson
    try {
      access = await host.access(query.code, begun.verifier)
      person = await host.person(access.token)
    } catch (err) {
      if (err instanceof HostSaidNo) return err.reason === 'code' ? { error: 'state_invalid', reason: 'code_refused' } : { error: err.reason === 'stranger' ? 'no_access' : 'host_unavailable', reason: err.reason }
      if (err instanceof HostAway) return { error: 'host_unavailable', reason: 'no_answer' }
      throw err
    }
    let kept: 'access' | 'name' | 'nothing'
    try {
      kept = await this.keep(who, host, access, person, meta)
    } catch (err) {
      this.giveBack(host, access)
      if (isTaken(err)) return { error: 'already_linked', reason: 'account_of_somebody_else' }
      throw err
    }
    if (kept !== 'access') this.giveBack(host, access)
    if (kept === 'nothing') return { error: 'turned_off', reason: 'changed_meanwhile' }
    logger.info('Git account linked', { event: 'git.person_account_linked', org_id: orgId, user_id: userId, provider: host.provider, keeps_access: kept === 'access' })
    if (kept === 'access') this.accountLinked(who, { provider: host.provider, baseUrl: host.baseUrl })
    return { linked: host.provider }
  }

  private async takeSignIn(tx: OrgTx, userId: string, state: string): Promise<{ baseUrl: string; verifier: string } | null> {
    // somebody else's stays as it is, for them
    const [row] = await tx.named('git.person.sign_in_take')<{ id: string; baseUrl: string; verifier: Uint8Array; live: boolean }>`
      delete from person_git_sign_ins where org_id = ${tx.orgId} and state_hash = ${hashOf(state)} and user_id = ${userId}
      returning id, base_url as "baseUrl", verifier_encrypted as verifier, expires_at > ${new Date(this.deps.now())} as live`
    if (!row?.live) return null
    const verifier = await this.deps.decryptForOrg(tx, { label: VERIFIER_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.verifier)))
    return { baseUrl: row.baseUrl, verifier: new TextDecoder().decode(verifier) }
  }

  private keep(who: Who, host: PersonHost, access: HostAccess, person: HostPerson, meta: Meta): Promise<'access' | 'name' | 'nothing'> {
    const { db, auditSink, encryptForOrg, now } = this.deps
    const at = new Date(now())
    return db.withOrg(
      who.orgId,
      async (tx) => {
        // the choice is locked, so that a change of it either sees this account and empties it, or is seen here
        await tx.named('git.person.choice_lock')`select 1 from org_git_settings where org_id = ${tx.orgId} for share`
        const kept = await this.keeps(tx, who.userId)
        // an access is of use only with the application that asked for it
        if (kept === 'nothing' || (await this.hostOf(tx, host.baseUrl, { locked: true }))?.clientId !== host.clientId) return 'nothing'
        const keeps = kept === 'access'
        const [before] = await tx.named('git.person.account_before')<{ id: string; hostUserId: string }>`
          select id, host_user_id as "hostUserId" from person_git_accounts where org_id = ${tx.orgId} and user_id = ${who.userId} and base_url = ${host.baseUrl} for update`
        if (before && before.hostUserId !== person.id) await this.accountGone(tx, who.userId, host.baseUrl, 'not_linked')
        const id = before?.id ?? Bun.randomUUIDv7()
        const sealed = keeps ? packEncrypted(await encryptForOrg(tx, { label: PERSON_GIT_LABEL, id }, JSON.stringify(access))) : null
        await tx.named('git.person.account_keep')`
          insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, tokens_encrypted, renews_until, linked_at, updated_at)
          values (${tx.orgId}, ${id}, ${who.userId}, ${host.provider}, ${host.baseUrl}, ${person.id}, ${person.login}, ${person.name}, ${person.email}, ${keeps ? 'valid' : 'identity'}, ${sealed},
            ${keeps && access.refreshExpiresAt ? new Date(access.refreshExpiresAt) : null}, ${at}, ${at})
          on conflict (org_id, user_id, base_url) do update set host_user_id = excluded.host_user_id, login = excluded.login, display_name = excluded.display_name,
            commit_email = excluded.commit_email, state = excluded.state, tokens_encrypted = excluded.tokens_encrypted, renews_until = excluded.renews_until, renewing_until = null,
            linked_at = excluded.linked_at, updated_at = excluded.updated_at`
        if (host.provider === 'github') {
          // the same account counts for what agents read (BRN-4)
          await tx.named('git.person.identity_keep')`
            insert into user_git_identities (user_id, provider, host_user_id, login, display_name, commit_email, linked_at, updated_at)
            values (${who.userId}, 'github', ${person.id}::bigint, ${person.login}, ${person.name}, ${person.email}, ${at}, ${at})
            on conflict (user_id, provider) do update set host_user_id = excluded.host_user_id, login = excluded.login, display_name = excluded.display_name, commit_email = excluded.commit_email,
              linked_at = case when user_git_identities.host_user_id = excluded.host_user_id then user_git_identities.linked_at else excluded.linked_at end, updated_at = excluded.updated_at`
        }
        await auditSink.record(
          {
            action: 'user.git_account_linked', orgId: tx.orgId, actor: { type: 'user', id: who.userId }, target: { type: 'user', id: who.userId }, outcome: 'success',
            details: { provider: host.provider, keeps_access: keeps }, ...meta,
          },
          tx,
        )
        return kept
      },
      { userId: who.userId, name: 'git.person.keep' },
    )
  }

  // ── what there is ──────────────────────────────────────────────────────────

  async accountsOf(tx: OrgTx, userId: string): Promise<PersonAccount[]> {
    const rows = await tx.named('git.person.accounts')<Omit<AccountRow, 'sealed' | 'isRenewed'>>`
      select id, provider, base_url as "baseUrl", host_user_id as "hostUserId", login, display_name as "displayName", commit_email as "commitEmail", state, linked_at as "linkedAt"
      from person_git_accounts where org_id = ${tx.orgId} and user_id = ${userId} order by base_url`
    return rows.map(toAccount)
  }

  /**
   * The name and address of the person at a server, for their commits; null: they linked nothing there. For GitHub the account that
   * they linked for BRN-4 is enough, with the address that GitHub makes for everybody (the transaction needs `userId`).
   */
  async nameOf(tx: OrgTx, userId: string, baseUrl: string): Promise<Pick<HostPerson, 'login' | 'name' | 'email'> | null> {
    const [own] = await tx.named('git.person.name')<{ login: string; name: string; email: string }>`
      select login, display_name as name, commit_email as email from person_git_accounts where org_id = ${tx.orgId} and user_id = ${userId} and base_url = ${baseUrl}`
    if (own) return { ...own }
    if (baseUrl !== this.gitHubUrl()) return null
    const [linked] = await tx.named('git.person.name_linked')<{ id: string; login: string; name: string | null; email: string | null; ourName: string | null }>`
      select i.host_user_id::text as id, i.login, i.display_name as name, i.commit_email as email, u.display_name as "ourName"
      from user_git_identities i join users u on u.id = i.user_id where i.user_id = ${userId} and i.provider = 'github'`
    return linked ? { login: linked.login, name: linked.name ?? commitName(linked.ourName, linked.login), email: linked.email ?? noReplyAddress(this.gitHubUrl(), linked.id, linked.login) } : null
  }

  // ── using it ───────────────────────────────────────────────────────────────

  /**
   * The person's access at the server as it is good now, only while the organisation has chosen what it is used for. `refused`: the one that the
   * server did not take, which is renewed once. Throws `HostAway` when the server does not answer and there is none that is good.
   */
  async accessOf(who: Who, baseUrl: string, signal: AbortSignal, refused: string | null = null, use: AccessUse = 'work'): Promise<PersonAccess> {
    for (;;) {
      const found = await this.deps.db.withOrg(who.orgId, (tx) => this.look(tx, who.userId, baseUrl, refused, use), { userId: who.userId, name: 'git.person.access' })
      if ('token' in found || 'needs' in found) return found
      if ('renew' in found) return this.renew(who, found.account, found.renew, found.host, use)
      await Bun.sleep(WAIT_MS)
      if (signal.aborted) throw new HostAway('The access was not renewed in time.')
    }
  }

  /** For the daily job: renews an access that is still good. */
  async renewNow(who: Who, baseUrl: string, signal: AbortSignal): Promise<PersonAccess> {
    const use = (await this.deps.db.withOrg(who.orgId, (tx) => isByPerson(tx), { userId: who.userId, name: 'git.person.use' })) ? 'rights' : 'work'
    const now = await this.accessOf(who, baseUrl, signal, null, use)
    return 'token' in now ? this.accessOf(who, baseUrl, signal, now.token, use) : now
  }

  private async rowOf(tx: OrgTx, userId: string, baseUrl: string): Promise<AccountRow | null> {
    const [row] = await tx.named('git.person.account')<AccountRow>`
      select id, provider, base_url as "baseUrl", host_user_id as "hostUserId", login, display_name as "displayName", commit_email as "commitEmail", state, tokens_encrypted as sealed,
        coalesce(renewing_until > ${new Date(this.deps.now())}, false) as "isRenewed", linked_at as "linkedAt"
      from person_git_accounts where org_id = ${tx.orgId} and user_id = ${userId} and base_url = ${baseUrl} for update`
    return row ?? null
  }

  private async open(tx: OrgTx, id: string, sealed: Uint8Array): Promise<HostAccess> {
    return JSON.parse(new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label: PERSON_GIT_LABEL, id }, unpackEncrypted(new Uint8Array(sealed))))) as HostAccess
  }

  private async look(tx: OrgTx, userId: string, baseUrl: string, refused: string | null, use: AccessUse): Promise<PersonAccess | { waits: true } | { renew: HostAccess; host: PersonHost; account: PersonAccount }> {
    if (use === 'work' ? (await this.choiceOf(tx, userId)).identity !== 'person' : !(await isByPerson(tx))) return { needs: 'not_linked' }
    const row = await this.rowOf(tx, userId, baseUrl)
    if (!row || row.state === 'identity') return { needs: 'not_linked' }
    // it stays as it is until the server's kind is switched on again
    if (this.isSwitchedOff(tx.orgId, row.provider)) throw new HostAway('This kind of Git server is switched off.')
    if (row.state !== 'valid' || !row.sealed) return { needs: row.state === 'sso' ? 'sso' : 'ended' }
    const account = toAccount(row)
    const access = await this.open(tx, row.id, row.sealed)
    const left = access.expiresAt === null ? Infinity : Date.parse(access.expiresAt) - this.deps.now()
    if (access.token !== refused && left > (access.refresh === null ? 0 : MARGIN_MS)) return { token: access.token, account }
    if (row.isRenewed) return { waits: true }
    const host = access.refresh === null ? null : await this.hostOf(tx, baseUrl)
    if (!host) {
      await this.endRow(tx, toAccount(row), userId, 'ended')
      return { needs: 'ended' }
    }
    await tx.named('git.person.renews')`update person_git_accounts set renewing_until = ${new Date(this.deps.now() + RENEW_MS)} where org_id = ${tx.orgId} and id = ${row.id}`
    return { renew: access, host, account }
  }

  /**
   * The row is ours for `RENEW_MS`. What the server gave is stored before anybody uses it: the token before it works no more. An
   * account that was unlinked, or linked anew, while the server answered is looked at once more.
   */
  private async renew(who: Who, account: PersonAccount, old: HostAccess, host: PersonHost, use: AccessUse): Promise<PersonAccess> {
    const { db, encryptForOrg, now, logger } = this.deps
    const isMine = async (tx: OrgTx) => {
      const row = await this.rowOf(tx, who.userId, account.baseUrl)
      return row?.id === account.rowId && row.sealed !== null && (await this.open(tx, row.id, row.sealed)).refresh === old.refresh
    }
    let next: HostAccess
    try {
      next = await host.renewed(old.refresh!)
    } catch (err) {
      if (!(err instanceof HostAway || err instanceof HostSaidNo)) throw err
      const isOver = err instanceof HostSaidNo && err.reason === 'ended'
      const wasMine = await db.withOrg(
        who.orgId,
        async (tx) => {
          if (!(await isMine(tx))) return false
          if (isOver) await this.endRow(tx, account, who.userId, 'ended')
          else await tx.named('git.person.not_renewed')`update person_git_accounts set renewing_until = null where org_id = ${tx.orgId} and id = ${account.rowId}`
          return true
        },
        { userId: who.userId, name: 'git.person.not_renewed' },
      )
      if (!wasMine) return this.accessOf(who, account.baseUrl, AbortSignal.timeout(RENEW_MS), null, use)
      logger.warn('Access of a person at a Git server not renewed', { event: 'git.person_access_not_renewed', org_id: who.orgId, user_id: who.userId, provider: account.provider, reason: isOver ? 'ended' : 'no_answer' })
      if (isOver) return { needs: 'ended' }
      throw err instanceof HostAway ? err : new HostAway(err.message)
    }
    // the person may have another login or name by now; when the server does not say, the ones that we have stay
    const person = await host.person(next.token).catch(() => null)
    const isSame = person?.id === account.id
    const stored = await db.withOrg(
      who.orgId,
      async (tx) => {
        if (!(await isMine(tx))) return false
        const sealed = packEncrypted(await encryptForOrg(tx, { label: PERSON_GIT_LABEL, id: account.rowId }, JSON.stringify(next)))
        await tx.named('git.person.renewed')`
          update person_git_accounts set tokens_encrypted = ${sealed}, renews_until = ${next.refreshExpiresAt ? new Date(next.refreshExpiresAt) : null}, renewing_until = null, updated_at = ${new Date(now())},
            login = ${isSame ? person.login : account.login}, display_name = ${isSame ? person.name : account.name}, commit_email = ${isSame ? person.email : account.email}
          where org_id = ${tx.orgId} and id = ${account.rowId}`
        return true
      },
      { userId: who.userId, name: 'git.person.renewed' },
    )
    if (!stored) {
      this.giveBack(host, next)
      return this.accessOf(who, account.baseUrl, AbortSignal.timeout(RENEW_MS), null, use)
    }
    return { token: next.token, account: isSame ? { ...account, ...person } : account }
  }

  /** The server took the access back (`ended`), or its organisation wants its own sign-in (`sso`): the person links again. */
  async noteRefused(who: Who, baseUrl: string, token: string, state: 'ended' | 'sso'): Promise<void> {
    await this.deps.db.withOrg(
      who.orgId,
      async (tx) => {
        const row = await this.rowOf(tx, who.userId, baseUrl)
        // unless it was linked again meanwhile
        if (row?.state !== 'valid' || !row.sealed || (await this.open(tx, row.id, row.sealed)).token !== token) return
        await this.endRow(tx, toAccount(row), who.userId, state)
      },
      { userId: who.userId, name: 'git.person.refused' },
    )
  }

  /** ... and is told so, once for each account that they linked. */
  private async endRow(tx: OrgTx, { rowId: id, provider, baseUrl, linkedAt }: PersonAccount, userId: string, state: 'ended' | 'sso'): Promise<void> {
    // with `sso` the access is good elsewhere, and the person allows it for that organisation at the server
    await tx.named('git.person.ended')`
      update person_git_accounts set state = ${state}, tokens_encrypted = case when ${state === 'sso'} then tokens_encrypted end, renews_until = case when ${state === 'sso'} then renews_until end,
        renewing_until = null, updated_at = ${new Date(this.deps.now())}
      where org_id = ${tx.orgId} and id = ${id}`
    await this.accountGone(tx, userId, baseUrl, state)
    await this.deps.auditSink.record({ action: 'user.git_account_ended', orgId: tx.orgId, actor: { type: 'system', id: null }, target: { type: 'user', id: userId }, outcome: 'success', details: { provider, reason: state } }, tx)
    await this.deps.notifier.notify(tx, {
      type: 'git.account_needed', orgId: tx.orgId, recipients: [userId], payload: { why: state, host: serverName(baseUrl), ...((await isByPerson(tx)) ? { rights: true as const } : {}) }, dedupeKey: `git.account_needed:${id}:${linkedAt.getTime()}:${state}`,
    })
  }

  // ── ending it ──────────────────────────────────────────────────────────────

  /** The person takes their account away from this organisation; false: there is none. */
  async unlink(who: Who, rowId: string, meta: Meta): Promise<boolean> {
    const gone = await this.deps.db.withOrg(who.orgId, (tx) => this.take(tx, who.userId, { rowId }, 'person', { type: 'user', id: who.userId }, meta), { userId: who.userId, name: 'git.person.unlink' })
    this.giveAllBack(gone)
    return gone.length > 0
  }

  /** ... and from every organisation: their GitHub account is unlinked altogether (BRN-4's button), or (`baseUrl` null) the person is disabled. */
  async unlinkEverywhere(userId: string, baseUrl: string | null, meta: Meta, reason: 'person' | 'disabled' = 'person'): Promise<void> {
    const actor = reason === 'person' ? { type: 'user' as const, id: userId } : { type: 'system' as const, id: null }
    const orgs = await this.deps.db.withUser(userId, (tx) => tx.named('git.person.orgs')<{ id: string }>`select org_id as id from memberships where user_id = ${userId}`, { name: 'git.person.orgs' })
    for (const { id: orgId } of orgs) {
      const gone = await this.deps.db.withOrg(orgId, (tx) => this.take(tx, userId, baseUrl === null ? {} : { baseUrl }, reason, actor, meta), { userId, name: 'git.person.unlink' })
      this.giveAllBack(gone)
    }
  }

  /**
   * Deletes a person's rows and says what to give back at the servers once the transaction is through (`giveAllBack`). `userId` null:
   * everybody's in the organisation.
   */
  async take(tx: OrgTx, userId: string | null, which: { rowId?: string; baseUrl?: string }, reason: GoneReason, actor: AuditActor, meta: Meta): Promise<Taken[]> {
    return (await this.takeCounted(tx, userId, which, reason, actor, meta)).taken
  }

  /** The same with how many accounts that were: also those of which only the name was kept, so that there is nothing to give back. */
  async takeCounted(
    tx: OrgTx, userId: string | null, which: { rowId?: string; baseUrl?: string }, reason: GoneReason, actor: AuditActor, meta: Meta,
  ): Promise<{ taken: Taken[]; accounts: number }> {
    const rows = await tx.named('git.person.take')<{ id: string; userId: string; provider: PullRequestHost; baseUrl: string; sealed: Uint8Array | null }>`
      delete from person_git_accounts
      where org_id = ${tx.orgId} and (${userId}::uuid is null or user_id = ${userId}::uuid) and (${which.rowId ?? null}::uuid is null or id = ${which.rowId ?? null}::uuid)
        and (${which.baseUrl ?? null}::text is null or base_url = ${which.baseUrl ?? null}::text)
      returning id, user_id as "userId", provider, base_url as "baseUrl", tokens_encrypted as sealed`
    await tx.named('git.person.take_sign_ins')`
      delete from person_git_sign_ins where org_id = ${tx.orgId} and (${userId}::uuid is null or user_id = ${userId}::uuid) and (${which.baseUrl ?? null}::text is null or base_url = ${which.baseUrl ?? null}::text)`
    await this.deps.auditSink.recordAll(rows.map((row) => this.goneEntry(tx, row.userId, row.provider, reason, actor, meta)), tx)
    // also without a row: a GitHub account that is linked for what agents read counts for the rights of the person too
    if (which.rowId === undefined) await this.accountGone(tx, userId, which.baseUrl ?? null, 'not_linked')
    else for (const row of rows) await this.accountGone(tx, row.userId, row.baseUrl, 'not_linked')
    return { taken: await this.opened(tx, rows), accounts: rows.length }
  }

  /** The same without audit rows, for a hook that writes its own (`recordGone`) once the membership is gone. */
  async takeQuietly(tx: OrgTx, userId: string): Promise<Array<{ provider: PullRequestHost; back: Taken | null }>> {
    const rows = await tx.named('git.person.take_leaving')<{ id: string; provider: PullRequestHost; baseUrl: string; sealed: Uint8Array | null }>`
      delete from person_git_accounts where org_id = ${tx.orgId} and user_id = ${userId} returning id, provider, base_url as "baseUrl", tokens_encrypted as sealed`
    const out: Array<{ provider: PullRequestHost; back: Taken | null }> = []
    for (const row of rows) out.push({ provider: row.provider, back: (await this.opened(tx, [row]))[0] ?? null })
    return out
  }

  private goneEntry(tx: OrgTx, userId: string, provider: PullRequestHost, reason: GoneReason, actor: AuditActor, { requestId, ip, userAgent }: Meta) {
    return { action: 'user.git_account_unlinked', orgId: tx.orgId, actor, target: { type: 'user', id: userId }, outcome: 'success', details: { provider, reason }, requestId, ip, userAgent } as const
  }

  recordGone(audit: AuditSink, tx: OrgTx, userId: string, provider: PullRequestHost, reason: GoneReason, actor: AuditActor, meta: Meta): Promise<void> {
    return audit.record(this.goneEntry(tx, userId, provider, reason, actor, meta), tx)
  }

  /** One application goes with every account that was linked through it. The caller writes the audit row. */
  async takeApp(tx: OrgTx, app: Pick<AppRow, 'id' | 'baseUrl'>, actor: AuditActor, meta: Meta): Promise<{ taken: Taken[]; accounts: number }> {
    const taken = await this.takeCounted(tx, null, { baseUrl: app.baseUrl }, 'sign_in', actor, meta)
    await tx.named('git.person.app_remove')`delete from git_person_apps where org_id = ${tx.orgId} and id = ${app.id}`
    return taken
  }

  /** The organisation keeps names only from now on: every access goes, the accounts stay. */
  async forgetAccess(tx: OrgTx): Promise<Taken[]> {
    const rows = await tx.named('git.person.forget')<{ id: string; baseUrl: string; sealed: Uint8Array | null }>`
      with before as (select id, base_url, tokens_encrypted from person_git_accounts where org_id = ${tx.orgId} and state <> 'identity' for update)
      update person_git_accounts p set state = 'identity', tokens_encrypted = null, renews_until = null, renewing_until = null, updated_at = ${new Date(this.deps.now())}
      from before where p.org_id = ${tx.orgId} and p.id = before.id
      returning p.id, before.base_url as "baseUrl", before.tokens_encrypted as sealed`
    return this.opened(tx, rows)
  }

  private async opened(tx: OrgTx, rows: ReadonlyArray<{ id: string; baseUrl: string; sealed: Uint8Array | null }>): Promise<Taken[]> {
    const out: Taken[] = []
    const hosts = new Map<string, PersonHost | null>()
    for (const row of rows) {
      if (!row.sealed) continue
      if (!hosts.has(row.baseUrl)) hosts.set(row.baseUrl, await this.hostOf(tx, row.baseUrl, { evenOff: true }))
      const host = hosts.get(row.baseUrl)
      // one that cannot be read any more is deleted all the same
      const access = host && (await this.open(tx, row.id, row.sealed).catch(() => null))
      if (host && access) out.push({ host, access })
    }
    return out
  }

  /** After the transaction, a few at a time. They are deleted here already, so nobody waits for the servers. */
  giveAllBack(taken: readonly Taken[]): void {
    const left = [...taken]
    const some = async () => {
      for (let one = left.pop(); one; one = left.pop()) await this.giveBack(one.host, one.access)
    }
    for (let i = 0; i < Math.min(4, taken.length); i++) void some()
  }

  private readonly atServers = new Set<Promise<void>>()

  private giveBack(host: PersonHost, access: HostAccess): Promise<void> {
    const done = host
      .giveBack(access)
      .catch((err: unknown) => this.deps.logger.warn('Access not given back at the Git server', { event: 'git.person_access_not_given_back', provider: host.provider, reason: err instanceof Error ? err.name : 'error' }))
      .finally(() => this.atServers.delete(done))
    this.atServers.add(done)
    return done
  }

  /** Until the servers were told what was still under way (tests, and the end of the process). */
  async settled(): Promise<void> {
    while (this.atServers.size > 0) await Promise.all(this.atServers)
  }
}
