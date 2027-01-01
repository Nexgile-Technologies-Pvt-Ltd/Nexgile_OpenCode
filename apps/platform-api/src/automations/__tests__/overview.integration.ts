/**
 * LRN-1 on PostgreSQL: the top of a project's Automations page through the API.
 *
 * - The numbers: three months of made-up runs in every state; each figure of this month and of the one before equals what is counted
 *   from the runs themselves, and the list it opens (read to its last page) holds exactly those runs and that cost. Each automation's
 *   own facts: its runs, what waits, its cost, its bars, why it fails, until when it waits, who switched it.
 * - 100,000 runs in the two months: the whole answer under 300 ms, with the plan of its slowest query.
 * - The six lines: what a new project misses, each of them switched on in a project with a repository, and each starts a run; an own
 *   automation that does the same is switched on instead of a second one; two people at once, the same key twice, off and on again.
 * - The limit of a month: runs are skipped `month_limit`, a run may cost no more than what is left, the next month goes on.
 * - Who may: every role, another organisation, signed out; wrong input stores nothing.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AutomationFacts, AutomationLine, AutomationOverview, AutomationRunsOf, AutomationRunStatus } from '@nexgile/platform-client'
import { IDEA_TO_CODE_LINES, LINES, type IdeaToCodeLine } from '@nexgile/spec-model/automations/lines'
import { setDefaultAiConnection, shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { automationsEnvOf } from '../routes.ts'
import { startRun } from '../service.ts'
import { readAutomation } from '../store.ts'

setDefaultTimeout(90_000)

const DAY = 86_400_000
let w: OrgsWorld
let A = ''
let sctx: SpecsContext
let connection = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'member' | 'outsider', Person>
let keys = 0

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const errorOf = (a: Answer) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.[0]?.path ?? a.body?.error?.details?.flag ?? null]
async function overview(projectId: string, who: Person = P.editor): Promise<AutomationOverview> {
  const a = await w.call(who, 'GET', `${org()}/spec-projects/${projectId}/automations/overview`)
  if (a.status !== 200) throw new Error(`the overview answered ${a.status} ${a.text}`)
  return a.body
}
const line = async (projectId: string, id: IdeaToCodeLine, who?: Person): Promise<AutomationLine> => (await overview(projectId, who)).lines.find((l) => l.id === id)!
const facts = async (projectId: string, automationId: string): Promise<AutomationFacts> => (await overview(projectId)).facts.find((f) => f.automationId === automationId)!
const turn = (who: Person | null, projectId: string, id: string, body: unknown, headers?: Record<string, string>) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/automation-lines/${id}`, body, headers)
const runsOf = (who: Person | null, projectId: string, query: string) => w.call(who, 'GET', `${org()}/spec-projects/${projectId}/automation-runs${query}`)
const list = async (projectId: string) => (await w.call(P.editor, 'GET', `${org()}/spec-projects/${projectId}/automations`)).body.items as Array<Record<string, any>>

/** A private project of A with a person of each role; `outside` is a member of the organisation without a role on it. */
async function project(): Promise<string> {
  const key = `OV${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Overview ${key}`, key, description: 'LRN-1', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}

/** A repository of A connected to the project (`provider` `import`: one whose pushes nobody tells us of). */
async function repository(projectId: string, provider: 'github' | 'import' = 'github'): Promise<string> {
  const k = (Date.now() % 1_000_000) * 100 + ++keys
  const id = Bun.randomUUIDv7()
  const inst = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${String(71_000_000 + k)}, ${`ov-${k}`}, 'organization', 'selected', now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${inst}, ${provider}, ${String(72_000_000 + k)}, ${`ov-${k}/repo`}, 'main', true, ${`http://127.0.0.1:4110/ov-${k}/repo`}, ${`http://127.0.0.1:4110/ov-${k}/repo.git`}, now())`
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${id}, now())`
  return id
}

/** A cloud workspace of the person that holds the repository. */
async function workspace(who: Person, repositoryId: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`ov-${id.slice(-8)}`}, ${who.userId}, 'interactive', 'running', 'running', now(), 'fake', now())`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${who.userId}, 'owner', ${who.userId}, now())`
  await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${repositoryId}, 0)`
  return id
}

const ASKS = { type: 'agent_prompt', instructions: 'Look at what changed.', tools: {} }
const WEEKLY = { type: 'schedule', cron: '0 6 * * 1', timezone: 'UTC' }
async function automation(projectId: string, body: Record<string, unknown> = {}, who: Person = P.admin): Promise<string> {
  const a = await w.call(who, 'POST', `${org()}/spec-projects/${projectId}/automations`, { name: `Own ${++keys}`, trigger: WEEKLY, action: ASKS, ...body })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return a.body.automation.id
}

interface Seeded {
  id: string
  automationId: string
  status: AutomationRunStatus
  cost: number | null
  at: number
  waited: boolean
  test: boolean
}
/** Runs written straight into the database. */
async function seed(runs: Array<Partial<Seeded> & { automationId: string }>): Promise<Seeded[]> {
  const rows = runs.map((r) => ({ id: Bun.randomUUIDv7(), status: 'succeeded' as AutomationRunStatus, cost: 0.01, at: w.clock.now - 60_000, waited: false, test: false, ...r }))
  for (const r of rows) {
    const at = new Date(r.at)
    const ended = ['queued', 'running', 'waiting'].includes(r.status) ? null : at
    await w.t.admin`
      insert into automation_runs (id, org_id, automation_id, trigger_summary, chain_depth, effective_permissions, status, skipped_reason, error_code, cost_usd, test, created_at, started_at, finished_at)
      values (${r.id}, ${A}, ${r.automationId}, '{"type":"manual"}'::jsonb, 0, '{}'::jsonb, ${r.status}, ${r.status === 'skipped' ? 'daily_limit' : null}, ${r.status === 'failed' ? 'turn_failed' : null},
        ${r.cost}, ${r.test}, ${at}, ${r.status === 'queued' || r.status === 'skipped' ? null : at}, ${ended})`
    if (r.waited) {
      await w.t.admin`
        insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, status, created_at, expires_at, decided_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${r.id}, ${Bun.randomUUIDv7()}, ${Bun.randomUUIDv7()}, 'add_comment', '{}'::jsonb, ${r.status === 'waiting' ? 'pending' : 'rejected'}, ${at}, ${new Date(r.at + 7 * DAY)}, ${r.status === 'waiting' ? null : at})`
    }
  }
  return rows
}

/** Every run of a list, page by page. */
async function whole(projectId: string, of: AutomationRunsOf, month: string, more = ''): Promise<{ ids: string[]; total: number; costUsd: number; sum: number }> {
  const ids: string[] = []
  let cursor: string | null = null
  let sum = 0
  for (;;) {
    const a: Answer = await runsOf(P.viewer, projectId, `?of=${of}&month=${month}&limit=100${more}${cursor ? `&cursor=${cursor}` : ''}`)
    if (a.status !== 200) throw new Error(`the list answered ${a.status} ${a.text}`)
    for (const i of a.body.items) {
      ids.push(i.run.id)
      sum += i.run.costUsd ?? 0
      expect(i.automation.id).toBe(i.run.automationId)
    }
    cursor = a.body.nextCursor
    if (!cursor) return { ids, total: a.body.total, costUsd: a.body.costUsd, sum: Math.round(sum * 10_000) / 10_000 }
  }
}

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `LRN-1 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

