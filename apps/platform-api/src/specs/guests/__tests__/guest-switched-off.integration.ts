/**
 * RPL-9 for people who see less than the whole project (#2550, docs/specs/close-old-system.md): a guest with a role on the project, a guest
 * with one document, and somebody with a role on a part. Once its system is switched off they read since when, as everybody else does, and
 * nothing is asked of them; none of them is told what took its place, and a guest sees the closing of no other project.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { GuestDocumentDetail, GuestDocuments, GuestOrgs, SpecProjectDetail, SpecProjectsPage } from '@nexgile/platform-client'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { areaWorld, type AreaWorld } from '../../areas/__tests__/world.ts'
import { createProject } from '../../store.ts'
import { getGuestDocument, listGuestDocuments } from '../documents.ts'

setDefaultTimeout(60_000)

const ON = '2026-12-01'
let s: AreaWorld
/** What took the place of the shop, and what took the place of something else: no guest may hear of either. */
let next: string
let vault: string
let edgar: Person
let anna: Person

beforeAll(async () => {
  s = await areaWorld()
  const { w, A, P } = s
  const made = (name: string, key: string) =>
    w.t.db.withOrg(A, async (tx) => (await createProject(tx, s.sctx, { userId: P.owner.userId, source: 'person' }, { name, key, visibility: 'private', description: null })).id, { userId: P.owner.userId })
  next = await made('Blueprint of the next shop', 'NEXT')
  vault = await made('Vault', 'VAULT')
  edgar = await w.signIn(`edgar-${crypto.randomUUID().slice(0, 8)}@client.test`)
  anna = await w.signIn(`anna-${crypto.randomUUID().slice(0, 8)}@client.test`)
  const grant = { orgId: A, projectId: s.project.id, by: P.lead.userId, now: w.clock.now }
  await guestRows(w.t.admin, { ...grant, userId: edgar.userId, email: edgar.email, role: 'editor' })
  await guestRows(w.t.admin, { ...grant, userId: anna.userId, email: anna.email, role: 'approver', specId: s.shipping.specId })
  await w.t.admin`update users set display_name = 'Anna Away' where id = ${anna.userId}`
}, 120_000)
afterAll(() => s?.w.close(), 60_000)

async function whileOff<T>(run: () => Promise<T>): Promise<T> {
  const on = [await switchOff(s.w.t.admin, s.A, s.project.id, next), await switchOff(s.w.t.admin, s.A, vault, next)]
  try {
    return await run()
  } finally {
    for (const again of on) await again()
  }
}
const ok = (res: { status: number; text: string; body: unknown }) => {
  expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
  expect(res.text).not.toContain('Blueprint')
  return res.body
}
const project = async (who: Person) => SpecProjectDetail.parse(ok(await s.w.call(who, 'GET', s.of())))

