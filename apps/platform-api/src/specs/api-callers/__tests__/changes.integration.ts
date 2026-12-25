/**
 * IMP-4 on PostgreSQL: logs, callers by hand, and what a change does to those who call an API, through the real routes. The
 * world is that of `callers.integration.ts`.
 *
 * - a breaking change names those it touches: the caller that reads a removed field and not the one that does not; an added
 *   optional field is no breaking change; what clients have is the newest release, then an approval, then the repository's file;
 * - a log: its callers by route and day, the days it covers, a route that nobody called for 13 months; a column of people is
 *   refused by its name; each other fault;
 * - callers by hand, whose contact stands beside a caller of a log; the plan of a change, and the approval that asks for one;
 * - rights, another organisation, code a person cannot open, the kill switch (guests and people with a part of a project: areas.integration.ts).
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API_CALLER_LIMITS, ImpactApis, SpecApprovals, type ApiCallers } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { closeSpecsContracts } from '../../contracts/runner.ts'
import { purgeSpecs } from '../../jobs.ts'
import { putMember } from '../../store.ts'
import { apiWorld, csv, readServices, shopApi, touchedBy, type ApiWorld } from './world.ts'

setDefaultTimeout(60_000)

let a: ApiWorld
let viewer: Person

beforeAll(async () => {
  a = await apiWorld('apc')
  const { w, A } = a.x
  viewer = await w.signIn(`apc-viewer-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, viewer, 'editor')
  await w.t.db.withOrg(A, (tx) => putMember(tx, a.x.sctx, a.x.ownerActor, a.projectId, viewer.userId, 'viewer'), { userId: a.x.owner.userId })
  await a.runs()
}, 180_000)

afterAll(async () => {
  closeSpecsContracts()
  await a?.closeWithout(['OrdersGateway', 'src/api/orders', 'warehouse-sync', 'Partner Portal', 'partners@shop.test', 'Tell them twice', 'gateway-eu', 'v2.4 of spring'])
}, 60_000)

let today = 0
beforeEach(() => {
  // the hourly limit of new specs starts again
  today = a.x.w.clock.now += 3_601_000
})

const code = (res: { status: number; body: any }) => `${res.status} ${res.body?.error?.code ?? ''} ${res.body?.error?.details?.reason ?? ''}`.trim()
const route = (c: ApiCallers, id: string) => c.routes.find((r) => r.id === id)!
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
/** So many days ago. */
const day = (back = 0) => dayOf(today - back * 86_400_000)
/** The same day so many months ago. */
const months = (back: number) => {
  const at = new Date(today)
  at.setUTCDate(1)
  at.setUTCMonth(at.getUTCMonth() - back)
  return dayOf(at.getTime())
}
const HEAD = ['Route', 'Client', 'Requests', 'Last call']
const byHand = (id: string, body: Record<string, unknown>, who: Person | null = a.x.owner) => a.x.call(who, 'POST', `/contracts/${id}/callers/by-hand`, { name: 'Partner Portal', contact: 'partners@shop.test', routes: [], ...body })
const plan = (id: string, body: Record<string, unknown> = {}, who: Person | null = a.x.owner) => a.x.call(who, 'PUT', `/contracts/${id}/plan`, { version: 'v2.4 of spring', due: day(-30), told: ['Partner Portal'], changeIds: [], ...body })

