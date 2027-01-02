/**
 * Published creations (SHW-3) on PostgreSQL: the routes of who publishes and of who comes to the page. The workspace's runner is a stand-in here
 * (`createFakeRunnerCalls`) that hands out a page in pieces as the real one does; the real one is in `apps/cloud-runner/src/__tests__/publications.test.ts`.
 *
 * - The whole way: look, publish, open, the file, a next version, back to the one before, a new address, unpublish; all of it while the workspace sleeps.
 * - Who may: the workspace's owner and editors; viewers read; whoever is not on it 404; administrators see and end; another organisation nothing.
 * - Whom it opens to: named people, the organisation, everybody with the link; the organisation's rules, sets of rules, its maker leaving, the time.
 * - What must not go out: a key that the runner found and one that it kept to itself; personal data that nobody looked at; a page that changed meanwhile.
 * - What visitors write: their rows, the limits, two at once, what the next version does with them.
 * - Unpublish and the time: files, rows and people are gone at once. The sweep. The switch.
 *
 * Neither a name in an address nor a word of a page reaches a log line, an audit row or a column that is not encrypted.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import {
  PUBLICATION_DAYS, PUBLICATION_LIMITS, PUBLICATION_NAME, type PublicationDetail, PUBLISHED_PAGE_TYPE, type PublishCreationRequest, type PublishedPage, type PublishedRowWrite,
} from '@nexgile/platform-client'
import { PUBLICATION_PIECE_BYTES, type PublicationMade, type PublicationsMakeArgs, type PublicationsPieceArgs, type PublicationsRows } from '@nexgile/platform-client/internal'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { sweepPublications } from '../src/modules/publications/index.ts'
import { PUBLICATIONS_FLAG } from '../src/modules/publications/service.ts'
import { PUBLICATION_KEPT_MS } from '../src/modules/publications/store.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { HOME, OFFICE, onlyFromOffice } from './helpers/address-list.ts'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { authHeaders } from './helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
/** In every page of this test: no log line and no audit row may hold it. */
const WORDS = `the-page-says-${randomBytes(6).toString('hex')}`

/** A creation in the workspace, as its runner sees it. */
interface Made {
  name: string
  type: string
  version: number
  html: string
  rows?: PublicationsRows
  declares?: string[]
  needs?: PublicationMade['needs']
  keys?: PublicationMade['keys']
  personal?: PublicationMade['personal']
}

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let runner: FakeRunnerCalls
let A = ''
let B = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider' | 'leaver', Person>
const { rows: flagRows, ...source } = staticFlagSource()
let flags: FlagService
const creations = new Map<string, Made>()
let appWith: (config?: Parameters<OrgsWorld['app']>[0] extends { config?: infer C } | undefined ? C : never) => WorldApp
/** The made-up provider of a model, what it was asked, and what it answers. */
let provider: ReturnType<typeof Bun.serve>
const asked: Array<{ messages: Array<{ role: string; content: unknown }>; max_tokens?: number }> = []
let answers: () => Response = () => new Response('', { status: 500 })
const names: string[] = []

const bytesOf = (one: Made) => ({ page: Buffer.from(one.html), rows: one.rows ? Buffer.from(JSON.stringify(one.rows)) : Buffer.alloc(0) })
const shaOf = (one: Made): string => {
  const { page, rows } = bytesOf(one)
  return createHash('sha256').update(page).update('\0').update(rows).digest('hex')
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'shw3')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(`shw3-colleague-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.stranger, 'editor')
  P.leaver = await w.signIn(`shw3-leaver-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.leaver, 'editor')
  flags = new FlagService({ env: 'test', source, logger: w.deps.logger })
  flagRows.set(PUBLICATIONS_FLAG, { enabled: true, percent: 100 })
  await flags.start()
  runner = createFakeRunnerCalls()
  provider = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (req) => { asked.push(await req.json() as (typeof asked)[number]); return answers() } })
  appWith = (config = {}) => w.app({
    config: { directModelFakeUrl: `http://127.0.0.1:${provider.port}/v1`, ...config },
    deps: { flags, objectStore: w.deps.objectStore, runnerCalls: { ...w.deps.runnerCalls, ...runner.deps }, rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }) },
  })
  app = appWith()
}, 120_000)

afterAll(async () => {
  const lines = [...w.lines, ...app.lines].join('\n')
  const audit = JSON.stringify(await w.t.admin`select action, details, target_id from audit_events where action like 'publication.%'`)
  const kept = JSON.stringify(await w.t.admin`select title, encode(address_hash, 'escape') as h, encode(address_encrypted, 'escape') as a, end_reason from publications`)
  expect(names.length).toBeGreaterThan(5)
  for (const secret of [WORDS, ...names]) {
    expect(lines).not.toContain(secret)
    expect(audit).not.toContain(secret)
    expect(kept).not.toContain(secret)
  }
  provider.stop(true)
  await w.close()
}, 60_000)

/** What the runner makes of a creation; a test puts another one in its place. */
let make: (args: PublicationsMakeArgs) => unknown
let piece: (args: PublicationsPieceArgs) => unknown
const makeIds = new Map<string, Made>()
beforeEach(async () => {
  flagRows.set(PUBLICATIONS_FLAG, { enabled: true, percent: 100 })
  await flags.refresh()
  w.clock.now += 120_000
  runner.calls.length = 0
  make = ({ creationId }) => {
    const one = creations.get(creationId)
    if (!one) return { state: 'none', problem: 'not_found' }
    const makeId = Bun.randomUUIDv7()
    const { page, rows } = bytesOf(one)
    makeIds.set(makeId, structuredClone(one))
    return {
      state: 'made', makeId, creationId, name: one.name, type: one.type, version: one.version, pageBytes: page.length, rowsBytes: rows.length, sha256: shaOf(one), keys: one.keys ?? [], personal: one.personal ?? [],
      declares: one.declares ?? [], needs: one.needs ?? [],
    }
  }
  piece = ({ makeId, file, offset }) => {
    const one = makeIds.get(makeId)
    return { base64: one ? bytesOf(one)[file].subarray(offset, offset + PUBLICATION_PIECE_BYTES).toString('base64') : null }
  }
  runner.onCall('publications:make', (args) => make(args[0] as PublicationsMakeArgs))
  runner.onCall('publications:piece', (args) => piece(args[0] as PublicationsPieceArgs))
  await w.t.admin`delete from publication_rules`
})

/** Time goes by, and everybody is still signed in. */
async function later(ms: number): Promise<void> {
  w.clock.now += ms
  const until = new Date(w.clock.now + 30 * DAY)
  await w.t.admin`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until}`
}

let n = 0
async function workspace(owner: Person = P.owner, state = 'stopped'): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`shw3-${++n}`}, ${owner.userId}, 'interactive', ${state === 'running' ? 'running' : 'stopped'}, ${state}, ${at}, 'fake', ${at})`
  for (const [who, role] of [[owner, 'owner'], [P.editor, 'editor'], [P.viewer, 'viewer']] as const) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${who.userId}, ${role}, ${owner.userId}, ${at}) on conflict do nothing`
  }
  return id
}
function creation(one: Partial<Made> = {}): string {
  const id = `creation-${++n}`
  creations.set(id, { name: `Shop figures ${n}`, type: 'page', version: 1, html: `<!doctype html><title>Shop</title><p>${WORDS} ${id}</p>`, ...one })
  return id
}
const next = (id: string, one: Partial<Made> = {}) => {
  const before = creations.get(id)!
  creations.set(id, { ...before, version: before.version + 1, html: `${before.html}<p>more</p>`, ...one })
}

