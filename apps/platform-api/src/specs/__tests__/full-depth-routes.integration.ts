/**
 * WLK-5 (#2287) on PostgreSQL: every route that `specs.full_depth` gates, asked at two running copies of the service at once, one with the switch on and
 * one with it off, as they stand beside each other while a change of the switch travels. The one with it off refuses and does nothing; the one with it on
 * answers whoever may ask, changes nothing for a Viewer, and tells the owner of another organisation 404 and no word of this one. It takes the requests of
 * the isolation suite, so a route that is gated later is asked here without a line in this file.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { requestFor, snapshotA, valuesOfA } from '../../../test/helpers/isolation.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type IsolationFixture } from '../../../test/isolation-fixtures.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { flagDefinition } from '../../flags/registry.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'

const GATED = flagDefinition(FULL_DEPTH_FLAG)!.gates!.routes!
const LIMIT = GATED.length * 4_000
const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
const isRead = (id: string) => routeOf(id).method === 'GET'

let w: OrgsWorld
let ctx: TwoOrgContext
/** Two copies of the service on one database. */
let on: WorldApp
let off: WorldApp

const copy = async (enabled: boolean): Promise<WorldApp> => {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[FULL_DEPTH_FLAG, enabled ? { enabled: true, allowOrgs: [ctx.orgA.id, ctx.orgB.id] } : { enabled: false }]])), logger: w.deps.logger })
  await flags.refresh()
  return w.app({ config: { rateLimitFactor: 1000 }, deps: { flags } })
}

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  ctx = await twoOrgs(w, 'fdr')
  on = await copy(true)
  off = await copy(false)
}, 120_000)
afterAll(async () => {
  await w?.close()
})

/** What the route's request names, made new in organisation A. */
const setUp = async (id: string): Promise<FixtureRequest> => {
  const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]
  if (typeof fixture?.setup !== 'function') throw new Error(`${id} has no request in the isolation suite`)
  return (await fixture.setup(ctx)).input
}
const ask = (app: WorldApp, who: Parameters<WorldApp['call']>[0], id: string, input: FixtureRequest) => {
  const { method, path, body } = requestFor(routeOf(id), input)
  return app.call(who, method, path, body)
}

describe('the routes of the switch, at a copy of the service with it on and at one with it off', () => {
  test('off: each says so to an Owner and does nothing', async () => {
    const wrong: unknown[] = []
    for (const id of GATED) {
      const input = await setUp(id)
      const before = await snapshotA(ctx)
      const { status, body } = await ask(off, ctx.members.A.owner, id, input)
      if (status !== 403 || body.error?.code !== 'feature_disabled' || body.error.details.flag !== FULL_DEPTH_FLAG) wrong.push({ id, status, error: body.error })
      else if ((await snapshotA(ctx)) !== before) wrong.push({ id, changed: true })
    }
    expect(wrong).toEqual([])
  }, LIMIT)

  test('on: another organisation gets 404 and no word, a Viewer changes nothing, and an Owner gets an answer', async () => {
    const wrong: unknown[] = []
    const answered: Record<string, number> = {}
    for (const id of GATED) {
      const input = await setUp(id)
      // the numbers of a page that was made without them are counted when somebody looks first
      if (isRead(id)) await ask(on, ctx.members.A.owner, id, input)
      const before = await snapshotA(ctx)
      const outside = await ask(on, ctx.members.B.owner, id, input)
      const said = outside.text.toLowerCase()
      const values = (await valuesOfA(ctx)).filter((value) => said.includes(value))
      if (outside.status !== 404 || values.length > 0) wrong.push({ id, who: 'the owner of B', status: outside.status, error: outside.body.error, values })
      const viewer = await ask(on, ctx.members.A.viewer, id, input)
      if (isRead(id) ? viewer.status >= 500 || viewer.body.error?.code === 'feature_disabled' : ![403, 404].includes(viewer.status) || viewer.body.error?.code === 'feature_disabled') wrong.push({ id, who: 'a Viewer', status: viewer.status, error: viewer.body.error })
      if ((await snapshotA(ctx)) !== before) wrong.push({ id, changed: true })
      const owner = await ask(on, ctx.members.A.owner, id, input)
      if (owner.status >= 500 || owner.body.error?.code === 'feature_disabled') wrong.push({ id, who: 'the Owner', status: owner.status, error: owner.body.error })
      answered[owner.status] = (answered[owner.status] ?? 0) + 1
    }
    console.info(`[wlk-5] ${GATED.length} routes asked by an Owner with the switch on: ${JSON.stringify(answered)}`)
    expect(wrong).toEqual([])
  }, LIMIT)

  test('on: a request with a field that nobody knows, and one without its body, is refused with a word and keeps nothing', async () => {
    const wrong: unknown[] = []
    for (const id of GATED.filter((id) => routeOf(id).body)) {
      const input = await setUp(id)
      const before = await snapshotA(ctx)
      for (const body of [{ ...(input.body as object), zzUnknown: 1 }, [], 'text', { a: 'x'.repeat(3_000_000) }]) {
        const { status, body: said } = await ask(on, ctx.members.A.owner, id, { ...input, body })
        if (![400, 413, 422].includes(status) || !said.error?.message) wrong.push({ id, sent: JSON.stringify(body).slice(0, 80), status, error: said.error })
      }
      if ((await snapshotA(ctx)) !== before) wrong.push({ id, changed: true })
    }
    expect(wrong).toEqual([])
  }, LIMIT)
})
