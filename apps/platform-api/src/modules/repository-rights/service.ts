/**
 * CTL-5: "may this person read this repository?", the one answer of Cowork and Specs (docs/cloud/repository-rights.md).
 *
 * The Git host decides, asked with the person's own account (ask.ts), and what it said is kept as rows (store.ts), so that both copies of this service,
 * a list of thousands and a job at night answer the same.
 *
 * - **Fresh.** What was said within 10 minutes is taken as it is. What is older is shown and asked again meanwhile. At a door (a workspace that
 *   somebody opens or makes, `asked: 'now'`) the host is asked first when its answer is older than a minute.
 * - **The host is away.** What it said holds for an hour. Then the door stays closed, and the page says so.
 * - **Everybody's own account.** Without one nobody can say what a person may read there, so they are asked to link it. At GitHub the account that was
 *   linked for BRN-4 is enough for an organisation with up to `BY_LOGIN_MAX` private repositories, whose rights our App can ask one by one.
 * - **Nobody at the host.** A service token is the organisation's own, and reads what the connections do. A Git server where nobody can sign in, or that only
 *   a relay reaches, can say nothing about a person: its private repositories stay closed.
 *
 * Which rule counts is the organisation's choice (rule.ts). `personRepositoryAccess` (person-access.ts) answers from here too, for whatever asked it before.
 */
import type { Db, OrgTx, SqlFragment } from '@nexgile/db'
import type { GitProvider, PullRequestHost, RepositoryRightsProblem } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { rulesOf, type GitTokenDeps } from '../git/connections.ts'
import { GitHubNotFoundError } from '../git/github/client.ts'
import { linkedGitHubAccount } from '../git/github/identity-link.ts'
import type { GitServices } from '../git/index.ts'
import { HostAway } from '../git/person/hosts.ts'
import type { PersonGit, Who } from '../git/person/service.ts'
import { AccessRefused, askerOf, FEW, inTurns, type Asked, type Said } from './ask.ts'
import { settlePlaces, standingInTheWay, type At, type Standing } from './places.ts'
import { isByPerson, repositoryRightsOn } from './rule.ts'
import { factsOf, forgetRights, hasNewSince, HOLDS_MS, looksOf, mayReadRow, serverOf, whyNotRow, withServer, writeAnswer, writeProblem, type RepositoryFacts } from './store.ts'

export const FRESH_MS = 10 * 60_000
export const AT_A_DOOR_MS = 60_000
/** Before the hour is over: what is in use is asked again by the job (jobs.ts). */
export const ASK_AGAIN_MS = 45 * 60_000
/** A host that is away is left alone for this long. */
const AWAY_MS = 20_000
/** So long a request waits for a host. What comes later is there for the next one. */
const WAITS_MS = 8_000
const FEW_MS = 15_000
const ALL_MS = 90_000
/** Private repositories of an organisation at GitHub whose rights the App asks one by one, for a person who has not linked their account for more. */
export const BY_LOGIN_MAX = 200
const BY_LOGIN_AT_ONCE = 8
/** Before the person's number at GitHub, where our App asked in their place. */
const BY_LOGIN = 'login:'

export interface RightsDeps {
  db: Db
  git: GitServices
  tokens: GitTokenDeps
  people: PersonGit
  auditSink: AuditSink
  logger: Logger
  now(): number
}

export interface NotReadable extends At {
  id: string
  fullName: string
}

export interface RightsAnswer {
  readable: string[]
  notReadable: NotReadable[]
}

/** For the statements of a list: null, and there is no limit. */
export interface ReadLimit {
  /** The repository `r` of the statement is one that they may read. */
  mayRead(tx: OrgTx): SqlFragment
}

interface Server {
  provider: PullRequestHost
  baseUrl: string
}

type AskedWhen =
  /** Known answers do; what is older than 10 minutes is asked again behind the page. */
  | 'soon'
  /** At a door: older than a minute is asked first. */
  | 'now'
  /** The person pressed the button. */
  | 'again'