const inWs = (ws: string, rest = '', org = A) => `/api/v1/orgs/${org}/workspaces/${ws}/publications${rest}`
const look = (who: Person | null, ws: string, creationId: string, more: object = {}) => app.call(who, 'POST', inWs(ws, '/look'), { creationId, ...more })
const publish = (who: Person | null, ws: string, creationId: string, more: Partial<PublishCreationRequest> = {}, org = A) => {
  const one = creations.get(creationId)
  return app.call(who, 'POST', inWs(ws, '', org), { creationId, version: one?.version ?? 1, sha256: one ? shaOf(one) : '0'.repeat(64), ...more })
}
const of = (who: Person | null, ws: string, creationId: string) => app.call(who, 'GET', `${inWs(ws)}?creationId=${creationId}`)
const get = (who: Person | null, id: string, org = A) => app.call(who, 'GET', `/api/v1/orgs/${org}/publications/${id}`)
const change = (who: Person | null, id: string, body: object, org = A) => app.call(who, 'PATCH', `/api/v1/orgs/${org}/publications/${id}`, body)
const end = (who: Person | null, id: string, org = A) => app.call(who, 'DELETE', `/api/v1/orgs/${org}/publications/${id}`)
const rules = (who: Person | null, body?: object) => app.call(who, body ? 'PUT' : 'GET', `/api/v1/orgs/${A}/publication-rules`, body)
/** What a visitor does: with an account, or without. */
const at = (who: Person | null, step: string, body: object) => app.call(who, 'POST', `/api/v1/${who ? 'me/' : ''}publications/${step}`, body)
const nameOf = (d: PublicationDetail): string => {
  const name = d.publication.url.slice(`${new URL(BASE).origin}/p/`.length)
  expect(name).toMatch(PUBLICATION_NAME)
  names.push(name)
  return name
}
async function out(who: Person, ws: string, creationId: string, more: Partial<PublishCreationRequest> = {}): Promise<{ id: string; name: string; detail: PublicationDetail }> {
  const a = await publish(who, ws, creationId, more)
  if (a.status !== 200 || a.body.state !== 'published') throw new Error(`publishing answered ${a.status} ${a.text}`)
  return { id: a.body.publication.id, name: nameOf(a.body), detail: a.body }
}
async function file(who: Person | null, name: string, version: number): Promise<{ status: number; text: string; headers: Headers }> {
  const res = await app.fetch(`${BASE}/api/v1/${who ? 'me/' : ''}publications/page`, {
    method: 'POST', body: JSON.stringify({ name, version }), headers: { 'content-type': 'application/json', ...(who ? authHeaders(who, new URL(BASE).origin) : { origin: new URL(BASE).origin }) },
  })
  return { status: res.status, text: await res.text(), headers: res.headers }
}
const opened = (a: Answer): PublishedPage => {
  if (a.status !== 200 || a.body.state !== 'open') throw new Error(`open answered ${a.status} ${a.text}`)
  return a.body.page
}
const audit = (id: string) => w.t.admin<Array<{ action: string; details: Record<string, unknown> }>>`select action, details from audit_events where target_id = ${id} order by id`
const objects = async (): Promise<number> => Number((await w.t.admin`select count(*)::int as n from objects where class = 'published_page' and state = 'ready'`)[0]!.n)

describe('the whole way', () => {
  test('look, publish, open it with the workspace asleep, a next version, back, unpublish', async () => {
    const ws = await workspace()
    const id = creation()
    const before = await objects()
    expect((await of(P.editor, ws, id)).body).toEqual({ detail: null, may: { audiences: ['people', 'org'], days: PUBLICATION_DAYS, asksModel: false, change: true, end: true } })

    const seen = await look(P.editor, ws, id)
    expect(seen.body).toEqual({
      state: 'ready', look: { creationId: id, name: creations.get(id)!.name, type: 'page', version: 1, sizeBytes: Buffer.byteLength(creations.get(id)!.html), sha256: shaOf(creations.get(id)!), keys: [], personal: [], needs: [], keepsData: false, isOut: false },
    })
    const one = await out(P.editor, ws, id, { revision: 0 })
    expect(one.detail.publication).toMatchObject({
      workspaceId: ws, creationId: id, type: 'page', audience: 'org', opensTo: 'org', people: [], visitorsWrite: false, version: 1, visitors: 0, linkVisits: 0, openedAt: null, revision: 1, createdBy: { userId: P.editor.userId },
      expiresAt: new Date(w.clock.now + PUBLICATION_DAYS * DAY).toISOString(),
    })
    expect(one.detail.versions).toMatchObject([{ n: 1, publishedBy: { userId: P.editor.userId } }])
    expect((await look(P.editor, ws, id)).body.look.isOut).toBe(true)

    // Nothing asks the workspace from here on
    runner.calls.length = 0
    const page = opened(await at(P.stranger, 'open', { name: one.name }))
    expect(page).toMatchObject({ title: creations.get(id)!.name, version: 1, organization: c.orgA.name, declares: [], mayWrite: false, asksModel: false, rowsRev: 1, manage: null })
    expect(page.by).toBe((await w.t.admin`select display_name from users where id = ${P.editor.userId}`)[0]!.display_name)
    const got = await file(P.stranger, one.name, 1)
    expect([got.status, got.text]).toEqual([200, creations.get(id)!.html])
    expect(got.headers.get('content-type')).toBe(PUBLISHED_PAGE_TYPE)
    expect(got.headers.get('cache-control')).toBe('no-store')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(opened(await at(P.editor, 'open', { name: one.name })).manage).toEqual({ orgId: A, publicationId: one.id })
    await file(P.editor, one.name, 1)
    await file(P.stranger, one.name, 1)
    expect(runner.calls).toHaveLength(0)
    expect((await get(P.editor, one.id)).body.publication).toMatchObject({ visitors: 1, linkVisits: 0, openedAt: new Date(w.clock.now).toISOString() })

    // The address stays with the next version, and what was chosen too
    next(id)
    expect((await look(P.owner, ws, id)).body.look).toMatchObject({ version: 2, isOut: false })
    const two = await out(P.owner, ws, id, { revision: 1 })
    expect([two.id, two.name, two.detail.publication.version, two.detail.versions.map((v) => v.n)]).toEqual([one.id, one.name, 2, [2, 1]])
    expect(two.detail.publication.createdBy?.userId).toBe(P.editor.userId)
    const stale = await file(P.stranger, one.name, 1)
    expect([stale.status, JSON.parse(stale.text).error.details]).toEqual([409, { reason: 'other_version', version: 2 }])
    expect((await file(P.stranger, one.name, 2)).text).toBe(creations.get(id)!.html)

    const back = await change(P.editor, one.id, { revision: two.detail.publication.revision, version: 1 })
    expect([back.status, back.body.publication.version, back.body.versions.map((v: { n: number }) => v.n)]).toEqual([200, 1, [2, 1]])
    expect((await file(P.stranger, one.name, 1)).status).toBe(200)

    // Before the end both files are there, after it neither they nor the address are
    expect(await objects()).toBe(before + 2)
    expect((await end(P.owner, one.id)).body).toEqual({ ended: true })
    expect((await end(P.owner, one.id)).body).toEqual({ ended: true })
    expect(await objects()).toBe(before)
    for (const who of [P.stranger, P.editor, P.owner, null]) {
      expect((await at(who, 'open', { name: one.name })).status).toBe(404)
      expect((await file(who, one.name, 1)).status).toBe(404)
      expect((await at(who, 'rows', { name: one.name })).status).toBe(404)
    }
    expect((await of(P.editor, ws, id)).body.detail).toBeNull()
    expect((await audit(one.id)).map(({ action }) => action)).toEqual(['publication.published', 'publication.published', 'publication.changed', 'publication.ended'])

    // Published again, it is another address
    const again = await out(P.editor, ws, id, { revision: 0 })
    expect(again.id).not.toBe(one.id)
    expect(again.name).not.toBe(one.name)
    expect((await at(P.stranger, 'open', { name: one.name })).status).toBe(404)
  })

  test('a page of several pieces, an emoji in its name, and the same version published again with other data', async () => {
    const ws = await workspace()
    const id = creation({ name: '📊 Umsätze "Q4" <b>', html: `<!doctype html><p>${WORDS}</p>${'x'.repeat(PUBLICATION_PIECE_BYTES * 2 + 17)}` })
    const one = await out(P.owner, ws, id)
    expect(runner.calls.filter((call) => call.channel === 'publications:piece')).toHaveLength(3)
    expect(opened(await at(P.viewer, 'open', { name: one.name })).title).toBe('📊 Umsätze "Q4" <b>')
    expect((await file(P.viewer, one.name, 1)).text).toBe(creations.get(id)!.html)
    const before = await objects()
    creations.set(id, { ...creations.get(id)!, html: `${WORDS} other` })
    expect((await look(P.owner, ws, id)).body.look).toMatchObject({ version: 1, isOut: false })
    const again = await out(P.owner, ws, id)
    expect([again.id, again.detail.versions.length]).toEqual([one.id, 1])
    expect((await file(P.viewer, one.name, 1)).text).toBe(`${WORDS} other`)
    expect(await objects()).toBe(before)
  })

  test('two who publish at the same moment make one page', async () => {
    const ws = await workspace()
    const id = creation()
    const answers = await Promise.all([publish(P.owner, ws, id), publish(P.editor, ws, id), publish(P.owner, ws, id)])
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
    expect(new Set(answers.map((a) => a.body.publication.url)).size).toBe(1)
    nameOf(answers[0]!.body)
    expect(Number((await w.t.admin`select count(*)::int as n from publications where workspace_id = ${ws}`)[0]!.n)).toBe(1)
    // With what each of them saw before, the second one learns that there is a page by now
    const other = creation()
    const both = await Promise.all([publish(P.owner, ws, other, { revision: 0 }), publish(P.editor, ws, other, { revision: 0, audience: 'people', people: [P.viewer.userId] })])
    expect(both.map((a) => a.status).toSorted()).toEqual([200, 409])
    expect(both.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'changed_meanwhile' })
  })

  test('21 versions: the oldest goes, with its file', async () => {
    const ws = await workspace()
    const id = creation()
    const before = await objects()
    let last = await out(P.owner, ws, id)
    for (let i = 0; i < PUBLICATION_LIMITS.versions; i++) {
      next(id, { html: `<p>${WORDS} ${i}` })
      w.clock.now += 3_000
      last = await out(P.owner, ws, id)
    }
    expect(last.detail.versions.map((v) => v.n)).toEqual(Array.from({ length: PUBLICATION_LIMITS.versions }, (_, i) => 21 - i))
    expect(await objects()).toBe(before + PUBLICATION_LIMITS.versions)
    expect((await change(P.owner, last.id, { revision: last.detail.publication.revision, version: 1 })).body.error.details).toEqual({ reason: 'version_gone' })
  })

  test('a new address: the one before opens nothing', async () => {
    const ws = await workspace()
    const one = await out(P.owner, ws, creation())
    const a = await change(P.owner, one.id, { revision: 1, newAddress: true })
    const name = nameOf(a.body)
    expect(name).not.toBe(one.name)
    expect((await at(P.stranger, 'open', { name: one.name })).status).toBe(404)
    expect((await at(P.stranger, 'open', { name })).status).toBe(200)
    expect((await audit(one.id)).at(-1)!.details).toMatchObject({ new_address: true })
  })
})

