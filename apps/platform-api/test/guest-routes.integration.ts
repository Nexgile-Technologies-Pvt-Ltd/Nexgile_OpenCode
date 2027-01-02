/**
 * SGN-2: every route of the API, called by a guest of an organisation (docs/adr/0025-guests.md). The guest is given
 * every document the organisation has, as an Approver, and still only the routes named here answer them.
 *
 * **A new route needs nothing here when it refuses guests**: it does unless its handler says `authz.guests: true`, and
 * this test calls it with the request of its isolation fixture (isolation-fixtures.ts, which a route cannot do without)
 * and expects the 404 anybody outside gets. A route that lets guests in is added to `FOR_GUESTS` with what a guest gets
 * there, after somebody thought about what it tells them: the test fails until then.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { defineRoute, responseKind, ROUTES, type RouteTable } from '@nexgile/platform-client'
import { z } from 'zod'
import { orgScope } from '../src/authz/authorize.ts'
import { createHandlers } from '../src/handlers.ts'
import { isOrgAuthz, type HandlerDef } from '../src/http/bind-routes.ts'
import type { RequestContext } from '../src/http/context.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { guestRows } from './helpers/guests.ts'
import { guestPass, guestRoutes, missingFixtures, type PassInput } from './helpers/isolation.ts'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

/** The routes of an organisation that let a guest in, and what of it they may. The rights by role are in guests.integration.ts. */
const FOR_GUESTS: Record<string, string> = {
  'guest.documents.list': 'their own page: each document with the feature above it, when that is theirs too',
  'guest.documents.get': 'one of their documents, with where its approval stands, the names of their other documents around it and the links that lead to one of those',
  'orgs.personalData.get': 'which kinds of personal data the organisation refuses, hides or asks about, in what they write too',
  'guest.evidence.check': 'whether a file that they have is evidence made in a project they are a guest of: who made it and when, as the file says',
  'guest.documents.approve': 'an Approver, the phase whose text the document is',
  'guest.documents.withdrawApproval': 'an Approver, their own approval',
  'guest.documents.sendBack': 'an Approver, the same phase',
  'guest.documents.startSigning': 'an Approver, the same phase, where the policy asks for a signature',
  'specs.signing.get': 'what they themselves are about to sign',
  'specs.signing.sign': 'the same',
  'specs.signing.cancel': 'the same',
  'specs.signatures.list': 'the signatures of one of their documents',
  'specs.signatures.check': 'the same',
  'guest.changeRequests.list': 'the change requests they were asked to decide, while they still approve something in the project',
  'guest.changeRequests.get': 'one of them, with the titles of their own documents only',
  'guest.changeRequests.decide': 'the same, one decision',
  'guest.questionSets.list': 'the question sets somebody sent them, while they can be answered',
  'guest.questionSets.get': 'one of them: its introduction and their own questions, nothing of the project',
  'guest.questionSets.answer': 'the answer to one of these questions',
  'specs.collab.ticket': 'the live text of one of their documents, read-only for all of them',
  'specs.comments.listThreads': 'the comments of one of their documents',
  'specs.comments.createThread': 'a Commenter or an Approver',
  'specs.comments.reply': 'a Commenter or an Approver',
  'specs.comments.edit': 'their own comment',
  'specs.comments.delete': 'their own comment',
  'specs.comments.resolve': 'their own thread',
  'specs.comments.reopen': 'their own thread',
  'specs.comments.setKind': 'their own thread',
  'specs.comments.markRead': 'what they have read, for themselves alone',
  'specs.drawings.ofDocument': 'the clickable designs and slides of one of their documents, as people kept them (KNW-5)',
  'specs.drawings.get': 'one of them, without what members say about it',
  'specs.drawings.html': 'the page of one of its kept versions',
  'specs.attachments.read': 'an image or a file of one of their documents',
  'specs.attachments.info': 'the same',
  'specs.attachments.html': 'the same',
  'specs.caseStates.get': 'the cases that each requirement of one of their documents deals with (DPH-3)',
}

/** Routes of the person, not of an organisation, that say or keep something about an organisation they are a guest of. */
const ABOUT_THEMSELVES: Record<string, string> = {
  'guest.orgs': 'the name and address of each organisation they are a guest of',
  'me.notificationPreferences.put': 'which emails of the organisation they want: they get those about their documents',
  'me.notificationPreferences.reset': 'the same, back to the usual',
  'me.notificationPreferences.emailAgain': 'their own address takes emails again after one came back: nothing of the organisation is in it',
  'oauth.device.open': 'that signing in from a terminal is not turned on for them: said before the code is looked at, so it is the same for every code (CLI-1; the test below)',
  'threads.places': 'that there is no place where they could start a thread (CLI-2; the test below)',
  'companyMap.places': 'that there is no organisation whose company map they could ask (USE-2; the test below)',
}