describe('the system of the project was switched off', () => {
  test('a guest with a role on it and somebody with a part of it read the day, and not what took its place', async () => {
    const people = [edgar, s.P.sue, s.P.com, s.P.vic]
    const before = await Promise.all(people.map(project))
    expect(before.map((p) => [p.myRole, p.switchedOff ?? null])).toEqual([['editor', null], ['editor', null], ['commenter', null], ['viewer', null]])
    await whileOff(async () => {
      for (const who of people) {
        const now = await project(who)
        expect([now.switchedOff, now.myRole]).toEqual([{ on: ON, replacedBy: null }, 'viewer'])
        const [listed] = SpecProjectsPage.parse(ok(await s.w.call(who, 'GET', s.org('/spec-projects')))).items.filter((p) => p.id === s.project.id)
        expect(listed?.switchedOff).toEqual({ on: ON, replacedBy: null })
      }
      const { items } = GuestOrgs.parse(ok(await s.w.call(edgar, 'GET', '/api/v1/me/guest-orgs')))
      expect(items.flatMap((o) => o.projects ?? [])).toEqual([expect.objectContaining({ id: s.project.id, role: 'viewer', switchedOffOn: ON })])
    })
    expect(await Promise.all(people.map(project))).toEqual(before)
    const { items } = GuestOrgs.parse(ok(await s.w.call(edgar, 'GET', '/api/v1/me/guest-orgs')))
    expect(items.flatMap((o) => o.projects ?? []).map((p) => 'switchedOffOn' in p)).toEqual([false])
  })

  test('a transaction of the guest finds the closing of their own project only', async () => {
    const closings = (who: Person) =>
      s.w.t.db.withOrg(s.A, async (tx) => (await tx.named('test.closings')<{ id: string }>`select read_only_project_id as id from parity_closings where org_id = ${s.A}`).map((r) => r.id), { userId: who.userId })
    await whileOff(async () => {
      expect(await closings(edgar)).toEqual([s.project.id])
      expect((await closings(s.P.owner)).sort()).toEqual([s.project.id, vault].sort())
    })
  })

  test('a document that was given to a guest for their approval says so, and asks for nothing any more', async () => {
    const documentId = s.shipping.docs.requirements!
    const list = async () => GuestDocuments.parse(ok(await s.w.call(anna, 'GET', s.org('/guest/documents')))).items
    const open = async () => GuestDocumentDetail.parse(ok(await s.w.call(anna, 'GET', s.org(`/guest/documents/${documentId}`))))
    const before = await open()
    expect([before.role, before.signing?.state, before.switchedOffOn ?? null]).toEqual(['approver', 'turn', null])
    await whileOff(async () => {
      const now = await open()
      expect([now.role, now.signing, now.approval, now.switchedOffOn, now.allowed]).toEqual(['viewer', null, null, ON, expect.not.arrayContaining(['document.comment'])])
      expect((await list()).map((d) => [d.approval, d.switchedOffOn])).toEqual(Object.keys(s.shipping.docs).map(() => [null, ON]))
      const pressed = await s.w.call(anna, 'POST', s.org(`/guest/documents/${documentId}/approve`), { revision: before.signing!.revision })
      expect(pressed.status).toBeGreaterThanOrEqual(403)
      const [stored] = (await s.w.t.admin`select count(*)::int as n from spec_phase_approvals where spec_id = ${s.shipping.specId}`) as [{ n: number }]
      expect(stored.n).toBe(0)
    })
    expect(await open()).toEqual(before)
    expect((await list()).filter((d) => 'switchedOffOn' in d)).toEqual([])
  })

  test('who also works in what took its place, as a guest or on a part, only reads here too, and hears its name, but of no plan that they cannot open', async () => {
    const { w, A, P, project: shop } = s
    const grant = { orgId: A, by: P.lead.userId, now: w.clock.now }
    await guestRows(w.t.admin, { ...grant, projectId: next, userId: edgar.userId, email: edgar.email, role: 'viewer' })
    await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role, added_by) values (${A}, ${vault}, ${P.sue.userId}, 'editor', ${P.lead.userId}), (${A}, ${vault}, ${P.lead.userId}, 'viewer', ${P.lead.userId})`
    const detail = async (who: Person, id: string) => SpecProjectDetail.parse((await w.call(who, 'GET', s.org(`/spec-projects/${id}`))).body).switchedOff
    const write = () => w.call(P.sue, 'POST', s.org(`/spec-projects/${vault}/specs`), { name: 'After the closing', type: 'feature' })
    expect((await write()).status).toBe(201)
    const on = [await switchOff(w.t.admin, A, shop.id, next), await switchOff(w.t.admin, A, vault, shop.id)]
    try {
      // the closing stands in the new project, of which Sue has a part: it holds for her as for everybody
      expect([(await write()).status, (await w.call(P.sue, 'GET', s.org(`/spec-projects/${vault}`))).body]).toEqual([403, expect.objectContaining({ myRole: 'viewer' })])
      expect(await detail(edgar, shop.id)).toEqual({ on: ON, replacedBy: { key: 'NEXT', name: 'Blueprint of the next shop' } })
      expect(await detail(P.sue, vault)).toEqual({ on: ON, replacedBy: { key: shop.key, name: 'Shop' } })
      expect(await detail(P.lead, vault)).toEqual({ on: ON, replacedBy: { key: shop.key, name: 'Shop', planId: expect.any(String) } })
      for (const [who, id] of [[edgar, next], [P.sue, shop.id]] as const) expect((await w.call(who, 'GET', s.org(`/spec-projects/${id}/parity`))).status).toBe(404)
      expect((await w.call(P.lead, 'GET', s.org(`/spec-projects/${shop.id}/parity`))).status).toBe(200)
    } finally {
      for (const again of on) await again()
      await w.t.admin`delete from org_guest_grants where project_id = ${next}`
    }
  })

  test('an answer that the closing falls into the middle of is all from before it', async () => {
    const documentId = s.shipping.docs.requirements!
    const actor = { userId: anna.userId, source: 'person' as const }
    let on: (() => Promise<void>) | undefined
    // the last of its transactions reads which systems are switched off; the closing comes just before it
    const db: Db = new Proxy(s.w.t.db, {
      get: (of, key) =>
        key === 'withOrg'
          ? async (...given: Parameters<Db['withOrg']>) => {
              if (given[2]?.name === 'guests.switched_off') on ??= await switchOff(s.w.t.admin, s.A, s.project.id, next)
              return of.withOrg(...given)
            }
          : Reflect.get(of, key),
    })
    const ask = {
      one: (via: Db) => getGuestDocument(via, s.A, actor, documentId, {}, []),
      all: (via: Db) => listGuestDocuments(via, s.A, actor),
    }
    for (const read of Object.values(ask)) {
      const before: unknown = await read(s.w.t.db)
      const during: unknown = await read(db)
      expect(on).toBeDefined()
      const after: unknown = await read(s.w.t.db)
      await on!()
      on = undefined
      expect(during).toEqual(before)
      expect(after).not.toEqual(before)
    }
  })
})