describe('who may publish', () => {
  test('viewers read, others see nothing, administrators end what they may not change', async () => {
    const ws = await workspace()
    const id = creation()
    expect((await publish(P.viewer, ws, id)).status).toBe(403)
    expect((await look(P.viewer, ws, id)).status).toBe(403)
    for (const who of [P.stranger, P.admin, P.outsider]) expect([(await publish(who, ws, id)).status, (await look(who, ws, id)).status, (await of(who, ws, id)).status]).toEqual([404, 404, 404])
    expect((await publish(null, ws, id)).status).toBe(401)
    expect(runner.calls).toHaveLength(0)

    const one = await out(P.owner, ws, id)
    const seen = await of(P.viewer, ws, id)
    expect([seen.status, seen.body.detail.publication.id, seen.body.may]).toEqual([200, one.id, { audiences: [], days: PUBLICATION_DAYS, asksModel: false, change: false, end: false }])
    for (const who of [P.viewer, P.stranger, P.outsider]) {
      expect([(await get(who, one.id)).status, (await change(who, one.id, { revision: 1, days: 3 })).status, (await end(who, one.id)).status]).toEqual([404, 404, 404])
    }
    expect((await get(P.outsider, one.id, B)).status).toBe(404)
    expect((await end(P.outsider, one.id, B)).status).toBe(404)
    // Neither a colleague nor a visitor counts as a manager
    expect(opened(await at(P.viewer, 'open', { name: one.name })).manage).toBeNull()

    const byAdmin = await get(P.admin, one.id)
    expect([byAdmin.status, byAdmin.body.may]).toEqual([200, { audiences: [], days: PUBLICATION_DAYS, asksModel: false, change: false, end: true }])
    expect((await change(P.admin, one.id, { revision: 1, audience: 'people', people: [P.admin.userId] })).body.error.details).toEqual({ reason: 'cannot_change' })
    expect((await end(P.admin, one.id)).status).toBe(200)
    expect((await at(P.owner, 'open', { name: one.name })).status).toBe(404)
  })

  test('tokens: a person\'s own with the scope publishes, a service token and one without it do not', async () => {
    const ws = await workspace()
    const id = creation()
    const body = () => ({ creationId: id, version: 1, sha256: shaOf(creations.get(id)!) })
    const token = async (scopes: string[], service?: 'editor' | 'admin') => mintToken(w, A, P.owner, scopes, service ? { service } : {})
    expect((await callWith(app, await token(['workspaces:read']), 'POST', inWs(ws), body())).status).toBe(403)
    const service = await callWith(app, await token(['workspaces:read', 'workspaces:write'], 'editor'), 'POST', inWs(ws), body())
    expect([service.status, service.body.error.details?.reason]).toEqual([403, 'person_needed'])
    const mine = await callWith(app, await token(['workspaces:write']), 'POST', inWs(ws), body())
    expect([mine.status, mine.body.state]).toEqual([200, 'published'])
    const name = nameOf(mine.body)
    const [published] = await w.t.admin`select actor_type from audit_events where target_id = ${mine.body.publication.id}`
    expect(published!.actor_type).toBe('api_token')
    expect((await callWith(app, await token(['workspaces:read']), 'GET', `/api/v1/orgs/${A}/publications`)).status).toBe(200)
    // The rules and what a visitor does take a person at a browser
    expect((await callWith(app, await token(['workspaces:read', 'workspaces:write']), 'GET', `/api/v1/orgs/${A}/publication-rules`)).status).toBe(401)
    expect((await callWith(app, await token(['workspaces:read']), 'POST', '/api/v1/me/publications/open', { name })).status).toBe(401)
  })

  test('the switch: nothing is published and nothing opens, and what is out can be ended', async () => {
    const ws = await workspace()
    const id = creation()
    const one = await out(P.owner, ws, id, {})
    flagRows.set(PUBLICATIONS_FLAG, { enabled: false })
    await flags.refresh()
    expect((await publish(P.owner, ws, id)).status).toBe(403)
    expect((await at(P.owner, 'open', { name: one.name })).status).toBe(404)
    expect((await file(P.owner, one.name, 1)).status).toBe(404)
    expect((await end(P.owner, one.id)).status).toBe(200)
  })
})

