/**
 * The service with pull requests in it: people of two organisations, repositories on hosts in memory that count their questions, and the job, which runs when a
 * test says so. `hosts.integration.ts` has the same routes over the made-up servers of the four Git hosts.
 */
import type { OrgRole, PullRequestFilesAnswer, PullRequestListAnswer, PullRequestPageAnswer } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { addMember, orgsWorld, twoOrgs, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { InMemoryGitEventBus, type GitEvent } from '../../modules/git/event-bus.ts'
import type { CommitToRead, FileToRead, HostPerson, HostReviewer, OpenRequest, RequestsToRead, RequestToRead } from '../../specs/repo-sync/request-to-read.ts'
import { pullRequestsEnv, PULL_REQUESTS_FLAG, type PullRequestsEnv } from '../env.ts'
import { registerPullRequestEvents } from '../events.ts'
import { explain } from '../explain/run.ts'
import { pullRequestHandlers } from '../handlers.ts'
import { look } from '../jobs.ts'
import { PullRequestReader } from '../read.ts'

let made = 0
export const shaOf = (n: number): string => n.toString(16).padStart(40, '0')
export const person = (login: string, id: string | null = `id-${login}`): HostPerson => ({ id, login, name: `${login[0]!.toUpperCase()}${login.slice(1)}` })
export const asked = (who: HostPerson, state: HostReviewer['state'] = 'asked'): HostReviewer => ({ ...who, state, isTeam: false })
/** `lines` came to a file that is new. */
export const added = (path: string, ...lines: string[]): FileToRead => ({
  path, previousPath: null, status: 'added', additions: lines.length, deletions: 0, without: null, patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`,
})

/** A Git host with one repository: what a test puts there, and which questions were asked. */
export class MemoryRequests implements RequestsToRead {
  readonly requests = new Map<number, RequestToRead>()
  readonly files = new Map<number, FileToRead[]>()
  readonly commits = new Map<number, CommitToRead[]>()
  readonly asked: string[] = []
  readonly pictures = new Map<string, Uint8Array>()
  /** Thrown at each question. */
  trouble: (() => unknown) | null = null
  /** Runs before an answer. */
  before: ((question: string) => Promise<void> | void) | null = null

  /** `isWhole`: the list says everything, as GitHub's does. */
  constructor(readonly name: string, readonly isWhole: boolean) {}

  private async question(what: string): Promise<void> {
    this.asked.push(what)
    await this.before?.(what)
    if (this.trouble) throw this.trouble()
  }

  open(over: Partial<RequestToRead> = {}, files: FileToRead[] = [added(`src/file-${made}.ts`, 'one')]): RequestToRead {
    made += 1
    const number = over.number ?? this.requests.size + 1
    const request: RequestToRead = {
      number, title: `Change ${made}`, state: 'open', url: `https://github.com/${this.name}/pull/${number}`, headRef: `branch-${made}`, baseRef: 'main', headSha: shaOf(1_000 + made), baseSha: shaOf(1), author: person('ada'), isByProgram: false,
      openedAt: '2026-12-01T08:00:00.000Z', changedAt: '2026-12-02T08:00:00.000Z', body: 'Why.', checks: [], summary: { checks: 'none', review: 'none' }, reviewers: [], approvalsMissing: null,
      additions: files.reduce((n, f) => n + (f.additions ?? 0), 0), deletions: 0, files: files.length, commits: 1, mergedAt: null, ...over,
    }
    this.requests.set(number, request)
    this.files.set(number, files)
    this.commits.set(number, [{ sha: request.headSha!, title: 'The change', author: 'Ada', at: '2026-12-01T07:00:00.000Z' }])
    return request
  }

  change(number: number, over: Partial<RequestToRead>): RequestToRead {
    const next = { ...this.requests.get(number)!, ...over }
    this.requests.set(number, next)
    return next
  }

  /** A new commit. */
  push(number: number, files: FileToRead[]): string {
    made += 1
    const headSha = shaOf(500_000 + made)
    this.change(number, { headSha, files: files.length, changedAt: new Date(Date.parse('2026-12-03T08:00:00Z') + made * 1_000).toISOString() })
    this.files.set(number, files)
    this.commits.get(number)!.push({ sha: headSha, title: 'One more', author: null, at: null })
    return headSha
  }

  async openRequests(max: number) {
    await this.question('list')
    const open = [...this.requests.values()].filter((r) => r.state === 'open' || r.state === 'draft')
    const items = open.map(({ number, title, state, url, headRef, baseRef, headSha, author, isByProgram, openedAt, changedAt, ...rest }): OpenRequest => {
      const line = { number, title, state: state as OpenRequest['state'], url, headRef, baseRef, headSha, author, isByProgram, openedAt, changedAt }
      return this.isWhole ? { ...line, whole: { ...line, ...rest } } as OpenRequest : line
    })
    return { items: items.slice(0, max), isMore: items.length > max }
  }
  async requestToRead(number: number) {
    await this.question(`one ${number}`)
    return this.requests.get(number) ?? null
  }
  async commitsToRead(number: number, max: number) {
    await this.question(`commits ${number}`)
    const all = this.commits.get(number)!
    return { commits: all.slice(0, max), isMore: all.length > max }
  }
  async filesToRead(number: number, max: number) {
    await this.question(`files ${number}`)
    const all = this.files.get(number)!
    return { files: all.slice(0, max), isMore: all.length > max }
  }
  async getBranchHead() {
    return { commitSha: shaOf(1), treeSha: shaOf(2) }
  }
  async readFileAt(_: unknown, commit: string, path: string, maxBytes: number) {
    await this.question(`picture ${path}`)
    const bytes = this.pictures.get(`${commit}:${path}`)
    return bytes ? { sha: shaOf(3), bytes: bytes.length > maxBytes ? null : bytes } : null
  }
}

