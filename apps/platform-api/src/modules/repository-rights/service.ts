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
import { forRepositoriesOf, showRepositoriesOf, withEveryRepository, type Db, type OrgTx, type SqlFragment } from '@nexgile/db'
import type { AnyRouteDef, ClosedPlace, GitProvider, PullRequestHost, RepositoryInTheWay, RepositoryRightsProblem } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { Action } from '../../authz/actions.ts'
import { isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import { memberAllows, type Standing as OrgStanding } from '../../authz/policy.ts'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { rulesOf, type GitTokenDeps } from '../git/connections.ts'
import { GitHubNotFoundError } from '../git/github/client.ts'
import { linkedGitHubAccount } from '../git/github/identity-link.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../git/github/tokens.ts'
import type { GitServices } from '../git/index.ts'
import { HostAway } from '../git/person/hosts.ts'
import type { PersonGit, Who } from '../git/person/service.ts'
import { AccessRefused, askerOf, FEW, inTurns, type Asked, type Said } from './ask.ts'
import { doorOf, namesRepositories, repositoryIdsIn, sharedChatIdIn, workspaceIdIn } from './door.ts'
import { allowancesOf, closedJson, closedPlace, closedPlaces, readsAllOf, settlePlaces, whyNotIn, workspaceClosed, type At, type ClosedRow, type HeldRepository, type PlacesAfter, type Settled } from './places.ts'
import { isByPerson, repositoryRightsOn } from './rule.ts'
import { factsOf, forgetRights, hasNewSince, HOLDS_MS, looksOf, mayReadRow, serverOf, uuidList, whyNotRow, withServer, writeAnswer, writeProblem, type RepositoryFacts } from './store.ts'

export const FRESH_MS = 10 * 60_000
export const AT_A_DOOR_MS = 60_000
/** Before the hour is over: what is in use is asked again by the job (jobs.ts). */
export const ASK_AGAIN_MS = 45 * 60_000
/** A host that is away is left alone for this long, and so is an account that is not linked or was refused. */
const PROBLEM_MS = 20_000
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

/** What stands before a route of an organisation. */
export interface RouteDoor {
  /** The route shows only what the person may read. */
  around<T>(fn: () => T): T
  /** In the transaction that let the person in: a repository that they may not read is answered as one that is not there, and a workspace that is closed for them says so. */
  check(tx: OrgTx, who: OrgStanding): Promise<void>
  /** What a refusal by `check` is about, for the audit log. */
  about: Record<string, string>
  /** The audit log has this refusal from less than an hour ago: a page that is left open asks again and again. What somebody does is written each time. */
  isRepeat(): boolean
}

/** What something that starts in a person's name begins with. */
export interface WorkAt {
  workspaceId?: string | undefined
  /** An id, or `owner/name`. */
  repository?: string | undefined
  repositoryIds?: readonly string[] | undefined
  /** The repositories that a project of Specs is connected to. */
  projectId?: string | undefined
}

/** How long it is taken as known that somebody goes by their own rights, and that the hosts were asked. */
const ASKED_MS = 30_000
const ASKED_MAX = 10_000
/** How long the audit log needs no second row of a page that asks for the same again. */
const TOLD_MS = 3_600_000
/** So many people lose their places side by side, when the organisation chooses to go by each person. */
const CLOSES_AT_ONCE = 8
/** People on the list of one workspace, and then some. */
const PLACES_MAX = 1_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

/** What the caller knew when it decided to ask. */
interface Known {
  saidAt: number
  triedAt: number
}
/** Whatever is known: the host is asked. */
const ANYWAY: Known = { saidAt: Infinity, triedAt: Infinity }

/** When the host last said something of the one that was asked for longest ago. */
const saidOf = (facts: readonly RepositoryFacts[]) => Math.min(...facts.map((f) => f.saidAt?.getTime() ?? 0))

export class RepositoryRights {
  private readonly asking = new Map<string, Promise<void>>()

  constructor(private readonly deps: RightsDeps) {
    // an account that is gone says nothing any more: what it opened closes in the same moment
    deps.people.accountGone = async (tx, userId, baseUrl, why) => {
      if (userId !== null && baseUrl !== null && why !== 'not_linked') await writeProblem(tx, userId, baseUrl, why, new Date(deps.now()))
      else await forgetRights(tx, userId, baseUrl)
      if (await isByPerson(tx)) await this.settleIn(tx, userId === null ? {} : { userId })
    }
    deps.people.accountLinked = (who, server) => this.after(this.linked(who, server))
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

  /** The same from what is known, inside of a transaction. What an owner allowed them in one workspace is not in it: it holds there alone. */
  async limitIn(tx: OrgTx, userId: string | null): Promise<ReadLimit | null> {
    return userId !== null && (await isByPerson(tx)) ? this.limitNow(userId) : null
  }

  /** The caller has seen that the rule is each person's. */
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

  // ── before a route ─────────────────────────────────────────────────────────

  private readonly lately = new Map<string, number>()

  /**
   * Before a route of the organisation runs (http/bind-routes.ts), and outside of its transaction: null where nothing is limited. Who comes is not checked
   * yet, so the hosts are asked for members alone. A service token is the organisation's own (docs/cloud/repository-rights.md, "Programs").
   */
  async door(principal: Principal, orgId: string, route: Pick<AnyRouteDef, 'id' | 'method' | 'response'>, action: Action, input: { params?: unknown; query?: unknown; body?: unknown }): Promise<RouteDoor | null> {
    if (!repositoryRightsOn(orgId)) return null
    const userId = isServiceToken(principal) ? null : memberIdOf(principal)
    if (userId === null) return null
    const [kind, workspaceId] = [doorOf(route, action), workspaceIdIn(input)]
    if (kind === null && workspaceId === null) return null
    const who = { orgId, userId }
    const ids = kind === 'takes' ? repositoryIdsIn([input.params, input.query, input.body]) : []
    const chatId = sharedChatIdIn(input)
    const at = workspaceId ?? (chatId === null ? null : await this.workspaceOfChat(who, chatId))
    if (at !== null) await this.beforeWorkspace(who, at)
    if (ids.length > 0 || (kind === 'shows' && namesRepositories(route))) await this.beforeRoute(who, ids)
    return {
      around: (fn) => (kind === 'shows' ? this.asPerson(userId, fn) : fn()),
      check: async (tx, standing) => {
        // whoever looks after all workspaces goes on with one that they may not open
        const closed = workspaceId !== null && !memberAllows(standing, 'workspace.manage') ? await closedPlace(tx, workspaceId, userId) : null
        if (closed) throw workspaceClosed(closed)
        if (ids.length === 0 || !(await isByPerson(tx))) return
        if (await this.isUnread(tx, userId, ids)) throw new ApiError('not_found', 'This repository was not found.')
      },
      about: workspaceId !== null ? { workspace_id: workspaceId } : ids.length > 0 ? { repository_id: ids[0]! } : {},
      isRepeat: () => route.method === 'GET' && this.isToldAgain([orgId, userId, workspaceId ?? ids[0] ?? ''].join(' ')),
    }
  }

  private readonly told = new Map<string, number>()
  private isToldAgain(key: string): boolean {
    const now = this.deps.now()
    if (now - (this.told.get(key) ?? -Infinity) < TOLD_MS) return true
    if (this.told.size >= ASKED_MAX) this.told.clear()
    this.told.set(key, now)
    return false
  }

  private workspaceOfChat(who: Who, sharedChatId: string): Promise<string | null> {
    return this.read(who, async (tx) => {
      if (!(await isByPerson(tx))) return null
      const [row] = await tx.named('repository_rights.shared_chat')<{ workspaceId: string }>`select workspace_id as "workspaceId" from shared_chats where org_id = ${tx.orgId} and id = ${sharedChatId}`
      return row?.workspaceId ?? null
    })
  }

  /** Why the person may not read what lies in a workspace, whether they have a place there or not (a chat that is shared with them); null: they may. */
  async whyNotIn(tx: OrgTx, workspaceId: string, userId: string): Promise<ApiError | null> {
    const at = (await isByPerson(tx)) ? await showRepositoriesOf(tx, null, () => whyNotIn(tx, workspaceId, userId, this.since(), this.gitHubUrl())) : null
    return at && workspaceClosed(at)
  }

  /** The same for a list: a condition on the column that names the workspace; null: there is none. */
  async readsAllOf(tx: OrgTx, userId: string): Promise<((workspaceId: SqlFragment) => SqlFragment) | null> {
    return (await isByPerson(tx)) ? (workspaceId) => readsAllOf(tx, workspaceId, userId, this.since()) : null
  }

  /** Whether one of these repositories is one that they may not read. `allowedIn`: what an owner allowed them in this workspace counts too. */
  async isUnread(tx: OrgTx, userId: string, repositoryIds: readonly string[], allowedIn: string | null = null): Promise<boolean> {
    if (repositoryIds.length === 0 || !(await isByPerson(tx))) return false
    const rows = await showRepositoriesOf(tx, null, () => tx.named('repository_rights.unread')`
      select 1 from repositories r where r.org_id = ${tx.orgId} and r.id = any(${uuidList(repositoryIds.map((id) => id.toLowerCase()))}::uuid[]) and not ${mayReadRow(tx, userId, this.since())}
        and not exists (select 1 from workspace_repository_allowances w where w.org_id = r.org_id and w.workspace_id = ${allowedIn}::uuid and w.user_id = ${userId} and w.repository_id = r.id) limit 1`)
    return rows.length > 0
  }

  /** Why the caller was refused, when it is because the workspace is closed for them. */
  async whyClosed(principal: Principal, orgId: string, input: { params?: unknown }): Promise<ApiError | null> {
    const userId = repositoryRightsOn(orgId) && !isServiceToken(principal) ? memberIdOf(principal) : null
    const workspaceId = workspaceIdIn(input)
    if (userId === null || workspaceId === null) return null
    const closed = await this.read({ orgId, userId }, (tx) => closedPlace(tx, workspaceId, userId))
    return closed && workspaceClosed(closed)
  }

  /**
   * Before something starts in a person's name, whichever door it comes through (a thread, a task of an automation, a workspace): the hosts are asked what
   * it begins with, and what they say counts from now on. Outside of the transaction in which it starts.
   */
  async beforeWork(who: Who, at: WorkAt): Promise<void> {
    if (!(await this.byPerson(who.orgId))) return
    const ids = await this.read(who, async (tx) => {
      if ((await tx.named('repository_rights.is_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${who.userId}`).length === 0) return null
      const isId = at.repository !== undefined && UUID.test(at.repository)
      return (await tx.named('repository_rights.work_at')<{ id: string }>`
        select r.id from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and (r.id = any(${uuidList([...(at.repositoryIds ?? []), ...(isId ? [at.repository!] : [])])}::uuid[])
          or lower(r.full_name) = lower(${isId ? null : (at.repository ?? null)}::text)
          or exists (select 1 from spec_project_repositories c where c.org_id = r.org_id and c.project_id = ${at.projectId ?? null}::uuid and c.git_repository_id = r.id)
          or exists (select 1 from workspace_repositories wr where wr.org_id = r.org_id and wr.workspace_id = ${at.workspaceId !== undefined && UUID.test(at.workspaceId) ? at.workspaceId : null}::uuid and wr.repository_id = r.id))`).map((r) => r.id)
    })
    if (ids === null) return
    if (ids.length > 0) await this.look(who, ids, 'now')
    await this.settle(who.orgId, { userId: who.userId })
  }

  /** Somebody opens a workspace, a line to it, or does something there: what they may read is looked at again, and their place is closed or open by it. */
  async beforeWorkspace(who: Who, workspaceId: string): Promise<void> {
    const key = `${who.orgId} ${who.userId} ${workspaceId}`
    const now = this.deps.now()
    if (now < (this.lately.get(key) ?? 0)) return
    // while the organisation chose the repositories itself nothing was asked, and nothing is kept: the next call may come right after the rule changed
    if (!(await this.byPerson(who.orgId))) return
    await this.beforeWork(who, { workspaceId })
    this.remember(key, now)
  }

  private remember(key: string, now: number): void {
    if (this.lately.size >= ASKED_MAX) this.lately.clear()
    this.lately.set(key, now + ASKED_MS)
  }

  /** The organisation chose the other rule: that somebody was asked for under the one before says nothing now. */
  ruleChanged(orgId: string): void {
    for (const key of this.lately.keys()) if (key.startsWith(orgId)) this.lately.delete(key)
  }

  /**
   * The organisation goes by each person from now on: who has linked no account at any host is out of the workspaces with private repositories with the choice itself.
   * No host has to be asked for that, and a slow one keeps nobody in. The others stay until their host answered for them (`sweepOrganisation`).
   */
  async closeWithoutAccount(orgId: string): Promise<number> {
    const people = await this.deps.db.withOrg(
      orgId,
      (tx) => tx.named('repository_rights.with_a_place')<{ userId: string }>`
        select distinct a.user_id as "userId" from workspace_access a join workspaces w on w.id = a.workspace_id and w.kind = 'interactive' and w.state not in ('deleting', 'deleted')
        where a.org_id = ${tx.orgId} and not exists (select 1 from person_git_accounts g where g.org_id = a.org_id and g.user_id = a.user_id) order by 1`,
      { name: 'repository_rights.with_a_place' },
    )
    let closed = 0
    await inTurns(people, CLOSES_AT_ONCE, async ({ userId }) => {
      const { held } = await this.read({ orgId, userId }, async (tx) => {
        const linked = await tx.named('repository_rights.has_login')`select 1 from user_git_identities where user_id = ${userId}::uuid limit 1`
        return linked.length > 0 ? { held: 0 } : this.settleIn(tx, { userId })
      })
      closed += held
    })
    return closed
  }

  /** Why no line opens, when it is because of what the person may read; null: for another reason. `isRepeat`: the audit log has it from less than an hour ago. */
  async lineClosed(who: Who, workspaceId: string): Promise<{ error: ApiError; isRepeat: boolean } | null> {
    const closed = await this.read(who, (tx) => closedPlace(tx, workspaceId, who.userId))
    return closed && { error: workspaceClosed(closed), isRepeat: this.isToldAgain(['line', who.orgId, who.userId, workspaceId].join(' ')) }
  }

  /** Runs `fn` for a person who sees no repository but those that they may read. For what is asked in their name and is no route: a tool, a chat program. */
  asPerson<T>(userId: string, fn: () => T): T {
    return forRepositoriesOf({ userId, since: this.since() }, fn)
  }

  /** The same for a part of a transaction: what a change answers, which itself has to see every repository. `userId` null: a service token. */
  shown<T>(tx: OrgTx, userId: string | null, fn: () => Promise<T>): Promise<T> {
    return userId !== null && repositoryRightsOn(tx.orgId) ? showRepositoriesOf(tx, { userId, since: this.since() }, fn) : fn()
  }

  /** Before the repositories of a person are named outside of a route (a chat program, a tool): the hosts are asked, and `shown` or `asPerson` limits what is read. */
  beforeShowing(who: Who): Promise<void> {
    return repositoryRightsOn(who.orgId) ? this.beforeRoute(who, []) : Promise.resolve()
  }

  private async beforeRoute(who: Who, ids: readonly string[]): Promise<void> {
    const key = `${who.orgId} ${who.userId}`
    const now = this.deps.now()
    if (ids.length === 0 && now < (this.lately.get(key) ?? 0)) return
    const isLimited = await this.read(who, async (tx) => (await isByPerson(tx)) && (await tx.named('repository_rights.is_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${who.userId}`).length > 0)
    if (isLimited) await this.look(who, ids.length > 0 ? ids : null, ids.length > 0 ? 'now' : 'soon')
    if (ids.length > 0) return
    this.remember(key, now)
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
      if (look?.problem && asked !== 'again' && now - look.triedAt.getTime() < PROBLEM_MS) continue
      const isWhole = repositoryIds === null || facts.length > FEW
      const wholeAt = look?.askedAt?.getTime() ?? 0
      const saidAt = isWhole ? wholeAt : saidOf(facts)
      const isOld = now - saidAt >= age || isNew.has(baseUrl)
      if (!isOld) continue
      const holds = now - saidAt < HOLDS_MS && !isNew.has(baseUrl)
      const server = { provider: facts[0]!.provider as PullRequestHost, baseUrl }
      const done = this.ask(who, server, isWhole ? null : facts, { saidAt, triedAt: look?.triedAt.getTime() ?? 0 })
      // a host that was away a moment ago keeps nobody waiting while what it said before still holds
      if (!holds || asked === 'again' || (asked === 'now' && look?.problem !== 'away')) waited.push(done)
    }
    if (waited.length === 0) return
    const { promise: tooLong, resolve } = Promise.withResolvers<void>()
    const timer = setTimeout(resolve, WAITS_MS)
    await Promise.race([Promise.all(waited), tooLong]).finally(() => clearTimeout(timer))
  }

  /** One question to one host, whoever asks it at the same moment. `facts` null: about everything that the organisation has there. Never throws. */
  private ask(who: Who, server: Server, facts: readonly RepositoryFacts[] | null, known: Known): Promise<void> {
    const key = [who.orgId, who.userId, server.baseUrl, facts === null ? '' : facts.map((f) => f.id).sort().join(',')].join(' ')
    const under = this.asking.get(key)
    if (under) return under
    const done = withEveryRepository(() => this.askNow(who, server, facts, known))
      .catch((err: unknown) => this.deps.logger.error('The rights of a person at a Git host were not read', { event: 'repository_rights.failed', org_id: who.orgId, user_id: who.userId, provider: server.provider, detail: err instanceof Error ? err.name : 'error' }))
      .finally(() => this.asking.delete(key))
    this.asking.set(key, done)
    return done
  }

  private async askNow(who: Who, server: Server, some: readonly RepositoryFacts[] | null, known: Known): Promise<void> {
    const at = new Date(this.deps.now())
    const { facts, look } = await this.read(who, async (tx) => ({
      facts: (await factsOf(tx, who.userId, some === null ? null : some.map((f) => f.id), this.since(), this.gitHubUrl())).filter((f) => f.baseUrl === server.baseUrl && f.isAsked),
      look: (await looksOf(tx, who.userId)).get(server.baseUrl),
    }))
    if (facts.length === 0) return
    // somebody else has asked since the caller looked, perhaps at the other copy of this service
    if (look?.problem ? look.triedAt.getTime() > known.triedAt : (some === null ? (look?.askedAt?.getTime() ?? 0) : saidOf(facts)) > known.saidAt) return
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

  /** The account that was asked with is still the one that they have linked. The lock lets whoever unlinks it wait, and then forget what is written here. */
  private async isTheirs(tx: OrgTx, who: Who, baseUrl: string, account: string): Promise<boolean> {
    if (account.startsWith(BY_LOGIN)) {
      const rows = await tx.named('repository_rights.login')`select 1 from user_git_identities where user_id = ${who.userId} and provider = 'github' and host_user_id = ${account.slice(BY_LOGIN.length)}::bigint for share`
      return rows.length > 0
    }
    const rows = await tx.named('repository_rights.account')`
      select 1 from person_git_accounts where org_id = ${tx.orgId} and user_id = ${who.userId} and base_url = ${baseUrl} and host_user_id = ${account} and state = 'valid' for share`
    return rows.length > 0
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
      if (token === null) continue
      await inTurns(some, BY_LOGIN_AT_ONCE, async (f) => {
        signal.throwIfAborted()
        if (['read', 'write'].includes(await this.permissionOf(token, f.fullName, linked.login))) said.add(f.id)
      })
    }
    return { said, account: `${BY_LOGIN}${linked.hostUserId}` }
  }

  /** The person linked a GitHub account for what agents read, in each of their organisations. `isAnother`: what was known is of the one before. */
  async loginLinked(userId: string, isAnother: boolean): Promise<void> {
    const orgs = await this.deps.db.withUser(userId, (tx) => tx.named('repository_rights.login_orgs')<{ id: string }>`select org_id as id from memberships where user_id = ${userId}`, { name: 'repository_rights.login_orgs' })
    const baseUrl = this.gitHubUrl()
    for (const { id: orgId } of orgs) {
      if (!repositoryRightsOn(orgId)) continue
      const isAsked = await this.deps.db.withOrg(
        orgId,
        async (tx) => {
          // an access of their own at GitHub counts more, and says for itself what it may read
          if ((await this.deps.people.accountsOf(tx, userId)).some((a) => a.baseUrl === baseUrl && a.state === 'valid')) return false
          if (isAnother) await forgetRights(tx, userId, baseUrl)
          if (!(await isByPerson(tx))) return false
          if (isAnother) await this.settleIn(tx, { userId })
          return true
        },
        { userId, name: 'repository_rights.login_linked' },
      )
      if (isAsked) this.after(this.ask({ orgId, userId }, { provider: 'github', baseUrl }, null, ANYWAY))
    }
  }

  /** An account was linked: what it may read is there, and closed workspaces are open, before somebody asks. */
  private async linked(who: Who, server: Server): Promise<void> {
    if (await this.byPerson(who.orgId)) await this.ask(who, server, null, ANYWAY)
  }

  /** Null: our App has no access there any more (suspended or taken away at GitHub, or with fewer rights than the question needs). What is there stays closed, and what the person may read of the other accounts counts all the same. */
  private async loginToken(orgId: string, installationId: string, repositoryIds: string[]): Promise<string | null> {
    const { git, logger } = this.deps
    if (!git.tokens) throw new HostAway('GitHub is not set up here.')
    try {
      return (await git.tokens.installationToken({ orgId, installationId, repositoryIds, permissionSet: 'person_access', purpose: 'platform' })).token
    } catch (err) {
      if (err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError || err instanceof GitHubNotFoundError) return null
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

  /** Places that are closed or open again, by what is known now. */
  async settleIn(tx: OrgTx, which: { userId?: string; workspaceId?: string; after?: PlacesAfter }): Promise<Settled> {
    return settlePlaces(tx, this.deps.auditSink, which, (await isByPerson(tx)) ? this.since() : null, new Date(this.deps.now()), this.gitHubUrl())
  }

  /** The closed places of a workspace, and what owners allowed its people there. A repository that `readerId` may not read has no name (null: a service token, which sees all). */
  async placesOf(tx: OrgTx, workspaceId: string, readerId: string | null, userId: string | null): Promise<{ closed: Array<Omit<ClosedRow, 'repositories'> & { closed: ClosedPlace; repositories: RepositoryInTheWay[] }>; allowed: Map<string, RepositoryInTheWay[]> }> {
    if (!(await isByPerson(tx))) return { closed: [], allowed: new Map() }
    return showRepositoriesOf(tx, null, async () => {
      const closed = (await closedPlaces(tx, { workspaceId, limit: PLACES_MAX }, this.since(), this.gitHubUrl())).filter((c) => userId === null || c.userId === userId)
      const allowed = await allowancesOf(tx, workspaceId, userId)
      const ids = [...closed.flatMap((c) => c.repositories), ...[...allowed.values()].flat()].map((r) => r.id)
      const names = new Set(
        readerId === null || ids.length === 0 ? ids
          : (await tx.named('repository_rights.names_for')<{ id: string }>`select r.id from repositories r where r.org_id = ${tx.orgId} and r.id = any(${uuidList(ids)}::uuid[]) and ${mayReadRow(tx, readerId, this.since())}`).map((r) => r.id),
      )
      const seen = (list: readonly HeldRepository[]): RepositoryInTheWay[] => list.map(({ id, fullName }) => ({ id, fullName: names.has(id) ? fullName : null }))
      return { closed: closed.map((c) => ({ ...c, closed: closedJson(c), repositories: seen(c.repositories) })), allowed: new Map([...allowed].map(([id, list]) => [id, seen(list)])) }
    })
  }

  /** Everybody's places in as many transactions as they need, so that nobody waits long for the lock of a workspace. */
  async settle(orgId: string, which: { userId?: string; workspaceId?: string } = {}): Promise<{ held: number; back: number }> {
    const all = { held: 0, back: 0 }
    for (let after: PlacesAfter | undefined, more = true; more; ) {
      const done = await withEveryRepository(() => this.deps.db.withOrg(orgId, (tx) => this.settleIn(tx, { ...which, ...(after && { after }) }), { name: 'repository_rights.settle' }))
      all.held += done.held
      all.back += done.back
      after = done.next ?? undefined
      more = done.next !== null
    }
    return all
  }

  private read<T>(who: Who, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
    return withEveryRepository(() => this.deps.db.withOrg(who.orgId, fn, { userId: who.userId, name: 'repository_rights.read' }))
  }

  private readonly behind = new Set<Promise<unknown>>()
  /** Goes on behind an answer that nobody waits for. */
  after(work: Promise<unknown>): void {
    const done = work
      .catch((err: unknown) => this.deps.logger.error('The rights of people at a Git host were not looked at', { event: 'repository_rights.behind_failed', detail: err instanceof Error ? err.name : 'error' }))
      .finally(() => this.behind.delete(done))
    this.behind.add(done)
  }

  /** Until what was under way is there (tests, and the end of the process). */
  async settled(): Promise<void> {
    while (this.asking.size + this.behind.size > 0) await Promise.all([...this.asking.values(), ...this.behind])
  }
}