describe('a change and those it touches', () => {
  /** An API that was approved, looked at, and has a contract in the next spec. */
  async function changed(text: string) {
    const first = await a.anApi()
    expect((await a.approveDesign(first.specId)).status).toBe(200)
    const next = await a.nextOf(first.name, text)
    await a.look(next.id)
    return next
  }

  test('removing a field that one caller reads is reported with that caller', async () => {
    const { id } = await changed(shopApi({ without: ['total'] }))
    const result = await a.compare(id)
    expect([result.state, result.base!.kind, result.breaking]).toEqual(['compared', 'approved', 1])
    expect(touchedBy(result.callers)).toEqual([{ reach: { kind: 'field', name: 'total' }, inside: 1, maybe: 1, outside: 0, calls: ['yes shop/invoicing', 'maybe shop/web'] }])
    expect(result.callers!.changes[0]!.calls[0]).toMatchObject({ route: 'GET /orders/{orderId}', file: 'src/main/java/shop/invoicing/OrdersGateway.java', line: 15 })
    // the web shop reads the state, the invoicing service does not
    const state = await changed(shopApi({ without: ['state'] }))
    expect(touchedBy((await a.compare(state.id)).callers)!.map((c) => c.calls)).toEqual([['yes shop/web', 'maybe shop/invoicing']])
    // a route that goes touches each of its callers
    const gone = await changed(shopApi().replace(/ {2}\/orders\/\{orderId\}:[\s\S]*?(?=components:)/, ''))
    expect(touchedBy((await a.compare(gone.id)).callers)!.map((c) => [c.reach.kind, c.inside, c.maybe])).toEqual([['route', 2, 0], ['route', 0, 0]])
  })

  test('a call that is only perhaps one of this API may break, and does not break for certain', async () => {
    a.runner.onCall('codebaseIndex:apiCalls', async (args) => {
      const answer = await readServices(args)
      return answer.state === 'answered' ? { ...answer, calls: answer.calls.map((c) => ({ ...c, isSure: !c.file.endsWith('.java') })) } : answer
    })
    try {
      const gone = await changed(shopApi().replace(/ {2}\/orders\/\{orderId\}:[\s\S]*?(?=components:)/, ''))
      expect(touchedBy((await a.compare(gone.id)).callers)![0]).toMatchObject({ reach: { kind: 'route' }, inside: 1, maybe: 1, calls: ['yes shop/web', 'maybe shop/invoicing'] })
    } finally {
      a.runner.onCall('codebaseIndex:apiCalls', readServices)
    }
  })

  test('adding an optional field is not reported as breaking', async () => {
    const { id, specId } = await changed(shopApi({ more: '        discount: { type: number }\n' }))
    const result = await a.compare(id)
    expect([result.state, result.breaking, result.callers!.changes, result.plan]).toEqual(['compared', 0, [], { state: 'none_needed', plan: null }])
    const { items } = ImpactApis.parse((await a.x.call(viewer, 'GET', `/specs/${specId}/impact/apis`)).body)
    expect(items).toMatchObject([{ state: 'compared', breaking: 0, isKnown: true, inside: 0, maybe: 0, outside: 0, changes: [], plan: { state: 'none_needed', plan: null } }])
  })

  test('what clients have is the newest release, then an approval, then the file of the repository', async () => {
    const { x } = a
    const first = await a.anApi()
    // nobody approved anything: there is nothing to break
    expect(await a.compare(first.id)).toMatchObject({ state: 'never_approved', base: null, plan: { state: 'none_needed' } })
    expect((await a.approveDesign(first.specId)).status).toBe(200)
    // an approval of the spec's own contract is what clients have as long as there is no other
    expect((await a.compare(first.id)).base).toMatchObject({ kind: 'approved', release: null })

    const second = await a.nextOf(first.name, shopApi({ without: ['note'] }))
    expect((await a.approveDesign(second.specId)).status).toBe(200)
    // approved for this spec is what it is about to change: the other one's counts
    const own = await a.compare(second.id)
    expect([own.base!.kind, own.breaking]).toEqual(['approved', 1])

    const freeze = async (name: string, specId: string) => {
      a.x.w.clock.now += 1000
      const res = await x.call(x.owner, 'POST', `/spec-projects/${a.projectId}/releases`, { name, kind: 'release', freeze: true, scope: { type: 'specs', specIds: [specId] } })
      expect([res.status, res.body?.error ?? null]).toEqual([201, null])
    }
    await freeze(`${first.name} spring`, first.specId)
    const third = await a.nextOf(first.name, shopApi({ without: ['note'] }))
    // the note is still in what was released, though its going is approved
    expect(await a.compare(third.id)).toMatchObject({ base: { kind: 'release', release: { name: `${first.name} spring` } }, breaking: 1 })
    await freeze(`${first.name} summer`, second.specId)
    expect(await a.compare(third.id)).toMatchObject({ base: { kind: 'release', release: { name: `${first.name} summer` } }, breaking: 0 })
    const { items } = ImpactApis.parse((await x.call(x.owner, 'GET', `/specs/${third.specId}/impact/apis`)).body)
    expect(items[0]!.base).toMatchObject({ release: `${first.name} summer`, repository: null })
  })

  test('an API that was taken from a repository and never approved is compared with its file there', async () => {
    const { x } = a
    await x.commit({ 'api/orders.openapi.yaml': shopApi() })
    const { specId } = await x.aSpec('From the code')
    const made = await x.call(x.owner, 'POST', `/specs/${specId}/contracts`, { name: 'orders.openapi.yaml', repository: { repositoryId: x.repositoryId, path: 'api/orders.openapi.yaml' } })
    expect([made.status, made.body?.error ?? null]).toEqual([201, null])
    expect(await a.compare(made.body.id)).toMatchObject({ base: { kind: 'repository' }, breaking: 0, plan: { state: 'none_needed' } })
    await a.replace(made.body.id, shopApi({ without: ['total'] }))
    expect(await a.compare(made.body.id)).toMatchObject({ breaking: 1, plan: { state: 'missing' } })
    // the approval reads that file too
    await x.w.t.admin`update specs set workflow = jsonb_set(workflow, '{flow}', '"design-first"') where id = ${specId}`
    await x.call(x.owner, 'PATCH', `/specs/${specId}/approval-policy`, { requireBreakingChangePlans: true })
    expect(code(await a.approveDesign(specId))).toBe('409 conflict breaking_change_plan_missing')
    await plan(made.body.id, { changeIds: (await a.compare(made.body.id)).changes.map((c) => c.id) })
    expect((await a.approveDesign(specId)).status).toBe(200)
  })

  test('without a look, a log or a caller nothing is said of callers', async () => {
    const first = await a.anApi()
    await a.approveDesign(first.specId)
    const next = await a.nextOf(first.name, shopApi({ without: ['total'] }))
    const result = await a.compare(next.id)
    expect([result.breaking, result.callers, result.plan!.state]).toEqual([1, null, 'missing'])
    const { items } = ImpactApis.parse((await a.x.call(a.x.owner, 'GET', `/specs/${next.specId}/impact/apis`)).body)
    expect(items[0]).toMatchObject({ breaking: 1, isKnown: false, lookedAt: null, inside: 0, changes: [{ route: 'GET /orders', inside: 0 }] })
    // against its own approved version there is no plan to ask for
    expect((await a.compare(next.id, 'approved')).plan).toBeNull()
  })

  test('a route that came into the comparison after the search was not searched for, until somebody searches again', async () => {
    const latest = "  /orders/latest:\n    get:\n      operationId: latestOrder\n      responses: { '200': { description: The latest } }\n"
    const first = await a.anApi(shopApi().replace('  /orders/{orderId}:\n', `${latest}  /orders/{orderId}:\n`))
    const next = await a.nextOf(first.name, shopApi())
    await a.look(next.id)
    // what clients have from now on is the first one, with a route that the search was not for
    await a.approveDesign(first.specId)
    const changes = async () => (await a.compare(next.id)).callers!.changes.map((c) => [c.reach.kind, c.inside, c.isSearched])
    const impact = async () => ImpactApis.parse((await a.x.call(a.x.owner, 'GET', `/specs/${next.specId}/impact/apis`)).body).items[0]!
    expect(await changes()).toEqual([['route', 0, false]])
    expect(await impact()).toMatchObject({ breaking: 1, unsearched: 1 })
    await a.look(next.id)
    expect(await changes()).toEqual([['route', 0, true]])
    expect(await impact()).toMatchObject({ breaking: 1, unsearched: 0 })
  })

  test('the impact of a spec counts a call once, however many changes touch it', async () => {
    const { id, specId } = await changed(shopApi({ without: ['total', 'note'] }))
    await byHand(id, { routes: ['GET /orders/{orderId}', 'GET /orders'] })
    const { items } = ImpactApis.parse((await a.x.call(a.x.owner, 'GET', `/specs/${specId}/impact/apis`)).body)
    expect(items).toMatchObject([{ breaking: 2, inside: 1, maybe: 1, outside: 1, isKnown: true, base: { release: null, repository: null, at: expect.any(String) } }])
    expect(items[0]!.changes.map((c) => [c.inside, c.maybe, c.outside])).toEqual([[1, 1, 1], [0, 2, 1]])
  })
})

