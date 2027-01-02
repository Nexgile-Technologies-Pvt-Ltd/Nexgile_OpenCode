/**
 * PAS-3 on PostgreSQL: every number of the product is the same with and without the work of the past.
 *
 * A project with 20 items of today is read through **every reading route of the API** that needs no more than the project, an item, a spec, a page and a
 * programme (`ROUTES`), and through **every reading tool of MCP** (`SPECS_MCP_TOOLS`), so a new one is among them by itself: before and after 300 items of
 * the past were taken over. Whatever differs stands in {@link SHOWS} with what it shows. Then the past is taken back, and an item of the past is opened
 * again and counts from that day.
 *
 * Which queries count work items at all is read from the code by `today.test.ts`.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { RESULT_NUMBERS, ROUTES } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { READ_PAST_WORK_KIND } from '../kind.ts'
import { manyItems, seedPastWork } from '../seed.ts'

setDefaultTimeout(180_000)

let w: OrgsWorld
let A = ''
let P: Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
let projectId = ''
const DAY = 86_400_000

const flags = (on: boolean): AppDeps['flags'] => {
  const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => (key === 'specs.full_depth' ? on : w.deps.flags.isEnabled(key, who))
  return Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
}
/** An app of its own for each look: nothing that another one remembers is asked. */
const fresh = (on = true): WorldApp => w.app({ deps: { flags: flags(on) } })
const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
const sctx = () => ({ audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

const ids: Record<string, string> = {}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'today')
  A = c.orgA.id
  P = { owner: c.members.A.owner, outsider: c.members.B.owner } as typeof P
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`today-${who}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  const app = fresh()
  await shareAiConnection(app, P.owner, A)
  const repository = Bun.randomUUIDv7()
  const installation = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${A}, ${installation}, 'github', '1', 'octo-org/shop', 'main', true, 'https://github.com/octo-org/shop', 'https://github.com/octo-org/shop.git', ${now})`

  // the project of today: two specs, two features, two phases, and 20 items in every state
  const made = await inA(async (tx) => {
    const project = await createProject(tx, sctx(), actor(), { name: 'A shop', key: 'TDY', description: 'PAS-3', visibility: 'private' })
    for (const who of ['editor', 'viewer'] as const) await putMember(tx, sctx(), actor(), project.id, P[who].userId, who)
    const specs = [] as string[]
    for (const name of ['Baskets', 'Prices']) specs.push((await createSpec(tx, sctx(), actor(), project.id, { name, type: 'feature', description: name } as never)).spec.id)
    const features = [] as string[]
    for (const title of ['Basket', 'Prices']) features.push((await createProjectDoc(tx, sctx(), actor(), project.id, { kind: 'feature', name: title.toLowerCase(), title })).id)
    return { projectId: project.id, specs, features }
  })
  projectId = made.projectId
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_by) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${repository}, ${P.owner.userId})`
  const say = async (method: string, path: string, body?: unknown) => {
    const res = await app.call(P.owner, method, `${project()}${path}`, body)
    if (res.status >= 300) throw new Error(`${method} ${path} answered ${res.status} ${res.text}`)
    return res.body as Record<string, any>
  }
  const phases = [] as string[]
  for (const [name, from, to] of [['First', -30, 5], ['Second', 6, 30]] as const) phases.push((await say('POST', '/phases', { name, startDate: day(from), targetDate: day(to) })).id)
  const MOVES = [[], ['ready'], ['ready', 'in_progress'], ['in_progress', 'in_review'], ['in_progress', 'in_review', 'done'], ['in_progress', 'done', 'in_progress'], ['canceled'], ['in_progress', 'in_review', 'in_progress', 'in_review', 'done']]
  for (let n = 0; n < 20; n++) {
    const item = await say('POST', '/work-items', { title: `Do number ${n + 1}`, type: n % 5 === 0 ? 'bug' : 'feature', ...(n % 3 === 0 ? { specId: made.specs[n % 2] } : {}), ...(n % 4 === 0 ? {} : { phaseId: phases[n % 2] }), ...(n % 2 === 0 ? { assigneeId: P.editor.userId } : {}), dueDate: day((n % 7) - 3) })
    let { id, key, version } = (item.item ?? item) as { id: string; key: string; version: number }
    ids.itemId ??= id
    ids.key ??= key
    for (const status of MOVES[n % MOVES.length]!) {
      const res = await app.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/work-items/${key}`, { version, status })
      if (res.status !== 200) throw new Error(`${status} answered ${res.status} ${res.text}`)
      version = ((res.body as any).item ?? res.body).version
    }
    // it did not all happen in this second
    const events = (await w.t.admin`select id from work_item_events where item_id = ${id} and field = 'status' order by at, id`) as Array<{ id: string }>
    for (const [i, e] of events.entries()) await w.t.admin`update work_item_events set at = ${new Date(w.clock.now - (25 - n - i) * DAY)} where id = ${e.id}`
    await w.t.admin`update work_items set created_at = ${new Date(w.clock.now - 26 * DAY)} where id = ${id}`
  }
  // a programme with the project and a release of it
  const inOrg = async (path: string, body: object) => {
    const res = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}${path}`, body)
    if (res.status >= 300) throw new Error(`${path} answered ${res.status} ${res.text}`)
    return res.body as { id: string }
  }
  const programme = await inOrg('/programmes', { name: 'All shops', key: 'SHOPS', description: null, visibility: 'organisation' })
  await inOrg(`/programmes/${programme.id}/projects`, { projectId })
  const release = await inOrg(`/programmes/${programme.id}/releases`, { name: 'Spring', date: day(20) })
  Object.assign(ids, { orgId: A, projectId, specId: made.specs[0], documentId: made.features[0], phaseId: phases[0], programmeId: programme.id, releaseId: release.id })
}, 180_000)

afterAll(async () => {
  await w?.close()
})

const project = () => `/api/v1/orgs/${A}/spec-projects/${projectId}`
const day = (more: number) => new Date(w.clock.now + more * DAY).toISOString().slice(0, 10)

interface Told {
  status: number
  /** Each value of the answer by its place: numbers, words and how long a list is. */
  values: Map<string, unknown>
}
type Look = Map<string, Told>
/** Moments differ from call to call. */
const MOMENT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g

function valuesOf(value: unknown, at = '', out = new Map<string, unknown>()): Map<string, unknown> {
  if (Array.isArray(value)) {
    out.set(`${at}.length`, value.length)
    for (const [i, x] of value.entries()) valuesOf(x, `${at}[${i}]`, out)
  } else if (value !== null && typeof value === 'object') {
    for (const [k, x] of Object.entries(value)) if (k !== 'requestId') valuesOf(x, at ? `${at}.${k}` : k, out)
  } else out.set(at, typeof value === 'string' ? value.replace(MOMENT, 'moment') : value)
  return out
}

/** Questions that a route is asked besides the plain one: the ones that it does not answer without, and periods and filters that count otherwise. */
const ALSO: Record<string, () => string[]> = {
  'specs.results.get': () => ['?period=quarter', '?period=year', '?period=year&from=2022-01', '?period=quarter&from=2023-04', '?period=month&from=2024-06'],
  'specs.results.org': () => ['?period=quarter', '?period=year&from=2022-01', '?period=month&from=2024-06'],
  'specs.workItems.list': () => ['?fromPast=without', '?status=in_progress', '?due=overdue', '?assignee=me', '?phase=none', '?limit=100&fromPast=without&sort=-updated_at'],
  'specs.workItems.groups': () => ['status', 'phase', 'assignee', 'type', 'priority'].map((by) => `?groupBy=${by}&fromPast=without`),
  'specs.search.query': () => ['?q=number'],
  'specs.designDocs.mentionTargets': () => ['?q=number'],
  'specs.designDocs.mentionedIn': () => [`?kind=work_item&ref=${ids.key}`],
  'specs.contents.search': () => ['?q=number'],
  'specs.connections.get': () => [`?of=work_item:${ids.key}`, `?of=feature:${ids.documentId}&depth=2`],
  'specs.scope.get': () => [`?specId=${ids.specId}`],
  'specs.goals.requirements': () => ['?view=open'],
  'specs.projectRequests.list': () => ['?side=asked'],
  'specs.testCases.criteria': () => [`?specId=${ids.specId}`],
  'specs.mapFeatures.about': () => [`?feature=${ids.documentId}`],
  'specs.urgentFixes.export': () => ['?quarter=2026-Q1'],
  'specs.knowledge.project.added': () => ['?since=2022-01-01T00:00:00.000Z'],
  'specs.contents.headings': () => [`?documents=${ids.documentId}`],
}
const GIVEN = ['orgId', 'projectId', 'itemId', 'key', 'specId', 'documentId', 'phaseId', 'programmeId', 'releaseId', 'number']

/** The reading routes of an organisation, a project, an item, a spec, a page and a programme. */
const reading = Object.values(ROUTES as Record<string, { id: string; method: string; path: string }>)
  .filter((r) => r.method === 'GET' && r.path.includes('/orgs/:orgId'))
  .filter((r) => [...r.path.matchAll(/:(\w+)/g)].every((m) => GIVEN.includes(m[1]!)))

/** The addresses of one look, each with a name. */
function addresses(): Array<{ name: string; url: string }> {
  return reading.flatMap((r) => {
    const paths = r.path.includes(':number') ? (r.id === 'specs.results.rows' ? RESULT_NUMBERS : ['1']).map((n) => [` ${n}`, r.path.replace(':number', n)] as const) : [['', r.path] as const]
    return paths.flatMap(([which, path]) => {
      const url = path.replace(/:(\w+)/g, (_, name: string) => ids[name]!)
      return ['', ...(ALSO[r.id]?.() ?? [])].map((q) => ({ name: `${r.id}${which}${q ? ` ${q.replaceAll(/[0-9a-f-]{36}/g, 'id')}` : ''}`, url: url + q }))
    })
  })
}

/** The reading tools that a coding agent has, with what each needs to look at this project. */
function tools(): Array<{ name: string; args: object }> {
  const known: Record<string, unknown> = { project: 'TDY', spec: ids.specId, item: ids.key, document: ids.documentId, query: 'number', from: '2022-01-01', of: `work_item:${ids.key}`, system: ids.documentId }
  return Object.entries(SPECS_MCP_TOOLS as Record<string, { access: string; agentOnly?: boolean; chatOnly?: boolean; input: { shape: Record<string, { safeParse: (v: unknown) => { success: boolean } }> } }>)
    .filter(([, t]) => t.access === 'read' && !t.agentOnly && !t.chatOnly)
    .map(([name, t]) => ({ name, args: Object.fromEntries(Object.entries(t.input.shape).filter(([k, s]) => k in known && (k === 'project' || !s.safeParse(undefined).success)).map(([k]) => [k, known[k]])) }))
}

let mcpToken = ''
async function lookAtAll(on = true): Promise<Look> {
  const app = fresh(on)
  const out: Look = new Map()
  const began = w.clock.now
  // the limit of calls in a minute is not what this looks at
  const wait = (i: number) => (w.clock.now = began + Math.floor(i / 25) * 61_000)
  const all = addresses()
  for (const [i, a] of all.entries()) {
    wait(i)
    const res = await app.call(P.owner, 'GET', a.url)
    out.set(a.name, { status: res.status, values: valuesOf(res.body ?? res.text) })
  }
  mcpToken ||= (await issueTestGrant({ db: w.t.db, userId: P.owner.userId, scopes: ['specs:read'], resources: ['/mcp'] })).accessToken
  for (const [i, t] of tools().entries()) {
    wait(all.length + i)
    const res = await app.fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${mcpToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: t.name, arguments: t.args } }),
    })
    const text = await res.text()
    const { result } = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as { result?: { isError?: boolean } }
    out.set(`mcp ${t.name}`, { status: result && !result.isError ? 200 : 422, values: valuesOf(result) })
  }
  w.clock.now = began
  return out
}

/** Where two looks differ, by route: the places of the values. */
function differ(a: Look, b: Look): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const [name, one] of a) {
    const other = b.get(name)!
    if (one.status !== other.status) out.set(name, [`${one.status} -> ${other.status}`])
    else {
      const places = [...new Set([...one.values.keys(), ...other.values.keys()])].filter((k) => one.values.get(k) !== other.values.get(k))
      if (places.length > 0) out.set(name, places.map((k) => `${k}: ${String(one.values.get(k)).slice(0, 60)} -> ${String(other.values.get(k)).slice(0, 60)}`))
    }
  }
  return out
}

/** What an import shows, and in which answers alone. A new line here needs the word of the plan: the board when somebody opens them, the feature, the search. */
const SHOWS: Record<string, string> = {
  'specs.pastWork.get': 'the page of the past itself',
  'specs.pastWork.items': 'the page of the past itself',
  'specs.pastWork.leftOut': 'the page of the past itself',
  'specs.pastWork.years': 'the chart of its features by year',
  'specs.connections.get ?of=feature:id&depth=2': 'what hangs together with a feature, among it the work that made it',
  'specs.features.numbers': 'the feature that this work made is built; no number of it changes',
  'specs.features.next': 'the same on the page of the feature; its items of today are what they were',
  'specs.mapFeatures.get': 'the same on the map of the features',
  'specs.workItems.list': 'the list of all items, after those of today; the board asks for it only when somebody opens the past',
  'specs.phases.list': 'the phases of the past, each marked; a list to choose from leaves them out',
}
/** What differs from call to call: the record of what was done, and how much of it is not sealed yet. */
const RECORDS = new Set(['audit.list', 'audit.things', 'audit.seal', 'specs.activity.list'])
const without = (d: Map<string, string[]>) => Object.fromEntries([...d].filter(([name]) => !RECORDS.has(name)))
const ok = <T>(res: { status: number; body: T }): T => {
  expect([res.status, res.status < 300 ? null : res.body]).toEqual([res.status < 300 ? res.status : 200, null])
  return res.body
}
// biome-ignore lint/suspicious/noExplicitAny: the JSON of an answer
type Json = any
const get = async (path: string, on = true): Promise<Json> => ok(await fresh(on).call(P.owner, 'GET', `/api/v1/orgs/${A}${path}`))
const past = async (what: 'take-over' | 'take-back'): Promise<Json> => ok(await fresh().call(P.owner, 'POST', `${project()}/past-work/${what}`, {}))

describe('with and without 300 items of the past', () => {
  let before: Look
  let off: Look

  test('every number is the same; only the lists that are meant for them show them', async () => {
    await lookAtAll() // the first download of a project ticks one of its first steps
    before = await lookAtAll()
    off = await lookAtAll(false)
    // most of the API answers, and what does not answer is refused for its own reason, the same both times
    expect([...before.values()].filter((t) => t.status === 200).length).toBeGreaterThan(400)
    for (const name of ['specs.results.get ?period=year', 'specs.results.rows merged', 'specs.projects.home', 'specs.programmes.get', 'specs.programmeReleases.get', 'specs.workItems.groups ?groupBy=status&fromPast=without', 'specs.connections.get ?of=work_item:TDY-1', 'specs.search.query ?q=number', 'mcp list_done_work_items', 'mcp get_next_work_item'])
      expect([name, before.get(name)?.status]).toEqual([name, 200])
    expect(without(differ(before, await lookAtAll()))).toEqual({})

    await inA((tx) => seedPastWork(tx, { projectId, startedBy: P.owner.userId, at: new Date(w.clock.now), items: manyItems(300, { features: [{ id: ids.documentId!, name: 'Basket' }] }) }))
    expect(await past('take-over')).toMatchObject({ items: 300, phases: 7, kept: 0 })
    const after = without(differ(before, await lookAtAll()))
    expect(Object.keys(after).sort()).toEqual(Object.keys(SHOWS).sort())
    expect(after['specs.features.numbers']).toEqual(['items[0].work: not_built -> built', 'items[0].isBuilt: false -> true'])
    expect(after['specs.features.next']).toEqual(['work: not_built -> built'])
    expect(after['specs.mapFeatures.get']).toEqual(['items[0].work: not_built -> built'])

    // and in those lists the items and the phases of today are what they were
    const list = async (more: string) => (await get(`/spec-projects/${projectId}/work-items?limit=200${more}`)) as { items: Array<{ key: string; fromPast?: boolean }>; nextCursor: string | null }
    const all = await list('')
    expect([all.items.slice(0, 20).every((i) => !i.fromPast), all.items.slice(20).every((i) => i.fromPast), all.items.length]).toEqual([true, true, 200])
    expect((await list('&fromPast=without')).items.map((i) => i.key)).toEqual(all.items.slice(0, 20).map((i) => i.key))
    expect(after['specs.phases.list']!.length).toBeGreaterThan(0)
    const phases = ((await get(`/spec-projects/${projectId}/phases`)) as { items: Array<{ name: string; itemCount: number; fromPast: boolean }> }).items
    expect(phases.filter((p) => !p.fromPast).map((p) => [p.name, p.itemCount])).toEqual([['First', 5], ['Second', 10]])
    expect(phases.filter((p) => p.fromPast)).toHaveLength(7)
  })

  test('periods long before the project: nothing was finished in them', async () => {
    const results = async (more: string) => ((await get(`/spec-projects/${projectId}/results?${more}`)) as { numbers: Record<string, { count: number }> }).numbers
    for (const more of ['period=year&from=2022-01', 'period=quarter&from=2023-04', 'period=month&from=2024-06']) {
      const numbers = await results(more)
      expect([more, Object.values(numbers).every((n) => !n.count)]).toEqual([more, true])
    }
  })

  test('what the reading of the past cost is no cost of an item of today; what other agents cost is', async () => {
    const cost = async () => ((await get(`/spec-projects/${projectId}/results?period=month`)) as Json).numbers.cost.totalUsd as number
    const job = (kind: string, usd: number) => w.t.admin`
      insert into agent_jobs (id, org_id, project_id, kind, status, base_versions, max_cost_usd, cost_usd, source, requested_by, created_at, started_at, finished_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${kind}, 'succeeded', '[]'::jsonb, 5, ${usd}, 'person', ${P.owner.userId}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
    const was = await cost()
    await job(READ_PAST_WORK_KIND, 3)
    expect(await cost()).toBe(was)
    await job('draft', 0.5)
    expect(await cost()).toBe(was + 0.5)
    await w.t.admin`delete from agent_jobs where project_id = ${projectId} and cost_usd in (3, 0.5)`
  })

  test('with the switch off the numbers are what they were too', async () => {
    const after = without(differ(off, await lookAtAll(false)))
    expect(Object.keys(after).filter((name) => !(name in SHOWS))).toEqual([])
  })

  test('somebody of another organisation gets none of it', async () => {
    const app = fresh()
    const began = w.clock.now
    const seen: string[] = []
    for (const [i, a] of addresses().entries()) {
      w.clock.now = began + Math.floor(i / 25) * 61_000
      const res = await app.call(P.outsider, 'GET', a.url)
      if (res.status < 400 || res.text.includes('TDY')) seen.push(`${a.name}: ${res.status}`)
    }
    w.clock.now = began
    expect(seen).toEqual([])
  })

  test('taken back: every answer is what it was, but for the page of the past and the line on the home that leads to it', async () => {
    expect(await past('take-back')).toMatchObject({ items: 300, phases: 7, kept: 0 })
    const after = without(differ(before, await lookAtAll()))
    expect(Object.keys(after).sort()).toEqual(['specs.pastWork.get', 'specs.pastWork.items', 'specs.pastWork.leftOut', 'specs.pastWork.years', 'specs.projects.home', 'specs.projects.waits'])
    // they wait for whoever had the history read, as one line, and nothing else on the home is different
    expect(after['specs.projects.waits']!.filter((d) => !/^(items|counts)\[0\]/.test(d))).toEqual(['total: 0 -> 1', 'counts.length: 0 -> 1', 'items.length: 0 -> 1'])
    expect(after['specs.projects.waits']).toContain('items[0].kind: undefined -> past_work')
    expect(after['specs.projects.home']!.filter((d) => !d.startsWith('waits.'))).toEqual([])
  })

  test('an item of the past that somebody opens again is work of today from that day', async () => {
    await past('take-over')
    const statuses = async () => Object.fromEntries(((await get(`/spec-projects/${projectId}/work-items/groups?groupBy=status&fromPast=without`)) as { groups: Array<{ value: string; count: number }> }).groups.map((g) => [g.value, g.count])) as Record<string, number>
    /** The items of the project in each state, those that were finished this month, those of them that went back, and the items of the programme's release. */
    const numbers = async () => {
      const { merged, sentBack } = ((await get(`/spec-projects/${projectId}/results?period=month`)) as Json).numbers
      const release = ((await get(`/programmes/${ids.programmeId}/releases/${ids.releaseId}`)) as Json).projects[0].numbers.items
      const of = await statuses()
      expect(release).toEqual(of)
      return { doing: of.in_progress!, done: of.done!, all: Object.values(of).reduce((a, b) => a + b, 0), finished: merged.from + merged.leftOut, looked: sentBack.from, back: sentBack.part }
    }
    const graph = async () => ((await get(`/spec-projects/${projectId}/connections?of=feature:${ids.documentId}`)) as Json).nodes.slice(1).map((n: Json) => [n.key, n.fact?.code ?? null]) as Array<[string, string | null]>
    const was = await numbers()
    expect((await graph()).every(([, fact]) => fact === 'from_past')).toBe(true)

    const [found] = ((await get(`/spec-projects/${projectId}/work-items?fromPast=only&limit=200`)) as { items: Array<{ key: string; version: number }> }).items.slice(-1) as [{ key: string; version: number }]
    let { version } = found
    const move = async (status: string) => {
      const res = await fresh().call(P.editor, 'PATCH', `/api/v1/orgs/${A}/work-items/${found.key}`, { version, status })
      const item = ok(res) as Json
      version = (item.item ?? item).version
      return numbers()
    }
    // it is work of today now; that somebody took it up again is no work that was sent back
    expect(await move('in_progress')).toEqual({ ...was, doing: was.doing + 1, all: was.all + 1 })
    expect((await graph())[0]).toEqual([found.key, null])
    // finished once more, it is finished today
    const done = { ...was, done: was.done + 1, all: was.all + 1, finished: was.finished + 1, looked: was.looked + 1 }
    expect(await move('done')).toEqual(done)
    // and what goes back now was sent back
    expect(await move('in_progress')).toEqual({ ...done, done: was.done, doing: was.doing + 1, finished: was.finished, back: was.back + 1 })

    // the past goes, the item that somebody works on stays
    expect(await past('take-back')).toMatchObject({ items: 299, kept: 1 })
    expect((await numbers()).all).toBe(was.all + 1)
  })
})
