/** What the settings API does when it calls the route of a page (CLI-10, call.ts), with a page made for the test. */
import { expect, test } from 'bun:test'
import { currentReader, type OrgTx } from '@nexgile/db'
import type { RouteId, SettingsKind } from '@nexgile/platform-client'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { NotAsked, PageRoutes } from '../call.ts'
import { DRIVERS } from '../kinds/index.ts'
import { Settings } from '../run.ts'

const orgId = '01890000-0000-7000-8000-000000000001'
const userId = '01890000-0000-7000-8000-000000000002'
const tx = { orgId } as unknown as OrgTx
const log = { info() {}, warn() {}, child: () => log } as unknown as RequestContext['log']
const person = { kind: 'user', userId } as unknown as RequestContext['principal']
const service = { kind: 'api_token', userId: null, orgId, tokenId: 't', role: 'admin', scopes: ['settings_general:write'] } as unknown as RequestContext['principal']
const ctxOf = (principal: RequestContext['principal']) => ({ principal, org: { orgId }, log, route: { id: 'settingsApi.get' }, headers: new Headers(), audit: {} }) as unknown as RequestContext

const deps = { authorizer: { check: async () => ({ allow: true, standing: {} }) }, flags: { firstDisabled: () => null } } as unknown as AppDeps
const page = (handle: () => Promise<unknown>, more: Partial<HandlerDef> = {}) => ({ authz: { action: 'org.read', orgFrom: 'params.orgId' }, rateLimit: { key: 'user', limit: 1, windowSeconds: 60 }, audit: null, handle, ...more }) as unknown as HandlerDef
const routes = (handlers: Record<string, HandlerDef>) => new PageRoutes(deps, handlers)

test('a page reads for the person of the request, and for nobody when the token is of the organisation', async () => {
  const seen: unknown[] = []
  const pages = routes({ 'orgs.timeZone.get': page(async () => (seen.push(currentReader()), { timeZone: 'UTC' })) })
  for (const principal of [person, service]) expect(await pages.call('orgs.timeZone.get', {}, { ctx: ctxOf(principal), tx, counted: new Set() })).toEqual({ timeZone: 'UTC' })
  expect(seen).toEqual([{ userId, areas: false }, null])
})

test('an answer that is none of the page is a fault of ours, and not passed on', async () => {
  const pages = routes({ 'orgs.timeZone.get': page(async () => ({ timeZone: 5, secret: 'x' })) })
  const refused = await pages.call('orgs.timeZone.get', {}, { ctx: ctxOf(person), tx, counted: new Set() }).catch((error) => error)
  expect(refused).toMatchObject({ code: 'internal' })
  expect(refused.message).not.toContain('secret')
})

test('a dry change looks at what is sent, and asks nobody', async () => {
  let asked = 0
  const pages = routes({ 'orgs.timeZone.set': page(async () => (asked++, { timeZone: 'UTC' })) })
  const send = (body: unknown) => pages.call('orgs.timeZone.set', { body } as never, { ctx: ctxOf(person), tx, counted: new Set(), isDry: true }).catch((error) => error)
  expect(await send({ timeZone: 'UTC' })).toBeInstanceOf(NotAsked)
  expect(await send({ timeZone: 'UTC', colour: 'red' })).toMatchObject({ code: 'validation_failed' })
  expect(asked).toBe(0)
})

test('the service does not start with a route that cannot be called from here', () => {
  const fine = page(async () => null)
  const refused = (id: RouteId, handlers: Record<string, HandlerDef>) => () => routes(handlers).use(id)
  expect(refused('orgs.timeZone.get', { 'orgs.timeZone.get': fine })).not.toThrow()
  expect(refused('orgs.timeZone.get', {})).toThrow('no handler')
  expect(refused('me.get' as RouteId, { 'me.get': fine })).toThrow('not one of an organisation')
  expect(refused('orgs.timeZone.get', { 'orgs.timeZone.get': page(async () => null, { audit: 'org.updated' } as Partial<HandlerDef>) })).toThrow('the binder does something')
})

test('a kind calls the routes that it names, and no other', async () => {
  const pages = { use: () => ({}), sharesTransaction: () => false, call: async (id: string) => ({ id }) } as unknown as PageRoutes
  const with_ = (list: (typeof DRIVERS)[SettingsKind]['list']) => new Settings(deps, pages, { ...DRIVERS, 'time-zone': { ...DRIVERS['time-zone'], list } }).list('time-zone', ctxOf(person), { limit: 10 })
  await expect(with_(async (c) => (await c.call('orgs.members.list' as never), { items: [] }))).rejects.toThrow('does not name the route orgs.members.list')
  // reading does not write either
  await expect(with_(async (c) => (await c.call('orgs.timeZone.set', { body: { timeZone: 'UTC' } }), { items: [] }))).rejects.toThrow('does not name the route orgs.timeZone.set')
  expect(await with_(async (c) => (await c.call('orgs.timeZone.get'), { items: [] }))).toEqual({ items: [], nextCursor: null })
})