describe('a log', () => {
  test('its callers stand beside the routes, and a route that nobody called for 13 months is named with the days of the log', async () => {
    const { id } = await a.anApi()
    const query = { name: 'gateway-eu', from: months(13), to: day(1) }
    const file = csv(HEAD, ['GET /v2/orders', 'warehouse-sync', '1,204', day(3)], ['GET /v2/orders', 'Partner Portal', 12, day(40)], ['/v2/orders/8157', 'warehouse-sync', 7, day(2)], ['GET /v2/baskets/7', 'warehouse-sync', 7, day(2)])
    const looked = await a.importLog(id, file, { ...query, check: 'true' })
    expect([looked.status, looked.body.isStored, looked.body.columns, looked.body.counts]).toEqual([
      200, false, { route: 'Route', caller: 'Client', calls: 'Requests', lastSeen: 'Last call' }, { rows: 4, matched: 2, unmatched: 2, leftOut: 0, routes: 1, callers: 2 },
    ])
    // `/orders/8157` without a method can be the reading or the cancelling of an order
    expect(looked.body.unmatched).toEqual([{ route: '/v2/baskets/{…}', rows: 1 }, { route: '/v2/orders/{…}', rows: 1 }].map((u) => (u.route.includes('baskets') ? { ...u, route: 'GET /v2/baskets/{…}' } : u)).sort((x, y) => (x.route < y.route ? -1 : 1)))
    expect((await a.callers(id)).logs).toEqual([])

    expect((await a.importLog(id, file.replace('/v2/orders/8157', 'GET /v2/orders/8157'), query)).body).toMatchObject({ isStored: true, replaces: 0, counts: { matched: 3, routes: 2 } })
    const found = await a.callers(id, viewer)
    expect(found.period).toEqual({ from: months(13), to: day(1), months: expect.any(Number) })
    expect(found.period!.months).toBeGreaterThanOrEqual(13)
    expect(found.routes.map((r) => [r.id, r.outside, r.lastUse, r.quietMonths === null ? null : r.quietMonths >= 13])).toEqual([
      ['GET /orders', 2, day(3), null],
      ['GET /orders/{orderId}', 1, day(2), null],
      ['DELETE /orders/{orderId}', 0, null, true],
    ])
    expect(found.outside.map((c) => [found.routes[c.route!]!.id, c.name, c.log, c.calls, c.lastSeen])).toEqual([
      ['GET /orders/{orderId}', 'warehouse-sync', 'gateway-eu', 7, day(2)],
      ['GET /orders', 'warehouse-sync', 'gateway-eu', 1204, day(3)],
      ['GET /orders', 'Partner Portal', 'gateway-eu', 12, day(40)],
    ])
    expect(found.logs).toMatchObject([{ name: 'gateway-eu', rows: 4, unmatched: 1, routes: 2, callers: 2 }])
    expect(await a.audit(id)).toEqual(['log_imported'])
  })

  test('a later import continues the log, one that holds it takes its place, and a second log narrows the days', async () => {
    const { id } = await a.anApi()
    const one = (name: string, from: string, to: string, who = 'warehouse-sync', last = to) => a.importLog(id, csv(HEAD, ['GET /orders', who, 5, last]), { name, from, to })
    expect((await one('gateway-eu', day(100), day(61))).body.replaces).toBe(0)
    expect((await one('Gateway-EU', day(60), day(31), 'partner')).body.replaces).toBe(0)
    const both = await a.callers(id)
    expect([both.period!.from, both.period!.to, both.logs.length, both.outside.length]).toEqual([day(100), day(31), 2, 2])
    // a hole: only the newest days are covered
    await one('gateway-eu', day(20), day(1))
    expect((await a.callers(id)).period).toMatchObject({ from: day(20), to: day(1) })
    expect((await one('gateway-eu', day(100), day(1), 'partner', day(5))).body.replaces).toBe(3)
    expect((await a.callers(id)).outside.map((c) => [c.name, c.lastSeen])).toEqual([['partner', day(5)]])
    await one('edge', day(50), day(10))
    const two = await a.callers(id)
    expect([two.period!.from, two.period!.to]).toEqual([day(50), day(10)])
    // the edge knows nothing of the days before; taken away, the other one's count again
    const { id: edge } = two.logs.find((l) => l.name === 'edge')!
    expect((await a.x.call(viewer, 'DELETE', `/contracts/${id}/callers/logs/${edge}`)).status).toBe(403)
    expect((await a.x.call(a.x.editor, 'DELETE', `/contracts/${id}/callers/logs/${edge}`)).status).toBe(204)
    expect((await a.x.call(a.x.editor, 'DELETE', `/contracts/${id}/callers/logs/${edge}`)).status).toBe(404)
    expect((await a.callers(id)).period).toMatchObject({ from: day(100), to: day(1) })
  })

  test('a file with a column of user names is refused with the name of the column, and nothing of it is kept', async () => {
    const { id } = await a.anApi()
    const file = csv([...HEAD, 'User name', 'Client IP'], ['GET /orders', 'warehouse-sync', 5, day(3), 'jdoe', '203.0.113.7'], ['GET /orders', 'partner', 2, day(4), 'msmith', '203.0.113.9'])
    const query = { name: 'gateway-eu', from: day(90), to: day(1) }
    const refused = await a.importLog(id, file, query)
    expect(code(refused)).toBe('400 validation_failed personal_data')
    expect(refused.body.error.details.columns).toEqual(['User name', 'Client IP'])
    const looked = await a.importLog(id, file, { ...query, check: 'true' })
    expect(looked.body.personal).toEqual([{ column: 'User name', kind: 'person' }, { column: 'Client IP', kind: 'ip_address' }])
    expect(JSON.stringify([refused.body, looked.body])).not.toMatch(/jdoe|msmith|203\.0\.113/)
    expect(looked.body.counts.matched).toBe(0)
    expect((await a.callers(id)).logs).toEqual([])
    expect(await a.audit(id)).toEqual([])
  })

  test('each other fault of a file or its days is named', async () => {
    const { id } = await a.anApi()
    const good = csv(HEAD, ['GET /orders', 'warehouse-sync', 5, day(3)])
    const query = { name: 'gateway-eu', from: day(90), to: day(1) }
    const said = async (file: string | Uint8Array, over: Record<string, string | undefined> = {}) =>
      code(await a.importLog(id, file, Object.fromEntries(Object.entries({ ...query, ...over }).filter(([, v]) => v !== undefined)) as Record<string, string>)).replace('400 validation_failed ', '')
    expect(await said('')).toBe('empty')
    expect(await said('no columns here')).toMatch(/one_column|no_rows/)
    expect(await said(csv(HEAD))).toBe('no_rows')
    expect(await said(csv(['Route', 'Requests'], ['GET /orders', 5]))).toBe('column_missing')
    expect(await said(good, { route: 'Path' })).toBe('column_unknown')
    expect(await said(good, { name: undefined })).toBe('name_missing')
    expect(await said(good, { from: undefined })).toBe('period_missing')
    expect(await said(good, { from: day(1), to: day(90) })).toBe('period_backwards')
    expect(await said(good, { to: day(-3) })).toBe('period_future')
    expect(await said(good, { to: day(10) })).toBe('outside_period')
    expect(await said(csv(HEAD, ['GET /baskets', 'warehouse-sync', 5, day(3)]))).toBe('nothing_matched')
    expect(await said(csv(HEAD, ['GET /orders', 'warehouse-sync', 5, '03/04/2026']))).toBe('dates_ambiguous')
    expect((await a.importLog(id, good, { ...query, from: '2026-02-31' })).status).toBe(400)
    await a.replace(id, 'openapi: 3.1.0\npaths: [')
    expect(await said(good)).toBe('contract_unreadable')
    expect((await a.callers(id)).logs).toEqual([])
  })

  test('an API keeps 60 imports', async () => {
    const { id } = await a.anApi()
    await a.importLog(id, csv(HEAD, ['GET /orders', 'warehouse-sync', 5, day(3)]), { name: 'first', from: day(9), to: day(1) })
    const { A, w } = a.x
    await w.t.admin`
      insert into spec_api_logs (id, org_id, api_id, name, covers_from, covers_to, row_count, unmatched, mapping, imported_at)
      select gen_random_uuid(), org_id, api_id, 'log ' || i, covers_from, covers_to, 1, 0, mapping, imported_at from spec_api_logs, generate_series(2, ${API_CALLER_LIMITS.logs}) i
      where org_id = ${A} and name = 'first'`
    const full = await a.importLog(id, csv(HEAD, ['GET /orders', 'warehouse-sync', 5, day(3)]), { name: 'one more', from: day(9), to: day(1) })
    expect([full.status, full.body.error.details]).toEqual([422, { limit: 'api_caller_logs', max: 60 }])
    // a file for days that are there already still takes their place
    expect((await a.importLog(id, csv(HEAD, ['GET /orders', 'warehouse-sync', 5, day(3)]), { name: 'first', from: day(9), to: day(1) })).body.replaces).toBe(1)
  })
})