/**
 * Routes of an organisation without an isolation fixture (its reason is there), so the walk cannot call them. Each
 * was looked at for guests.
 */
const LOOKED_AT: Record<string, string> = {
  'specs.collab.socket': 'takes the ticket of specs.collab.ticket, which guests get for their own documents (guests.integration.ts)',
  'workspaces.rpc': 'a WebSocket that asks for workspace.connect with inOrg() and says nothing of guests: refused like anybody outside (guests.integration.ts)',
  'chatPrograms.lookAtLink': 'what the link from a chat program is for: asks for org.read like the page of the chat programs and lets no guest in, whatever the link is',
  'chatPrograms.claimLink': 'the same link, taken for an account: the same',
  'specs.cloudRuns.publicPicture': 'public: the first picture of a run in a pull request, for whoever has its address of 32 random bytes; the routes that would tell a guest the address answer them 404',
  'installation.get': 'what an installation for one organisation lets out: asks for org.installation.manage and lets no guest in (installation.integration.ts)',
  'installation.switch': 'the same',
  'installation.look': 'the same',
  'installation.update': 'the same',
  'specs.feedback.publicForm': 'public: a feedback form for whoever has its link',
  'specs.feedback.publicSubmit': 'public: the same form sent in',
}

let w: OrgsWorld
let ctx: TwoOrgContext
let guest: Person
let handlers: Record<string, unknown>

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'guest-operator-token' } })
  ctx = await twoOrgs(w, 'gst')
  handlers = createHandlers(w.deps) as unknown as Record<string, unknown>
  guest = await w.signIn(uniqueEmail('guest', 'guests.test'))
  // something to be a guest of from the first call on
  await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)['specs.specs.get']!.setup!(ctx)
  await giveEverything()
}, 120_000)
afterAll(async () => {
  await w?.close()
})

const input = (routes: RouteTable = ROUTES, more: { app?: PassInput['app']; fixtures?: PassInput['fixtures']; handlers?: Record<string, unknown> } = {}): PassInput => ({
  app: more.app ?? w,
  routes,
  fixtures: more.fixtures ?? ISOLATION_FIXTURES,
  ctx,
  handlers: { ...handlers, ...more.handlers },
})

let guestId: string | null = null
/** Every document and spec A has now, as an Approver. */
async function giveEverything(): Promise<void> {
  const { admin } = w.t
  if (!guestId) {
    const [d] = (await admin`select d.id, d.project_id as "projectId" from spec_documents d where d.org_id = ${ctx.orgA.id} and d.deleted_at is null limit 1`) as Array<{ id: string; projectId: string }>
    if (!d) throw new Error('A has no document to give')
    guestId = (await guestRows(admin, { orgId: ctx.orgA.id, projectId: d.projectId, documentId: d.id, by: ctx.members.A.owner.userId, userId: guest.userId, email: guest.email, role: 'approver', now: w.clock.now })).guestId
  }
  await admin`
    insert into org_guest_grants (id, org_id, guest_id, project_id, document_id, role, ends_at, created_by, created_at)
    select gen_random_uuid(), d.org_id, ${guestId}, d.project_id, d.id, 'approver', now() + interval '80 days', ${ctx.members.A.owner.userId}, now()
    from spec_documents d where d.org_id = ${ctx.orgA.id} and d.spec_id is null and d.deleted_at is null
      and not exists (select 1 from org_guest_grants g where g.org_id = d.org_id and g.guest_id = ${guestId} and g.document_id = d.id and g.ended_at is null)`
  await admin`
    insert into org_guest_grants (id, org_id, guest_id, project_id, spec_id, role, ends_at, created_by, created_at)
    select gen_random_uuid(), s.org_id, ${guestId}, s.project_id, s.id, 'approver', now() + interval '80 days', ${ctx.members.A.owner.userId}, now()
    from specs s where s.org_id = ${ctx.orgA.id} and s.deleted_at is null
      and not exists (select 1 from org_guest_grants g where g.org_id = s.org_id and g.guest_id = ${guestId} and g.spec_id = s.id and g.ended_at is null)`
}