describe('what must not go out', () => {
  test('a key: the runner says so, or the platform finds it itself; nothing is kept', async () => {
    const ws = await workspace()
    const before = await objects()
    const said = await publish(P.owner, ws, creation({ keys: [{ label: 'an access key', line: 3 }] }))
    expect([said.status, said.body.error.details]).toEqual([409, { reason: 'key_found', keys: [{ label: 'an access key', line: 3 }] }])
    const key = `AKIA${'Q7ZP2LMX9RTB4WNC'}`
    for (const one of [{ html: `<p>${WORDS}</p><script>const id = "${key}"</script>` }, { rows: [{ name: 'notes', rows: [{ id: 'a', data: { text: key }, updatedAt: '2027-01-01T00:00:00.000Z', by: 'user' as const }] }], declares: ['db'] }]) {
      const found = await publish(P.owner, ws, creation(one))
      expect([found.status, found.body.error.details.reason]).toEqual([409, 'key_found'])
      expect(found.text).not.toContain(key)
    }
    expect(await objects()).toBe(before)
  })

  test('personal data goes out only after somebody looked at it', async () => {
    const ws = await workspace()
    const id = creation({ personal: [{ kind: 'email', count: 2, lines: [4, 9] }] })
    const refused = await publish(P.owner, ws, id)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'personal_data', personal: [{ kind: 'email', count: 2, lines: [4, 9] }] }])
    const one = await out(P.owner, ws, id, { hasSeenPersonalData: true })
    expect((await audit(one.id))[0]!.details).toMatchObject({ personal_data: true, first: true })
  })

  test('another page than the one that was looked at', async () => {
    const ws = await workspace()
    const id = creation()
    const { sha256 } = (await look(P.owner, ws, id)).body.look
    next(id)
    expect((await publish(P.owner, ws, id, { version: 1, sha256 })).body.error.details).toEqual({ reason: 'changed_meanwhile' })
    // The runner's file is gone, or is not what it said
    piece = () => ({ base64: null })
    expect((await publish(P.owner, ws, id)).body.error.details).toEqual({ reason: 'changed_meanwhile' })
    piece = ({ file, offset }) => ({ base64: Buffer.alloc(bytesOf(creations.get(id)!)[file].length - offset, 'z').toString('base64') })
    expect([(await publish(P.owner, ws, id)).status]).toEqual([503])
    piece = () => ({ base64: 'AAAA' })
    expect([(await publish(P.owner, ws, id)).status]).toEqual([503])
    expect((await of(P.owner, ws, id)).body.detail).toBeNull()
  })

  test('what the workspace answers when there is no page, and when it is not there', async () => {
    const ws = await workspace()
    const id = creation()
    for (const [problem, status, reason] of [['not_found', 404, undefined], ['not_built', 409, 'not_built'], ['unreadable', 409, 'unreadable'], ['too_large', 409, 'too_large'], ['disk_full', 409, 'disk_full']] as const) {
      make = () => ({ state: 'none', problem })
      const a = await look(P.owner, ws, id)
      expect([a.status, a.body.error.details?.reason]).toEqual([status, reason])
    }
    const fail = (err: RunnerCallError) => { make = () => { throw err } }
    fail(new RunnerCallError('workspace_unavailable', 'asleep', 'asleep'))
    expect((await look(P.owner, ws, id, { wake: false })).body).toEqual({ state: 'asleep' })
    expect(runner.calls.at(-1)!.wake).toBe(false)
    fail(new RunnerCallError('workspace_unavailable', 'starting', 'starting'))
    expect((await look(P.owner, ws, id)).body).toEqual({ state: 'starting' })
    expect((await publish(P.owner, ws, id)).body).toEqual({ state: 'starting' })
    fail(new RunnerCallError('refused', 'no such channel', 'CHANNEL_NOT_FOUND'))
    expect((await look(P.owner, ws, id)).body.error.details.reason).toBe('workspace_outdated')
    fail(new RunnerCallError('workspace_unavailable', 'no', 'failed'))
    expect((await look(P.owner, ws, id)).body.error.details.reason).toBe('workspace_unavailable')
    make = () => ({ state: 'made', name: 'half an answer' })
    expect((await look(P.owner, ws, id)).status).toBe(503)
    // The upload breaks in the middle: nothing is out, and the next try works
    const before = await objects()
    make = ({ creationId }) => ({ ...(makeOf(creationId)) })
    piece = () => { throw new RunnerCallError('disconnected', 'gone', null) }
    expect((await publish(P.owner, ws, id)).body).toEqual({ state: 'starting' })
    expect([await objects(), (await of(P.owner, ws, id)).body.detail]).toEqual([before, null])
    piece = ({ file, offset }) => ({ base64: bytesOf(creations.get(id)!)[file].subarray(offset).toString('base64') })
    await out(P.owner, ws, id)
  })
  const makeOf = (creationId: string) => {
    const one = creations.get(creationId)!
    const { page, rows } = bytesOf(one)
    return { state: 'made', makeId: Bun.randomUUIDv7(), creationId, name: one.name, type: one.type, version: one.version, pageBytes: page.length, rowsBytes: rows.length, sha256: shaOf(one), keys: [], personal: [], declares: [], needs: [] }
  }
})