/** What fires an automation, as its trigger's job does. */
const fire = (automationId: string, summary: Record<string, string> = { type: 'schedule' }) =>
  w.t.db.withOrg(A, async (tx) => {
    const row = (await readAutomation(tx, automationId, { forUpdate: true }))!
    return (await startRun(tx, { ...automationsEnvOf(w.deps), log: w.deps.logger }, row, { summary, chainDepth: 0 })).run
  })
const endAs = (runId: string, status: 'succeeded' | 'failed', cost: number) => w.t.admin`update automation_runs set status = ${status}, cost_usd = ${cost}, started_at = created_at, finished_at = created_at where id = ${runId}`

beforeAll(async () => {
  w = await orgsWorld()
  // the 20th of the next month, 10:00: the month, the one before and the fourteen days all lie where the tests expect them
  const today = new Date()
  w.clock.now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 20, 10)
  const c = await twoOrgs(w, 'ov')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await joined('commenter')
  P.member = await joined('member')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  connection = (await shareAiConnection(w, P.owner, A)).slug
})

/** One more member of A, an editor of the organisation. */
async function joined(name: string): Promise<Person> {
  const email = `${name}-ov-${Date.now().toString(36)}@acme.test`
  const person = await w.signIn(email)
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${person.userId}, 'editor') on conflict do nothing`
  return person
}

afterAll(async () => {
  await w?.close()
})

const monthsAgo = (n: number): string => {
  const now = new Date(w.clock.now)
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1)).toISOString().slice(0, 7)
}

describe('the numbers of the month', () => {
  test('three months of runs in every state: each figure equals the runs, and the list it opens', async () => {
    const p = await project()
    const other = await project()
    const ids = [await automation(p), await automation(p), await automation(p)]
    const elsewhere = await automation(other)
    const states: AutomationRunStatus[] = ['succeeded', 'succeeded', 'succeeded', 'failed', 'canceled', 'skipped', 'waiting', 'running', 'queued']
    const [start, next] = [Date.parse(`${monthsAgo(2)}-01T00:00:00Z`), Date.parse(`${monthsAgo(0)}-20T10:00:00Z`)]
    let n = 0
    const random = () => {
      // a fixed row of numbers, so a failure is the same again
      n = (n * 1103515245 + 12345) % 2147483648
      return n / 2147483648
    }
    const plan = Array.from({ length: 400 }, (_, i) => {
      const status = states[Math.floor(random() * states.length)]!
      const going = status === 'running' || status === 'queued' || status === 'skipped'
      return {
        automationId: i % 40 === 0 ? elsewhere : ids[Math.floor(random() * 3)]!,
        status,
        cost: going || random() < 0.1 ? null : Math.floor(random() * 5000) / 10_000,
        at: start + Math.floor(random() * (next - start)),
        waited: status === 'waiting' || (status === 'succeeded' && random() < 0.2),
        test: random() < 0.1,
      }
    })
    // the first and the last moment of a month belong to it
    const edge = Date.parse(`${monthsAgo(0)}-01T00:00:00Z`)
    const seeded = await seed([...plan, { automationId: ids[0]!, at: edge, cost: 0.5 }, { automationId: ids[0]!, at: edge - 1, cost: 0.25 }])

    const of = (figure: AutomationRunsOf, month: string) =>
      seeded.filter(
        (r) =>
          r.automationId !== elsewhere &&
          new Date(r.at).toISOString().startsWith(month) &&
          r.status !== 'skipped' &&
          (figure === 'runs' || (figure === 'ended_well' && r.status === 'succeeded') || (figure === 'waited' && r.waited) || (figure === 'cost' && (r.cost ?? 0) > 0)),
      )
    const cost = (runs: Seeded[]) => Math.round(runs.reduce((sum, r) => sum + (r.cost ?? 0), 0) * 10_000) / 10_000
    const o = await overview(p, P.viewer)
    expect([o.month, o.before]).toEqual([monthsAgo(0), monthsAgo(1)])
    const [now, before] = [monthsAgo(0), monthsAgo(1)]
    expect(o.figures.runs).toEqual({ now: of('runs', now).length, before: of('runs', before).length })
    expect(o.figures.endedWell).toEqual({ now: of('ended_well', now).length, before: of('ended_well', before).length })
    expect(o.figures.waited).toEqual({ now: of('waited', now).length, before: of('waited', before).length, open: seeded.filter((r) => r.automationId !== elsewhere && r.status === 'waiting').length })
    expect(o.figures.cost).toMatchObject({ now: cost(of('cost', now)), before: cost(of('cost', before)), limitUsd: null })
    expect(o.figures.cost.unknown).toBe(of('runs', now).filter((r) => (r.cost === null && ['succeeded', 'failed', 'canceled'].includes(r.status)) || (r.cost === 0 && r.status === 'succeeded')).length)
    // each of them is something, else the test says nothing
    for (const figure of ['runs', 'ended_well', 'waited', 'cost'] as const) {
      for (const month of [now, before, monthsAgo(2)]) {
        const want = of(figure, month)
        expect(want.length).toBeGreaterThan(5)
        const got = await whole(p, figure, month)
        expect(new Set(got.ids)).toEqual(new Set(want.map((r) => r.id)))
        expect([got.ids.length, got.total, got.costUsd, got.sum]).toEqual([want.length, want.length, cost(want), cost(want)])
      }
    }
    // one automation's runs alone, newest first
    const mine = await whole(p, 'runs', now, `&automationId=${ids[1]}`)
    expect(mine.ids).toEqual(of('runs', now).filter((r) => r.automationId === ids[1]).sort((a, b) => b.at - a.at || (b.id < a.id ? -1 : 1)).map((r) => r.id))
    expect((await whole(p, 'runs', now, `&automationId=${elsewhere}`)).total).toBe(0)

    // the facts of each automation
    const firstDay = Math.floor(w.clock.now / DAY) * DAY - 13 * DAY
    expect(o.firstDay).toBe(new Date(firstDay).toISOString().slice(0, 10))
    for (const id of ids) {
      const f = o.facts.find((x) => x.automationId === id)!
      const its = seeded.filter((r) => r.automationId === id && r.status !== 'skipped')
      expect(f.runs).toBe(of('runs', now).filter((r) => r.automationId === id).length)
      expect(f.waiting).toBe(its.filter((r) => r.status === 'waiting').length)
      expect(f.costUsd).toBe(cost(of('cost', now).filter((r) => r.automationId === id)))
      expect(f.days).toEqual(Array.from({ length: 14 }, (_, d) => its.filter((r) => r.at >= firstDay + d * DAY && r.at < firstDay + (d + 1) * DAY).length))
      expect(f.days.reduce((a, b) => a + b, 0)).toBeGreaterThan(3)
    }
    expect(o.facts.map((f) => f.automationId).sort()).toEqual([...ids].sort())
  })

  test('no automation, no run, one run, a run that goes on, a cost nobody knows', async () => {
    const p = await project()
    const none = await overview(p)
    expect(none.facts).toEqual([])
    expect(none.figures).toEqual({ runs: { now: 0, before: 0 }, endedWell: { now: 0, before: 0 }, waited: { now: 0, before: 0, open: 0 }, cost: { now: 0, before: 0, unknown: 0, limitUsd: null }, found: null })
    expect((await runsOf(P.viewer, p, '')).body).toEqual({ items: [], nextCursor: null, month: monthsAgo(0), total: 0, costUsd: 0, costUnknown: 0 })

    const id = await automation(p)
    expect(await facts(p, id)).toMatchObject({ runs: 0, waiting: 0, costUsd: 0, limitUsd: null, days: Array(14).fill(0), failing: null, waitsUntil: null })
    await seed([{ automationId: id, status: 'running', cost: null }])
    expect((await overview(p)).figures).toMatchObject({ runs: { now: 1 }, endedWell: { now: 0 }, cost: { now: 0, unknown: 0 } })
    await seed([{ automationId: id, status: 'failed', cost: null }])
    expect((await overview(p)).figures).toMatchObject({ runs: { now: 2 }, cost: { now: 0, unknown: 1 } })
    // a model that nobody entered a price for: the run ended well and counts as 0 dollars; one that failed before the model was asked cost nothing
    await seed([{ automationId: id, status: 'succeeded', cost: 0 }, { automationId: id, status: 'failed', cost: 0 }])
    expect((await overview(p)).figures).toMatchObject({ runs: { now: 4 }, cost: { now: 0, unknown: 2 } })
    // the list behind the figure says it too
    const said = async (query: string) => { const { total, costUsd, costUnknown } = (await runsOf(P.viewer, p, query)).body; return { total, costUsd, costUnknown } }
    expect(await said('?of=runs')).toEqual({ total: 4, costUsd: 0, costUnknown: 2 })
    expect(await said('?of=ended_well')).toEqual({ total: 1, costUsd: 0, costUnknown: 1 })
    expect(await said('?of=cost')).toEqual({ total: 0, costUsd: 0, costUnknown: 0 })
  })

  test('a webhook has no cost that could be unknown, and needs no limit', async () => {
    const p = await project()
    const hook = await automation(p, { action: { type: 'webhook', url: 'https://hooks.example.com/x' }, restrictions: { webhookAllowedHosts: ['hooks.example.com'] } })
    const asks = await automation(p, { restrictions: { maxCostUsdPerMonth: 15 } })
    await seed([{ automationId: hook, cost: null }, { automationId: asks, cost: 2 }])
    expect((await overview(p)).figures.cost).toEqual({ now: 2, before: 0, unknown: 0, limitUsd: 15 })
    expect(await facts(p, hook)).toMatchObject({ limitUsd: null, waitsUntil: null })
    // another one without a limit: nobody can say what the month may cost
    const open = await automation(p)
    expect((await overview(p)).figures.cost.limitUsd).toBeNull()
    await w.call(P.admin, 'POST', `${org()}/automations/${open}/disable`)
    expect((await overview(p)).figures.cost.limitUsd).toBe(15)
  })

  test('differences that a check found are counted once there are any', async () => {
    const p = await project()
    expect((await overview(p)).figures.found).toBeNull()
    const difference = async (at: number, by: string, extra: { same?: boolean } = {}) => {
      const id = Bun.randomUUIDv7()
      const when = new Date(at)
      await w.t.admin`
        insert into drift_differences (id, org_id, project_id, number, question, state, sides, since, ended_at, ended_why, created_at, updated_at)
        values (${id}, ${A}, ${p}, ${++keys}, 'How long is it kept?', ${extra.same ? 'gone' : 'open'}, '{requirement,code}', ${when}, ${extra.same ? when : null}, ${extra.same ? 'same' : null}, ${when}, ${when})`
      await w.t.admin`insert into drift_difference_findings (id, org_id, project_id, difference_id, found_by, source_key, found_at) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${id}, ${by}, 'x', ${when})`
    }
    const month = Date.parse(`${monthsAgo(0)}-03T00:00:00Z`)
    await difference(month, 'person')
    expect((await overview(p)).figures.found).toBeNull()
    await difference(month, 'automation')
    await difference(month, 'pull_request')
    await difference(month, 'pull_request', { same: true })
    // the last hour of the month before, which need not have 30 days
    await difference(Date.parse(`${monthsAgo(0)}-01T00:00:00Z`) - 3_600_000, 'automation')
    expect((await overview(p)).figures.found).toEqual({ now: 2, before: 1 })
    await setFlag('specs.drift_differences', false)
    expect((await overview(p)).figures.found).toBeNull()
    await setFlag('specs.drift_differences', true)
  })

  test('a cloud task whose agent asks something waits for a person: in the number, in its list and on its automation, until somebody answers it', async () => {
    const p = await project()
    const repositoryId = await repository(p)
    const workspaceId = await workspace(P.admin, repositoryId)
    const id = await automation(p, { action: { type: 'cloud_task', prompt: 'Build it.' } })
    const month = monthsAgo(0)
    const [asks, works, old] = await seed([
      { automationId: id, status: 'running', cost: null },
      { automationId: id, status: 'running', cost: null },
      // since two months: it still waits, although no number of this month counts it
      { automationId: id, status: 'running', cost: null, at: Date.parse(`${monthsAgo(2)}-10T10:00:00Z`) },
    ])
    const cloud = async (runId: string, status: 'running' | 'needs_you') => {
      const item = await w.call(P.admin, 'POST', `${org()}/spec-projects/${p}/work-items`, { title: `Item of ${status}` })
      expect(item.status).toBe(201)
      await w.t.admin`
        insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, source, automation_run_id, budget_usd, status)
        values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${item.body.id}, ${workspaceId}, ${repositoryId}, ${P.admin.userId}, 'automation', ${runId}, 1, ${status})`
    }
    await cloud(asks!.id, 'needs_you')
    await cloud(works!.id, 'running')
    await cloud(old!.id, 'needs_you')
    expect((await overview(p)).figures.waited).toEqual({ now: 1, before: 0, open: 2 })
    expect(await whole(p, 'waited', month)).toMatchObject({ ids: [asks!.id], total: 1 })
    expect(await facts(p, id)).toMatchObject({ runs: 2, waiting: 2 })
    // the list says at each run whether it waits, for its status is `running` either way
    const waits = async () => Object.fromEntries((await runsOf(P.viewer, p, `?month=${month}`)).body.items.map((i: { run: { id: string; status: string }; waits: boolean }) => [i.run.id, [i.run.status, i.waits]]))
    expect(await waits()).toEqual({ [asks!.id]: ['running', true], [works!.id]: ['running', false] })
    // answered: it works again; one that ended waits for nobody, whatever its cloud run said last
    await w.t.admin`update work_item_runs set status = 'running' where automation_run_id = ${asks!.id}`
    await w.t.admin`update automation_runs set status = 'canceled', finished_at = now() where id = ${old!.id}`
    expect((await overview(p)).figures.waited).toEqual({ now: 0, before: 0, open: 0 })
    expect(await facts(p, id)).toMatchObject({ runs: 2, waiting: 0 })
    expect(await waits()).toEqual({ [asks!.id]: ['running', false], [works!.id]: ['running', false] })
  })

  test('failed or refused three times in a row: why the last time; a run that ended well clears it', async () => {
    const p = await project()
    const id = await automation(p)
    const [, , last] = await seed([
      { automationId: id, status: 'failed', at: w.clock.now - 3 * DAY },
      { automationId: id, status: 'failed', at: w.clock.now - 2 * DAY },
      { automationId: id, status: 'failed', at: w.clock.now - DAY },
      // newer, but it says nothing about why
      { automationId: id, status: 'skipped', at: w.clock.now - 1000 },
    ])
    await w.t.admin`update automations set failure_streak = 2 where id = ${id}`
    expect((await facts(p, id)).failing).toBeNull()
    await w.t.admin`update automations set failure_streak = 3 where id = ${id}`
    expect((await facts(p, id)).failing).toEqual({ times: 3, runId: last!.id, errorCode: 'turn_failed', skippedReason: null })
    await w.t.admin`update automations set failure_streak = 0 where id = ${id}`
    expect((await facts(p, id)).failing).toBeNull()
  })

  test('100,000 runs in the two months: the answer takes less than 300 ms', async () => {
    const p = await project()
    const ids: string[] = []
    for (let i = 0; i < 10; i++) ids.push(await automation(p, { restrictions: { maxCostUsdPerMonth: 1000 } }))
    const from = Date.parse(`${monthsAgo(1)}-01T00:00:00Z`)
    const seconds = Math.floor((w.clock.now - from) / 1000)
    await w.t.admin.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`
        insert into automation_runs (id, org_id, automation_id, trigger_summary, chain_depth, effective_permissions, status, skipped_reason, cost_usd, created_at, started_at, finished_at)
        select gen_random_uuid(), ${A}, (${`{${ids.join(',')}}`}::uuid[])[1 + i % 10], '{"type":"schedule"}'::jsonb, 0,
          '{}'::jsonb,
          (array['succeeded','succeeded','succeeded','failed','skipped'])[1 + i % 5], case when i % 5 = 4 then 'daily_limit' end, case when i % 5 < 4 then 0.0123 end,
          t, t, t
        from generate_series(1, 100000) as i cross join lateral (select ${new Date(from)}::timestamptz + (i::bigint * ${seconds} / 100000) * interval '1 second' as t) x`
      await sql`
        insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, status, created_at, expires_at, decided_at)
        select gen_random_uuid(), org_id, id, gen_random_uuid(), gen_random_uuid(), 'add_comment', '{}'::jsonb, 'approved', created_at, created_at + interval '7 days', created_at
        from automation_runs where automation_id = any(${`{${ids.join(',')}}`}::uuid[]) and status = 'succeeded' and right(id::text, 1) in ('0', '1')`
    })
    await w.t.admin`analyze automation_runs`
    await w.t.admin`analyze automation_pending_calls`
    const took: number[] = []
    let o = await overview(p)
    for (let i = 0; i < 5; i++) {
      const t = performance.now()
      o = await overview(p)
      took.push(performance.now() - t)
    }
    expect(o.figures.runs.now + o.figures.runs.before).toBe(80_000)
    expect(o.figures.waited.now).toBeGreaterThan(1000)
    took.sort((a, b) => a - b)
    const listed: number[] = []
    for (const of of ['runs', 'waited'] as const) {
      const t = performance.now()
      const a = await runsOf(P.viewer, p, `?of=${of}`)
      if (a.status !== 200) throw new Error(`the list answered ${a.status} ${a.text}`)
      expect(a.body.items).toHaveLength(25)
      listed.push(performance.now() - t)
    }
    console.log(`[lrn-1] 100,000 runs: the overview took ${took.map((ms) => ms.toFixed(0)).join(', ')} ms; the lists ${listed.map((ms) => ms.toFixed(0)).join(', ')} ms`)
    const plan = (await w.t.admin.unsafe(
      `explain (analyze, buffers) select count(*) filter (where status <> 'skipped') from automation_runs r where r.org_id = '${A}' and r.automation_id = any(array(select id from automations where org_id = '${A}' and project_id = '${p}')) and r.created_at >= '${new Date(from).toISOString()}'`,
    )) as Array<Record<string, string>>
    console.log(plan.map((r) => r['QUERY PLAN']).join('\n'))
    expect(took[2]!).toBeLessThan(300)
    expect(Math.max(...listed)).toBeLessThan(300)
  })
})

describe('from idea to live code', () => {
  const missing = async (projectId: string, who?: Person) => Object.fromEntries((await overview(projectId, who)).lines.map((l) => [l.id, l.missing]))

  test('what a new project misses, line by line', async () => {
    const p = await project()
    expect((await overview(p)).lines.map((l) => [l.id, l.entryId, l.on, l.automationIds])).toEqual(IDEA_TO_CODE_LINES.map((id) => [id, LINES[id].entryId, false, []]))
    expect(await missing(p)).toEqual({ sort: null, decide: null, build: 'repository', compare: 'repository', design: null, weekly: null })
    expect(errorOf(await turn(P.admin, p, 'compare', { on: true }))).toEqual([409, 'conflict', 'needs_repository'])
    expect(errorOf(await turn(P.admin, p, 'build', { on: true }))).toEqual([409, 'conflict', 'needs_repository'])

    // a repository whose pushes nobody tells us of; then one that does, and a workspace of the admin alone
    await repository(p, 'import')
    expect(await missing(p, P.admin)).toMatchObject({ build: 'workspace', compare: 'pushes' })
    expect(errorOf(await turn(P.editor, p, 'compare', { on: true }))).toEqual([409, 'conflict', 'needs_pushes'])
    const repo = await repository(p)
    await workspace(P.admin, repo)
    expect(await missing(p, P.admin)).toMatchObject({ build: null, compare: null })
    expect(await missing(p, P.owner)).toMatchObject({ build: 'workspace', compare: null })
    expect(errorOf(await turn(P.owner, p, 'build', { on: true }))).toEqual([409, 'conflict', 'needs_workspace'])

    await setDefaultAiConnection(w, P.owner, A, null)
    try {
      expect(await missing(p, P.admin)).toEqual({ sort: 'ai', decide: 'ai', build: null, compare: 'ai', design: 'ai', weekly: 'ai' })
      expect(errorOf(await turn(P.editor, p, 'sort', { on: true }))).toEqual([409, 'conflict', 'needs_ai'])
    } finally {
      await setDefaultAiConnection(w, P.owner, A, connection)
    }
    expect(await list(p)).toEqual([])
  })

  test('all six are switched on one after the other in a project with a repository, and each starts a run', async () => {
    const p = await project()
    const [one, two] = [await repository(p), await repository(p)]
    await repository(p, 'import')
    await workspace(P.admin, one)
    for (const id of IDEA_TO_CODE_LINES) {
      const a = await turn(P.admin, p, id, { on: true })
      expect([id, a.status]).toEqual([id, 200])
      const made = id === 'compare' ? 2 : 1
      expect([a.body.on, a.body.changed.map((c: { change: string }) => c.change)]).toEqual([true, Array(made).fill('made')])
      const l = await line(p, id, P.admin)
      expect([l.on, l.missing, l.automationIds.length]).toEqual([true, null, made])
      expect(l.repositories).toEqual(id === 'compare' ? { all: 2, covered: 2 } : null)
      const rows = (await list(p)).filter((r) => r.recommended?.entryId === LINES[id].entryId)
      expect(rows.map((r) => [r.enabled, r.restrictions.maxCostUsdPerMonth, r.runAs.userId])).toEqual(Array(made).fill([true, LINES[id].monthUsd, P.admin.userId]))
      for (const r of rows) {
        const run = await fire(r.id, { type: r.trigger.type })
        expect([id, run.status, run.skippedReason]).toEqual([id, 'queued', null])
        expect((await facts(p, r.id)).runs).toBe(1)
        expect((await facts(p, r.id)).switched).toEqual({ by: { userId: P.admin.userId, name: expect.any(String) }, at: expect.any(String) })
      }
    }
    expect(((await list(p)).filter((r) => r.recommended?.entryId === 'detect-code-drift').map((r) => r.trigger.repositoryId) as string[]).sort()).toEqual([one, two].sort())
    const o = await overview(p, P.viewer)
    expect(o.figures.runs).toEqual({ now: 7, before: 0 })
    expect(o.figures.cost.limitUsd).toBe(20 + 20 + 50 + 2 * 30 + 20 + 10)

    // one is switched off: what it did stays, and nothing else changes
    const off = await turn(P.editor, p, 'sort', { on: false })
    expect(off.body).toMatchObject({ on: false, changed: [{ change: 'switched_off' }], firstRuns: [] })
    expect((await overview(p)).lines.map((l) => l.on)).toEqual([false, true, true, true, true, true])
    const sorted = (await list(p)).find((r) => r.recommended?.entryId === 'triage-feedback')!
    expect((await facts(p, sorted.id)).runs).toBe(1)
    expect((await overview(p)).figures.runs.now).toBe(7)
    expect((await facts(p, sorted.id)).switched!.by!.userId).toBe(P.editor.userId)
    // and on again: the same automation, not a second one
    expect((await turn(P.editor, p, 'sort', { on: true })).body.changed).toEqual([{ automationId: sorted.id, name: sorted.name, change: 'switched_on' }])
    // a repository that is connected later is told, and one more press looks at it as well
    const three = await repository(p)
    expect((await line(p, 'compare')).repositories).toEqual({ all: 3, covered: 2 })
    expect((await turn(P.editor, p, 'compare', { on: true })).body.changed.map((c: { change: string }) => c.change)).toEqual(['made'])
    expect((await list(p)).filter((r) => r.trigger.repositoryId === three)).toHaveLength(1)
    expect((await line(p, 'compare')).repositories).toEqual({ all: 3, covered: 3 })
    expect((await turn(P.admin, p, 'compare', { on: false })).body.changed).toHaveLength(3)
  })

  test("a team's own automation that does the same is switched on, with its own limits, and no second one is made", async () => {
    const p = await project()
    const repo = await repository(p)
    await workspace(P.admin, repo)
    const own = {
      sort: await automation(p, { name: 'Ours sorts', trigger: { type: 'feedback_created' }, action: { ...ASKS, tools: { triage_feedback: 'confirm' } } }),
      decide: await automation(p, { name: 'Ours decides', trigger: WEEKLY, action: { ...ASKS, tools: { update_feedback_theme: 'confirm' } } }),
      build: await automation(p, { name: 'Ours builds', trigger: { type: 'work_item_created' }, action: { type: 'cloud_task', prompt: 'Build it', useTriggerWorkItem: true }, restrictions: { cloudTaskPermissionMode: 'ask' } }),
      compare: await automation(p, { name: 'Ours compares', trigger: { type: 'code_push', repositoryId: repo }, action: { ...ASKS, skill: 'detect-code-drift' } }),
      design: await automation(p, { name: 'Ours keeps', trigger: { type: 'document_edited', kinds: ['design'] }, action: { ...ASKS, skill: 'requirements-and-design-in-step' } }),
      weekly: await automation(p, { name: 'Ours writes', trigger: WEEKLY, action: { ...ASKS, skill: 'release-notes' } }),
    }
    for (const id of IDEA_TO_CODE_LINES) {
      expect([id, await line(p, id)]).toMatchObject([id, { on: true, automationIds: [own[id]] }])
      expect((await turn(P.admin, p, id, { on: true })).body).toEqual({ on: true, changed: [], firstRuns: [] })
      expect((await turn(P.admin, p, id, { on: false })).body.changed).toEqual([{ automationId: own[id], name: expect.stringContaining('Ours'), change: 'switched_off' }])
      expect((await line(p, id)).on).toBe(false)
      expect((await turn(P.admin, p, id, { on: true, maxCostUsdPerMonth: 12 })).body.changed).toEqual([{ automationId: own[id], name: expect.stringContaining('Ours'), change: 'switched_on' }])
      expect((await list(p)).find((r) => r.id === own[id])!.restrictions.maxCostUsdPerMonth).toBe(12)
    }
    expect(await list(p)).toHaveLength(6)
    // without a limit in the request, what the team set stays
    await turn(P.admin, p, 'sort', { on: false })
    await turn(P.admin, p, 'sort', { on: true })
    expect((await list(p)).find((r) => r.id === own.sort)!.restrictions.maxCostUsdPerMonth).toBe(12)
  })

  test('one that was paused goes on; when its person lost access, the one who switches takes over', async () => {
    const p = await project()
    const id = await automation(p, { trigger: { type: 'feedback_created' }, action: { ...ASKS, skill: 'triage-feedback' } })
    await w.t.admin`update automations set paused_reason = 'failing', failure_streak = 5 where id = ${id}`
    expect(await line(p, 'sort')).toMatchObject({ on: false, automationIds: [id] })
    expect((await turn(P.editor, p, 'sort', { on: true })).body.changed).toMatchObject([{ automationId: id, change: 'switched_on' }])
    expect((await list(p))[0]).toMatchObject({ enabled: true, pausedReason: null, runAs: { userId: P.admin.userId } })
    await w.t.admin`update automations set paused_reason = 'run_as_no_access' where id = ${id}`
    expect((await turn(P.editor, p, 'sort', { on: true })).body.changed).toHaveLength(1)
    expect((await list(p))[0]).toMatchObject({ enabled: true, pausedReason: null, runAs: { userId: P.editor.userId } })
  })

  test('two people at the same moment, and the same request twice, make one automation', async () => {
    const p = await project()
    const answers = await Promise.all([P.admin, P.editor, P.owner].map((who) => turn(who, p, 'weekly', { on: true })))
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
    expect(answers.flatMap((a) => a.body.changed)).toHaveLength(1)
    expect(await list(p)).toHaveLength(1)

    const key = { 'idempotency-key': crypto.randomUUID() }
    const [first, again] = [await turn(P.editor, p, 'design', { on: true }, key), await turn(P.editor, p, 'design', { on: true }, key)]
    expect([first.status, again.status, again.body]).toEqual([200, 200, first.body])
    expect(first.body.changed).toHaveLength(1)
    expect(await list(p)).toHaveLength(2)
    expect((await turn(P.editor, p, 'design', { on: false }, key)).status).toBeGreaterThanOrEqual(400)
  })

  test('who may: everybody on the project reads, Editors and above switch, Build it is for Owners and Admins', async () => {
    const p = await project()
    const repo = await repository(p)
    for (const who of [P.owner, P.admin, P.editor]) await workspace(who, repo)
    for (const who of ['owner', 'admin', 'editor', 'commenter', 'viewer'] as const) {
      const o = await overview(p, P[who])
      expect([who, o.canManage, o.canSetRisky]).toEqual([who, ['owner', 'admin', 'editor'].includes(who), ['owner', 'admin'].includes(who)])
      expect([o.ask.manage.length > 0, o.ask.admins.length > 0]).toEqual([!o.canManage, !o.canSetRisky])
      expect((await runsOf(P[who], p, '')).status).toBe(200)
    }
    for (const who of ['commenter', 'viewer'] as const) {
      expect(errorOf(await turn(P[who], p, 'sort', { on: true })).slice(0, 2)).toEqual([403, 'forbidden'])
      expect(errorOf(await turn(P[who], p, 'sort', { on: false })).slice(0, 2)).toEqual([403, 'forbidden'])
    }
    expect(errorOf(await turn(P.editor, p, 'build', { on: true }))).toEqual([403, 'forbidden', 'risky_setting'])
    expect(await list(p)).toEqual([])
    expect((await turn(P.owner, p, 'build', { on: true })).status).toBe(200)
    // an Editor may stop what an Owner started, not start it again
    expect((await turn(P.editor, p, 'build', { on: false })).status).toBe(200)
    expect(errorOf(await turn(P.editor, p, 'build', { on: true }))).toEqual([403, 'forbidden', 'risky_setting'])

    // without a role on the private project, from another organisation, signed out
    for (const [who, status] of [[P.member, 404], [P.outsider, 404], [null, 401]] as const) {
      for (const a of [await w.call(who, 'GET', `${org()}/spec-projects/${p}/automations/overview`), await runsOf(who, p, ''), await turn(who, p, 'sort', { on: true })]) expect([a.status, a.body.items, a.body.figures]).toEqual([status, undefined, undefined])
    }
    const theirs = org((await w.call(P.outsider, 'GET', '/api/v1/orgs')).body.items[0].id)
    expect((await w.call(P.outsider, 'GET', `${theirs}/spec-projects/${p}/automations/overview`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${theirs}/spec-projects/${p}/automation-runs`)).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', `${theirs}/spec-projects/${p}/automation-lines/sort`, { on: true })).status).toBe(404)
  })

  test('wrong input is refused and stores nothing', async () => {
    const p = await project()
    for (const [id, body, status, what] of [
      ['nothing', { on: true }, 400, 'params.lineId'],
      ['sort', {}, 400, 'body.on'],
      ['sort', { on: 'yes' }, 400, 'body.on'],
      ['sort', { on: true, more: 1 }, 400, 'body.more'],
      ['sort', { on: true, maxCostUsdPerMonth: 0 }, 400, 'body.maxCostUsdPerMonth'],
      ['sort', { on: true, maxCostUsdPerMonth: 1_000_000 }, 400, 'body.maxCostUsdPerMonth'],
      ['sort', { on: true, maxCostUsdPerMonth: 0.01 }, 400, 'body.maxCostUsdPerMonth'],
      ['sort', { on: false, maxCostUsdPerMonth: 5 }, 400, 'body.maxCostUsdPerMonth'],
    ] as const) {
      const a = await turn(P.editor, p, id, body)
      expect([body, a.status, a.body.error?.details?.[0]?.path]).toEqual([body, status, what])
    }
    for (const query of ['?month=2026-13', '?month=yes', `?month=${monthsAgo(13)}`, `?month=${monthsAgo(-1)}`, '?of=skipped', '?automationId=1', '?limit=0', '?cursor=abc']) {
      expect([query, (await runsOf(P.editor, p, query)).status]).toEqual([query, 400])
    }
    expect((await runsOf(P.editor, p, `?month=${monthsAgo(12)}`)).body).toMatchObject({ items: [], month: monthsAgo(12), total: 0 })
    expect((await turn(P.editor, Bun.randomUUIDv7(), 'sort', { on: true })).status).toBe(404)
    const big = await turn(P.editor, p, 'sort', { on: true, more: 'x'.repeat(3 * 1024 * 1024) })
    expect([big.status, big.body.error?.code]).toEqual([413, 'payload_too_large'])
    expect(await list(p)).toEqual([])
  })

  test('a switch of the platform and the pause of the organisation', async () => {
    const p = await project()
    const repo = await repository(p)
    await workspace(P.admin, repo)
    await setFlag('specs.run_in_cloud', false)
    try {
      expect((await line(p, 'build', P.admin)).missing).toBe('switched_off')
      expect(errorOf(await turn(P.admin, p, 'build', { on: true }))).toEqual([403, 'feature_disabled', 'specs.run_in_cloud'])
    } finally {
      await setFlag('specs.run_in_cloud', true)
    }
    await turn(P.admin, p, 'weekly', { on: true })
    await setFlag('specs.automations', false)
    try {
      // what is there can be read and stopped, nothing can be started
      expect((await overview(p)).lines.map((l) => [l.on, l.missing])).toEqual(IDEA_TO_CODE_LINES.map((id) => [id === 'weekly', 'switched_off']))
      expect(errorOf(await turn(P.admin, p, 'sort', { on: true }))).toEqual([403, 'feature_disabled', 'specs.automations'])
      expect((await turn(P.admin, p, 'weekly', { on: false })).status).toBe(200)
    } finally {
      await setFlag('specs.automations', true)
    }
    expect((await w.call(P.owner, 'POST', `${org()}/automations/pause`, {})).status).toBe(200)
    try {
      expect(errorOf(await turn(P.admin, p, 'sort', { on: true }))).toEqual([409, 'conflict', 'org_paused'])
    } finally {
      await w.call(P.owner, 'POST', `${org()}/automations/resume`, {})
    }
    expect((await turn(P.admin, p, 'sort', { on: true })).status).toBe(200)
  })
})