const LIMIT = Math.max(300_000, Object.keys(ROUTES).length * 1_000)

describe('every route of the API as a guest', () => {
  test('the handlers that let guests in are the ones named here, and nobody else is forgotten', () => {
    expect(guestRoutes(handlers)).toEqual(Object.keys(FOR_GUESTS).sort())
    expect(missingFixtures(ROUTES, ISOLATION_FIXTURES)).toEqual([])
    // the routes of an organisation the walk cannot call
    const exempt = Object.keys(ROUTES).filter((id) => typeof (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]?.exempt === 'string' && (ROUTES as RouteTable)[id]!.path.includes(':orgId'))
    expect(exempt.sort()).toEqual(Object.keys(LOOKED_AT).sort())
    // none of the named ones is open to an API token's holder who is a guest: a token is never a guest (authorize.ts)
    expect(Object.keys(FOR_GUESTS).filter((id) => responseKind((ROUTES as RouteTable)[id]!) === 'websocket')).toEqual([])
  })

  test('a guest gets 404 for the link of a chat program, before anybody looks what it is', async () => {
    for (const id of ['chatPrograms.lookAtLink', 'chatPrograms.claimLink'] as const) {
      const ask = async (who: Person) => {
        const { status, body } = await w.call(who, ROUTES[id].method, ROUTES[id].path.replace(':orgId', ctx.orgA.id), { token: 'a'.repeat(43) })
        return [status, (body as { error?: { message?: string } }).error?.message]
      }
      expect([id, await ask(guest)]).toEqual([id, [404, 'Not found.']])
      // only a member hears that the switch is off here
      expect([id, await ask(ctx.members.A.viewer)]).toEqual([id, [403, 'This feature is turned off for now.']])
    }
  })

  test('a guest who types the code of a program hears the same for every code, also where the organisation signs in with codes', async () => {
    const rule = (orgs: string[]) => w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.terminal_program', ${orgs.length ? { enabled: true, allowOrgs: orgs } : { enabled: false }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules`
    const { input: asked } = await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)['oauth.device.open']!.setup!(ctx)
    const { userCode } = asked!.body as { userCode: string }
    const type = async (who: Person, code: string) => {
      const { status, body } = await w.call(who, 'POST', ROUTES['oauth.device.open'].path, { userCode: code })
      const { error } = body as { error?: { code: string; message: string; details?: unknown } }
      return { status, said: error && { code: error.code, message: error.message, details: error.details } }
    }
    const { owner } = ctx.members.A
    try {
      await rule([ctx.orgA.id])
      await w.deps.flags.refresh()
      // the codes are told apart for a member, or the rest would say nothing
      expect([(await type(owner, 'BBBB-BBBB')).status, (await type(owner, userCode)).status]).toEqual([404, 200])
      const unknown = await type(guest, 'BBBB-BBBB')
      expect(unknown).toMatchObject({ status: 403, said: { code: 'feature_disabled' } })
      expect(await type(guest, userCode)).toEqual(unknown)
      expect(JSON.stringify(unknown)).not.toContain(ctx.orgA.id)
      // and it is still its owner's
      expect((await type(owner, userCode)).status).toBe(200)
      // the same where nobody has it: a guest does not learn which organisation does
      await rule([])
      await w.deps.flags.refresh()
      expect(await type(guest, userCode)).toEqual(unknown)
    } finally {
      await w.t.admin`delete from feature_flags where key = 'cloud.terminal_program'`
      await w.deps.flags.refresh()
    }
  })

  test('a guest hears of no place where threads start: not of the organisation, nor of a repository of it', async () => {
    const [repository] = await w.t.admin<Array<{ full_name: string }>>`select full_name from repositories where org_id = ${ctx.orgA.id} and provider <> 'import' limit 1`
    const { status, body } = await w.call(guest, 'GET', `/api/v1/threads/places?remote=${encodeURIComponent(repository?.full_name ?? 'secret/repository')}`)
    expect([status, body]).toEqual([200, { items: [] }])
  })

  test('a guest hears of no company map that could be asked', async () => {
    const { status, body } = await w.call(guest, 'GET', '/api/v1/company-map/places')
    expect([status, body]).toEqual([200, { as: { kind: 'person', name: expect.any(String) }, onlyNumbers: false, items: [] }])
  })

  test('a guest who was given every document of the organisation gets 404 from every other route', async () => {
    const at = performance.now()
    const walked = await guestPass(input(), guest, giveEverything, new Set([...Object.keys(FOR_GUESTS), ...Object.keys(ABOUT_THEMSELVES)]))
    console.info(`guest walk: ${walked.calls} routes, ${walked.problems.length} problems, ${Math.round(performance.now() - at)} ms`)
    expect(walked.problems).toEqual([])
    expect(walked.calls).toBe(Object.values(ISOLATION_FIXTURES as Record<string, IsolationFixture>).filter((f) => typeof f.setup === 'function').length - Object.keys(FOR_GUESTS).length - Object.keys(ABOUT_THEMSELVES).length)
    // they were a guest all the time, with something to see
    const own = await w.call(guest, 'GET', `/api/v1/orgs/${ctx.orgA.id}/guest/documents`)
    expect(own.status).toBe(200)
    expect(own.body.items.length).toBeGreaterThan(100)
  }, LIMIT)
})