export class RepositoryRights {
  private readonly asking = new Map<string, Promise<void>>()

  constructor(private readonly deps: RightsDeps) {
    // an account that is gone says nothing any more: what it opened closes in the same moment
    deps.people.accountGone = async (tx, userId, baseUrl, why) => {
      if (userId !== null && baseUrl !== null && why !== 'not_linked') await writeProblem(tx, userId, baseUrl, why, new Date(deps.now()))
      else await forgetRights(tx, userId, baseUrl)
      if (await isByPerson(tx)) await this.settleIn(tx, userId === null ? {} : { userId })
    }
  }

  byPerson(orgId: string): Promise<boolean> {
    return repositoryRightsOn(orgId) ? this.deps.db.withOrg(orgId, isByPerson, { name: 'repository_rights.rule' }) : Promise.resolve(false)
  }

  since(): Date {
    return new Date(this.deps.now() - HOLDS_MS)
  }

  gitHubUrl(): string {
    return this.deps.people.gitHubUrl()
  }

  // ── the question ───────────────────────────────────────────────────────────

  /** Which of these they may read. Ids that the organisation does not have are in neither list. */
  async access(who: Who, repositoryIds: readonly string[], asked: AskedWhen = 'soon'): Promise<RightsAnswer> {
    const ids = [...new Set(repositoryIds.map((id) => id.toLowerCase()))]
    if (ids.length === 0) return { readable: [], notReadable: [] }
    await this.look(who, ids, asked)
    const facts = await this.read(who, (tx) => factsOf(tx, who.userId, ids, this.since(), this.gitHubUrl()))
    const byId = new Map(facts.map((f) => [f.id, f]))
    const answer: RightsAnswer = { readable: [], notReadable: [] }
    for (const id of ids) {
      const f = byId.get(id)
      if (f?.mayRead) answer.readable.push(id)
      else if (f) answer.notReadable.push({ id, fullName: f.fullName, why: f.why, provider: f.provider as GitProvider, baseUrl: f.baseUrl })
    }
    return answer
  }

  /**
   * What a list may show the person, brought up to date before; null: everything, as the organisation chose. `userId` null: a service token.
   * Not inside of a transaction: the host may be asked.
   */
  async limitOf(orgId: string, userId: string | null, asked: AskedWhen = 'soon'): Promise<ReadLimit | null> {
    if (userId === null || !(await this.byPerson(orgId))) return null
    await this.look({ orgId, userId }, null, asked)
    return this.limitNow(userId)
  }

  /** The same from what is known, inside of a transaction. The caller has seen that the rule is each person's. */
  limitNow(userId: string): ReadLimit {
    const since = this.since()
    return { mayRead: (tx) => mayReadRow(tx, userId, since) }
  }

  /** The Git servers that did not say what the person may read. That a host refused something is not told: it would say that there is something. */
  async problemsOf(who: Who): Promise<At[]> {
    const rows = await this.read(who, (tx) => {
      const [since, gitHubUrl] = [this.since(), this.gitHubUrl()]
      return tx.named('repository_rights.problems')<At>`
        select provider, "baseUrl", why from (
          select distinct r.provider, ${serverOf(tx, gitHubUrl)} as "baseUrl", ${whyNotRow(tx, who.userId, since, gitHubUrl)} as why
          from repositories r ${withServer(tx)} where r.org_id = ${tx.orgId} and r.private and r.provider <> 'import' and r.removed_at is null and not ${mayReadRow(tx, who.userId, since)}) p
        where why <> 'no_access' order by "baseUrl", why limit 100`
    })
    return [...rows]
  }

  // ── asking the hosts ───────────────────────────────────────────────────────

