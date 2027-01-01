/**
 * PRV-3: every route of the company map, called by people of the same organisation who may not see what it is about. The requests are the ones of `isolation-fixtures.ts`, so a new route is in here
 * with its first day. That another organisation, a role without the right and a signed-out person are refused is in `tenant-isolation.integration.ts`, and that a wrong body is in
 * `wrong-requests.integration.ts` (`WRONG_ONLY='^compan'`). Against PostgreSQL; run by `bun run test:platform company-map-doors`. `SHOW_DOORS=1` prints what each route answers.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API_TOKEN_SCOPE_NAMES, type AnyRouteDef, RIGHT_IDS } from '@nexgile/platform-client'
import { COMPANY_MAP_AREA_ROUTES } from '@nexgile/platform-client/company-map-routes'
import { COMPANY_SOURCE_ROUTES } from '@nexgile/platform-client/schemas/company-map-sources'
import { MemoryRateLimitStore, scaledRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { insertToken } from '../src/modules/api-tokens/store.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { requestFor } from './helpers/isolation.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

setDefaultTimeout(240_000)
const ROUTES = Object.entries({ ...COMPANY_MAP_AREA_ROUTES, ...COMPANY_SOURCE_ROUTES }) as unknown as Array<[string, AnyRouteDef]>

let w: OrgsWorld
let ctx: TwoOrgContext
let app: ReturnType<OrgsWorld['app']>
let colleague: Person
beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig() } })
  for (const { key, killSwitch } of FLAGS) if (!killSwitch && key !== 'cloud.beta_allowlist') await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}, now(), 'test')`
  await w.deps.flags.refresh()
  ctx = await twoOrgs(w, 'map-doors')
  app = w.app({ deps: { rateLimitStore: scaledRateLimitStore(new MemoryRateLimitStore({ cleanupIntervalMs: 0 }), 1e6) } })
  colleague = await w.signIn(uniqueEmail('mia', 'a.test'))
  await addMember(w, ctx.orgA.id, colleague, 'editor')
  // may write, approve and ask, and may ask no source that the fixtures make
  const roleId = crypto.randomUUID()
  await w.t.admin`insert into org_roles (org_id, id, name, description, rights, known) values (${ctx.orgA.id}, ${roleId}, 'Everything of the map', '', array['company_map.approve', 'data.ask'], ${[...RIGHT_IDS]})`
  await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${ctx.orgA.id}, ${crypto.randomUUID()}, ${roleId}, ${colleague.userId})`
}, 120_000)
afterAll(async () => { await w?.close() })

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** The same request about things that nobody has: names of the same length, and other ids. */
function aboutNothing(ids: readonly string[]) {
  const other = new Map(ids.filter((id) => UUID.test(id)).map((id) => [id, Bun.randomUUIDv7()]))
  const words = (text: string, [from, to]: readonly [string, string]) => text.replaceAll(from, to)
  return {
    of: (text: string) => [...other].reduce(words, text).replaceAll('secret', 'zecret').replaceAll('Secret', 'Zecret'),
    back: (text: string) => [...other].map(([from, to]) => [to, from] as const).reduce(words, text).replaceAll('zecret', 'secret').replaceAll('Zecret', 'Secret'),
  }
}


/** What rests on no source is for everybody who reads the map: what a person said, and a document of the organisation (docs/cloud/company-map.md). */
const FOR_EVERYBODY: readonly string[] = ['companyMap.paperChanges', 'companyMap.answerPaperChanges', 'companyMapNotes.list', 'companyMapNotes.decide', 'companyMapNotes.ask', 'companyMapNotes.known']
/** The second request finds what the first one wrote, or nothing more to forget. */
const DONE_ONCE: readonly string[] = ['companyMap.create', 'companyMap.drafts', 'companyMap.ask.forgetAll']
const settled = (text: string): string => text.replace(/"requestId":"[^"]*"/, '').replace(/"(updatedAt|at|askedAt|changedAt)":"[^"]*"/g, '')
type Caller = Person | { bearer: string }

