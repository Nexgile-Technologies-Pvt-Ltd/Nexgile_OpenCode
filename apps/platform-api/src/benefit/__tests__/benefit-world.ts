/**
 * Two organisations with agents, people and pull requests, for the tests of the numbers that show whether it helps (CTL-11). The Git hosts are in memory and count
 * their questions; `hosts.integration.ts` has the same over the made-up servers of the four hosts. Days are in Europe/Berlin, and the clock is moved by hand.
 */
import { BenefitLines, BenefitReport, type BenefitBy } from '@nexgile/platform-client'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import { addMember, orgsWorld, twoOrgs, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { DbObserver } from '@nexgile/db'
import { MemoryRequests, person as hostPerson } from '../../pull-requests/__tests__/pull-requests-world.ts'
import type { RequestsOfHost } from '../../pull-requests/hosts/index.ts'
import type { CommitToRead, RequestToRead } from '../../specs/repo-sync/request-to-read.ts'
import { BENEFIT_FLAG, benefitEnv, type BenefitEnv } from '../env.ts'
import { benefitHandlers } from '../handlers.ts'
import { orderDue, runCount } from '../jobs.ts'

/** Wednesday, the 30th of December 2026, 10:00 in Berlin. The last day that is over is Tuesday, the 29th. */
export const NOW = Date.parse('2026-12-30T09:00:00Z')
export const DAY = 86_400_000
export const BOT = 'nexgile[bot]'

export class MemoryHost extends MemoryRequests implements RequestsOfHost {
  async endedRequests(state: 'merged' | 'closed', since: Date, max: number) {
    this.asked.push(`${state} since ${since.toISOString()}`)
    await this.before?.(state)
    if (this.trouble) throw this.trouble()
    const all = [...this.requests.values()].filter((r) => r.state === state && Date.parse((state === 'merged' ? r.mergedAt : r.closedAt)!) >= since.getTime()).map((r) => r.number)
    return { numbers: all.slice(0, max), isMore: all.length > max }
  }
}

export interface Made {
  number?: number
  /** The eight letters of its thread: an agent made it. */
  thread?: string
  /** The login at the host of whoever opened it. */
  by?: string
  isByProgram?: boolean
  opened: string
  merged?: string
  closed?: string
  /** A person added a commit at this time. */
  changed?: string
  /** More of its commits. */
  commits?: Array<Partial<CommitToRead>>
  title?: string
  body?: string
  headRef?: string
  mergeCommit?: string
}
const utc = (text: string): string => new Date(text.length === 10 ? `${text}T12:00:00Z` : text).toISOString()

export interface Member {
  userId: string
  name: string
}

export async function benefitWorld(tag: string, options: { observer?: DbObserver } = {}) {
  const w = await orgsWorld({ config: { rateLimitFactor: 1_000 }, ...options })
  w.clock.now = NOW
  const c = await twoOrgs(w, tag)
  const [A, B] = [c.orgA.id, c.orgB.id]
  const P = c.members.A
  const hosts = new Map<string, MemoryHost>()
  await w.t.admin`update organizations set settings = coalesce(settings, '{}'::jsonb) || '{"timeZone":"Europe/Berlin"}'::jsonb, created_at = '2025-12-01T08:00:00Z' where id in (${A}, ${B})`
  await w.t.admin`update memberships set created_at = '2025-12-01T08:00:00Z' where org_id in (${A}, ${B})`

  async function flag(isOn: boolean, rule: object = {}, key: string = BENEFIT_FLAG): Promise<void> {
    await w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: isOn, percent: 100, ...rule }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    for (let i = 0; i < 2; i++) await w.deps.flags.refresh()
  }
  await flag(true)

  /** One copy of the service. */
  const makeApp = (over: Partial<BenefitEnv> = {}): { app: WorldApp; env: BenefitEnv } => {
    const base = w.app({ deps: { flags: w.deps.flags }, handlers: {} })
    const env: BenefitEnv = { ...benefitEnv(base.deps), botLogin: BOT, providersOf: () => ['github', 'gitlab', 'azure_devops', 'bitbucket'], requests: (_, { id }) => hosts.get(id)!, ...over }
    return { env, app: w.app({ deps: { ...base.deps, flags: w.deps.flags }, handlers: benefitHandlers({ ...base.deps, flags: w.deps.flags }, env) }) }
  }
  const { app, env } = makeApp()

  let count = 0
  const installations = new Map<string, string>()
  async function repository(o: { name?: string; orgId?: string; provider?: string; worksThere?: boolean } = {}): Promise<{ id: string; name: string; host: MemoryHost; installationId: string }> {
    const [orgId, provider, name] = [o.orgId ?? A, o.provider ?? 'github', o.name ?? `northwind/shop-${++count}`]
    const place = `${orgId}:${provider}`
    if (!installations.has(place)) {
      const id = Bun.randomUUIDv7()
      installations.set(place, id)
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${id}, ${orgId}, ${provider}, ${id}, 'northwind', 'organization', 'all', '{}'::jsonb, null, now(), now())`
      if (provider !== 'github') await w.t.admin`
        insert into git_token_credentials (installation_id, org_id, host, base_url, username, label, token_encrypted, validated_at) values (${id}, ${orgId}, ${`${provider}.test`}, ${`https://${provider}.test`}, 'x', 'Test', '\\x00'::bytea, now())`
    }
    const id = Bun.randomUUIDv7()
    const host = new MemoryHost(name, provider === 'github')
    hosts.set(id, host)
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${orgId}, ${installations.get(place)!}, ${provider}, ${id}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, now(), now())`
    // agents work there: a workspace has it
    if (o.worksThere !== false) await w.t.admin`insert into workspace_repositories (org_id, workspace_id, repository_id, position) values (${orgId}, ${await workspace(orgId === A ? P.owner : c.members.B.owner, orgId)}, ${id}, 0)`
    return { id, name, host, installationId: installations.get(place)! }
  }

  async function workspace(owner: { userId: string }, orgId = A): Promise<string> {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${id}, ${orgId}, ${`ws-${id.slice(-8)}`}, ${owner.userId}, 'interactive', 'running', 'running', 'fake')`
    await w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role) values (${orgId}, ${id}, ${owner.userId}, 'owner')`
    return id
  }

  /** Many people at once, without a sign-in. */
  async function members(names: readonly string[], o: { orgId?: string; since?: string; role?: string } = {}): Promise<Member[]> {
    const rows = names.map((name) => ({ id: Bun.randomUUIDv7(), name, email: `${tag}-${++count}@a.test` }))
    const list = JSON.stringify(rows)
    await w.t.admin`insert into users (id, primary_email, email_verified, display_name) select r.id, r.email, true, r.name from jsonb_to_recordset(${list}::text::jsonb) as r(id uuid, email text, name text)`
    await w.t.admin`insert into memberships (org_id, user_id, role, created_at) select ${o.orgId ?? A}, r.id, ${o.role ?? 'editor'}, ${o.since ?? '2025-12-01T08:00:00Z'}::timestamptz from jsonb_to_recordset(${list}::text::jsonb) as r(id uuid)`
    return rows.map(({ id, name }) => ({ userId: id, name }))
  }
  async function group(name: string, people: readonly { userId: string }[], orgId = A): Promise<string> {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into org_groups (id, org_id, name, created_at) values (${id}, ${orgId}, ${name}, ${`2026-01-01T00:00:${String(count++ % 60).padStart(2, '0')}Z`}::timestamptz)`
    await w.t.admin`insert into org_group_members (org_id, group_id, user_id) select ${orgId}, ${id}, x::uuid from jsonb_array_elements_text(${JSON.stringify(people.map((p) => p.userId))}::text::jsonb) x`
    return id
  }

  /** What a runner tells of a model that was used. */
  async function use(who: { userId: string } | null, at: string, usd: number, o: { thread?: string; work?: string; orgId?: string } = {}): Promise<void> {
    await w.t.db.withOrg(o.orgId ?? A, (tx) => w.deps.usage.aiUse.record(tx, {
      key: `t:${crypto.randomUUID()}`, source: 'test', at: new Date(utc(at)), model: 'claude-sonnet-5-6', connectionKind: 'byok', tokens: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 }, costUsd: usd,
      userId: who?.userId ?? null, workspaceId: null, ...(o.thread ? { threadId: `thr_${o.thread}0000` } : {}), ...(o.work ? { work: o.work as never } : {}),
    }), { name: 'test.use' })
  }

  /** A pull request at a host. An agent's has the branch of its thread and its trailer in each commit. */
  function pull({ host }: { host: MemoryHost }, m: Made): number {
    const number = m.number ?? Math.max(0, ...host.requests.keys()) + 1
    const own: Partial<RequestToRead> = {
      number, state: m.merged ? 'merged' : m.closed ? 'closed' : 'open', openedAt: utc(m.opened), mergedAt: m.merged ? utc(m.merged) : null, closedAt: m.closed ? utc(m.closed) : null, changedAt: utc(m.merged ?? m.closed ?? m.opened),
      author: m.by ? hostPerson(m.by) : m.thread ? hostPerson(BOT) : hostPerson('ada'), isByProgram: m.isByProgram ?? false, headRef: m.headRef ?? (m.thread ? `nexgile/thread-0a1b2c3d/${m.thread}` : `feature-${number}`),
      ...(m.title ? { title: m.title } : {}), ...(m.body ? { body: m.body } : {}), ...(m.merged ? { mergeCommit: m.mergeCommit ?? Bun.hash(`${host.name}${number}`).toString(16).padStart(40, 'a').slice(-40) } : {}),
    }
    host.open(own)
    host.commits.set(number, [
      { sha: 'f'.repeat(40), title: 'The change', author: m.thread ? BOT : 'Ada', at: new Date(Date.parse(utc(m.opened)) - 60_000).toISOString(), ...(m.thread ? { isAgents: true, thread: m.thread } : {}) },
      ...(m.changed ? [{ sha: 'e'.repeat(40), title: 'Name it better', author: 'Ada', at: utc(m.changed) }] : []),
      ...(m.commits ?? []).map((x): CommitToRead => ({ sha: 'd'.repeat(40), title: 'One more', author: 'Ada', at: utc(m.opened), ...x })),
    ])
    return number
  }

  const path = (rest = '', orgId = A) => `/api/v1/orgs/${orgId}/benefit${rest}`
  const good = async (who: Person, at: string) => {
    const res = await app.call(who, 'GET', at)
    if (res.status !== 200) throw new Error(`${at} answered ${res.status} ${res.text}`)
    return res.body
  }
  return {
    w, c, A, B, P, app, env, hosts, flag, makeApp, repository, workspace, members, group, use, pull, path,
    outsider: c.members.B.owner,
    addMember: (who: Person, role: 'owner' | 'admin' | 'editor' | 'viewer') => addMember(w, A, who, role),
    count: (orgId = A) => runCount(env, orgId),
    due: () => orderDue(env),
    report: async (query = '', who: Person = P.admin, orgId = A) => BenefitReport.parse(await good(who, path(query && `?${query}`, orgId))),
    lines: async (by: BenefitBy, query = '', who: Person = P.admin, orgId = A) => BenefitLines.parse(await good(who, path(`/lines?by=${by}${query && `&${query}`}`, orgId))),
    async file(by: BenefitBy, query = '', who: Person = P.admin): Promise<string[][]> {
      const res = await app.call(who, 'GET', path(`/lines.csv?by=${by}${query && `&${query}`}`))
      if (res.status !== 200) throw new Error(`the file answered ${res.status} ${res.text}`)
      return res.text.replace(/^\uFEFF/, '').trimEnd().split('\r\n').map((line) => line.split(','))
    },
    rows: async (table: string, orgId = A): Promise<any[]> => [...(await w.t.admin.unsafe(`select * from ${table} where org_id = '${orgId}'`))].map((r) => ({ ...r })),
    jobs: async (): Promise<Array<{ orgId: string; dedupeKey: string }>> => [...(await w.t.admin`select org_id::text as "orgId", dedupe_key as "dedupeKey" from jobs where kind = 'benefit.run' order by run_at, id`)].map((r) => ({ ...r })),
    trailer: (thread: string) => threadTrailer('proj_0a1b2c3d', `thr_${thread}0000`),
    async close() {
      await w.close()
    },
  }
}
export type BenefitWorld = Awaited<ReturnType<typeof benefitWorld>>
