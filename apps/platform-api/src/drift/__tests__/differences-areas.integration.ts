/**
 * DFT-1 with SGN-7: what somebody with a role on a part of a project sees of its differences, on a real database under the
 * policies: the passages of their part, and that there are other sides, never what these say.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Difference, DifferenceCounts, DifferenceList } from '@nexgile/platform-client'
import { aDifference } from '../../../test/helpers/differences.ts'
import { guestRows } from '../../../test/helpers/guests.ts'
import { uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { areaWorld, OURS, SECRET, traces, type AreaWorld } from '../../specs/areas/__tests__/world.ts'

let world: AreaWorld
/** Between the requirement of Shipping and code; between Shipping and Pricing; within Pricing. */
let ours: number
let between: number
let theirs: number
const REPOSITORY = Bun.randomUUIDv7()

beforeAll(async () => {
  world = await areaWorld()
  const { w, A, P, project, shipping, pricing } = world
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '700777', 'acme-areas', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${REPOSITORY}, ${A}, ${installation}, 'github', '900777', ${`acme/${SECRET}`}, 'main', true, ${`https://github.com/acme/${SECRET}`}, ${`https://github.com/acme/${SECRET}.git`}, now())`
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${Bun.randomUUIDv7()}, ${A}, ${project.id}, ${REPOSITORY})`
  const make = (d: Omit<Parameters<typeof aDifference>[1], 'projectId' | 'now'>) => w.t.db.withOrg(A, (tx) => aDifference(tx, { projectId: project.id, now: w.clock.now, ...d }), { userId: P.lead.userId })
  ours = (await make({ documentId: shipping.docs.requirements!, says: `${OURS} is kept for 90 days.`, code: { repositoryId: REPOSITORY, path: `jobs/${SECRET}.ts`, text: `const ${SECRET} = 60` }, responsible: P.sue.userId })).number
  between = (await make({ documentId: shipping.docs.requirements!, says: `${OURS} is kept for 90 days.`, and: { documentId: pricing.docs.requirements!, says: `${SECRET} is kept for 30 days.` } })).number
  theirs = (await make({ documentId: pricing.docs.requirements!, question: `How long is ${SECRET} kept?`, says: `${SECRET} is kept for 90 days.`, code: { repositoryId: REPOSITORY, path: 'a.ts', text: 'const DAYS = 60' } })).number
}, 60_000)
afterAll(() => world?.w.t.drop())

async function ask<T>(who: Person, method: string, path: string, body?: unknown): Promise<{ status: number; body: T; text: string }> {
  const res = await world.w.call(who, method as 'GET', world.of(`/differences${path}`), body)
  return { status: res.status, body: res.body as T, text: res.text }
}