  /** Brings up to date what is known of these repositories, or (null) of all. Returns when that is done, or when nobody should wait longer. */
  async look(who: Who, repositoryIds: readonly string[] | null, asked: AskedWhen): Promise<void> {
    const now = this.deps.now()
    const age = asked === 'again' ? 0 : asked === 'now' ? AT_A_DOOR_MS : FRESH_MS
    const { servers, looks, isNew } = await this.read(who, async (tx) => {
      const facts = await factsOf(tx, who.userId, repositoryIds, this.since(), this.gitHubUrl())
      const servers = new Map<string, RepositoryFacts[]>()
      for (const f of facts) if (f.isAsked) servers.set(f.baseUrl, [...(servers.get(f.baseUrl) ?? []), f])
      const looks = await looksOf(tx, who.userId)
      const isNew = new Set<string>()
      if (repositoryIds === null) {
        for (const baseUrl of servers.keys()) {
          const at = looks.get(baseUrl)?.askedAt
          if (at && (await hasNewSince(tx, baseUrl, this.gitHubUrl(), at))) isNew.add(baseUrl)
        }
      }
      return { servers, looks, isNew }
    })
    const waited: Array<Promise<void>> = []
    for (const [baseUrl, facts] of servers) {
      const look = looks.get(baseUrl)
      if (look?.problem === 'away' && asked !== 'again' && now - look.triedAt.getTime() < AWAY_MS) continue
      const isWhole = repositoryIds === null || facts.length > FEW
      const wholeAt = look?.askedAt?.getTime() ?? 0
      const saidAt = isWhole ? wholeAt : Math.min(...facts.map((f) => f.saidAt?.getTime() ?? 0))
      const isOld = now - saidAt >= age || isNew.has(baseUrl)
      if (!isOld) continue
      const holds = now - saidAt < HOLDS_MS && !isNew.has(baseUrl)
      const server = { provider: facts[0]!.provider as PullRequestHost, baseUrl }
      const done = this.ask(who, server, isWhole ? null : facts)
      if (asked !== 'soon' || !holds) waited.push(done)
    }
    if (waited.length === 0) return
    const { promise: tooLong, resolve } = Promise.withResolvers<void>()
    const timer = setTimeout(resolve, WAITS_MS)
    await Promise.race([Promise.all(waited), tooLong]).finally(() => clearTimeout(timer))
  }

  /** One question to one host, whoever asks it at the same moment. `facts` null: about everything that the organisation has there. Never throws. */
  private ask(who: Who, server: Server, facts: readonly RepositoryFacts[] | null): Promise<void> {
    const key = [who.orgId, who.userId, server.baseUrl, facts === null ? '' : facts.map((f) => f.id).sort().join(',')].join(' ')
    const under = this.asking.get(key)
    if (under) return under
    const done = this.askNow(who, server, facts)
      .catch((err: unknown) => this.deps.logger.error('The rights of a person at a Git host were not read', { event: 'repository_rights.failed', org_id: who.orgId, user_id: who.userId, provider: server.provider, detail: err instanceof Error ? err.name : 'error' }))
      .finally(() => this.asking.delete(key))
    this.asking.set(key, done)
    return done
  }

  private async askNow(who: Who, server: Server, some: readonly RepositoryFacts[] | null): Promise<void> {
    const at = new Date(this.deps.now())
    const facts = some ?? (await this.read(who, (tx) => factsOf(tx, who.userId, null, this.since(), this.gitHubUrl()))).filter((f) => f.baseUrl === server.baseUrl)
    const signal = AbortSignal.timeout(some === null ? ALL_MS : FEW_MS)
    let answer: { said: Said; account: string } | { problem: RepositoryRightsProblem }
    try {
      answer = await this.question(who, server, facts, some === null, signal)
    } catch (err) {
      if (!(err instanceof HostAway || signal.aborted)) throw err
      answer = { problem: 'away' }
    }
    const { held, back } = await this.deps.db.withOrg(
      who.orgId,
      async (tx) => {
        if ('problem' in answer) await writeProblem(tx, who.userId, server.baseUrl, answer.problem, at)
        else if (!(await this.isTheirs(tx, who, server.baseUrl, answer.account))) return { held: 0, back: 0 }
        else await writeAnswer(tx, { userId: who.userId, baseUrl: server.baseUrl, account: answer.account, at, asked: facts.map((f) => f.id), readable: answer.said, isWhole: some === null })
        return this.settleIn(tx, { userId: who.userId })
      },
      { userId: who.userId, name: 'repository_rights.answer' },
    )
    this.deps.logger.info('The rights of a person at a Git host were read', {
      event: 'repository_rights.read', org_id: who.orgId, user_id: who.userId, provider: server.provider, asked: facts.length,
      ...('problem' in answer ? { problem: answer.problem } : { readable: answer.said.size }), ...(held + back > 0 ? { places_held: held, places_given_back: back } : {}),
    })
  }

