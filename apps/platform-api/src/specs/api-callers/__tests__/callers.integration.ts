/**
 * IMP-4 on PostgreSQL: who calls an API, through the real routes and the job. The runner is a fake one that reads three made-up
 * services of one shop with the rules that the real one has.
 *
 * - a look in the code finds both callers of a route, one through an address that its settings complete, with the owners that
 *   CODEOWNERS names; a machine that sleeps or fails is named, what was found before stays, and nobody else is woken;
 * - the routes that are gone, a contract that cannot be read, two people at once, a look that was lost.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ApiCallers } from '@nexgile/platform-client'
import { SERVICES } from '../../../../../../packages/shared/src/codebase-index/api-calls/__tests__/services.ts'
import { RetryJobAt } from '../../../jobs/registry.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { forgetRunnerWorkspace } from '../../agent-jobs/runner-workspace.ts'
import { closeSpecsContracts } from '../../contracts/runner.ts'
import { putMember } from '../../store.ts'
import { apiWorld, COMMIT, places, shopApi, type ApiWorld } from './world.ts'

setDefaultTimeout(60_000)

let a: ApiWorld
let viewer: Person

beforeAll(async () => {
  a = await apiWorld('api')
  const { w, A } = a.x
  viewer = await w.signIn(`api-viewer-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, viewer, 'editor')
  await w.t.db.withOrg(A, (tx) => putMember(tx, a.x.sctx, a.x.ownerActor, a.projectId, viewer.userId, 'viewer'), { userId: a.x.owner.userId })
}, 180_000)

afterAll(async () => {
  closeSpecsContracts()
  await a?.closeWithout(['OrdersGateway', 'src/api/orders', 'services.orders.url', 'getOrder', 'shop/web'])
}, 60_000)

beforeEach(() => {
  a.x.w.clock.now += 61_000
  a.runner.calls.length = 0
})

const asked = () => a.runner.calls.filter((c) => c.channel === 'codebaseIndex:apiCalls')
const route = (c: ApiCallers, id: string) => c.routes.find((r) => r.id === id)!

describe('callers in the code', () => {
  beforeAll(async () => void (await a.runs()))

  test('both callers of a route are found, one through a configured address, and the service that offers it is none', async () => {
    const { id } = await a.anApi()
    const before = await a.callers(id)
    expect(before).toMatchObject({ look: null, looking: null, failedAt: null, mayEdit: true, isReadable: true, period: null, inside: [], logs: [], byHand: [] })
    expect(before.routes.map((r) => [r.id, r.inside, r.outside, r.lastUse, r.quietMonths])).toEqual([
      ['GET /orders', 0, 0, null, null],
      ['GET /orders/{orderId}', 0, 0, null, null],
      ['DELETE /orders/{orderId}', 0, 0, null, null],
    ])

    const found = await a.look(id)
    expect(places(found)).toEqual(['GET /orders/{orderId} shop/invoicing src/main/java/shop/invoicing/OrdersGateway.java:15', 'GET /orders/{orderId} shop/web src/api/orders.ts:2', 'GET /orders/{orderId} shop/web src/pages/OrderPage.test.tsx:2'])
    expect(found.inside.map((c) => [c.how, c.isSure, c.isTest, c.routine, c.through])).toEqual([
      ['configured', true, false, 'load', { key: 'services.orders.url', file: 'src/main/resources/application.yml', line: 5 }],
      ['address', true, false, 'loadOrder', null],
      ['address', true, true, null, null],
    ])
    expect(found.inside[0]!.url).toBe(`https://github.com/shop/invoicing/blob/${COMMIT}/src/main/java/shop/invoicing/OrdersGateway.java#L15`)
    expect(route(found, 'GET /orders/{orderId}')).toMatchObject({ inside: 2, tests: 1, outside: 0 })
    expect(found.look).toMatchObject({ isOld: false, missing: [], repositories: [{ fullName: 'shop/invoicing', calls: 1, isCut: false }, { fullName: 'shop/orders', calls: 0 }, { fullName: 'shop/web', calls: 2 }] })
    // each repository once, as the person who asked, and never woken
    expect(asked().map((c) => (c.args[1] as { repository: string }).repository).sort()).toEqual(['shop/invoicing', 'shop/orders', 'shop/web'])
    expect(asked().every((c) => !c.wake && c.service === 'code-index' && JSON.stringify(c.actingFor) === JSON.stringify({ userId: a.x.owner.userId }))).toBe(true)
    expect(await a.audit(id)).toEqual(['asked', 'found'])
  })

  test('beside a call stand the fields of its own route, not all that its file names', async () => {
    // the page that reads an order names the filter of the list too, as a client of several routes does
    const { id } = await a.anApi(shopApi().replace('{ name: state, in: query', '{ name: quantity, in: query'))
    const files = SERVICES['shop/web'] as Record<string, string>
    const file = 'src/api/orders.ts'
    const before = files[file]!
    files[file] = `${before}\nexport const listOrders = (quantity) => fetch(\`https://api.shop.test/v2/orders?quantity=\${quantity}\`)\n`
    try {
      const inside = (await a.look(id)).inside.filter((c) => c.file === file)
      expect(inside.map((c) => [c.route, c.fields.includes('quantity')])).toEqual([
        [0, true],
        [1, false],
      ])
    } finally {
      files[file] = before
    }
  })

  test('the owners of a calling file are those that CODEOWNERS names', async () => {
    const { id } = await a.anApi()
    await a.look(id)
    const { w, A } = a.x
    const [{ id: connection }] = (await w.t.admin`select id::text as id from spec_project_repositories where project_id = ${a.projectId} and git_repository_id = ${a.repositories['shop/invoicing']!}`) as [{ id: string }]
    const text = '* @shop/platform\n/src/main/java/ @shop/billing @mia\n'
    await w.t.admin`
      insert into spec_code_owner_files (org_id, project_id, repository_id, path, commit_sha, blob_sha, content, read_at)
      values (${A}, ${a.projectId}, ${connection}, 'CODEOWNERS', ${COMMIT}, ${'ab'.repeat(20)}, ${text}, now())`
    const found = await a.callers(id)
    expect(found.inside.map((c) => [c.repository, c.owners])).toEqual([['shop/invoicing', ['@shop/billing', '@mia']], ['shop/web', []], ['shop/web', []]])
    await w.t.admin`delete from spec_code_owner_files where repository_id = ${connection}`
  })

  test('the next spec with a contract of the same name knows the callers of the last one; another name does not', async () => {
    const { id, name } = await a.anApi()
    await a.look(id)
    const same = await a.nextOf(name.toUpperCase().replace('.OPENAPI.YAML', '.openapi.yaml'), shopApi())
    expect((await a.callers(same.id)).inside).toHaveLength(3)
    const other = await a.anApi()
    expect((await a.callers(other.id)).inside).toHaveLength(0)
    // a contract that is renamed takes what is known along
    await a.look(other.id)
    expect((await a.x.call(a.x.owner, 'PATCH', `/contracts/${other.id}`, { name: `renamed-${other.name}` })).status).toBe(200)
    expect((await a.callers(other.id)).inside).toHaveLength(3)
  })

  test('a look is older than the contract once its routes or fields change, not its words', async () => {
    const { id } = await a.anApi()
    await a.look(id)
    await a.replace(id, shopApi().replace('description: Cancelled', 'description: It is cancelled'))
    expect((await a.callers(id)).look!.isOld).toBe(false)
    await a.replace(id, shopApi({ without: ['note'] }))
    expect((await a.callers(id)).look!.isOld).toBe(true)
  })

  test('a route that is gone from the contract is still there with its callers', async () => {
    const { id, name, specId } = await a.anApi()
    expect((await a.approveDesign(specId)).status).toBe(200)
    const later = await a.nextOf(name, shopApi().replace(/ {2}\/orders\/\{orderId\}:[\s\S]*?(?=components:)/, ''))
    const found = await a.look(later.id)
    expect(found.routes.map((r) => [r.id, r.isGone, r.inside])).toEqual([['GET /orders', false, 0], ['GET /orders/{}', true, 2]])
    expect(id).not.toBe(later.id)
  })

  test('two people who ask at once wait for one look, and one that was lost gives way', async () => {
    const { id } = await a.anApi()
    const both = await Promise.all([a.x.call(a.x.owner, 'POST', `/contracts/${id}/callers/look`, {}), a.x.call(a.x.editor, 'POST', `/contracts/${id}/callers/look`, {})])
    expect(both.map((r) => r.status)).toEqual([204, 204])
    expect(await a.work()).toEqual([null])
    expect(asked()).toHaveLength(3)

    expect((await a.x.call(a.x.owner, 'POST', `/contracts/${id}/callers/look`, {})).status).toBe(204)
    await a.x.w.t.admin`delete from jobs where kind = 'specs.api_callers.look'`
    a.x.w.clock.now += 21 * 60_000
    const found = await a.look(id)
    expect([found.look !== null, found.looking, found.failedAt]).toEqual([true, null, null])
  })

  test('a contract that cannot be read has no routes, and an API of messages has none to look for', async () => {
    const broken = await a.anApi('openapi: 3.1.0\npaths: [')
    expect(await a.callers(broken.id)).toMatchObject({ isReadable: false, routes: [] })
    const events = await a.anApi('asyncapi: 3.0.0\ninfo: { title: Orders, version: 1.0.0 }\nchannels:\n  created: { address: orders.created, messages: { m: { payload: { type: object } } } }\noperations:\n  send: { action: send, channel: { $ref: "#/channels/created" } }\n', 'events.asyncapi.yaml')
    const found = await a.look(events.id)
    expect(found.look!.missing).toEqual([{ reason: 'no_routes', repository: null }])
    expect(found.routes.map((r) => [r.id, r.method])).toEqual([['sends orders.created', null]])
    expect(asked()).toEqual([])
  })
})

describe('a machine that is not there', () => {
  test('a repository that could not be read is named and keeps what was found in it', async () => {
    await a.runs()
    const { id } = await a.anApi()
    await a.look(id)
    const answers = async (how: (repository: string) => unknown) => {
      a.runner.onCall('codebaseIndex:apiCalls', ([, raw]) => how((raw as { repository: string }).repository))
      const { look, inside } = await a.look(id)
      return [look!.missing.map((m) => `${m.repository} ${m.reason}`), inside.length]
    }
    const none = { state: 'answered', commit: 'f00d'.repeat(10), files: 3, isCut: false, newer: false, calls: [], more: 0, readers: [] }
    const refuse = (reason: ConstructorParameters<typeof RunnerCallError>[0], detail?: string) => () => {
      throw new RunnerCallError(reason, 'x', detail)
    }
    expect(await answers((r) => (r === 'shop/web' ? { state: 'building' } : none))).toEqual([['shop/web building'], 2])
    expect(await answers((r) => (r === 'shop/web' ? { state: 'failed', code: 'fetch_failed' } : none))).toEqual([['shop/web fetch_failed'], 2])
    expect(await answers(refuse('timeout'))).toEqual([['shop/invoicing timeout', 'shop/orders timeout', 'shop/web timeout'], 2])
    expect(await answers(refuse('refused', 'CHANNEL_NOT_FOUND'))).toEqual([['shop/invoicing old_version', 'shop/orders old_version', 'shop/web old_version'], 2])
    expect(await answers(() => ({ state: 'answered', odd: true }))).toEqual([['shop/invoicing no_answer', 'shop/orders no_answer', 'shop/web no_answer'], 2])
    expect(await answers(() => none)).toEqual([[], 0])
  })

  test('a sleeping machine is not woken; for somebody who asks for it it is, and the job waits', async () => {
    const { w } = a.x
    const workspace = await a.runs()
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where id = ${workspace}`
    const { id } = await a.anApi()
    expect((await a.look(id)).look!.missing.map((m) => m.reason)).toEqual(['asleep', 'asleep', 'asleep'])
    expect(a.runner.calls).toEqual([])

    expect((await a.x.call(a.x.owner, 'POST', `/contracts/${id}/callers/look`, { wake: true })).status).toBe(204)
    const [ws] = (await w.t.admin`select desired_state as desired from workspaces where id = ${workspace}`) as Array<{ desired: string }>
    expect(ws!.desired).toBe('running')
    await w.t.admin`update workspaces set state = 'starting' where id = ${workspace}`
    expect((await a.work())[0]).toBeInstanceOf(RetryJobAt)
    expect((await a.callers(id, viewer)).looking).toMatchObject({ state: 'waiting', wake: true })
    await w.t.admin`update workspaces set state = 'running' where id = ${workspace}`
    // just up, it does not answer in time: that is no search that took too long
    const listed = [{ id: 'engine-ws', rootPath: '/data/config/workspaces/cloud' }]
    forgetRunnerWorkspace()
    a.runner.onCall('workspaces:get', () => {
      throw new RunnerCallError('timeout', 'late')
    })
    expect((await a.work(2))[0]).toMatchObject({ retryAt: new Date(w.clock.now + 15_000) })
    a.runner.onCall('workspaces:get', () => listed)
    a.runner.onCall('codebaseIndex:apiCalls', () => ({ state: 'building' }))
    expect((await a.work(3))[0]).toMatchObject({ retryAt: new Date(w.clock.now + 15_000) })
    // it waits for 15 minutes at most
    w.clock.now += 15 * 60_000
    expect(await a.work(60)).toEqual([null])
    expect(await a.callers(id)).toMatchObject({ looking: null, look: { missing: [{ reason: 'building' }, { reason: 'building' }, { reason: 'building' }] } })
  })
})