describe('a role on a part of the project (DFT-1, SGN-7)', () => {
  test('the list and the counts have the differences of the part only, and nothing of the other sides', async () => {
    const list = await ask<DifferenceList>(world.P.vic, 'GET', '')
    expect([list.status, list.body.items.map((d) => d.number).sort()]).toEqual([200, [ours, between].sort()])
    expect(traces(world, list.text)).toEqual([])
    const counts = await ask<DifferenceCounts>(world.P.vic, 'GET', '/counts')
    expect(counts.body).toMatchObject({ waiting: 2, mine: 0, documents: [{ documentId: world.shipping.docs.requirements, waiting: 2 }] })
    expect(traces(world, counts.text)).toEqual([])
    expect((await ask<DifferenceCounts>(world.P.whole, 'GET', '/counts')).body.waiting).toBe(3)
    // a document of the other part says nothing, as one that is not there
    expect((await ask<DifferenceList>(world.P.vic, 'GET', `?documentId=${world.pricing.docs.requirements}`)).body.items).toEqual([])
  })

  test('one with code, one with a passage of the other part: there is a side that they may not see', async () => {
    const code = await ask<Difference>(world.P.sue, 'GET', `/${ours}`)
    expect(code.body.places.map((p) => [p.kind, p.readable, p.says, p.value])).toEqual([['requirement', true, `${OURS} is kept for 90 days.`, '90 days'], ['code', false, null, null]])
    expect(code.body).toMatchObject({ waits: true, waitsForMe: true, may: { codeWrong: true, textWrong: true, ask: true } })
    const both = await ask<Difference>(world.P.sue, 'GET', `/${between}`)
    expect(both.body.places.map((p) => p.readable)).toEqual([true, false])
    expect(both.body.waits).toBe(true)
    expect(traces(world, code.text + both.text)).toEqual([])
    // Pia has the other part
    const pia = await ask<Difference>(world.P.pia, 'GET', `/${between}`)
    expect(pia.body.places.map((p) => [p.readable, p.value])).toEqual([[true, '30 days'], [false, null]])
    expect(pia.text).not.toContain(OURS)
    // and who has both, both
    expect((await ask<Difference>(world.P.two, 'GET', `/${between}`)).body.places.every((p) => p.readable)).toBe(true)
  })

  test('one of the other part is not there, for reading and for deciding', async () => {
    for (const [method, path, body] of [['GET', '', undefined], ['POST', '/decide', { answer: 'code_wrong' }], ['POST', '/hand-over', { userId: null }], ['POST', '/reopen', undefined]] as const) {
      const missing = await ask(world.P.sue, method, `/999${path}`, body)
      const other = await ask(world.P.sue, method, `/${theirs}${path}`, body)
      expect([other.status, missing.status]).toEqual([404, 404])
      expect(traces(world, other.text)).toEqual([])
    }
    expect((await ask<Difference>(world.P.whole, 'GET', `/${theirs}`)).body.state).toBe('open')
  })

  test('an Editor of the part decides, a Viewer and a Commenter do not; nobody without a role sees any', async () => {
    for (const who of [world.P.vic, world.P.com]) expect((await ask(who, 'POST', `/${ours}/decide`, { answer: 'code_wrong' })).status).toBe(403)
    for (const who of [world.P.nora, world.P.outsider]) expect((await ask(who, 'GET', '')).status).toBe(404)
    const decided = await ask<Difference>(world.P.sue, 'POST', `/${ours}/decide`, { answer: 'code_wrong', reason: 'The customers were told 90 days.' })
    expect([decided.status, decided.body.state, decided.body.decision?.by.userId]).toEqual([200, 'code_wrong', world.P.sue.userId])
    expect(traces(world, decided.text)).toEqual([])
    // whom she asks may be somebody of the same part only when they can decide
    expect((await ask(world.P.sue, 'POST', `/${between}/decide`, { answer: 'asked', userId: world.P.vic.userId })).status).toBe(400)
  })

  test('a guest of the project reads both passages, and of a side in the code only that there is one (SGN-10)', async () => {
    const { w, A, P, project } = world
    const guest = await w.signIn(uniqueEmail('differences-guest', 'client.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: project.id, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    const code = await ask<Difference>(guest, 'GET', `/${ours}`)
    expect(code.body.places.map((p) => [p.kind, p.readable, p.says, p.value, p.code])).toEqual([['requirement', true, `${OURS} is kept for 90 days.`, '90 days', null], ['code', false, null, null, null]])
    expect(code.text).not.toContain(SECRET)
    expect((await ask<Difference>(guest, 'GET', `/${between}`)).body.places.map((p) => p.readable)).toEqual([true, true])
    // what waits for a member waits for them
    expect((await ask<DifferenceCounts>(guest, 'GET', '/counts')).body).toMatchObject({ waiting: (await ask<DifferenceCounts>(world.P.whole, 'GET', '/counts')).body.waiting })
    expect((await ask<DifferenceList>(guest, 'GET', '')).body.items.map((d) => d.number).sort()).toEqual([between, theirs].sort())
    const list = await ask<DifferenceList>(guest, 'GET', '?state=all')
    expect(list.body.items.map((d) => d.number).sort()).toEqual([ours, between, theirs].sort())
    expect(list.text).not.toContain(`acme/${SECRET}`)
    expect(list.text).not.toContain(REPOSITORY)
  })

  test('a document of the other part that was deleted ends the waiting for those who see all, and tells the others nothing', async () => {
    const { w, pricing } = world
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${pricing.docs.requirements!}`
    try {
      expect((await ask<Difference>(world.P.whole, 'GET', `/${between}`)).body.waits).toBe(false)
      const sue = await ask<Difference>(world.P.sue, 'GET', `/${between}`)
      expect(sue.body.places[1]).toMatchObject({ readable: false, gone: false })
    } finally {
      await w.t.admin`update spec_documents set deleted_at = null where id = ${pricing.docs.requirements!}`
    }
  })
})