export async function pullRequestsWorld() {
  // the clock stands still: limits of a minute would count the whole file
  const w = await orgsWorld({ config: { rateLimitFactor: 1_000 } })
  const c = await twoOrgs(w, 'pulls')
  const A = c.orgA.id
  const P: Record<OrgRole, Person> = c.members.A
  const hosts = new Map<string, RequestsToRead & Partial<Pick<MemoryRequests, 'readFileAt' | 'getBranchHead'>>>()
  let env!: PullRequestsEnv
  const apps: WorldApp[] = []
  const flag = async (isOn: boolean, rule: object = {}) => {
    await w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${PULL_REQUESTS_FLAG}, ${{ enabled: isOn, percent: 100, ...rule }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await w.deps.flags.refresh()
  }
  await flag(true)
  /** One copy of the service: what it keeps in its memory is its own. */
  const makeApp = (over: Partial<PullRequestsEnv> = {}, more: (deps: AppDeps, env: PullRequestsEnv) => Record<string, unknown> = () => ({})): WorldApp => {
    const app = w.app({ deps: { flags: w.deps.flags }, handlers: {} })
    apps.push(app)
    env = { ...pullRequestsEnv(app.deps), botLogin: 'nexgile[bot]', requests: (_, { id }) => hosts.get(id)!, files: (_, { id }) => hosts.get(id)! as never, ...over }
    const own = env
    const deps = { ...app.deps, flags: w.deps.flags }
    return w.app({ deps, handlers: { ...pullRequestHandlers(deps, own), ...more(deps, own) } })
  }
  const api = makeApp()

  const jobs = async (orgId = A): Promise<number> => ((await w.t.admin`with gone as (delete from jobs where kind = 'pull_requests.look' and org_id = ${orgId} returning 1) select count(*)::int as n from gone`)[0] as { n: number }).n
  /** The jobs that were ordered. Answers how many. */
  const work = async (orgId = A): Promise<number> => {
    const n = await jobs(orgId)
    if (n > 0) await look(env, orgId)
    return n
  }

  /** The explanations that were ordered, also those for later: the clock goes to their time. Answers how many. */
  const explains = async (orgId = A, over: Partial<PullRequestsEnv> = {}): Promise<number> => {
    const rows = await w.t.admin<Array<{ id: string; at: Date }>>`
      with gone as (delete from jobs where kind = 'pull_requests.explain' and org_id = ${orgId} returning payload->>'explanationId' as id, run_at as at) select id, at from gone order by at`
    for (const row of rows) {
      // the database's own clock says when a job for now runs
      if (row.at.getTime() > Date.now() + 5_000 || row.at.getTime() > w.clock.now) w.clock.now = Math.max(w.clock.now, Math.min(row.at.getTime(), w.clock.now + 60_000))
      await explain({ ...env, ...over }, new PullRequestReader({ ...env, ...over }), orgId, row.id, new AbortController().signal)
    }
    return rows.length
  }

  const bus = new InMemoryGitEventBus()
  const stopFollowing = registerPullRequestEvents({ bus, db: w.t.db, now: () => w.clock.now, isOn: (orgId) => env.isOn(orgId) })
  const tell = (event: Partial<GitEvent> & Pick<GitEvent, 'event' | 'repositoryId' | 'payload'>) => bus.publish({ provider: 'github', orgId: A, action: null, deliveryId: Bun.randomUUIDv7(), ...event })

  const connections = new Map<string, string>()
  let count = 0
  async function repository(opts: { orgId?: string; provider?: string; name?: string; isPrivate?: boolean; baseUrl?: string; htmlUrl?: string } = {}): Promise<{ id: string; host: MemoryRequests; name: string }> {
    const orgId = opts.orgId ?? A
    const provider = opts.provider ?? 'github'
    const baseUrl = opts.baseUrl ?? `https://${provider}.test`
    const place = `${orgId}:${provider}:${baseUrl}`
    const name = opts.name ?? `northwind/shop-${++count}`
    if (!connections.has(place)) {
      const id = Bun.randomUUIDv7()
      connections.set(place, id)
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${id}, ${orgId}, ${provider}, ${id}, 'northwind', 'organization', 'all', '{}'::jsonb, null, now(), now())`
      if (provider !== 'github') {
        await w.t.admin`
          insert into git_token_credentials (installation_id, org_id, host, base_url, username, label, token_encrypted, validated_at)
          values (${id}, ${orgId}, ${new URL(baseUrl).host}, ${baseUrl}, 'x', 'Test', '\\x00'::bytea, now())`
      }
    }
    const id = Bun.randomUUIDv7()
    const host = new MemoryRequests(name, provider === 'github')
    hosts.set(id, host)
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${orgId}, ${connections.get(place)!}, ${provider}, ${id}, ${name}, 'main', ${opts.isPrivate ?? true}, ${opts.htmlUrl ?? `https://github.com/${name}`}, ${`https://github.com/${name}.git`}, now(), now())`
    return { id, host, name }
  }

  const listAt = (query = '', orgId = A) => `/api/v1/orgs/${orgId}/pull-requests${query ? `?${query}` : ''}`
  const at = (repositoryId: string, number: number, rest = '', orgId = A) => `/api/v1/orgs/${orgId}/repositories/${repositoryId}/pull-requests/${number}${rest}`
  const good = async <T>(who: Person, path: string): Promise<T> => {
    const res = await api.call(who, 'GET', path)
    if (res.status !== 200) throw new Error(`${path} answered ${res.status} ${res.text}`)
    return res.body as T
  }
  const list = (query = '', who: Person = P.viewer) => good<PullRequestListAnswer>(who, listAt(query))
  const page = (repositoryId: string, number: number, who: Person = P.viewer) => good<PullRequestPageAnswer>(who, at(repositoryId, number))
  const files = (repositoryId: string, number: number, head: string, who: Person = P.viewer) => good<PullRequestFilesAnswer>(who, at(repositoryId, number, `/files?head=${head}`))
  /** An account at a Git host that is this person's. */
  const account = (who: Person, provider: string, of: HostPerson, baseUrl = provider === 'github' ? 'https://github.com' : `https://${provider}.test`) =>
    w.t.admin`
      insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at)
      values (${A}, ${Bun.randomUUIDv7()}, ${who.userId}, ${provider}, ${baseUrl}, ${of.id}, ${of.login}, ${of.name}, 'someone@a.test', 'identity', now(), now())`

  return {
    w, c, A, P, api, makeApp, hosts, flag, work, jobs, explains, tell, repository, listAt, at, list, page, files, account, env: () => env, outsider: c.members.B.owner,
    logs: () => [w, ...apps].flatMap((app) => app.logs()).map((line) => JSON.stringify(line)),
    async member(role: OrgRole, name: string) {
      const who = await w.signIn(`pulls-${name}-${Date.now().toString(36)}@a.test`)
      await addMember(w, A, who, role)
      return who
    },
    async close() {
      stopFollowing()
      await w.close()
    },
  }
}
export type PullRequestsWorld = Awaited<ReturnType<typeof pullRequestsWorld>>