describe('callers by hand', () => {
  test('one is added, changed and taken away, and stands beside the caller of a log with its name', async () => {
    const { id } = await a.anApi()
    const added = await byHand(id, { note: 'Tell them twice', routes: ['GET /orders', 'GET /orders'] })
    expect([added.status, added.body]).toMatchObject([201, { name: 'Partner Portal', contact: 'partners@shop.test', note: 'Tell them twice', routes: ['GET /orders'] }])
    expect(code(await byHand(id, { name: 'partner portal' }))).toBe('409 conflict name_taken')
    expect(route(await a.callers(id), 'GET /orders')).toMatchObject({ outside: 1, lastUse: null })

    await a.importLog(id, csv(HEAD, ['GET /orders', 'partner portal', 5, day(3)]), { name: 'gateway-eu', from: day(90), to: day(1) })
    const once = await a.callers(id)
    expect(once.outside).toMatchObject([{ name: 'partner portal', log: 'gateway-eu', contact: 'partners@shop.test', calls: 5 }])

    const change = (body: Record<string, unknown>, callerId = added.body.id) => a.x.call(a.x.editor, 'PUT', `/contracts/${id}/callers/by-hand/${callerId}`, { name: 'Partner Portal', contact: '#partners', routes: ['DELETE /orders/{orderId}'], ...body })
    expect((await change({})).body).toMatchObject({ contact: '#partners', note: null, routes: ['DELETE /orders/{orderId}'] })
    expect((await a.callers(id)).outside.map((c) => [c.log, c.contact])).toEqual([['gateway-eu', '#partners'], [null, '#partners']])
    expect((await change({ routes: ['GET /baskets'] })).body.error.details).toEqual({ issues: [{ path: 'body.routes.0', message: 'is no route of this API' }] })
    expect((await change({}, Bun.randomUUIDv7())).status).toBe(404)
    // one of whom nobody knows the routes is still listed
    const second = await byHand(id, { name: 'An old till', contact: 'Store 12' })
    expect((await a.callers(id)).outside.filter((c) => c.route === null)).toMatchObject([{ name: 'An old till', contact: 'Store 12' }])
    expect(code(await change({ name: 'AN OLD TILL' }))).toBe('409 conflict name_taken')
    // a route that is gone from the contract may stay with the caller, and no new one may name it
    await a.replace(id, shopApi().replace(/ {4}delete:[\s\S]*?(?=components:)/, ''))
    expect((await change({})).status).toBe(200)
    expect((await a.callers(id)).routes.at(-1)).toMatchObject({ id: 'DELETE /orders/{}', isGone: true, outside: 1 })
    expect((await byHand(id, { name: 'New', routes: ['DELETE /orders/{orderId}'] })).status).toBe(400)
    expect((await a.x.call(a.x.owner, 'DELETE', `/contracts/${id}/callers/by-hand/${second.body.id}`)).status).toBe(204)
    expect((await a.x.call(a.x.owner, 'DELETE', `/contracts/${id}/callers/by-hand/${second.body.id}`)).status).toBe(404)
    expect(await a.audit(id)).toEqual(['caller_added', 'log_imported', 'caller_changed', 'caller_added', 'caller_changed', 'caller_removed'])
  })

  test('who changes one second sees what the first wrote, and replaces it only after that', async () => {
    const { id } = await a.anApi()
    const added = (await byHand(id, {})).body
    const change = (contact: string, seenAt: string | undefined, who: Person) => a.x.call(who, 'PUT', `/contracts/${id}/callers/by-hand/${added.id}`, { name: 'Partner Portal', contact, routes: [], seenAt })
    a.x.w.clock.now += 1000
    const first = await change('#first', added.updatedAt, a.x.owner)
    expect([first.status, first.body.contact]).toEqual([200, '#first'])
    a.x.w.clock.now += 1000
    const late = await change('#second', added.updatedAt, a.x.editor)
    expect([code(late), late.body.error.details.current]).toEqual(['409 version_conflict', first.body])
    expect((await a.callers(id)).byHand).toMatchObject([{ contact: '#first' }])
    expect((await change('#second', first.body.updatedAt, a.x.editor)).body.contact).toBe('#second')
    // two at the same moment: one of them is told
    const { updatedAt } = (await a.callers(id)).byHand[0]!
    a.x.w.clock.now += 1000
    expect((await Promise.all([change('#a', updatedAt, a.x.owner), change('#b', updatedAt, a.x.editor)])).map((r) => r.status).sort()).toEqual([200, 409])
  })

  test('nothing empty, over long or of several lines is taken; a script is text', async () => {
    const { id } = await a.anApi()
    for (const body of [{ name: '' }, { name: '  ' }, { name: 'x'.repeat(201) }, { name: 'a\nb' }, { contact: '' }, { contact: 'x'.repeat(201) }, { note: 'x'.repeat(1001) }, { routes: 'GET /orders' }, { routes: Array(201).fill('GET /orders') }]) {
      expect([body, (await byHand(id, body)).status]).toEqual([body, 400])
    }
    const odd = await byHand(id, { name: '<script>alert(1)</script> 🛒', contact: '"><img src=x>', note: '  ' })
    expect([odd.status, odd.body.name, odd.body.contact, odd.body.note]).toEqual([201, '<script>alert(1)</script> 🛒', '"><img src=x>', null])
    expect((await byHand(id, { name: 'x'.repeat(200), contact: 'y'.repeat(200), note: 'z'.repeat(1000) })).status).toBe(201)
  })
})