  private async question(who: Who, { provider, baseUrl }: Server, facts: readonly RepositoryFacts[], isWhole: boolean, signal: AbortSignal): Promise<{ said: Said; account: string } | { problem: RepositoryRightsProblem }> {
    const { git, people, tokens } = this.deps
    if (people.isSwitchedOff(who.orgId, provider)) return { problem: 'no_sign_in' }
    const asker = askerOf(provider, git, rulesOf(tokens))
    const repositories: Asked[] = facts.map(({ id, hostId, fullName, installation }) => ({ id, hostId, fullName, installation }))
    let refused: string | null = null
    for (;;) {
      const access = await people.accessOf(who, baseUrl, signal, refused, 'rights')
      if ('needs' in access) {
        if (provider === 'github' && access.needs === 'not_linked') return this.byLogin(who, facts, signal)
        return { problem: access.needs === 'not_linked' && !(await this.canSignIn(who, baseUrl)) ? 'no_sign_in' : access.needs }
      }
      try {
        const question = { baseUrl, token: access.token, repositories, signal }
        return { said: await (isWhole ? asker.all(question) : asker.few(question)), account: access.account.id }
      } catch (err) {
        if (!(err instanceof AccessRefused)) throw err
        if (err.reason === 'ended' && refused === null) {
          refused = access.token
          continue
        }
        await people.noteRefused(who, baseUrl, access.token, err.reason)
        return { problem: err.reason }
      }
    }
  }

  private canSignIn(who: Who, baseUrl: string): Promise<boolean> {
    return this.read(who, async (tx) => (await this.deps.people.signInsOf(tx)).has(baseUrl))
  }

  /** The account that was asked with is still the one that they have linked. */
  private async isTheirs(tx: OrgTx, who: Who, baseUrl: string, account: string): Promise<boolean> {
    if (account.startsWith(BY_LOGIN)) {
      const rows = await tx.named('repository_rights.login')`select 1 from user_git_identities where user_id = ${who.userId} and provider = 'github' and host_user_id = ${account.slice(BY_LOGIN.length)}::bigint`
      return rows.length > 0
    }
    return (await this.deps.people.accountsOf(tx, who.userId)).some((a) => a.baseUrl === baseUrl && a.id === account && a.state === 'valid')
  }

  /**
   * BRN-4: the person linked a GitHub account and left no access here. Our App asks for the account's permission in each repository
   * (https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user): an organisation's base permission counts there too.
   */
  private async byLogin(who: Who, facts: readonly RepositoryFacts[], signal: AbortSignal): Promise<{ said: Said; account: string } | { problem: RepositoryRightsProblem }> {
    const { git } = this.deps
    const linked = await linkedGitHubAccount(git, who.userId)
    if (!linked) return { problem: 'not_linked' }
    const all = await this.read(who, (tx) => factsOf(tx, who.userId, null, this.since(), this.gitHubUrl()))
    if (all.filter((f) => f.provider === 'github').length > BY_LOGIN_MAX) return { problem: 'not_linked' }
    const said: Said = new Set()
    const installations = Map.groupBy(facts, (f) => f.installationId)
    for (const [installationId, some] of installations) {
      const token = await this.loginToken(who.orgId, installationId, some.map((f) => f.id))
      await inTurns(some, BY_LOGIN_AT_ONCE, async (f) => {
        signal.throwIfAborted()
        if (['read', 'write'].includes(await this.permissionOf(token, f.fullName, linked.login))) said.add(f.id)
      })
    }
    return { said, account: `${BY_LOGIN}${linked.hostUserId}` }
  }