describe('the walk catches what it exists to catch', () => {
  const route = (id: string, scope: 'org' | 'user' = 'org') =>
    defineRoute({ id, method: 'GET', path: `/api/v1/${scope === 'org' ? 'orgs/:orgId' : 'of/:orgId'}/${id.replace('.', '-')}`, params: z.strictObject({ orgId: z.string().uuid() }), response: z.object({ name: z.string() }), auth: 'session', scope })
  const extra = { 'test.opened': route('test.opened'), 'test.closed': route('test.closed'), 'test.careless': route('test.careless', 'user') } as const
  const answer = async () => ({ name: 'nothing' })
  const base = { rateLimit: { key: 'user', limit: 300, windowSeconds: 60 }, audit: null, handle: answer } as const
  const more: Record<string, HandlerDef> = {
    // somebody opened a route to guests and told nobody
    'test.opened': { ...base, authz: { action: 'org.read', orgFrom: 'params.orgId', guests: true } } as HandlerDef,
    'test.closed': { ...base, authz: { action: 'org.read', orgFrom: 'params.orgId' } } as HandlerDef,
    // somebody made it a route of the person, which asks only for a session (on a route of an organisation the binder does not take such a check)
    'test.careless': { ...base, authz: async () => 'allow' as const } as HandlerDef,
  }
  const fixture: IsolationFixture = { setup: async (c) => ({ input: { params: { orgId: c.orgA.id } }, ids: [] }) }

  test('a route opened to guests, and one that asks nothing, fail; one that says nothing of guests passes', async () => {
    const routes: RouteTable = { ...ROUTES, ...extra }
    const app = w.app({ routes, handlers: more })
    expect(guestRoutes({ ...handlers, ...more })).toEqual([...Object.keys(FOR_GUESTS), 'test.opened'].sort())
    expect(isOrgAuthz(more['test.careless']!.authz)).toBe(false)
    const fixtures = { 'test.opened': fixture, 'test.closed': fixture, 'test.careless': fixture }
    const walked = await guestPass(input(extra, { app, fixtures, handlers: more }), guest, giveEverything, new Set(Object.keys(FOR_GUESTS)))
    expect(walked.calls).toBe(3)
    expect(walked.problems.map((p) => p.split(' ')[0])).toEqual(['test.opened', 'test.careless'])
  })

  test("a route that reads runs as the guest: a query that forgets whom it answers finds nobody's rows", async () => {
    const reads = async (guests: boolean, who: Person) => {
      const handler = { ...base, authz: { action: 'org.read', orgFrom: 'params.orgId', ...(guests ? { guests: true } : {}) }, handle: async (c: RequestContext) => ({ name: String((await orgScope(c).tx.sql`select 1 from memberships`).length) }) } as unknown as HandlerDef
      const res = await w.app({ routes: { ...ROUTES, 'test.opened': extra['test.opened'] }, handlers: { 'test.opened': handler } }).call(who, 'GET', extra['test.opened'].path.replace(':orgId', ctx.orgA.id))
      return res.status === 200 ? Number(res.body.name) : res.status
    }
    expect(await reads(true, ctx.members.A.viewer)).toBeGreaterThan(3)
    expect(await reads(true, guest)).toBe(0)
    expect(await reads(false, guest)).toBe(404)
  })

  test('a new route without a fixture is named', () => {
    expect(missingFixtures({ ...ROUTES, ...extra }, ISOLATION_FIXTURES)).toEqual(['test.careless', 'test.closed', 'test.opened'])
  })
})