describe('the plan of a breaking change', () => {
  /** A contract that takes the total away from what was approved, with the policy that asks for a plan. */
  async function breaking() {
    const first = await a.anApi()
    await a.approveDesign(first.specId)
    const next = await a.nextOf(first.name, shopApi({ without: ['total'] }))
    expect((await a.x.call(a.x.owner, 'PATCH', `/specs/${next.specId}/approval-policy`, { requireBreakingChangePlans: true })).status).toBe(200)
    return next
  }
  const changeIds = async (id: string) => (await a.compare(id)).changes.filter((c) => c.breaking).map((c) => c.id)
  const states = async (id: string) => (await a.compare(id)).plan!.state

  test('the design is approved only once the change has a plan, and the approval keeps it', async () => {
    const { id, specId } = await breaking()
    const refused = await a.approveDesign(specId)
    expect([code(refused), refused.body.error.details.contracts]).toEqual(['409 conflict breaking_change_plan_missing', [{ documentId: id, name: expect.any(String), state: 'missing' }]])

    expect((await plan(id, { changeIds: await changeIds(id), told: ['Partner Portal', ' Partner Portal ', 'Billing'], note: 'Tell them twice' })).body).toMatchObject({ version: 'v2.4 of spring', due: day(-30), told: ['Partner Portal', 'Billing'], note: 'Tell them twice' })
    expect(await states(id)).toBe('ready')
    // another breaking change after the plan asks for another look at it
    await a.replace(id, shopApi({ without: ['total', 'note'] }))
    expect(await states(id)).toBe('incomplete')
    expect((await a.approveDesign(specId)).body.error.details.contracts).toMatchObject([{ state: 'incomplete' }])
    await plan(id, { changeIds: await changeIds(id) })
    expect((await a.approveDesign(specId)).status).toBe(200)
    const read = SpecApprovals.parse((await a.x.call(viewer, 'GET', `/specs/${specId}/approvals`)).body)
    expect(read.policy.requireBreakingChangePlans).toBe(true)
    expect(read.phases.find((p) => p.phase === 'design')!.approvals[0]!.contracts).toMatchObject([{ documentId: id, plan: { version: 'v2.4 of spring', due: day(-30), told: ['Partner Portal'] } }])
    expect(await a.audit(id)).toEqual(['plan_set', 'plan_set'])
  })

  test('nothing is asked for a change that breaks nobody, for another phase, without the policy, or while the switch is off', async () => {
    const { id, specId } = await breaking()
    await a.replace(id, shopApi())
    expect(await states(id)).toBe('none_needed')
    expect((await a.approveDesign(specId)).status).toBe(200)

    const without = await breaking()
    await a.x.call(a.x.owner, 'PATCH', `/specs/${without.specId}/approval-policy`, { requireBreakingChangePlans: false })
    expect((await a.approveDesign(without.specId)).status).toBe(200)

    const off = await breaking()
    await a.x.flag('specs.api_callers', false)
    try {
      expect((await a.compare(off.id)).plan).toBeNull()
      expect((await a.approveDesign(off.specId)).status).toBe(200)
    } finally {
      await a.x.flag('specs.api_callers', true)
    }
  })

  test('a contract that cannot be read needs a plan too, because nobody can say that it breaks nothing', async () => {
    const { id, specId } = await breaking()
    await a.replace(id, 'openapi: 3.1.0\npaths: [')
    expect(await states(id)).toBe('unknown')
    expect((await a.approveDesign(specId)).body.error.details.contracts).toMatchObject([{ state: 'unknown' }])
    await plan(id)
    expect((await a.approveDesign(specId)).status).toBe(200)
  })

  test('who writes it second sees the plan of the first, and replaces it only after that', async () => {
    const { id } = await breaking()
    const write = (version: string, seenAt: string | null | undefined, who: Person = a.x.editor) => plan(id, { version, seenAt }, who)
    const first = await write('2.0', null, a.x.owner)
    expect(first.status).toBe(200)
    a.x.w.clock.now += 1000
    const late = await write('3.0', null)
    expect([code(late), late.body.error.details.current]).toEqual(['409 version_conflict', first.body])
    expect((await a.compare(id)).plan!.plan!.version).toBe('2.0')
    const second = await write('3.0', first.body.updatedAt)
    expect(second.body.version).toBe('3.0')
    // somebody took it away
    expect((await a.x.call(a.x.owner, 'DELETE', `/contracts/${id}/plan`)).status).toBe(204)
    const gone = await write('3.1', second.body.updatedAt)
    expect([code(gone), gone.body.error.details.current]).toEqual(['409 version_conflict', null])
    expect((await a.compare(id)).plan!.plan).toBeNull()
    // two at the same moment: one of them is told
    expect((await Promise.all([write('4.0', null, a.x.owner), write('5.0', null)])).map((r) => r.status).sort()).toEqual([200, 409])
  })

  test('a day in the past is refused for a new plan, and stays where it was written before', async () => {
    const { id } = await breaking()
    expect((await plan(id, { due: day(3) })).body.error.details).toEqual({ issues: [{ path: 'body.due', message: 'must not be in the past' }] })
    for (const body of [{ version: '' }, { version: 'x'.repeat(61) }, { due: '2026-13-01' }, { due: '' }, { told: [] }, { told: [''] }, { told: Array(51).fill('x') }, { note: 'x'.repeat(2001) }]) expect([body, (await plan(id, body)).status]).toEqual([body, 400])
    const due = day(-1)
    expect((await plan(id, { due })).status).toBe(200)
    a.x.w.clock.now += 5 * 86_400_000
    const late = await a.x.w.signIn(a.x.owner.email)
    expect((await plan(id, { due, told: ['Everybody'] }, late)).body.told).toEqual(['Everybody'])
    expect((await a.x.call(late, 'DELETE', `/contracts/${id}/plan`)).status).toBe(204)
    expect((await a.x.call(late, 'DELETE', `/contracts/${id}/plan`)).status).toBe(404)
    a.x.w.clock.now -= 5 * 86_400_000
  })
})