describe('the limit of a month', () => {
  test('a run may cost no more than what is left; a used up limit skips the runs until the next month', async () => {
    const p = await project()
    const id = await automation(p, { restrictions: { maxCostUsdPerRun: 1, maxCostUsdPerMonth: 5, maxRunsPerDay: 50 } })
    // last month's runs do not count towards this one
    await seed([{ automationId: id, at: Date.parse(`${monthsAgo(1)}-28T10:00:00Z`), cost: 4.9 }])
    const first = await fire(id)
    expect([first.status, first.effectivePermissions.maxCostUsd]).toEqual(['queued', 1])
    await endAs(first.id, 'succeeded', 0.6)
    await seed([{ automationId: id, cost: 3.8, status: 'failed' }])
    // 0.60 are left: the next run may cost that much, and while it goes on, nothing is left for another
    const second = await fire(id)
    expect(second.effectivePermissions.maxCostUsd).toBeCloseTo(0.6, 4)
    const third = await fire(id)
    expect([third.status, third.skippedReason]).toEqual(['skipped', 'month_limit'])
    await endAs(second.id, 'succeeded', 0.1)
    const fourth = await fire(id)
    expect(fourth.effectivePermissions.maxCostUsd).toBeCloseTo(0.5, 4)
    await endAs(fourth.id, 'succeeded', 0.45)
    // five cents are less than a tenth of a run: used up
    expect((await fire(id)).skippedReason).toBe('month_limit')
    const now = new Date(w.clock.now)
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()
    expect(await facts(p, id)).toMatchObject({ costUsd: 4.95, limitUsd: 5, waitsUntil: { at: next, limit: 'month' }, failing: null })
    expect((await overview(p)).figures.cost).toMatchObject({ now: 4.95, before: 4.9, limitUsd: 5 })
    expect((await list(p))[0]).toMatchObject({ enabled: true, pausedReason: null })

    // a person who starts one by hand hears why
    const byHand = await w.call(P.editor, 'POST', `${org()}/automations/${id}/run-now`, {})
    expect([byHand.status, byHand.body.run?.skippedReason ?? byHand.body.error?.details?.reason]).toEqual([byHand.status, 'month_limit'])

    // the next month goes on
    const before = w.clock.now
    w.clock.now = Date.parse(next) + 1000
    try {
      const later = await w.signIn(P.editor.email)
      const o = await overview(p, later)
      expect([o.month, o.figures.cost.now, o.figures.cost.before, o.facts[0]!.waitsUntil]).toEqual([next.slice(0, 7), 0, 4.95, null])
      expect((await fire(id)).status).toBe('queued')
    } finally {
      w.clock.now = before
    }
  })

  test('a day that is used up says when it goes on', async () => {
    const p = await project()
    const id = await automation(p, { restrictions: { maxRunsPerDay: 1 } })
    await fire(id)
    expect((await fire(id)).skippedReason).toBe('daily_limit')
    expect((await facts(p, id)).waitsUntil).toEqual({ at: new Date((Math.floor(w.clock.now / DAY) + 1) * DAY).toISOString(), limit: 'day' })
  })

  test('a month holds at least one run, when it is made and when it is changed', async () => {
    const p = await project()
    const create = (restrictions: unknown) => w.call(P.editor, 'POST', `${org()}/spec-projects/${p}/automations`, { name: `M${++keys}`, trigger: WEEKLY, action: ASKS, restrictions })
    const small = await create({ maxCostUsdPerRun: 1, maxCostUsdPerMonth: 0.5 })
    expect([small.status, small.body.error.details[0].path]).toEqual([400, 'body.restrictions.maxCostUsdPerMonth'])
    const id = (await create({ maxCostUsdPerRun: 1, maxCostUsdPerMonth: 1 })).body.automation.id
    const change = await w.call(P.editor, 'PATCH', `${org()}/automations/${id}`, { restrictions: { maxCostUsdPerRun: 1, maxCostUsdPerMonth: 0.2 } })
    expect(change.status).toBe(400)
    // taking it away again
    expect((await w.call(P.editor, 'PATCH', `${org()}/automations/${id}`, { restrictions: { maxCostUsdPerRun: 1 } })).status).toBe(200)
    expect((await facts(p, id)).limitUsd).toBeNull()
  })
})