  private async loginToken(orgId: string, installationId: string, repositoryIds: string[]): Promise<string> {
    const { git, logger } = this.deps
    if (!git.tokens) throw new HostAway('GitHub is not set up here.')
    try {
      return (await git.tokens.installationToken({ orgId, installationId, repositoryIds, permissionSet: 'person_access', purpose: 'platform' })).token
    } catch (err) {
      logger.warn('No GitHub token to ask whose repositories a person may read', { event: 'git.person_access_token_failed', org_id: orgId, installation_id: installationId, detail: err instanceof Error ? err.name : 'error' })
      throw new HostAway('GitHub gave no token to ask with.')
    }
  }

  private async permissionOf(token: string, fullName: string, login: string): Promise<'none' | 'read' | 'write'> {
    try {
      const { data } = await this.deps.git.client.request<{ permission?: unknown }>({
        endpoint: 'repos.collaborator_permission', path: `/repos/${fullName.split('/').map(encodeURIComponent).join('/')}/collaborators/${encodeURIComponent(login)}/permission`, auth: { kind: 'token', token },
      })
      if (typeof data?.permission !== 'string') throw new HostAway('GitHub did not say what the person may read.')
      return data.permission === 'none' ? 'none' : ['admin', 'write', 'maintain'].includes(data.permission) ? 'write' : 'read'
    } catch (err) {
      // an unknown login (renamed at GitHub since it was linked) or a repository that GitHub no longer shows the App
      if (err instanceof GitHubNotFoundError) return 'none'
      throw err instanceof HostAway ? err : new HostAway('GitHub did not say what the person may read.')
    }
  }

  // ── workspaces ─────────────────────────────────────────────────────────────

  /** Why the person may not be in this workspace, or null. The hosts are asked first; not inside of a transaction. */
  async inTheWay(who: Who, workspaceId: string, asked: AskedWhen = 'now'): Promise<Standing | null> {
    if (!(await this.byPerson(who.orgId))) return null
    const ids = await this.read(who, (tx) => tx.named('repository_rights.workspace')<{ id: string }>`select repository_id as id from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${workspaceId}`)
    if (ids.length === 0) return null
    await this.look(who, ids.map((r) => r.id), asked)
    return this.read(who, (tx) => standingInTheWay(tx, workspaceId, who.userId, this.since(), this.gitHubUrl()))
  }

  /** The same from what is known, inside of a transaction that gives the person a place. */
  async inTheWayNow(tx: OrgTx, workspaceId: string, userId: string): Promise<Standing | null> {
    return (await isByPerson(tx)) ? standingInTheWay(tx, workspaceId, userId, this.since(), this.gitHubUrl()) : null
  }

  /** Places that are closed or open again, by what is known now. */
  async settleIn(tx: OrgTx, which: { userId?: string; workspaceId?: string }): Promise<{ held: number; back: number }> {
    return settlePlaces(tx, this.deps.auditSink, which, (await isByPerson(tx)) ? this.since() : null, new Date(this.deps.now()), this.gitHubUrl())
  }

  settle(orgId: string, which: { userId?: string; workspaceId?: string } = {}): Promise<{ held: number; back: number }> {
    return this.deps.db.withOrg(orgId, (tx) => this.settleIn(tx, which), { name: 'repository_rights.settle' })
  }

  private read<T>(who: Who, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.deps.db.withOrg(who.orgId, fn, { userId: who.userId, name: 'repository_rights.read' })
  }

  private readonly behind = new Set<Promise<unknown>>()
  /** Goes on behind an answer that nobody waits for. */
  after(work: Promise<unknown>): void {
    const done = work.finally(() => this.behind.delete(done))
    this.behind.add(done)
  }

  /** Until what was under way is there (tests, and the end of the process). */
  async settled(): Promise<void> {
    while (this.asking.size + this.behind.size > 0) await Promise.all([...this.asking.values(), ...this.behind])
  }
}