describe('who may', () => {
  test('readers read; editors look, import, add and plan; a stranger, another organisation and a signed-out person do nothing', async () => {
    const { x } = a
    const { id, specId } = await a.anApi()
    const file = csv(HEAD, ['GET /orders', 'warehouse-sync', 5, day(3)])
    const query = { name: 'gateway-eu', from: day(90), to: day(1) }
    const caller = (await byHand(id, {})).body.id as string
    await a.importLog(id, file, query)
    const log = (await a.callers(id)).logs[0]!.id
    await plan(id)
    const nora = await x.w.signIn(`apc-nora-${Date.now().toString(36)}@a.test`)
    await addMember(x.w, x.A, nora, 'editor')
    const all = async (who: Person | null, org = x.A) => {
      const call = (method: string, path: string, body?: unknown) => x.w.call(who, method, `/api/v1/orgs/${org}/contracts/${id}${path}`, body)
      const importing = org === x.A ? (await a.importLog(id, file, query, who)).status : null
      return [
        (await call('GET', '/callers')).status,
        (await x.w.call(who, 'GET', `/api/v1/orgs/${org}/specs/${specId}/impact/apis`)).status,
        (await call('POST', '/callers/look', {})).status,
        ...(importing === null ? [] : [importing]),
        (await call('POST', '/callers/by-hand', { name: `One of ${who?.email ?? 'nobody'}`, contact: 'x', routes: [] })).status,
        (await call('PUT', `/callers/by-hand/${caller}`, { name: 'Partner Portal', contact: 'y', routes: [] })).status,
        (await call('PUT', '/plan', { version: '3', due: day(-9), told: ['x'], changeIds: [] })).status,
        ...(who === viewer || who === nora || who === null || who === x.stranger
          ? [(await call('DELETE', `/callers/by-hand/${caller}`)).status, (await call('DELETE', `/callers/logs/${log}`)).status, (await call('DELETE', '/plan')).status]
          : []),
      ]
    }
    expect(await all(viewer)).toEqual([200, 200, 403, 403, 403, 403, 403, 403, 403, 403])
    expect(await all(nora)).toEqual(Array(10).fill(404))
    expect(await all(x.stranger)).toEqual(Array(10).fill(404))
    expect(await all(null)).toEqual(Array(10).fill(401))
    expect(await all(x.stranger, x.B)).toEqual(Array(9).fill(404))
    expect(await all(x.editor)).toEqual([200, 200, 204, 200, 201, 200, 200])
    expect((await a.callers(id, viewer)).mayEdit).toBe(false)
    expect((await a.callers(id, x.editor)).mayEdit).toBe(true)
    expect(await a.work()).toEqual([null])
    // nothing of what was refused is there
    expect((await a.callers(id)).byHand.map((c) => c.name)).toEqual([`One of ${x.editor.email}`, 'Partner Portal'])
  })

  test('an id of another contract, or of no contract, is not found', async () => {
    const [one, two] = [await a.anApi(), await a.anApi()]
    const caller = (await byHand(one.id, {})).body.id as string
    expect((await a.x.call(a.x.owner, 'PUT', `/contracts/${two.id}/callers/by-hand/${caller}`, { name: 'Mine', contact: 'x', routes: [] })).status).toBe(404)
    expect((await a.x.call(a.x.owner, 'DELETE', `/contracts/${two.id}/callers/by-hand/${caller}`)).status).toBe(404)
    const { documents } = await a.aSpec('No contract here')
    expect((await a.x.call(a.x.owner, 'GET', `/contracts/${documents.design}/callers`)).status).toBe(404)
    expect((await a.x.call(a.x.owner, 'DELETE', `/contracts/${one.id}`)).status).toBe(204)
    expect((await a.x.call(a.x.owner, 'GET', `/contracts/${one.id}/callers`)).status).toBe(404)
  })

  test('calls in code that a person cannot open on its host are counted only, where the organisation asks for that', async () => {
    const { w, A } = a.x
    const first = await a.anApi()
    await a.approveDesign(first.specId)
    const { id } = await a.nextOf(first.name, shopApi({ without: ['total'] }))
    await a.look(id)
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${A}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const read = await a.callers(id, viewer)
      expect([read.inside, read.hidden, read.look!.repositories.length]).toEqual([[], 3, 3])
      expect(read.routes.map((r) => r.inside)).toEqual([0, 0, 0])
      const [change] = (await a.compare(id, 'last', viewer)).callers!.changes
      expect(change).toMatchObject({ inside: 0, maybe: 0, hidden: 2, calls: [] })
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
    expect((await a.callers(id, viewer)).hidden).toBe(0)
  })

  test('while the kill switch is off its routes are closed, a comparison names no callers, and nothing is lost', async () => {
    const first = await a.anApi()
    await a.approveDesign(first.specId)
    const { id, specId } = await a.nextOf(first.name, shopApi({ without: ['total'] }))
    await byHand(id, { routes: ['GET /orders'] })
    // a look that waits ends without having asked anything
    expect((await a.x.call(a.x.owner, 'POST', `/contracts/${id}/callers/look`, {})).status).toBe(204)
    await a.x.flag('specs.api_callers', false)
    a.runner.calls.length = 0
    try {
      for (const res of [await a.x.call(a.x.owner, 'GET', `/contracts/${id}/callers`), await a.x.call(a.x.owner, 'GET', `/specs/${specId}/impact/apis`), await byHand(id, {}), await plan(id), await a.importLog(id, 'x', { name: 'x' })]) expect(code(res)).toBe('403 feature_disabled')
      expect(await a.compare(id)).toMatchObject({ breaking: 1, callers: null, plan: null })
      expect(await a.work()).toEqual([null])
      expect(a.runner.calls).toEqual([])
    } finally {
      await a.x.flag('specs.api_callers', true)
    }
    expect(await a.callers(id)).toMatchObject({ byHand: [{ name: 'Partner Portal' }], failedAt: expect.any(String), looking: null })
  })

  test('what is known of an API goes with the last contract that describes it', async () => {
    const { w, A } = a.x
    const first = await a.anApi()
    const next = await a.nextOf(first.name, shopApi())
    await byHand(first.id, {})
    const apis = async () => ((await w.t.admin`select count(*)::int as n from spec_apis where org_id = ${A} and name = ${first.name}`) as Array<{ n: number }>)[0]!.n
    const later = w.clock.now + 31 * 86_400_000
    expect((await a.x.call(a.x.owner, 'DELETE', `/contracts/${first.id}`)).status).toBe(204)
    await purgeSpecs(w.t.db, later)
    expect([await apis(), (await a.callers(next.id)).byHand.length]).toEqual([1, 1])
    expect((await a.x.call(a.x.owner, 'DELETE', `/contracts/${next.id}`)).status).toBe(204)
    expect(await apis()).toBe(1)
    await purgeSpecs(w.t.db, later)
    expect(await apis()).toBe(0)
  })
})