/** The request of the fixture, by somebody for whom its source is not there: what the answer tells them, and whether it is the one for names that nobody has. */
async function asked(id: string, route: AnyRouteDef, who: Caller) {
  const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture | undefined>)[id]!
  // what the fixtures write counts for the limits of their people
  w.clock.now += 20_000
  const { input, ids } = await fixture.setup!(ctx)
  for (const table of ['company_sources', 'data_connections']) await w.t.admin.unsafe(`update ${table} set audience = 'people' where org_id = '${ctx.orgA.id}'`)
  const nothing = aboutNothing(ids)
  const good = requestFor(route, input)
  const send = async (path: string, body: unknown) => {
    const answer = await ('bearer' in who ? app.call(null, good.method, path, body, { authorization: `Bearer ${who.bearer}` }) : app.call(who, good.method, path, body))
    return { ...answer, tells: settled(answer.text) }
  }
  const not = await send(nothing.of(good.path), good.body && JSON.parse(nothing.of(JSON.stringify(good.body))))
  const there = await send(good.path, good.body)
  const said = `${good.path} ${JSON.stringify(good.body ?? '')}`
  // they are in this organisation and know it: `companyMap.places` names it
  const own = [ctx.orgA.id, ctx.orgA.slug]
  if (process.env.SHOW_DOORS) console.info(id, there.status, there.text.slice(0, 200))
  return { status: there.status, text: there.text, isTheSame: there.status === not.status && there.tells === nothing.back(not.tells), told: ids.filter((one) => there.text.includes(one) && !said.includes(one) && !own.includes(one)) }
}

describe('somebody who may write and approve, and not ask the source', () => {
  test.each(ROUTES)('%s', async (id, route) => {
    const { status, text, isTheSame, told } = await asked(id, route, colleague)
    expect([text, status < 500 || /"reason":"github_unavailable"/.test(text)]).toEqual([text, true])
    if (FOR_EVERYBODY.includes(id)) return
    expect([told, isTheSame || DONE_ONCE.includes(id) || text]).toEqual([[], true])
  })
})

describe('a token', () => {
  const made: Record<string, string> = {}
  const token = async (name: string, kind: 'personal' | 'service', scopes: readonly string[]) => {
    const at = new Date(w.clock.now)
    return (await w.t.db.withOrg(ctx.orgA.id, (tx) => insertToken(tx, {
      kind, userId: kind === 'personal' ? colleague.userId : null, name, scopes: scopes as never, serviceRole: kind === 'service' ? 'editor' : null, createdBy: ctx.members.A.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000),
    }), { name: 'test' })).token
  }
  beforeAll(async () => {
    for (const kind of ['personal', 'service'] as const) made[kind] = await token(`every scope, ${kind}`, kind, API_TOKEN_SCOPE_NAMES)
  })
  const open = ROUTES.filter(([, route]) => route.auth === 'session_or_token')
  const closed = ROUTES.filter(([, route]) => route.auth !== 'session_or_token')

  test.each(open.flatMap(([id, route]) => (['personal', 'service'] as const).map((kind) => [id, kind, route] as const)))('%s with a %s token of every scope: nothing of a source that it may not ask', async (id, kind, route) => {
    const { status, text, isTheSame, told } = await asked(id, route, { bearer: made[kind]! })
    expect([text, status < 500]).toEqual([text, true])
    if (FOR_EVERYBODY.includes(id)) return
    expect([told, isTheSame || DONE_ONCE.includes(id) || text]).toEqual([[], true])
  })

  test.each(open)('%s: one that has every scope but the one of this route is refused, and told which one it is', async (_id, route) => {
    const bearer = await token('all but one', 'personal', API_TOKEN_SCOPE_NAMES.filter((scope) => !route.scopes!.includes(scope)))
    const { method, path, body } = requestFor(route, { params: { orgId: ctx.orgA.id } })
    const answer = await app.call(null, method, path, body, { authorization: `Bearer ${bearer}` })
    expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([403, 'forbidden', { requiredScopes: route.scopes!.filter((scope) => (API_TOKEN_SCOPE_NAMES as readonly string[]).includes(scope)) }])
  })

  test.each(closed)('%s is for a person who is signed in', async (_id, route) => {
    expect(route.auth).toBe('session')
    const { method, path, body } = requestFor(route, { params: { orgId: ctx.orgA.id } })
    for (const bearer of Object.values(made)) {
      const answer = await app.call(null, method, path, body, { authorization: `Bearer ${bearer}` })
      expect([answer.status, answer.body.error?.details]).toEqual([401, { reason: 'session_only' }])
    }
  })
})
