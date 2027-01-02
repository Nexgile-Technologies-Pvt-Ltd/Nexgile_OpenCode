/**
 * MAP-5 through HTTP on PostgreSQL, with OPS-01's fake GitHub: what is not to be touched, from its lines of code to the map, the
 * designs and the builder, and back again when the code or the calendar moves on.
 *
 * - ten oddities, each at the piece whose code it is in, on the map and in the design document of the piece; one that lies in no
 *   piece is listed under the whole system; every work item on one of the files has it in its brief;
 * - "Mark as do not touch": added and decided in one call; who may; twice, and two people at once;
 * - who sees where it stands: not a guest, and not somebody who may not open the repository; another organisation hears nothing;
 * - it goes when somebody decides that it is to be fixed;
 * - a push: lines that move, a file with another name, lines that change, lines that go and come back; who is asked, once;
 * - a day that is over: who is asked, once for each day.
 *
 * How marks are found on a map is unit tested in build.test.ts. The words of a pull request are in drift/__tests__.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { DesignMap, DesignMarks, OpenPointDetail, WorkItemDetail, type OpenPoint } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { connectionsWorld, type ConnectionsWorld, type Project } from '../../connections/__tests__/world.ts'
import { followOddities, oddityJobsForPush, type FollowedOddities, type OddityFollowEnv } from '../../open-points/oddity-follow.ts'
import { openPointRemindersEnv, runDuePoints } from '../../open-points/reminders.ts'
import { codeCheckEnv } from '../../rule-evidence/env.ts'
import { SHOP } from './shop-documents.ts'

setDefaultTimeout(60_000)

const SHOP_REPOSITORY = 'octo-org/shop'
const DAY = 86_400_000
const code = (name: string) => [`export function ${name}(basket: Basket): number {`, `  const limitOf${name} = 500 + basket.lines.length`, `  return basket.total > limitOf${name} ? limitOf${name} : basket.total`, '}', ''].join('\n')
const FILES: Record<string, string> = {
  'services/checkout/src/clearing.ts': code('Clearing'),
  'services/checkout/src/orders.ts': code('Orders'),
  'services/checkout/src/prices.ts': code('Prices'),
  'services/payments/src/charge.ts': code('Charge'),
  'services/payments/src/refund.ts': code('Refund'),
  'apps/web/src/pages/basket.tsx': code('BasketPage'),
  'apps/web/src/pages/home.tsx': code('HomePage'),
  'apps/web/src/index.ts': code('Start'),
  'scripts/release.sh': 'set -e\nnpm run release -- --with-the-old-numbers\n',
}

let gh: FakeGitHub
let x: ConnectionsWorld
let P: ConnectionsWorld['P']
let repositoryId = ''
let deliveries = 0

let token = ''
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!token) {
    const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
    token = ((await (await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }).token
  }
  const res = await fetch(`${gh.apiUrl}/repos/${SHOP_REPOSITORY}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}
/** A commit on main; null takes a file away. */
async function commit(files: Record<string, string | null>): Promise<{ before: string; after: string }> {
  const before = (await api<{ commit: { sha: string } }>('GET', '/branches/main')).commit.sha
  const base = await api<{ tree: { sha: string } }>('GET', `/git/commits/${before}`)
  const tree = await api<{ sha: string }>('POST', '/git/trees', { base_tree: base.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', ...(content === null ? { sha: null } : { content }) })) })
  const made = await api<{ sha: string }>('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [before] })
  await api('PATCH', '/git/refs/heads/main', { sha: made.sha })
  return { before, after: made.sha }
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: SHOP_REPOSITORY, id: 54_000, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [SHOP_REPOSITORY], users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  x = await connectionsWorld('dnt', { config: { github: githubConfigOf(gh) } })
  P = x.P
  const [now, installation] = [new Date(), Bun.randomUUIDv7()]
  repositoryId = Bun.randomUUIDv7()
  await x.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${x.A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await x.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repositoryId}, ${x.A}, ${installation}, 'github', '54000', ${SHOP_REPOSITORY}, 'main', true, ${`${gh.webUrl}/${SHOP_REPOSITORY}`}, ${`${gh.webUrl}/${SHOP_REPOSITORY}.git`}, ${now})`
  await commit(FILES)
}, 120_000)

afterAll(async () => {
  const lines = x?.w.lines.join('\n') ?? ''
  const told = JSON.stringify(await x.w.t.admin`select payload from notifications`) + JSON.stringify(await x.w.t.admin`select payload from jobs`)
  await x?.close()
  await gh?.stop()
  // no path and no word of an oddity in a log line, a notice or a job
  for (const word of ['services/checkout', 'wombat', 'limitOf']) expect([word, lines.includes(word), told.includes(word)]).toEqual([word, false, false])
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  // a fresh hour of rate limits for each test
  x.w.clock.now += 7_201_000
})

// ── what the tests say ──────────────────────────────────────────────────────

interface Shop {
  p: Project
  ids: Record<string, string>
}
/** The made-up shop with its repository. Its links into the code are written from the repository's root; a design document lies two folders down. */
async function aShop(o: { guest?: boolean } = {}): Promise<Shop> {
  const p = await x.project(o)
  await x.ok(P.owner, 'POST', `/spec-projects/${p.id}/repositories`, { gitRepositoryId: repositoryId })
  const ids: Record<string, string> = {}
  for (const d of SHOP) {
    const { id } = await x.document(p, { kind: 'system_design', name: d.name, title: d.title, scope: d.scope })
    await x.write(id, `---\ninclusion: manual\nkind: system-design\nscope: ${d.scope}\n---\n\n# ${d.title}\n\n${d.text.replace(/\]\((services|apps)\//g, '](../../$1/').replace('title: Price check\n', 'title: Price check\ncode: services/checkout/src/prices.ts\n')}\n`)
    ids[d.name] = id
  }
  return { p, ids }
}
const points = (p: Project) => `${x.org}/spec-projects/${p.id}/open-points`
let n = 0
const bodyOf = (path: string, more: Record<string, unknown> = {}) => ({ kind: 'oddity', title: `The wombat rule ${++n}`, sides: [], code: [{ path, lineFrom: 2, lineTo: 3 }], keep: { reason: 'The wombat shops count on it' }, ...more })
const mark = (p: Project, body: Record<string, unknown>, who: Person | null = P.editor) => x.w.call(who, 'POST', points(p), body)
async function marked(p: Project, path: string, more: Record<string, unknown> = {}, who = P.editor): Promise<OpenPoint> {
  const res = await mark(p, bodyOf(path, { evenIfThere: true, ...more }), who)
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return OpenPointDetail.parse(res.body).point
}
const detail = async (p: Project, number: number) => OpenPointDetail.parse(await x.ok(P.editor, 'GET', `/spec-projects/${p.id}/open-points/${number}`))
const decide = (p: Project, point: Pick<OpenPoint, 'number' | 'updatedAt'>, body: Record<string, unknown>) => x.ok(P.editor, 'POST', `/spec-projects/${p.id}/open-points/${point.number}/decisions`, { updatedAt: point.updatedAt, ...body })

const mapOf = async (p: Project, who = P.viewer) => DesignMap.parse(await x.ok(who, 'GET', `/spec-projects/${p.id}/design-map`))
const marksPath = (p: Project, query: string) => `${x.org}/spec-projects/${p.id}/design-map/marks?${query}`
const beside = async (p: Project, query: string, who = P.viewer) => {
  const res = await x.w.call(who, 'GET', marksPath(p, query))
  expect([query, res.status, res.status === 200 ? null : res.body]).toEqual([query, 200, null])
  return DesignMarks.parse(res.body).items
}

const enabled = () => true
const env = (): OddityFollowEnv => ({ ...codeCheckEnv(x.w.deps), notifier: createSpecsNotifier(x.w.deps.notifier) })
/** A push to main that GitHub tells of, and what follows from it. */
async function push(p: Project, files: Record<string, string | null>): Promise<FollowedOddities> {
  const { before, after } = await commit(files)
  const told = { orgId: x.A, repositoryId, provider: 'github', event: 'push', action: null, deliveryId: `m-${++deliveries}`, payload: { ref: 'refs/heads/main', before, after, repository: { default_branch: 'main' } } } as unknown as GitEvent
  expect(await oddityJobsForPush({ db: x.w.t.db, enabled }, told)).toContain(p.id)
  return followOddities(env(), x.A, { projectId: p.id, repositoryId })
}
const asked = async (p: Project, who: Person): Promise<Array<Record<string, unknown>>> =>
  ((await x.w.t.admin`select payload from notifications where user_id = ${who.userId} and type = 'specs.open_point.look_again' and payload ->> 'projectId' = ${p.id} order by created_at, id`) as Array<{ payload: Record<string, unknown> }>).map((r) => r.payload)

// ── at the right piece ──────────────────────────────────────────────────────

describe('ten marks', () => {
  /** The files of each, the boxes it stands at, and the design documents that say it: whether it is about them, and at which of their components. */
  const TEN: ReadonlyArray<[files: string[], boxes: string[], documents: Record<string, [isOfDocument: boolean, components: string[]]>]> = [
    [['services/checkout/src/clearing.ts'], ['Clearing job'], { 'clearing-job': [true, []] }],
    [['services/checkout/src/orders.ts'], ['Checkout service'], { 'checkout-service': [true, []] }],
    [['services/checkout/src/prices.ts'], ['Price check'], { 'checkout-service': [false, ['PriceCheck']] }],
    [['services/payments/src/charge.ts'], ['Payment gateway'], { 'payment-gateway': [true, []] }],
    [['services/payments/src/refund.ts'], ['Payment gateway'], { 'payment-gateway': [true, []] }],
    [['apps/web/src/pages/basket.tsx'], ['Web shop'], { 'web-shop': [true, []] }],
    [['apps/web/src/pages/home.tsx'], ['Web shop'], { 'web-shop': [true, []] }],
    [['services/checkout/src/orders.ts', 'services/payments/src/charge.ts'], ['Checkout service', 'Payment gateway'], { 'checkout-service': [true, []], 'payment-gateway': [true, []] }],
    [['scripts/release.sh'], [], { 'whole-system': [true, []] }],
    [['apps/web/src/index.ts'], [], { 'whole-system': [true, []] }],
  ]
  let s: Shop
  const made: OpenPoint[] = []
  beforeAll(async () => {
    s = await aShop({ guest: true })
    for (const [files] of TEN) made.push(await marked(s.p, files[0]!, { code: files.map((path) => ({ path, lineFrom: 2 })) }))
  }, 60_000)

  test('stand at the piece whose code they are in, all ten', async () => {
    const map = await mapOf(s.p)
    const names = new Map(map.boxes.map((b) => [b.id, b.name]))
    const at = new Map(map.marks.map((m) => [m.number, m.boxes.map((id) => names.get(id)!).sort()]))
    expect(made.map((m) => at.get(m.number))).toEqual(TEN.map(([, boxes]) => boxes))
    expect(map.marks).toHaveLength(10)
    expect(map.marks.find((m) => m.number === made[0]!.number)).toMatchObject({ title: made[0]!.title, why: 'The wombat shops count on it', verdict: 'keep', until: null, question: null, difference: null })
  })

  test('are in the design document of that piece, with their places, and in no other', async () => {
    for (const [name, id] of Object.entries(s.ids)) {
      const items = await beside(s.p, `documentId=${id}`)
      const expected = TEN.flatMap(([files, , documents], i) => (documents[name] ? [[made[i]!.number, ...documents[name], files]] : []))
      expect([name, items.map((m) => [m.number, m.isOfDocument, m.components, m.places.map((at) => at.path)]).sort()]).toEqual([name, expected.sort()])
    }
  })

  test('are on the page of the component', async () => {
    expect((await beside(s.p, 'component=PriceCheck')).map((m) => m.number)).toEqual([made[2]!.number])
    expect(await beside(s.p, 'component=BasketMerge')).toEqual([])
  })

  test('are in the brief of a work item that touches the file, whoever builds it', async () => {
    for (const [i, [files]] of TEN.entries()) {
      const { key } = await x.item(s.p, `Change ${i}`, { description: { purpose: `Touches \`${files[0]}\`` } })
      const { brief } = WorkItemDetail.parse(await x.ok(P.viewer, 'GET', `/work-items/${key}?include=brief`))
      expect([files[0], JSON.stringify(brief).includes(made[i]!.title)]).toEqual([files[0], true])
    }
  })

  test('a guest reads what must not be touched and why, and not where; others hear nothing', async () => {
    const query = `documentId=${s.ids['checkout-service']}`
    const own = await beside(s.p, query, P.editor)
    const guest = await beside(s.p, query, P.guest)
    expect(own.every((m) => m.places.length > 0 && !m.hasHiddenPlaces)).toBe(true)
    expect(guest).toEqual(own.map((m) => ({ ...m, places: [], hasHiddenPlaces: true })))
    // on the map they stand at the same pieces
    const at = async (who: Person) => (await mapOf(s.p, who)).marks.map((m) => [m.number, m.boxes])
    expect(await at(P.guest)).toEqual(await at(P.editor))
    expect(JSON.stringify(await mapOf(s.p, P.guest))).not.toContain(SHOP_REPOSITORY)
    for (const [who, status] of [[P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      const res = await x.w.call(who, 'GET', marksPath(s.p, query))
      expect([res.status, JSON.stringify(res.body).includes('wombat')]).toEqual([status, false])
    }
    // the same project asked for in the other organisation
    const theirs = await x.w.call(P.outsider, 'GET', marksPath(s.p, query).replace(x.A, x.c.orgB.id))
    expect([theirs.status, JSON.stringify(theirs.body).includes('wombat')]).toEqual([404, false])
  })

  test('who may not open the repository reads the words without the place', async () => {
    const setting = (is: boolean) => x.w.call(P.owner, 'PUT', `${x.org}/git/settings`, { agentReadsPersonAccess: is })
    expect((await setting(true)).status).toBe(200)
    try {
      const [first] = await beside(s.p, `documentId=${s.ids['clearing-job']}`)
      expect(first).toMatchObject({ title: made[0]!.title, why: 'The wombat shops count on it', places: [], hasHiddenPlaces: true })
    } finally {
      await setting(false)
    }
    expect((await beside(s.p, `documentId=${s.ids['clearing-job']}`))[0]).toMatchObject({ hasHiddenPlaces: false, places: [{ repository: SHOP_REPOSITORY, path: 'services/checkout/src/clearing.ts', lineFrom: 2, lineTo: 2, isGone: false }] })
  })

  test('what is asked must be one document or one component', async () => {
    for (const query of ['', 'documentId=x', `documentId=${s.ids['web-shop']}&component=Orders`, 'component=', `component=${'a'.repeat(500)}`]) expect([query, (await x.w.call(P.viewer, 'GET', marksPath(s.p, query))).status]).toEqual([query, 400])
    // of another project, or none
    expect(await beside(s.p, `documentId=${Bun.randomUUIDv7()}`)).toEqual([])
    expect(await beside(s.p, 'component=%3Cb%3Eno%3C%2Fb%3E')).toEqual([])
  })

  test('while the switch is off, there are none', async () => {
    await x.flag('specs.oddities', false)
    try {
      expect((await mapOf(s.p)).marks).toEqual([])
      expect(await beside(s.p, `documentId=${s.ids['checkout-service']}`)).toEqual([])
      expect((await mark(s.p, bodyOf('scripts/release.sh'))).body.error).toMatchObject({ details: { flag: 'specs.oddities' } })
    } finally {
      await x.flag('specs.oddities', true)
    }
  })
})

test('marked at a passage of a design without a file: it stands in that design and at its box, until somebody says that it is no more', async () => {
  const s = await aShop()
  const { id: other } = await x.document(s.p, { kind: 'steering', name: 'house-rules', title: 'House rules' })
  const link = (documentId: string) => ({ code: undefined, links: [{ documentId }], evenIfThere: true })
  const res = await mark(s.p, bodyOf('', link(s.ids['payment-gateway']!)))
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  const { point } = OpenPointDetail.parse(res.body)
  expect((await mark(s.p, bodyOf('', link(other)))).status).toBe(201)
  const map = await mapOf(s.p)
  expect(map.marks.map((m) => [m.number, m.boxes.map((id) => map.boxes.find((b) => b.id === id)!.name)])).toEqual([[point.number, ['Payment gateway']]])
  expect(await beside(s.p, `documentId=${s.ids['payment-gateway']}`)).toMatchObject([{ number: point.number, isOfDocument: true, components: [], places: [], hasHiddenPlaces: false }])
  expect(await beside(s.p, `documentId=${s.ids['checkout-service']}`)).toEqual([])
  expect(await beside(s.p, `documentId=${s.ids['whole-system']}`)).toEqual([])
  await decide(s.p, point, { outcome: 'reopened', reason: 'Look again' })
  await decide(s.p, (await detail(s.p, point.number)).point, { outcome: 'dismissed', reason: 'Nobody counts on it' })
  expect((await mapOf(s.p)).marks).toEqual([])
})

// ── marking ─────────────────────────────────────────────────────────────────

describe('"Mark as do not touch"', () => {
  test('is one call: added, decided, with who, why, who relies on it and until when', async () => {
    const { p, ids } = await aShop()
    const until = new Date(x.w.clock.now + 30 * DAY).toISOString().slice(0, 10)
    const point = await marked(p, 'services/checkout/src/clearing.ts', { reliedOnBy: 'The wombat stores', dueOn: until, ownerId: P.commenter.userId })
    expect(point).toMatchObject({ state: 'decided', verdict: 'keep', decision: { reason: 'The wombat shops count on it', by: P.editor.userId }, reliedOnBy: 'The wombat stores', dueOn: until })
    expect((await detail(p, point.number)).history.map((e) => e.event)).toEqual(['created', 'assigned', 'keep'])
    expect((await beside(p, `documentId=${ids['clearing-job']}`))[0]).toMatchObject({ number: point.number, until, verdict: 'keep' })
  })

  test('a Commenter names it without a decision, and hears that an Editor decides; a Viewer does neither', async () => {
    const { p } = await aShop()
    const body = bodyOf('scripts/release.sh', { code: [{ path: 'scripts/release.sh', lineFrom: 2 }] })
    expect((await mark(p, body, P.commenter)).status).toBe(403)
    expect(await x.ok(P.viewer, 'GET', `/spec-projects/${p.id}/open-points?kind=oddity`)).toMatchObject({ items: [] })
    const { keep: _, ...named } = body
    const res = await mark(p, named, P.commenter)
    expect([res.status, res.body?.error ?? null]).toEqual([201, null])
    expect([res.status, OpenPointDetail.parse(res.body).point]).toMatchObject([201, { state: 'open', verdict: null }])
    // it is on the map at once: what nobody has decided is not to be touched either
    expect((await mapOf(p)).marks).toMatchObject([{ verdict: null }])
    for (const [who, status] of [[P.viewer, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) expect((await mark(p, body, who)).status).toBe(status)
  })

  test('twice the same, and two people in the same second: one mark', async () => {
    const { p } = await aShop()
    const body = bodyOf('services/checkout/src/orders.ts')
    const both = await Promise.all([mark(p, body, P.editor), mark(p, { ...body, title: 'In other words' }, P.owner), mark(p, body, P.editor)])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409, 409])
    expect((await mapOf(p)).marks).toHaveLength(1)
    expect((await mark(p, body)).status).toBe(409)
  })

  test('without a reason, with one that is too long, for lines that are not there or for another kind it says what is wrong', async () => {
    const { p } = await aShop()
    const path = 'services/checkout/src/orders.ts'
    const wrong: Array<[Record<string, unknown>, number]> = [
      [{ keep: { reason: '  ' } }, 400], [{ keep: {} }, 400], [{ keep: { reason: 'a'.repeat(100_000) } }, 400], [{ kind: 'assumption', code: undefined }, 400], [{ dueOn: '2020-01-01' }, 400],
      [{ code: [{ path: 'no/such/file.ts' }] }, 422], [{ code: [{ path, lineFrom: 9_999 }] }, 422], [{ keep: { reason: 'a'.repeat(3_000_000) } }, 413],
    ]
    for (const [more, status] of wrong) {
      const res = await mark(p, bodyOf(path, more))
      expect([JSON.stringify(more).slice(0, 80), res.status]).toEqual([JSON.stringify(more).slice(0, 80), status])
    }
    expect((await mapOf(p)).marks).toEqual([])
  })

  test('decided that it is to be fixed: it goes from the map and the design, and the brief no longer says that it is kept', async () => {
    const { p, ids } = await aShop()
    const point = await marked(p, 'services/checkout/src/orders.ts')
    const { key } = await x.item(p, 'Orders', { description: { purpose: 'Touches `services/checkout/src/orders.ts`' } })
    const brief = async () => JSON.stringify(WorkItemDetail.parse(await x.ok(P.viewer, 'GET', `/work-items/${key}?include=brief`)).brief)
    expect(await brief()).toContain(`Kept on purpose: ${point.key}`)
    const open = OpenPointDetail.parse(await decide(p, point, { outcome: 'reopened', reason: 'It was looked at again' })).point
    // nobody decided: still not to be touched
    expect((await mapOf(p)).marks).toMatchObject([{ number: point.number, verdict: null }])
    await decide(p, open, { outcome: 'fix', reason: 'The wombat shops are closed', right: 'It counts from one' })
    expect((await mapOf(p)).marks).toEqual([])
    expect(await beside(p, `documentId=${ids['checkout-service']}`)).toEqual([])
    expect(await brief()).toContain(`To be fixed, and only where the item says so: ${point.key}`)
    expect(await brief()).not.toContain(`Kept on purpose: ${point.key}, ${point.title}`)
  })
})

// ── a push ──────────────────────────────────────────────────────────────────

describe('after a push', () => {
  const dir = () => `services/checkout/src/push-${++n}`
  const placeOf = async (p: Project, number: number) => (await detail(p, number)).point.code.map((c) => [c.path, c.lineFrom, c.lineTo])

  test('lines that move keep their mark where they are now, and nobody is asked', async () => {
    const { p, ids } = await aShop()
    const file = `${dir()}/a.ts`
    await commit({ [file]: code('Moves') })
    const point = await marked(p, file)
    expect(await push(p, { [file]: `// one\n// two\n// three\n${code('Moves')}` })).toEqual({ looked: 1, moved: 1, changed: 0, gone: 0, back: 0 })
    expect(await placeOf(p, point.number)).toEqual([[file, 5, 6]])
    expect((await beside(p, `documentId=${ids['checkout-service']}`))[0]!.places).toMatchObject([{ path: file, lineFrom: 5, lineTo: 6, isGone: false }])
    expect(await asked(p, P.editor)).toEqual([])
    // the same push once more
    expect(await followOddities(env(), x.A, { projectId: p.id, repositoryId })).toEqual({ looked: 0, moved: 0, changed: 0, gone: 0, back: 0 })
  })

  test('the numbers of a mainframe’s cards are no other code, and nobody is asked; a place that was read with them is followed too', async () => {
    const { p } = await aShop()
    const file = `${dir()}/ROUND.cbl`
    const program = ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. ROUND.', '       PROCEDURE DIVISION.', '           COMPUTE WS-FEE ROUNDED = WS-RAW / 7', '           ADD 1 TO WS-FEE.', '           GOBACK.']
    const numbered = (lines: string[]) => `${lines.map((l, i) => l.padEnd(72) + String((i + 1) * 100).padStart(8, '0')).join('\n')}\n`
    await commit({ [file]: `${program.join('\n')}\n` })
    const [point, old] = [await marked(p, file, { code: [{ path: file, lineFrom: 4, lineTo: 5 }] }), await marked(p, file, { code: [{ path: file, lineFrom: 5 }] })]
    await x.w.t.admin`update open_point_code c set lines = ${numbered(program).split('\n')[4]!} from open_points o where o.id = c.point_id and o.project_id = ${p.id} and o.number = ${old.number}`
    expect(await push(p, { [file]: numbered(program) })).toEqual({ looked: 2, moved: 0, changed: 0, gone: 0, back: 0 })
    expect(await push(p, { [file]: numbered(['      * T4711', ...program]) })).toEqual({ looked: 2, moved: 2, changed: 0, gone: 0, back: 0 })
    expect([await placeOf(p, point.number), await placeOf(p, old.number)]).toEqual([[[file, 5, 6]], [[file, 6, 6]]])
    expect(await asked(p, P.editor)).toEqual([])
    expect(await push(p, { [file]: numbered(program.map((l) => l.replace('/ 7', '/ 9'))) })).toEqual({ looked: 2, moved: 1, changed: 1, gone: 0, back: 0 })
    expect((await detail(p, point.number)).point.code[0]!.text).toBe('           COMPUTE WS-FEE ROUNDED = WS-RAW / 9\n           ADD 1 TO WS-FEE.')
  })

  test('a repository with another name is the same repository', async () => {
    const { p, ids } = await aShop()
    const point = await marked(p, 'services/checkout/src/orders.ts')
    await x.w.t.admin`update repositories set full_name = 'octo-org/the-shop' where id = ${repositoryId}`
    try {
      expect((await mapOf(p)).marks).toMatchObject([{ number: point.number, boxes: [ids['checkout-service']!] }])
      expect((await beside(p, `documentId=${ids['checkout-service']}`))[0]!.places).toMatchObject([{ repository: 'octo-org/the-shop' }])
    } finally {
      await x.w.t.admin`update repositories set full_name = ${SHOP_REPOSITORY} where id = ${repositoryId}`
    }
  })

  test('a file with another name is followed, a whole one too; so is the piece it stands at', async () => {
    const { p, ids } = await aShop()
    const [lines, whole] = [`${dir()}/lines.ts`, `${dir()}/whole.ts`]
    await commit({ [lines]: code('Lines'), [whole]: code('Whole') })
    const one = await marked(p, lines)
    const two = await marked(p, whole, { code: [{ path: whole }] })
    const to = [`services/payments/src/lines-${n}.ts`, `services/payments/src/whole-${n}.ts`] as const
    expect(await push(p, { [lines]: null, [to[0]]: code('Lines'), [whole]: null, [to[1]]: code('Whole') })).toMatchObject({ moved: 2, changed: 0, gone: 0 })
    expect([await placeOf(p, one.number), await placeOf(p, two.number)]).toEqual([[[to[0], 2, 3]], [[to[1], null, null]]])
    expect((await beside(p, `documentId=${ids['payment-gateway']}`)).map((m) => m.number).sort()).toEqual([one.number, two.number].sort())
    expect(await beside(p, `documentId=${ids['checkout-service']}`)).toEqual([])
  })

  test('lines that change: the mark has the new ones, its history says so, and who looks after it is asked once', async () => {
    const { p } = await aShop()
    const file = `${dir()}/a.ts`
    await commit({ [file]: code('Changes') })
    const point = await marked(p, file, { ownerId: P.commenter.userId })
    expect(await push(p, { [file]: code('Changes').replace('500 +', '750 +') })).toMatchObject({ changed: 1, gone: 0 })
    await followOddities(env(), x.A, { projectId: p.id, repositoryId })
    const now = await detail(p, point.number)
    expect(now.point.code[0]!.text).toContain('750 +')
    expect(now.history.at(-1)).toMatchObject({ event: 'code_changed', by: null, source: 'system' })
    expect(now.history.at(-1)!.body).toContain(`${file}, lines 2 to 3`)
    expect(await asked(p, P.commenter)).toEqual([{ projectId: p.id, projectKey: p.key, pointKey: point.key, why: 'code_changed', dueOn: null }])
    expect(await asked(p, P.editor)).toEqual([])
    // the answer of before still holds until they say something else
    expect((await mapOf(p)).marks).toMatchObject([{ number: point.number, verdict: 'keep', question: null }])
  })

  test('lines that go: it says so on the map, no builder is warned of them, and who added it is asked; they come back, and it is as before', async () => {
    const { p, ids } = await aShop()
    const file = `${dir()}/a.ts`
    await commit({ [file]: code('Goes') })
    const point = await marked(p, file)
    const { key } = await x.item(p, 'Goes', { description: { purpose: `Touches \`${file}\`` } })
    const brief = async () => JSON.stringify(WorkItemDetail.parse(await x.ok(P.viewer, 'GET', `/work-items/${key}?include=brief`)).brief)
    expect(await push(p, { [file]: null })).toMatchObject({ gone: 1, changed: 0 })
    expect((await mapOf(p)).marks).toMatchObject([{ number: point.number, question: 'code_gone', boxes: [ids['checkout-service']!] }])
    expect((await beside(p, `documentId=${ids['checkout-service']}`))[0]).toMatchObject({ question: 'code_gone', places: [{ path: file, isGone: true }] })
    expect((await detail(p, point.number)).history.at(-1)).toMatchObject({ event: 'code_gone' })
    expect(await asked(p, P.editor)).toMatchObject([{ pointKey: point.key, why: 'code_gone' }])
    expect(await brief()).not.toContain(point.title)
    // another push that has nothing to do with it asks nobody again
    await push(p, { [`${dir()}/other.ts`]: 'export const other = 1\n' })
    expect(await asked(p, P.editor)).toHaveLength(1)
    expect(await push(p, { [file]: `// back\n${code('Goes')}` })).toMatchObject({ back: 1, gone: 0 })
    expect((await mapOf(p)).marks).toMatchObject([{ question: null }])
    expect(await placeOf(p, point.number)).toEqual([[file, 3, 4]])
    expect(await brief()).toContain(point.title)
    expect(await asked(p, P.editor)).toHaveLength(1)
  })

  test('one that is to be fixed or was dismissed is not followed, and a project without any gets no job', async () => {
    const { p } = await aShop()
    const file = `${dir()}/a.ts`
    await commit({ [file]: code('Fixed') })
    const point = await marked(p, file)
    const open = OpenPointDetail.parse(await decide(p, point, { outcome: 'reopened', reason: 'It was looked at again' })).point
    await decide(p, open, { outcome: 'fix', reason: 'It is wrong', right: 'Count from one' })
    const { before, after } = await commit({ [file]: null })
    const told = { orgId: x.A, repositoryId, provider: 'github', event: 'push', action: null, deliveryId: `m-${++deliveries}`, payload: { ref: 'refs/heads/main', before, after, repository: { default_branch: 'main' } } } as unknown as GitEvent
    expect(await oddityJobsForPush({ db: x.w.t.db, enabled }, told)).not.toContain(p.id)
    expect(await followOddities(env(), x.A, { projectId: p.id, repositoryId })).toEqual({ looked: 0, moved: 0, changed: 0, gone: 0, back: 0 })
    expect(await asked(p, P.editor)).toEqual([])
  })

  test('one job for a push, however often GitHub says it; none for another branch, a tag, or while the switch is off', async () => {
    const { p } = await aShop()
    await marked(p, 'services/checkout/src/orders.ts')
    const { before, after } = await commit({ [`${dir()}/b.ts`]: 'export const b = 2\n' })
    const told = (over: Record<string, unknown> = {}) => ({ orgId: x.A, repositoryId, provider: 'github', event: 'push', action: null, deliveryId: `m-${++deliveries}`, payload: { ref: 'refs/heads/main', before, after, repository: { default_branch: 'main' }, ...over } }) as unknown as GitEvent
    const queue = createJobQueue(x.w.t.db)
    const jobs = async () => ((await x.w.t.admin`select count(*)::int as n from jobs where kind = 'specs.oddities.push' and payload ->> 'projectId' = ${p.id}`) as Array<{ n: number }>)[0]!.n
    for (const e of [told({ ref: 'refs/heads/work' }), told({ ref: 'refs/tags/v1' })]) expect(await oddityJobsForPush({ db: x.w.t.db, enabled, queue }, e)).toEqual([])
    expect(await oddityJobsForPush({ db: x.w.t.db, enabled: () => false, queue }, told())).toEqual([])
    expect(await jobs()).toBe(0)
    const e = told()
    await Promise.all([oddityJobsForPush({ db: x.w.t.db, enabled, queue }, e), oddityJobsForPush({ db: x.w.t.db, enabled, queue }, e)])
    await oddityJobsForPush({ db: x.w.t.db, enabled, queue }, e)
    expect(await jobs()).toBe(1)
  })

  test('a project whose system was switched off: its places stay as they were on that day, and nobody is asked; opened again, the next push follows them', async () => {
    const { p } = await aShop()
    const file = `${dir()}/a.ts`
    await commit({ [file]: code('Closed') })
    const point = await marked(p, file, { ownerId: P.commenter.userId })
    const before = (await detail(p, point.number)).point.code[0]!
    const open = await switchOff(x.w.t.admin, x.A, p.id)
    const pushed = await commit({ [file]: code('Closed').replace('500 +', '750 +') })
    const told = { orgId: x.A, repositoryId, provider: 'github', event: 'push', action: null, deliveryId: `m-${++deliveries}`, payload: { ref: 'refs/heads/main', ...pushed, repository: { default_branch: 'main' } } } as unknown as GitEvent
    expect(await oddityJobsForPush({ db: x.w.t.db, enabled }, told)).not.toContain(p.id)
    // one that was queued before that day
    expect(await followOddities(env(), x.A, { projectId: p.id, repositoryId })).toEqual({ looked: 0, moved: 0, changed: 0, gone: 0, back: 0 })
    expect((await detail(p, point.number)).point.code[0]).toEqual(before)
    expect(await asked(p, P.commenter)).toEqual([])
    await open()
    expect(await push(p, { [`${dir()}/b.ts`]: code('Other') })).toMatchObject({ changed: 1 })
    expect((await detail(p, point.number)).point.code[0]!.text).toContain('750 +')
    expect(await asked(p, P.commenter)).toHaveLength(1)
  })

  test('two runs at once write and ask once', async () => {
    const { p } = await aShop()
    const file = `${dir()}/a.ts`
    await commit({ [file]: code('Twice') })
    const point = await marked(p, file)
    await commit({ [file]: code('Twice').replace('500 +', '750 +') })
    const runs = await Promise.all([1, 2, 3].map(() => followOddities(env(), x.A, { projectId: p.id, repositoryId })))
    expect(runs.reduce((sum, r) => sum + r.changed, 0)).toBe(1)
    expect((await detail(p, point.number)).history.filter((e) => e.event === 'code_changed')).toHaveLength(1)
    expect(await asked(p, P.editor)).toHaveLength(1)
  })
})

// ── a day that is over ──────────────────────────────────────────────────────

describe('until a day', () => {
  const day = (i: number) => new Date(x.w.clock.now + i * DAY).toISOString().slice(0, 10)
  const remind = () => runDuePoints(openPointRemindersEnv(x.w.deps))

  test('the day itself still counts; the day after, who looks after it is asked once, and again for another day', async () => {
    const { p } = await aShop()
    const start = x.w.clock.now
    try {
      const last = day(3)
      const point = await marked(p, 'services/checkout/src/orders.ts', { dueOn: last, ownerId: P.commenter.userId })
      x.w.clock.now = start + 3 * DAY
      await remind()
      expect([await asked(p, P.commenter), (await mapOf(p)).marks[0]!.question]).toEqual([[], null])
      x.w.clock.now = start + 4 * DAY
      await remind()
      await remind()
      expect(await asked(p, P.commenter)).toEqual([{ projectId: p.id, projectKey: p.key, pointKey: point.key, why: 'date_over', dueOn: last }])
      expect((await mapOf(p)).marks).toMatchObject([{ question: 'date_over', until: last, verdict: 'keep' }])
      const next = day(2)
      const now = (await detail(p, point.number)).point
      await x.ok(P.editor, 'PATCH', `/spec-projects/${p.id}/open-points/${point.number}`, { updatedAt: now.updatedAt, dueOn: next })
      expect((await mapOf(p)).marks).toMatchObject([{ question: null, until: next }])
      x.w.clock.now += 3 * DAY
      await remind()
      expect((await asked(p, P.commenter)).map((a) => a.dueOn)).toEqual([last, next])
    } finally {
      x.w.clock.now = start
    }
  })

  test('without a day nobody is asked', async () => {
    const { p } = await aShop()
    const start = x.w.clock.now
    await marked(p, 'services/checkout/src/orders.ts')
    try {
      x.w.clock.now += 400 * DAY
      await remind()
      expect(await asked(p, P.editor)).toEqual([])
    } finally {
      x.w.clock.now = start
    }
  })
})