describe('whom it opens to', () => {
  test('named people; the others of the organisation learn whom to ask; strangers nothing', async () => {
    const ws = await workspace()
    const id = creation()
    expect((await publish(P.owner, ws, id, { audience: 'people' })).status).toBe(400)
    expect((await publish(P.owner, ws, id, { audience: 'people', people: [P.outsider.userId] })).status).toBe(400)
    expect((await publish(P.owner, ws, id, { audience: 'org', people: [P.stranger.userId] })).status).toBe(400)
    const one = await out(P.owner, ws, id, { audience: 'people', people: [P.stranger.userId, P.stranger.userId] })
    expect(one.detail.publication.people.map((p) => p.userId)).toEqual([P.stranger.userId])
    expect((await file(P.stranger, one.name, 1)).status).toBe(200)
    expect(opened(await at(P.editor, 'open', { name: one.name })).title).toBeTruthy()
    for (const who of [P.viewer, P.admin]) {
      const a = await at(who, 'open', { name: one.name })
      expect(a.body).toMatchObject({ state: 'ask', organization: c.orgA.name })
      expect([(await file(who, one.name, 1)).status, (await at(who, 'rows', { name: one.name })).status]).toEqual([404, 404])
    }
    for (const who of [P.outsider, null]) expect((await at(who, 'open', { name: one.name })).status).toBe(404)
    // Another list, and back to the whole organisation
    const other = await change(P.owner, one.id, { revision: 1, people: [P.viewer.userId] })
    expect(other.body.publication.people.map((p: { userId: string }) => p.userId)).toEqual([P.viewer.userId])
    expect((await at(P.stranger, 'open', { name: one.name })).body.state).toBe('ask')
    expect((await change(P.owner, one.id, { revision: 1, audience: 'org' })).body.error.details).toEqual({ reason: 'changed_meanwhile' })
    expect((await change(P.owner, one.id, { revision: 2, audience: 'org' })).body.publication).toMatchObject({ audience: 'org', people: [] })
    expect((await at(P.stranger, 'open', { name: one.name })).body.state).toBe('open')
  })

  test('everybody with the link: only when an administrator allows it, and no names for them', async () => {
    const ws = await workspace()
    const id = creation()
    const refused = await publish(P.owner, ws, id, { audience: 'link' })
    expect([refused.status, refused.body.error.details]).toEqual([403, { reason: 'reach', audiences: ['people', 'org'] }])
    expect((await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = 'authz.denied' order by occurred_at desc, id desc limit 1`)[0]).toEqual({ actor_id: P.owner.userId, details: expect.objectContaining({ action: 'publication.publish', reason: 'reach' }) })
    expect((await rules(P.editor)).status).toBe(403)
    expect((await rules(P.admin, { reach: 'link', days: 30, asksModel: false })).body).toEqual({ rules: { reach: 'link', days: 30, asksModel: false }, revision: 1, heldBack: 0 })
    const one = await out(P.owner, ws, id, { audience: 'link', days: 300 })
    expect(one.detail.publication.expiresAt).toBe(new Date(w.clock.now + 30 * DAY).toISOString())
    for (const who of [null, P.outsider]) {
      const page = opened(await at(who, 'open', { name: one.name }))
      expect([page.by, page.manage, page.organization]).toEqual([null, null, c.orgA.name])
      expect((await file(who, one.name, 1)).text).toBe(creations.get(id)!.html)
    }
    expect(opened(await at(P.viewer, 'open', { name: one.name })).by).toBeTruthy()
    expect((await get(P.owner, one.id)).body.publication).toMatchObject({ linkVisits: 2, visitors: 0 })

    // Held back at once, for whoever comes next; and open again when it is allowed again
    const held = await rules(P.admin, { reach: 'org', days: 30, asksModel: false, revision: 1 })
    expect(held.body).toMatchObject({ revision: 2, heldBack: 1 })
    expect((await rules(P.admin, { reach: 'org', days: 30, asksModel: false, revision: 1 })).status).toBe(409)
    expect((await at(null, 'open', { name: one.name })).status).toBe(404)
    expect((await at(P.stranger, 'open', { name: one.name })).status).toBe(200)
    expect((await get(P.owner, one.id)).body.publication).toMatchObject({ audience: 'link', opensTo: 'org' })
    await rules(P.admin, { reach: 'nobody', days: 30, asksModel: false })
    expect((await at(P.stranger, 'open', { name: one.name })).body.state).toBe('ask')
    expect((await publish(P.owner, ws, id)).body.error.details).toEqual({ reason: 'reach', audiences: [] })
    await rules(P.admin, { reach: 'link', days: 7, asksModel: false })
    expect((await at(null, 'open', { name: one.name })).status).toBe(200)
    // Fewer days hold for what is out, too
    expect((await get(P.owner, one.id)).body.publication.expiresAt).toBe(new Date(w.clock.now + 7 * DAY).toISOString())
    expect((await w.t.admin`select details from audit_events where action = 'publication.rules_changed' and org_id = ${A} order by id desc limit 1`)[0]!.details).toEqual({ reach: 'link', days: 7, asks_model: false, held_back: 0 })
  })

  test('its maker leaves: the organisation still reads it, strangers do not, an administrator ends it', async () => {
    await rules(P.admin, { reach: 'link', days: 90, asksModel: false })
    const ws = await workspace(P.leaver)
    const id = creation()
    const one = await out(P.leaver, ws, id, { audience: 'link' })
    expect((await at(null, 'open', { name: one.name })).status).toBe(200)
    await w.t.admin`delete from workspace_access where user_id = ${P.leaver.userId} and org_id = ${A}`
    await w.t.admin`delete from memberships where user_id = ${P.leaver.userId} and org_id = ${A}`
    expect((await at(null, 'open', { name: one.name })).status).toBe(404)
    expect((await at(P.leaver, 'open', { name: one.name })).status).toBe(404)
    const page = opened(await at(P.stranger, 'open', { name: one.name }))
    expect(page.by).toBeNull()
    expect((await get(P.admin, one.id)).body.publication).toMatchObject({ audience: 'link', opensTo: 'org' })
    expect((await get(P.leaver, one.id)).status).toBe(404)
    // A colleague who may work in the workspace goes on with it, for the organisation
    expect((await get(P.editor, one.id)).body.may).toMatchObject({ change: true, audiences: ['people', 'org'] })
    expect((await end(P.admin, one.id)).status).toBe(200)
  })

  test('the workspace is deleted: the page stays, its maker and administrators end it', async () => {
    const ws = await workspace(P.stranger)
    const one = await out(P.stranger, ws, creation())
    // It is being deleted, then its row is gone
    for (const step of [w.t.admin`update workspaces set desired_state = 'deleted' where id = ${ws}`, w.t.admin`delete from workspaces where id = ${ws}`]) {
      await step
      expect((await file(P.viewer, one.name, 1)).status).toBe(200)
      const mine = await get(P.stranger, one.id)
      expect([mine.body.publication.workspaceId, mine.body.may.change, mine.body.may.end]).toEqual([null, true, true])
    }
    expect((await get(P.editor, one.id)).status).toBe(404)
    expect((await change(P.stranger, one.id, { revision: 1, audience: 'people', people: [P.viewer.userId] })).status).toBe(200)
    expect((await end(P.stranger, one.id)).status).toBe(200)
  })

  test('its time is over: it opens nothing from that moment, and the sweep takes it away', async () => {
    const ws = await workspace()
    const id = creation()
    const before = await objects()
    const one = await out(P.owner, ws, id, { days: 1 })
    await later(DAY - 1000)
    expect((await at(P.stranger, 'open', { name: one.name })).status).toBe(200)
    await later(1000)
    for (const who of [P.stranger, P.owner]) expect((await at(who, 'open', { name: one.name })).status).toBe(404)
    expect((await get(P.owner, one.id)).status).toBe(404)
    expect((await of(P.owner, ws, id)).body.detail).toBeNull()
    expect((await sweepPublications(app.deps)).ended).toBeGreaterThanOrEqual(1)
    expect(await objects()).toBe(before)
    expect((await audit(one.id)).at(-1)).toMatchObject({ action: 'publication.ended', details: { reason: 'expired' } })
    await later(PUBLICATION_KEPT_MS + 1000)
    expect((await sweepPublications(app.deps)).deleted).toBeGreaterThanOrEqual(1)
    expect(await w.t.admin`select 1 from publications where id = ${one.id}`).toHaveLength(0)
    // Prolonged in time, and published again after it ended by itself before the sweep came
    const two = await out(P.owner, ws, id, { days: 1 })
    expect((await change(P.owner, two.id, { revision: 1, days: 10 })).body.publication.expiresAt).toBe(new Date(w.clock.now + 10 * DAY).toISOString())
    await later(11 * DAY)
    expect((await change(P.owner, two.id, { revision: 2, days: 10 })).body.error.details).toEqual({ reason: 'ended' })
    const three = await out(P.owner, ws, id, { revision: 0 })
    expect(three.id).not.toBe(two.id)
  })
})

describe('what is kept with it', () => {
  const row = (id: string, data: unknown, by: 'agent' | 'user' = 'agent') => ({ id, data: data as never, updatedAt: '2027-01-01T00:00:00.000Z', by })
  const keeps = (rows: PublicationsRows, more: Partial<Made> = {}) => creation({ declares: ['artifact', 'db'], rows, ...more })
  const texts = async (who: Person | null, name: string) => {
    const a = await at(who, 'rows', { name })
    return Object.fromEntries((a.body.collections as Array<{ name: string; rows: Array<{ id: string; data: unknown }> }>).map(({ name, rows }) => [name, rows.map(({ id, data }) => [id, data])]))
  }
  const write = (who: Person | null, name: string, writes: PublishedRowWrite[]) => at(who, 'write', { name, writes })

  test('visitors read it; they write when that is switched on; the next version leaves alone what they did', async () => {
    await rules(P.admin, { reach: 'link', days: 90, asksModel: false })
    const ws = await workspace()
    const id = keeps([{ name: 'notes', rows: [row('b', { text: 'two' }), row('a', { text: 'one' }), row('c', { text: 'three' })] }, { name: 'plan', rows: [row('x', [1, 2])] }])
    expect((await publish(P.owner, ws, creation(), { visitorsWrite: true })).status).toBe(400)
    const one = await out(P.owner, ws, id, { audience: 'link' })
    expect(one.detail.publication).toMatchObject({ keepsData: true, visitorsWrite: false })
    expect(await texts(P.stranger, one.name)).toEqual({ notes: [['b', { text: 'two' }], ['a', { text: 'one' }], ['c', { text: 'three' }]], plan: [['x', [1, 2]]] })
    for (const who of [P.stranger, P.owner, null]) expect((await write(who, one.name, [{ op: 'add', collection: 'notes', data: 'hello' }])).body.error.details).toEqual({ reason: 'read_only' })

    expect((await change(P.owner, one.id, { revision: 1, visitorsWrite: true })).body.publication.visitorsWrite).toBe(true)
    const rev = opened(await at(P.stranger, 'open', { name: one.name })).rowsRev
    const added = await write(P.stranger, one.name, [
      { op: 'add', collection: 'notes', data: { text: 'mine' } }, { op: 'update', collection: 'notes', id: 'a', data: { done: true } }, { op: 'delete', collection: 'notes', id: 'b' }, { op: 'delete', collection: 'notes', id: 'never-was' },
    ])
    expect([added.status, added.body.rev, added.body.ids.length]).toEqual([200, rev + 1, 1])
    const mine = added.body.ids[0] as string
    expect((await texts(null, one.name)).notes).toEqual([['a', { text: 'one', done: true }], ['c', { text: 'three' }], [mine, { text: 'mine' }]])
    expect((await at(P.stranger, 'rows', { name: one.name, rev: rev + 1 })).body).toEqual({ rev: rev + 1, collections: null })
    const seen = (await at(P.viewer, 'rows', { name: one.name, rev })).body.collections[0].rows
    expect(seen.find((r: { id: string }) => r.id === mine)).toMatchObject({ by: 'user', person: { name: expect.any(String) } })
    // Without an account: a note of a stranger, and no names
    expect((await write(null, one.name, [{ op: 'set', collection: 'notes', id: 'guest', data: { text: 'hi' } }])).status).toBe(200)
    expect((await at(null, 'rows', { name: one.name })).body.collections[0].rows.every((r: { person: unknown }) => r.person === null)).toBe(true)
    expect((await audit(one.id)).filter(({ action }) => action === 'publication.rows_written').map(({ details }) => details)).toEqual([{ writes: 3, without_account: false }, { writes: 1, without_account: true }])

    // The next version: the creation changed c, dropped plan, and still has b, which a visitor deleted
    next(id, { rows: [{ name: 'notes', rows: [row('b', { text: 'two again' }), row('a', { text: 'one again' }), row('c', { text: 'three, better' }), row('d', { text: 'four' })] }] })
    await out(P.owner, ws, id)
    const notes = Object.fromEntries((await texts(P.stranger, one.name)).notes as Array<[string, unknown]>)
    expect(notes).toEqual({ a: { text: 'one', done: true }, c: { text: 'three, better' }, d: { text: 'four' }, [mine]: { text: 'mine' }, guest: { text: 'hi' } })
    expect((await texts(P.stranger, one.name)).plan).toBeUndefined()
    // It went with the page
    await end(P.owner, one.id)
    expect(await w.t.admin`select 1 from publication_rows where publication_id = ${one.id}`).toHaveLength(0)
  })

  test('all of a batch or none; two at once; what is too large, too deep, or a key', async () => {
    const ws = await workspace()
    const one = await out(P.owner, ws, keeps([{ name: 'votes', rows: [row('list', [1]), row('n', { yes: 0 })] }]), { visitorsWrite: true })
    const bad = async (writes: PublishedRowWrite[], status: number, reason?: string) => {
      const a = await write(P.stranger, one.name, [{ op: 'add', collection: 'votes', data: 'first' }, ...writes])
      expect([a.status, reason === undefined ? undefined : a.body.error.details.reason]).toEqual([status, reason])
    }
    await bad([{ op: 'update', collection: 'votes', id: 'nobody', data: { a: 1 } }], 409, 'no_such_row')
    await bad([{ op: 'update', collection: 'votes', id: 'list', data: { a: 1 } }], 400, 'bad_request')
    await bad([{ op: 'add', collection: 'votes', data: 'x'.repeat(PUBLICATION_LIMITS.rowBytes) }], 422, 'too_large')
    await bad([{ op: 'add', collection: 'votes', data: JSON.parse('['.repeat(40) + ']'.repeat(40)) }], 400, 'bad_request')
    await bad([{ op: 'add', collection: 'votes', data: JSON.parse('['.repeat(9000) + ']'.repeat(9000)) }], 400)
    await bad([{ op: 'add', collection: 'votes', data: `AKIA${'Q7ZP2LMX9RTB4WNC'}` }], 400, 'bad_request')
    await bad([{ op: 'add', collection: 'votes', data: 'a\u0000b' }], 400, 'bad_request')
    await bad([{ op: 'add', collection: '../x', data: 1 }], 400)
    await bad([{ op: 'set', collection: 'votes', id: '__proto__' } as never], 400)
    expect((await write(P.stranger, one.name, Array.from({ length: 21 }, () => ({ op: 'add' as const, collection: 'votes', data: 1 })))).status).toBe(400)
    expect(Object.keys(await texts(P.stranger, one.name))).toEqual(['votes'])
    expect((await texts(P.stranger, one.name)).votes).toHaveLength(2)

    const names = await write(P.stranger, one.name, [{ op: 'set', collection: 'votes', id: '__proto__', data: { constructor: 1 } }, { op: 'update', collection: 'votes', id: 'new', data: { a: 1 }, create: true }])
    expect(names.status).toBe(200)
    expect((await texts(P.stranger, one.name)).votes).toContainEqual(['__proto__', { constructor: 1 }])
    // Twelve people write at the same moment: nobody's is lost
    const before = opened(await at(P.stranger, 'open', { name: one.name })).rowsRev
    await Promise.all(Array.from({ length: 12 }, (_, i) => write([P.stranger, P.viewer, P.admin][i % 3]!, one.name, [{ op: 'add', collection: 'together', data: i }])))
    expect(((await texts(P.stranger, one.name)).together as unknown[][]).map(([, data]) => data as number).toSorted((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i))
    expect(opened(await at(P.stranger, 'open', { name: one.name })).rowsRev).toBe(before + 12)
  })

  test('4 MB in all, and what was deleted makes room', async () => {
    const ws = await workspace()
    const one = await out(P.owner, ws, keeps([]), { visitorsWrite: true })
    const big = 'x'.repeat(60 * 1024)
    let full: Answer | null = null
    let ids: string[] = []
    for (let i = 0; i < 6 && !full; i++) {
      const a = await write(P.stranger, one.name, Array.from({ length: 15 }, () => ({ op: 'add' as const, collection: 'c', data: big })))
      if (a.status === 200) ids = a.body.ids
      else full = a
    }
    expect([full?.status, full?.body.error.details.reason]).toEqual([422, 'too_large'])
    const [{ bytes, sum }] = (await w.t.admin`select rows_bytes as bytes, (select sum(bytes)::int from publication_rows where publication_id = p.id) as sum from publications p where id = ${one.id}`) as unknown as [{ bytes: number; sum: number }]
    expect(bytes).toBe(sum)
    expect(bytes).toBeLessThanOrEqual(PUBLICATION_LIMITS.rowsBytes)
    expect((await write(P.stranger, one.name, ids.map((id) => ({ op: 'delete' as const, collection: 'c', id })))).status).toBe(200)
    expect((await write(P.stranger, one.name, [{ op: 'add', collection: 'c', data: big }])).status).toBe(200)
  })
})

describe('the list', () => {
  test('one\'s own, or all for administrators; searched and in pages', async () => {
    const ws = await workspace(P.stranger)
    const made = []
    for (let i = 0; i < 3; i++) made.push(await out(P.stranger, ws, creation({ name: `Listed 100% ${i}` })))
    await out(P.editor, ws, creation({ name: 'Listed by the editor' }))
    const list = async (who: Person, query = '') => app.call(who, 'GET', `/api/v1/orgs/${A}/publications${query}`)
    const mine = await list(P.stranger, '?search=100%25')
    expect([mine.body.total, mine.body.mayAll, mine.body.nextCursor]).toEqual([3, false, null])
    expect(mine.body.publications.map((p: { id: string }) => p.id)).toEqual(made.map((m) => m.id).toReversed())
    expect(mine.body.publications[0]).toMatchObject({ workspaceName: expect.stringContaining('shw3-'), opensTo: 'org' })
    expect((await list(P.stranger, '?whose=all')).status).toBe(403)
    expect((await list(P.stranger, '?search=listed')).body.total).toBe(3)
    const all = await list(P.admin, '?whose=all&search=listed')
    expect([all.body.total, all.body.mayAll]).toEqual([4, true])
    expect((await list(P.admin)).body.total).toBe(0)
    expect((await app.call(P.outsider, 'GET', `/api/v1/orgs/${A}/publications`)).status).toBe(404)
    expect((await list(P.admin, '?whose=all&cursor=nonsense')).status).toBe(400)
    // More than a page: every one once, and those of the same moment too
    for (let i = 0; i < 50; i += 5) await Promise.all(Array.from({ length: 5 }, () => out(P.stranger, ws, creation({ name: 'Many' })))).then(() => { w.clock.now += 15_000 })
    const one = (await list(P.stranger)).body
    const two = (await list(P.stranger, `?cursor=${encodeURIComponent(one.nextCursor)}`)).body
    expect([one.publications.length, one.total, two.nextCursor]).toEqual([50, 53, null])
    expect(new Set([...one.publications, ...two.publications].map((p: { id: string }) => p.id)).size).toBe(53)
  })
})

describe('the other switches of the organisation', () => {
  const flag = async (key: string, on: boolean) => {
    if (on) flagRows.set(key, { enabled: true, percent: 100 })
    else flagRows.delete(key)
    await flags.refresh()
  }

  test('a set of rules holds back whoever it is for, from the moment on when it is given', async () => {
    await rules(P.admin, { reach: 'link', days: 90, asksModel: false })
    const ws = await workspace()
    const id = creation()
    const [mine, theirs] = [await out(P.owner, ws, id, { audience: 'link' }), await out(P.editor, ws, creation(), { audience: 'link' })]
    await flag('cloud.rule_sets', true)
    try {
      const made = await app.call(P.admin, 'POST', `/api/v1/orgs/${A}/rule-sets`, { name: 'Strict', rules: { sharing: 'people' } })
      expect(made.status).toBe(201)
      const group = Bun.randomUUIDv7()
      await w.t.admin`insert into org_groups (id, org_id, name, created_by) values (${group}, ${A}, 'Outside help', ${P.owner.userId})`
      await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A}, ${group}, ${P.editor.userId})`
      expect((await app.call(P.admin, 'POST', `/api/v1/orgs/${A}/rule-sets/${made.body.id}/places`, { to: [{ kind: 'group', id: group }] })).status).toBeLessThan(300)
      expect([(await at(null, 'open', { name: mine.name })).status, (await at(null, 'open', { name: theirs.name })).status]).toEqual([200, 404])
      expect((await at(P.stranger, 'open', { name: theirs.name })).body.state).toBe('ask')
      expect((await of(P.editor, ws, id)).body.may.audiences).toEqual(['people'])
      expect((await of(P.owner, ws, id)).body.may.audiences).toEqual(['people', 'org', 'link'])
      // What the owner publishes goes as far as the owner may; a colleague who is held back moves it no further
      expect((await change(P.editor, mine.id, { revision: 1, audience: 'org' })).body.error.details.reason).toBe('reach')
      expect((await change(P.editor, mine.id, { revision: 1, days: 4 })).body.publication).toMatchObject({ audience: 'link', opensTo: 'link' })
      expect((await publish(P.editor, ws, creation())).body.error.details.reason).toBe('reach')
      // Also not with another page at the same address: a next version, or an earlier one brought back
      next(id)
      const two = await publish(P.editor, ws, id)
      expect([two.status, two.body.error.details]).toEqual([403, { reason: 'reach', audiences: ['people'] }])
      expect((await at(null, 'open', { name: mine.name })).body.page.version).toBe(1)
      expect((await publish(P.owner, ws, id)).status).toBe(200)
      const back = async (body: object) => change(P.editor, mine.id, { revision: (await get(P.owner, mine.id)).body.publication.revision, version: 1, ...body })
      expect((await back({})).body.error.details.reason).toBe('reach')
      expect((await at(null, 'open', { name: mine.name })).body.page.version).toBe(2)
      // For as few as they may publish for, they bring one out
      expect((await back({ audience: 'people', people: [P.owner.userId] })).body.publication).toMatchObject({ audience: 'people', version: 1 })
    } finally {
      await flag('cloud.rule_sets', false)
    }
    expect((await at(null, 'open', { name: theirs.name })).status).toBe(200)
  })

  test('an own role publishes when it may change files, and not without', async () => {
    const ws = await workspace()
    await w.t.admin`update workspace_access set role = 'editor' where workspace_id = ${ws} and user_id = ${P.viewer.userId}`
    const roleId = Bun.randomUUIDv7()
    const status = async (rights: string[]) => {
      await w.t.admin`delete from org_roles where org_id = ${A}`
      await w.t.admin`insert into org_roles (org_id, id, name, rights, known) values (${A}, ${roleId}, 'Publishes', ${rights}, ${rights})`
      await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A}, gen_random_uuid(), ${roleId}, ${P.viewer.userId})`
      const a = await publish(P.viewer, ws, creation())
      if (a.status === 200) nameOf(a.body)
      return a.status
    }
    try {
      await flag('cloud.own_roles', true)
      expect([await status(['cowork.files.change']), await status(['cowork.threads.start']), await status(['cowork.approve', 'cowork.merge'])]).toEqual([200, 403, 403])
    } finally {
      await flag('cloud.own_roles', false)
      await w.t.admin`delete from org_roles where org_id = ${A}`
    }
  })

  test('the list of networks holds for strangers with the link, too', async () => {
    await rules(P.admin, { reach: 'link', days: 90, asksModel: false })
    const one = await out(P.owner, await workspace(), creation(), { audience: 'link' })
    const via = appWith({ trustProxyHops: 1 })
    const from = (who: Person | null, ip: string) => via.call(who, 'POST', `/api/v1/${who ? 'me/' : ''}publications/open`, { name: one.name }, { 'x-forwarded-for': ip })
    await flag('cloud.ip_list', true)
    await onlyFromOffice(w, A, 'on', [via])
    try {
      expect([(await from(null, OFFICE)).status, (await from(null, HOME)).status, (await from(P.outsider, HOME)).status, (await from(P.stranger, HOME)).status, (await from(P.stranger, OFFICE)).status]).toEqual([200, 403, 403, 403, 200])
    } finally {
      await flag('cloud.ip_list', false)
      await onlyFromOffice(w, A, null, [via])
    }
  })

  test('a suspended organisation shows nothing', async () => {
    await rules(P.admin, { reach: 'link', days: 90, asksModel: false })
    const one = await out(P.owner, await workspace(), creation(), { audience: 'link' })
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${A}`
    try {
      expect([(await at(null, 'open', { name: one.name })).status, (await at(P.stranger, 'open', { name: one.name })).status, (await file(null, one.name, 1)).status]).toEqual([404, 404, 404])
    } finally {
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A}`
    }
    expect((await at(null, 'open', { name: one.name })).status).toBe(200)
  })

  test('two copies of the service: what one of them ends, the other one does not open', async () => {
    const one = await out(P.owner, await workspace(), creation())
    const copy = appWith()
    const there = () => copy.call(P.stranger, 'POST', '/api/v1/me/publications/open', { name: one.name })
    expect((await there()).status).toBe(200)
    await end(P.owner, one.id)
    expect((await there()).status).toBe(404)
  })

  test('a personal space: its person alone, and the link when they allow it themselves', async () => {
    const made = await app.call(P.stranger, 'POST', '/api/v1/me/personal-space')
    const space = made.body.org.id as string
    const ws = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
      values (${ws}, ${space}, 'own', ${P.stranger.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${ws}, ${space}, ${P.stranger.userId}, 'owner', ${P.stranger.userId}, ${now})`
    const id = creation()
    const a = await publish(P.stranger, ws, id, {}, space)
    expect([a.status, a.body.publication?.audience]).toEqual([200, 'org'])
    const name = nameOf(a.body)
    expect((await at(P.stranger, 'open', { name })).body.page.manage).toEqual({ orgId: space, publicationId: a.body.publication.id })
    for (const who of [P.owner, null]) expect((await at(who, 'open', { name })).status).toBe(404)
    expect((await app.call(P.stranger, 'PUT', `/api/v1/orgs/${space}/publication-rules`, { reach: 'link', days: 30, asksModel: false })).status).toBe(200)
    expect((await change(P.stranger, a.body.publication.id, { revision: 1, audience: 'link' }, space)).status).toBe(200)
    // The name of a personal space says nothing to somebody else
    for (const who of [P.owner, null]) expect(opened(await at(who, 'open', { name })).organization).toBeNull()
  })

  test('whoever signs out, is barred or loses the right in the middle does nothing more', async () => {
    const going = await w.signIn(`shw3-going-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, going, 'editor')
    const ws = await workspace(going)
    const id = creation()
    const one = await out(going, ws, id)
    next(id)
    await w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${ws} and user_id = ${going.userId}`
    expect([(await look(going, ws, id)).status, (await publish(going, ws, id)).status]).toEqual([403, 403])
    await w.t.admin`update workspace_access set role = 'owner' where workspace_id = ${ws} and user_id = ${going.userId}`
    await w.t.admin`update users set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${going.userId}`
    try {
      for (const a of [await publish(going, ws, id), await change(going, one.id, { revision: 1, days: 3 }), await end(going, one.id), await at(going, 'open', { name: one.name })]) expect([401, 403]).toContain(a.status)
    } finally {
      await w.t.admin`update users set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${going.userId}`
    }
    // Signed out: nothing with an account, and the routes without one say what they say to anybody
    for (const a of [await publish(null, ws, id), await get(null, one.id), await end(null, one.id), await app.call(null, 'POST', '/api/v1/me/publications/open', { name: one.name })]) expect(a.status).toBe(401)
    expect((await at(null, 'open', { name: one.name })).status).toBe(404)
    expect((await get(P.admin, one.id)).body.publication).toMatchObject({ version: 1, revision: 1 })
  })
})

describe('a body that is not right', () => {
  test('is refused by each route with a sentence that names the field, and changes nothing', async () => {
    const ws = await workspace()
    const id = creation()
    const one = await out(P.owner, ws, id)
    const sha256 = shaOf(creations.get(id)!)
    const url = `/api/v1/orgs/${A}/publications/${one.id}`
    const name = one.name
    /** Each: a body that is right but for one field, and that field. */
    const wrong: Array<[method: string, path: string, body: unknown, field: string]> = [
      ['POST', inWs(ws, '/look'), {}, 'creationId'], ['POST', inWs(ws, '/look'), { creationId: '../../etc' }, 'creationId'], ['POST', inWs(ws, '/look'), { creationId: id, wake: 'yes' }, 'wake'],
      ['POST', inWs(ws), { version: 1, sha256 }, 'creationId'], ['POST', inWs(ws), { creationId: id, version: 0, sha256 }, 'version'], ['POST', inWs(ws), { creationId: id, version: 1, sha256: 'x' }, 'sha256'],
      ['POST', inWs(ws), { creationId: id, version: 1, sha256, audience: 'public' }, 'audience'], ['POST', inWs(ws), { creationId: id, version: 1, sha256, days: 366 }, 'days'], ['POST', inWs(ws), { creationId: id, version: 1, sha256, secret: 1 }, 'secret'],
      ['PATCH', url, {}, 'revision'], ['PATCH', url, { revision: '1' }, 'revision'], ['PATCH', url, { revision: 1, people: 'all' }, 'people'], ['PATCH', url, { revision: 1, days: 1.5 }, 'days'], ['PATCH', url, { revision: 1, url: 'x' }, 'url'],
      ['PUT', `/api/v1/orgs/${A}/publication-rules`, { reach: 'world', days: 30, asksModel: false }, 'reach'], ['PUT', `/api/v1/orgs/${A}/publication-rules`, { reach: 'org', days: 0, asksModel: false }, 'days'],
      ['POST', '/api/v1/me/publications/open', {}, 'name'], ['POST', '/api/v1/me/publications/open', { name: 'short' }, 'name'], ['POST', '/api/v1/publications/open', { name: `${name}x` }, 'name'],
      ['POST', '/api/v1/me/publications/page', { name }, 'version'], ['POST', '/api/v1/publications/page', { name, version: -1 }, 'version'], ['POST', '/api/v1/me/publications/rows', { name, rev: 'new' }, 'rev'], ['POST', '/api/v1/publications/rows', { name, rev: 'new' }, 'rev'],
      ['POST', '/api/v1/me/publications/write', { name, writes: [] }, 'writes'], ['POST', '/api/v1/me/publications/write', { name, writes: [{ op: 'drop', collection: 'a' }] }, 'writes'],
      ['POST', '/api/v1/publications/write', { name, writes: [{ op: 'add', collection: '../a', data: 1 }] }, 'collection'], ['POST', '/api/v1/me/publications/ask', { name, prompt: '' }, 'prompt'],
    ]
    for (const [method, path, body, field] of wrong) {
      const a = await app.call(path.startsWith('/api/v1/publications/') ? null : P.owner, method, path, body)
      expect([method, path, field, a.status, JSON.stringify(a.body.error).includes(field)]).toEqual([method, path, field, 400, true])
    }
    const large = await at(P.owner, 'write', { name, writes: [{ op: 'add', collection: 'a', data: 'x'.repeat(3_000_000) }] })
    expect(large.status).toBe(413)
    const text = await app.fetch(`${BASE}/api/v1/me/publications/open`, { method: 'POST', body: '{"name":', headers: { 'content-type': 'application/json', ...authHeaders(P.owner, new URL(BASE).origin) } })
    expect(text.status).toBe(400)
    expect((await get(P.owner, one.id)).body.publication).toMatchObject({ version: 1, revision: 1, audience: 'org' })
  })
})

describe('a page that asks a model', () => {
  const streams = (delta: object, end: 'stop' | 'length') => () => {
    const line = (data: unknown) => `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
    const chunk = (over: object) => ({ id: 'one', object: 'chat.completion.chunk', created: 1, model: 'x', ...over })
    return new Response(
      line(chunk({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] })) + line(chunk({ choices: [{ index: 0, delta: {}, finish_reason: end }] }))
        + line(chunk({ choices: [], usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 } })) + line('[DONE]'), { headers: { 'content-type': 'text/event-stream' } })
  }
  const says = (text: string) => streams({ content: text }, 'stop')
  const question = (who: Person | null, name: string, prompt = 'Which shop sold most?') => at(who, 'ask', { name, prompt, system: 'Answer in one word.', maxTokens: 50 })

  test('in the name of who published it, for people of the organisation, when both switches are on', async () => {
    answers = says('Hamburg')
    const ws = await workspace()
    const id = creation({ needs: ['model'], declares: ['ai'] })
    expect((await publish(P.owner, ws, id, { asksModel: true })).body.error.details).toEqual({ reason: 'asks_model' })
    await rules(P.admin, { reach: 'link', days: 90, asksModel: true })
    expect((await publish(P.owner, ws, creation(), { asksModel: true })).status).toBe(400)
    const one = await out(P.owner, ws, id, { asksModel: true, audience: 'link' })
    // No connection to a provider yet
    expect((await question(P.stranger, one.name)).body.error.details).toEqual({ reason: 'no_model' })
    await w.t.admin`
      insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, model_details, key_ciphertext, key_last4)
      values (${Bun.randomUUIDv7()}, ${A}, 'own', 'Our key', 'pi', 'deepseek', '["deepseek-v4-flash"]'::jsonb, 'deepseek-v4-flash', '{}'::jsonb, ${Buffer.from('x')}, 'abcd')`
    expect(opened(await at(P.stranger, 'open', { name: one.name })).asksModel).toBe(true)
    const a = await question(P.stranger, one.name)
    expect([a.status, a.body]).toEqual([200, { text: 'Hamburg' }])
    expect(JSON.stringify(asked.at(-1)!.messages)).toContain('Which shop sold most?')
    expect(JSON.stringify(asked.at(-1)!.messages)).toContain('Answer in one word.')
    // As in the app: the model learns that a page asks, and gets no key
    expect(JSON.stringify(asked.at(-1)!.messages)).toContain('<page_request>')
    const calledTimes = asked.length
    expect((await question(P.stranger, one.name, `Is AKIA${'Q7ZP2LMX9RTB4WNC'} still good?`)).status).toBe(400)
    expect(asked.length).toBe(calledTimes)
    answers = says(' ')
    const empty = await question(P.stranger, one.name)
    expect([empty.status, empty.body.error.details]).toEqual([503, { reason: 'empty' }])
    // the page said how much an answer may have: a model that only thought is not asked again with more
    const before = asked.length
    answers = streams({ reasoning_content: 'Well. ' }, 'length')
    const thought = await question(P.stranger, one.name)
    expect([thought.status, thought.body.error.details, asked.length - before]).toEqual([503, { reason: 'empty' }, 1])
    const used = await w.t.admin`select user_id, source from usage_events where org_id = ${A} and source = 'published_page' limit 1`
    expect(used[0]).toMatchObject({ user_id: P.owner.userId })

    // Neither strangers nor whoever is in another organisation, and nobody any more when one of the switches goes off
    expect(opened(await at(null, 'open', { name: one.name })).asksModel).toBe(false)
    expect((await question(P.outsider, one.name)).status).toBe(403)
    expect((await question(null, one.name)).status).toBe(404)
    answers = () => new Response('{"error":{"message":"overloaded"}}', { status: 503 })
    expect((await question(P.stranger, one.name)).status).toBe(503)
    await rules(P.admin, { reach: 'link', days: 90, asksModel: false })
    const calls = asked.length
    expect((await question(P.stranger, one.name)).body.error.details).toEqual({ reason: 'no_model' })
    expect(opened(await at(P.stranger, 'open', { name: one.name })).asksModel).toBe(false)
    expect(asked.length).toBe(calls)
  })

  test('200 questions a day for one page', async () => {
    answers = says('yes')
    await rules(P.admin, { reach: 'org', days: 90, asksModel: true })
    const one = await out(P.owner, await workspace(), creation({ needs: ['model'], declares: ['ai'] }), { asksModel: true })
    for (let i = 0; i < PUBLICATION_LIMITS.asksPerDay; i++) await app.deps.rateLimitStore.hit(`publications:ask:${one.id}`, PUBLICATION_LIMITS.asksPerDay, 86_400)
    const a = await question(P.stranger, one.name)
    expect([a.status, a.body.error.details.reason]).toEqual([429, 'asks_of_a_day'])
  })
})
