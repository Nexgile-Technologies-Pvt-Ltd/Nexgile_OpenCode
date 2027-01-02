/**
 * CTL-4 (#2384): "Doors that forget the check: 0". Every route of an organisation is called from an address that is not in its list, and refuses before
 * it does anything. The routes are bound without the rules for their input, so that none is refused for that; whatever got through would run into its
 * handler with nonsense, and answer something else. What is no such route has its line in doors.ts and its own test.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type AnyRouteDef, API_TOKEN_SCOPE_NAMES, ROUTES } from '@nexgile/platform-client'
import { z } from 'zod'
import { mintToken } from '../../../../test/helpers/api-tokens.ts'
import { unreachableGitHubConfig } from '../../../../test/helpers/github.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { trialsConfig } from '../../../studio/hosted/__tests__/trials-world.ts'
import { hostedConfig } from '../../../studio/hosted/real/__tests__/hosted-world.ts'
import { type AddressWorld, addressWorld, HOME, OFFICE } from './world.ts'

let a: AddressWorld
let open: WorldApp
const config = { github: unreachableGitHubConfig(), trials: trialsConfig(), hosted: hostedConfig() }
const free = z.record(z.string(), z.any())
const ofOrgs = Object.values(ROUTES as Record<string, AnyRouteDef>).filter((route) => route.scope === 'org' && route.auth !== 'public' && route.id !== 'workspaces.rpc')

beforeAll(async () => {
  a = await addressWorld('doors', config)
  const routes = Object.fromEntries(Object.entries(ROUTES as Record<string, AnyRouteDef>).map(([id, route]) => [id, ofOrgs.includes(route) ? { ...route, ...(route.params && { params: free }), ...(route.query && { query: free }), ...(route.body && { body: z.any() }) } : route]))
  open = await a.copy({ routes })
  await a.save({ mode: 'watch' })
  await a.save()
  await open.deps.addressLists.reread()
}, 60_000)
afterAll(() => a.close())

const pathOf = (route: AnyRouteDef) => route.path.replace(/:(\w+)/g, (_, key: string) => (key === 'orgId' ? a.ctx.orgA.id : key === 'orgSlug' ? a.ctx.orgA.slug : Bun.randomUUIDv7()))
const bodyOf = (route: AnyRouteDef) => {
  if (route.form) {
    const form = new FormData()
    form.set(route.form.file, new File(['x'], 'x', { type: route.form.contentType }))
    return form
  }
  // the kind of the job says which right is asked for
  return route.id === 'specs.agentJobs.create' ? { kind: 'draft' } : route.body ? {} : undefined
}
/** No scope of an API token reaches these, only a program of ours in which the person signed in (`cowork:approve`, authz/scopes.ts). */
const SIGNED_IN_PROGRAM = new Set(['threads.answer'])
/** Null: refused for its address. The routes of the directory (SCIM) say it in the form of their protocol. */
const wentThrough = async (route: AnyRouteDef, cookie: Parameters<WorldApp['call']>[0], headers: Record<string, string> = {}): Promise<string | null> => {
  const { status, text } = await open.call(cookie, route.method, pathOf(route), bodyOf(route), { 'x-test-ip': HOME, ...headers })
  const isRefused = status === 403 && (route.id.startsWith('scim.') ? text.includes('This organisation is reached only from') : text.includes('"code":"address_refused"'))
  return isRefused ? null : `${route.id}: ${status} ${text.slice(0, 120)}`
}
/** All of them, a few at once, with a second between: how often one may ask is not what is tested here. */
const through = async (routes: readonly AnyRouteDef[], cookie: Parameters<WorldApp['call']>[0], headers?: Record<string, string>): Promise<string[]> => {
  const out: string[] = []
  for (let i = 0; i < routes.length; i += 8) {
    a.w.clock.now += 1_000
    out.push(...(await Promise.all(routes.slice(i, i + 8).map((route) => wentThrough(route, cookie, headers)))).filter((said) => said !== null))
  }
  return out
}

describe('every route of an organisation, from an address that it did not list', () => {
  test('refuses its Owner', async () => {
    expect(ofOrgs.length).toBeGreaterThan(2000)
    expect(await through(ofOrgs, a.ctx.members.A.owner)).toEqual([])
  }, 170_000)

  test('refuses a token with every scope, wherever tokens are taken', async () => {
    const taken = ofOrgs.filter((route) => route.auth === 'session_or_token')
    expect(taken.length).toBeGreaterThan(400)
    const token = await mintToken(a.w, a.ctx.orgA.id, a.ctx.members.A.owner, API_TOKEN_SCOPE_NAMES, { service: 'admin' })
    expect(await through(taken.filter(({ id }) => !SIGNED_IN_PROGRAM.has(id)), null, token.headers)).toEqual([])
    // the same token from the office is somebody: the test above does not pass for another reason
    expect((await open.call(null, 'GET', `/api/v1/orgs/${a.ctx.orgA.id}`, undefined, { ...token.headers, 'x-test-ip': OFFICE })).status).toBe(200)
  }, 170_000)

  test('refuses a program in which its Owner signed in, where no token of the organisation is taken', async () => {
    const { accessToken } = await issueTestGrant({ db: a.w.t.db, userId: a.ctx.members.A.owner.userId, scopes: ['cowork:read', 'cowork:write', 'cowork:approve'], resources: ['/api'], now: new Date(a.w.clock.now) })
    const only = ofOrgs.filter(({ id }) => SIGNED_IN_PROGRAM.has(id))
    expect(only).toHaveLength(SIGNED_IN_PROGRAM.size)
    expect(await through(only, null, { authorization: `Bearer ${accessToken}` })).toEqual([])
    // at the office it is not the address that stands in the way
    const [route] = only
    expect((await open.call(null, route!.method, pathOf(route!), bodyOf(route!), { authorization: `Bearer ${accessToken}`, 'x-test-ip': OFFICE })).text).not.toContain('address_refused')
  })

  // USE-2 (#2466): this one belongs to no organisation and names several, so it says for each what stands in the way
  test('tells a program where it cannot ask the company map, also one that signed in before there was one', async () => {
    for (const scopes of [['data:read'], ['workspaces:connect']] as const) {
      const { accessToken } = await issueTestGrant({ db: a.w.t.db, userId: a.ctx.members.A.owner.userId, scopes: [...scopes], resources: ['/api'], now: new Date(a.w.clock.now) })
      const from = async (ip: string) => (await open.call(null, 'GET', '/api/v1/company-map/places', undefined, { authorization: `Bearer ${accessToken}`, 'x-test-ip': ip })).body.items.find((one: { organisation: { id: string } }) => one.organisation.id === a.ctx.orgA.id).refused
      expect([scopes[0], await from(HOME), await from(OFFICE)]).toEqual([scopes[0], 'address_refused', 'off'])
    }
  })
})
