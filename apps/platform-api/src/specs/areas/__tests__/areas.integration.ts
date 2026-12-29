/**
 * SGN-7 on PostgreSQL, through the real routes: a role on a part of a project (docs/specs/areas.md, docs/adr/0027-project-areas.md).
 *
 * - who gives, changes and takes such a role, and what is refused;
 * - what one person of each kind of right sees and may do, as a table;
 * - a supplier with Shipping finds no trace of Pricing: lists, search, counts, activity, home, exports, live events;
 * - a spec that changes features of two parts is there for people of both;
 * - "What can this person see?" and who sees a feature, by the rule that decides it;
 * - moving a feature, changing what a spec changes and deleting a feature change who sees what;
 * - the kill switch.
 *
 * Every route as a supplier: test/area-routes.integration.ts. The MCP tools and the agent: area-agent.integration.ts. The live
 * document: area-live.integration.ts. The policy on every table: tables.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_AREA_LIMITS, SpecAreaMember, SpecAreaMembersList, SpecAreaReaders, SpecPersonSees, SpecProjectDetail, SpecProjectsPage, type SpecsAreaRole } from '@nexgile/platform-client'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, putMember } from '../../store.ts'
import { areasOff, areaWorld, OURS, SECRET, SHARED, traces, type AreaWorld } from './world.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
let off: Awaited<ReturnType<typeof areasOff>>

beforeAll(async () => {
  s = await areaWorld()
  off = await areasOff(s.w)
}, 120_000)

afterAll(async () => {
  // no title of a feature or a spec is in a log line or an audit row
  const logs = s.w.lines.join('\n')
  const audit = JSON.stringify(await s.w.t.admin`select details from audit_events where org_id = ${s.A}`)
  for (const t of [SECRET, OURS, SHARED]) expect({ t, inLogs: logs.includes(t), inAudit: audit.includes(t) }).toEqual({ t, inLogs: false, inAudit: false })
  await s.w.close()
})

const get = (who: Person | null, path: string, app: Pick<WorldApp, 'call'> = s.w) => app.call(who, 'GET', path)
const put = (by: Person | null, who: { userId: string }, role: SpecsAreaRole | string, documentIds: string[], app: Pick<WorldApp, 'call'> = s.w) => app.call(by, 'PUT', s.of(`/area-members/${who.userId}`), { role, documentIds })
const remove = (by: Person | null, who: { userId: string }) => s.w.call(by, 'DELETE', s.of(`/area-members/${who.userId}`))
const said = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [res.status, res.body?.error?.code]
const members = async () => SpecAreaMembersList.parse((await get(s.P.lead, s.of('/area-members'))).body)
const sees = async (who: Person, by = s.P.lead) => SpecPersonSees.parse((await get(by, s.of(`/people/${who.userId}/sees`))).body)
const readers = async (documentIds: string[], by = s.P.whole) => SpecAreaReaders.parse((await get(by, s.of(`/area-readers?documentIds=${documentIds.join(',')}`))).body).items
/** Everybody back to the parts of the world. */
const reset = async () => {
  await s.give(s.P.sue, 'editor', [s.features.shipping])
  await s.give(s.P.com, 'commenter', [s.features.shipping])
  await s.give(s.P.vic, 'viewer', [s.features.shipping])
  await s.give(s.P.pia, 'editor', [s.features.pricing])
}

describe('giving a role on a part', () => {
  test("a project's Owners and Admins do it, and the organisation's; nobody else, and a stranger learns nothing", async () => {
    const as = async (by: Person | null) => {
      const all = [await get(by, s.of('/area-members')), await put(by, s.P.nora, 'viewer', [s.features.shipping]), await get(by, s.of(`/people/${s.P.sue.userId}/sees`)), await remove(by, s.P.nora)]
      return all.map((r) => r.status)
    }
    expect({ lead: await as(s.P.lead), owner: await as(s.P.owner), admin: await as(s.P.admin) }).toEqual({ lead: [200, 200, 200, 204], owner: [200, 200, 200, 204], admin: [200, 200, 200, 204] })
    expect(await as(s.P.whole)).toEqual([403, 403, 403, 403])
    for (const who of [s.P.sue, s.P.com, s.P.vic, s.P.lou, s.P.nora, s.P.outsider]) expect(await as(who)).toEqual([404, 404, 404, 404])
    expect(await as(null)).toEqual([401, 401, 401, 401])
    expect((await members()).items.map((m) => m.displayName)).not.toContain('Nora None')
  })

  test('the list has each person with their role and their features by title; giving the same again changes nothing', async () => {
    const list = await members()
    expect(list.isOpen).toBe(false)
    expect(list.items.map((m) => [m.displayName, m.role, m.areas.map((a) => a.title)])).toEqual([
      ['Cory Comment', 'commenter', [`Shipping ${OURS}`]],
      ['Lou Look', 'editor', [`Shipping ${OURS}`]],
      ['Pia Price', 'editor', [`Pricing ${SECRET}`]],
      ['Sue Supplier', 'editor', [`Shipping ${OURS}`]],
      ['Tia Two', 'editor', [`Pricing ${SECRET}`, `Shipping ${OURS}`]],
      ['Vic View', 'viewer', [`Shipping ${OURS}`]],
    ])
    const rows = async () => (await s.w.t.admin`select count(*)::int as n from audit_events where org_id = ${s.A} and action like 'specs.area_member%'`) as Array<{ n: number }>
    const before = await rows()
    expect((await put(s.P.lead, s.P.sue, 'editor', [s.features.shipping])).status).toBe(200)
    expect(await rows()).toEqual(before)
    // there is nothing to take from somebody without such a role
    expect((await remove(s.P.lead, s.P.nora)).status).toBe(404)
    expect(await rows()).toEqual(before)
  })

  test('two Admins have the same part open: the second is told, and what the first took away does not come back unseen', async () => {
    const { shipping, pricing } = s.features
    const save = (by: Person, role: SpecsAreaRole, documentIds: string[], expectedUpdatedAt: string | null) => s.w.call(by, 'PUT', s.of(`/area-members/${s.P.nora.userId}`), { role, documentIds, expectedUpdatedAt })
    const now = async () => (await members()).items.find((m) => m.userId === s.P.nora.userId)
    try {
      // both give it to somebody who has none
      const given = SpecAreaMember.parse((await save(s.P.lead, 'viewer', [shipping, pricing], null)).body)
      expect(said(await save(s.P.owner, 'editor', [shipping], null))).toEqual([409, 'version_conflict'])
      expect((await now())!.role).toBe('viewer')
      // one takes a feature away while the other has the form open
      s.w.clock.now += 1_000
      const less = SpecAreaMember.parse((await save(s.P.owner, 'viewer', [shipping], given.updatedAt)).body)
      expect(said(await save(s.P.lead, 'editor', [shipping, pricing], given.updatedAt))).toEqual([409, 'version_conflict'])
      expect(await now()).toEqual(less)
      expect((await save(s.P.lead, 'editor', [shipping], less.updatedAt)).status).toBe(200)
      // the whole part is taken away meanwhile: also then it does not come back
      const last = (await now())!
      expect((await remove(s.P.owner, s.P.nora)).status).toBe(204)
      expect(said(await save(s.P.lead, 'viewer', [shipping, pricing], last.updatedAt))).toEqual([409, 'version_conflict'])
      expect(await now()).toBeUndefined()
    } finally {
      await remove(s.P.lead, s.P.nora)
    }
  })

  test('refused: people it would mean nothing for, features that are not there, a wrong role, too many', async () => {
    const { shipping, parcels } = s.features
    expect(said(await put(s.P.lead, s.P.whole, 'viewer', [shipping]))).toEqual([409, 'project_member'])
    expect(said(await put(s.P.lead, s.P.admin, 'viewer', [shipping]))).toEqual([409, 'project_member'])
    expect(said(await put(s.P.lead, s.P.outsider, 'viewer', [shipping]))).toEqual([422, 'not_org_member'])
    expect(said(await put(s.P.lead, { userId: crypto.randomUUID() }, 'viewer', [shipping]))).toEqual([422, 'not_org_member'])
    // a product document, a spec's document and one that never was are no areas; the answer says which
    const wrong = await put(s.P.lead, s.P.nora, 'viewer', [shipping, s.productId, s.shipping.docs.requirements!, crypto.randomUUID()])
    expect(said(wrong)).toEqual([400, 'validation_failed'])
    expect((wrong.body as { error: { details: Array<{ path: string }> } }).error.details.map((d) => d.path)).toEqual(['body.documentIds.1', 'body.documentIds.2', 'body.documentIds.3'])
    for (const [role, ids] of [['admin', [shipping]], ['owner', [shipping]], ['viewer', []], ['viewer', [shipping, shipping]], ['viewer', ['x']], ['viewer', Array.from({ length: SPECS_AREA_LIMITS.areasPerMember + 1 }, () => crypto.randomUUID())]] as Array<[string, string[]]>)
      expect({ role, n: ids.length, said: said(await put(s.P.lead, s.P.nora, role, ids)) }).toEqual({ role, n: ids.length, said: [400, 'validation_failed'] })
    // a feature under one that was given already is allowed, and adds nothing
    expect((await put(s.P.lead, s.P.sue, 'editor', [shipping, parcels])).status).toBe(200)
    expect((await sees(s.P.sue)).features.count).toBe(2)
    await reset()
  })

  test('the number of people is limited', async () => {
    const at = new Date(s.w.clock.now)
    const n = SPECS_AREA_LIMITS.membersPerProject - (await members()).items.length
    const run = crypto.randomUUID().slice(0, 8)
    await s.w.t.admin`with u as (insert into users (id, primary_email, display_name) select gen_random_uuid(), ${run} || i || '@a.test', 'Many' from generate_series(1, ${n}) i returning id),
      m as (insert into memberships (org_id, user_id, role) select ${s.A}, id, 'editor' from u returning user_id)
      insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) select ${s.A}, ${s.project.id}, user_id, 'viewer', ${at}, ${at} from m`
      .catch(async () => {
        // the foreign keys look at rows of the same statement only at its end; a database that refuses that gets them one by one
        throw new Error('could not add people')
      })
    const res = await put(s.P.lead, s.P.nora, 'viewer', [s.features.shipping])
    expect([...said(res), (res.body as { error: { details: unknown } }).error.details]).toEqual([422, 'limit_reached', { limit: 'area_members_per_project', max: SPECS_AREA_LIMITS.membersPerProject }])
    // somebody who is on the list can still be changed
    expect((await put(s.P.lead, s.P.sue, 'viewer', [s.features.shipping])).status).toBe(200)
    await s.w.t.admin`delete from users where primary_email like ${`${run}%`}`
    await reset()
  })

  test('a role on the whole project takes its place, and leaves nothing behind when it goes', async () => {
    const at = s.of(`/members/${s.P.vic.userId}`)
    expect((await s.w.call(s.P.lead, 'PUT', at, { role: 'viewer' })).status).toBe(200)
    expect((await members()).items.map((m) => m.displayName)).not.toContain('Vic View')
    expect((await sees(s.P.vic)).sees).toBe('project')
    expect((await get(s.P.vic, s.org(`/specs/${s.pricing.specId}`))).status).toBe(200)
    expect((await s.w.call(s.P.lead, 'DELETE', at)).status).toBe(204)
    expect((await get(s.P.vic, s.of())).status).toBe(404)
    await reset()
  })

  test('only a private project has parts; one that opens to the organisation keeps them, and they count again later', async () => {
    const open = (visibility: string) => s.w.call(s.P.lead, 'PATCH', s.of(), { visibility })
    expect((await open('organisation')).status).toBe(200)
    expect((await members()).isOpen).toBe(true)
    expect(said(await put(s.P.lead, s.P.nora, 'viewer', [s.features.shipping]))).toEqual([409, 'project_open'])
    // everybody in the organisation reads all of it, the supplier too
    expect((await sees(s.P.sue)).sees).toBe('project')
    expect((await get(s.P.sue, s.org(`/specs/${s.pricing.specId}`))).status).toBe(200)
    expect((await open('private')).status).toBe(200)
    expect((await get(s.P.sue, s.org(`/specs/${s.pricing.specId}`))).status).toBe(404)
    expect((await sees(s.P.sue)).sees).toBe('areas')
  })

  test('a role that ends in the organisation ends here too', async () => {
    await s.give(s.P.nora, 'viewer', [s.features.shipping])
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${s.P.nora.userId}`
    expect((await members()).items.map((m) => m.displayName)).not.toContain('Nora None')
    await s.w.t.admin`insert into memberships (org_id, user_id, role) values (${s.A}, ${s.P.nora.userId}, 'editor')`
    expect((await get(s.P.nora, s.of())).status).toBe(404)
  })
})

describe('what each kind of right sees and may do', () => {
  const people = () => ({ owner: s.P.owner, lead: s.P.lead, whole: s.P.whole, sue: s.P.sue, com: s.P.com, vic: s.P.vic, lou: s.P.lou, pia: s.P.pia, two: s.P.two, nora: s.P.nora, outsider: s.P.outsider })
  type Who = keyof ReturnType<typeof people>
  const all = ['owner', 'lead', 'whole', 'sue', 'com', 'vic', 'lou', 'pia', 'two', 'nora', 'outsider'] as const satisfies readonly Who[]
  const wholeProject: Who[] = ['owner', 'lead', 'whole']
  const inShipping: Who[] = ['sue', 'com', 'vic', 'lou', 'two']

  test('reading: the spec, its documents, its item, its test, its file, its comments', async () => {
    const paths = (p: AreaWorld['shipping']) => ({
      spec: s.org(`/specs/${p.specId}`),
      bySlug: s.of(`/specs/by-slug/${p.slug}`),
      document: s.org(`/documents/${p.docs.requirements}`),
      markdown: s.org(`/documents/${p.docs.requirements}/markdown`),
      versions: s.org(`/documents/${p.docs.requirements}/versions`),
      comments: s.org(`/documents/${p.docs.requirements}/comment-threads`),
      suggestions: s.org(`/documents/${p.docs.requirements}/suggestions`),
      item: s.org(`/work-items/${p.itemKey}`),
      itemEvents: s.org(`/work-items/${p.itemKey}/events`),
      kase: s.org(`/test-cases/${p.caseId}`),
      caseComments: s.org(`/test-cases/${p.caseId}/comments`),
      file: s.org(`/knowledge/${p.fileId}`),
      passages: s.org(`/knowledge/${p.fileId}/quotes`),
      attachment: s.org(`/attachments/${p.attachmentId}/info`),
    })
    const people_ = people()
    const expected: Array<[string, AreaWorld['shipping'], Who[]]> = [
      ['shipping', s.shipping, [...wholeProject, ...inShipping]],
      ['pricing', s.pricing, [...wholeProject, 'pia', 'two']],
      ['both', s.both, [...wholeProject, ...inShipping, 'pia']],
      ['loose', s.loose, wholeProject],
    ]
    for (const [name, part, allowed] of expected) {
      for (const [what, path] of Object.entries(paths(part))) {
        const answers = await Promise.all(all.map(async (who) => [who, (await get(people_[who], path)).status] as const))
        // 410: the row of the picture is there, its bytes were never stored
        const there = what === 'attachment' ? 410 : 200
        expect({ name, what, answers }).toEqual({ name, what, answers: all.map((who) => [who, allowed.includes(who) ? there : 404] as const) })
      }
    }
    // the product document of the project is for people with a role on all of it
    const product = await Promise.all(all.map(async (who) => (await get(people_[who], s.org(`/documents/${s.productId}`))).status))
    expect(product).toEqual(all.map((who) => (wholeProject.includes(who) ? 200 : 404)))
  })

  test('writing: a comment, a suggestion, a work item, an edit, as the role says and in the part only', async () => {
    const doc = (p: AreaWorld['shipping']) => p.docs.requirements!
    const can = {
      comment: (who: Person, p: AreaWorld['shipping']) => s.w.call(who, 'POST', s.org(`/documents/${doc(p)}/comment-threads`), { anchor: { type: 'document' }, body: 'Looks good' }),
      itemComment: (who: Person, p: AreaWorld['shipping']) => s.w.call(who, 'POST', s.org(`/work-items/${p.itemKey}/comments`), { body: 'On it' }),
      caseComment: (who: Person, p: AreaWorld['shipping']) => s.w.call(who, 'POST', s.org(`/test-cases/${p.caseId}/comments`), { body: 'Passed here' }),
      item: (who: Person, p: AreaWorld['shipping']) => s.w.call(who, 'POST', s.of('/work-items'), { title: 'One more', specId: p.specId }),
      change: async (who: Person, p: AreaWorld['shipping']) => {
        const [now] = (await s.w.t.admin`select version from work_items where id = ${p.itemId}`) as Array<{ version: number }>
        return s.w.call(who, 'PATCH', s.org(`/work-items/${p.itemKey}`), { version: now!.version, priority: now!.version % 2 ? 'high' : 'low' })
      },
      version: (who: Person, p: AreaWorld['shipping']) => s.w.call(who, 'POST', s.org(`/documents/${doc(p)}/versions`), { name: `v ${crypto.randomUUID().slice(0, 6)}` }),
      ticket: (who: Person, p: AreaWorld['shipping']) => s.w.call(who, 'POST', s.org(`/documents/${doc(p)}/collab-ticket`)),
    }
    const table = async (p: AreaWorld['shipping']) => {
      const out: Record<string, Record<string, string>> = {}
      for (const [what, run] of Object.entries(can)) {
        out[what] = {}
        for (const who of ['whole', 'sue', 'com', 'vic', 'lou', 'pia'] as const) {
          const status = (await run(s.P[who], p)).status
          out[what][who] = status < 300 ? 'yes' : status === 403 ? 'no' : String(status)
        }
      }
      return out
    }
    const editorOnly = { whole: 'yes', sue: 'yes', com: 'no', vic: 'no', lou: 'no', pia: '404' }
    const commenters = { ...editorOnly, com: 'yes' }
    expect(await table(s.shipping)).toEqual({
      comment: commenters, itemComment: commenters, caseComment: commenters, item: { ...editorOnly, pia: '400' }, change: editorOnly, version: editorOnly,
      // a ticket is for reading along too
      ticket: { whole: 'yes', sue: 'yes', com: 'yes', vic: 'yes', lou: 'yes', pia: '404' },
    })
    const outside = { whole: 'yes', sue: '404', com: '404', vic: '404', lou: '404', pia: '404' }
    const loose = await table(s.loose)
    // an item is made in the project: a spec of another part is one that is not there
    expect({ ...loose, item: null }).toEqual({ comment: outside, itemComment: outside, caseComment: outside, item: null, change: outside, version: outside, ticket: outside } as never)
    expect(loose.item).toMatchObject({ whole: 'yes', com: 'no', vic: 'no' })
  })

  test('a work item without a spec would be in no part, and one of a spec cannot be taken out of it', async () => {
    const made = await s.w.call(s.P.sue, 'POST', s.of('/work-items'), { title: 'Lost' })
    expect([...said(made), (made.body as { error: { details: unknown } }).error.details]).toEqual([403, 'forbidden', { reason: 'outside_area' }])
    expect(((await s.w.t.admin`select count(*)::int as n from work_items where org_id = ${s.A} and title = 'Lost'`) as Array<{ n: number }>)[0]!.n).toBe(0)
    const other = await s.w.call(s.P.sue, 'POST', s.of('/work-items'), { title: 'Lost', specId: s.pricing.specId })
    expect(said(other)).toEqual([400, 'validation_failed'])
    const parent = await s.w.call(s.P.sue, 'POST', s.of('/work-items'), { title: 'Lost', specId: s.shipping.specId, parent: s.pricing.itemKey })
    expect(parent.status).toBeGreaterThanOrEqual(400)
    const wait = await s.w.call(s.P.sue, 'POST', s.org(`/work-items/${s.shipping.itemKey}/dependencies`), { waitsFor: s.pricing.itemKey })
    expect(wait.status).toBeGreaterThanOrEqual(400)
  })

  test('#1112: their work items at once, by hand on the board, and with what explains them; what is outside is not there', async () => {
    const version = async (id: string) => ((await s.w.t.admin`select version from work_items where id = ${id}`) as Array<{ version: number }>)[0]!.version
    const bulk = async (who: Person, p: AreaWorld['shipping']) => s.w.call(who, 'PATCH', s.of('/work-items/bulk'), { items: [{ key: p.itemKey, version: await version(p.itemId) }], set: { labelsAdd: [`at-once-${crypto.randomUUID().slice(0, 6)}`] } })
    const move = async (who: Person, p: AreaWorld['shipping'], body: object) => s.w.call(who, 'POST', s.org(`/work-items/${p.itemKey}/move`), { version: await version(p.itemId), ...body })
    const { sue, com, vic } = s.P
    expect([(await bulk(sue, s.shipping)).status, (await bulk(com, s.shipping)).status, (await bulk(vic, s.shipping)).status]).toEqual([200, 403, 403])
    // an item outside is one that is not there
    const outside = await bulk(sue, s.pricing)
    const nowhere = await s.w.call(sue, 'PATCH', s.of('/work-items/bulk'), { items: [{ key: 'SHOP-99999', version: 1 }], set: { priority: 'low' } })
    expect([said(outside), (outside.body as { error: { details: unknown } }).error.details]).toEqual([said(nowhere), (nowhere.body as { error: { details: unknown } }).error.details])
    expect(said(outside)).toEqual([400, 'validation_failed'])

    expect([(await move(sue, s.shipping, { status: 'ready' })).status, (await move(com, s.shipping, { status: 'ready' })).status, (await move(sue, s.pricing, { status: 'ready' })).status]).toEqual([200, 403, 404])
    expect((await move(sue, s.shipping, { after: s.pricing.itemKey })).status).toBe(400)

    // the order is one for the whole project: a place given by somebody who sees a part leaves everybody else's where it was
    const order = async () => ((await s.w.t.admin`select id from work_items where org_id = ${s.A} and project_id = ${s.project.id} order by order_key collate "C" nulls last, number`) as Array<{ id: string }>).map((r) => r.id)
    await s.w.t.admin`update work_items set order_key = null where org_id = ${s.A} and project_id = ${s.project.id}`
    const before = await order()
    expect((await move(sue, s.shipping, { after: s.both.itemKey })).status).toBe(200)
    const after = await order()
    expect(after.filter((id) => id !== s.shipping.itemId)).toEqual(before.filter((id) => id !== s.shipping.itemId))
    expect(after.indexOf(s.shipping.itemId)).toBe(after.indexOf(s.both.itemId) + 1)

    const targets = async (who: Person, kind: string) => ((await get(who, s.of(`/context-targets?kind=${kind}`))).body as { items: Array<{ title: string }> }).items
    for (const kind of ['document', 'spec', 'knowledge_file', 'feedback_item', 'theme']) {
      const items = await targets(sue, kind)
      expect({ kind, some: items.length > 0, secret: JSON.stringify(items).includes(SECRET.toLowerCase()) || JSON.stringify(items).includes(SECRET) }).toEqual({ kind, some: !['feedback_item', 'theme'].includes(kind), secret: false })
    }
    expect((await get(sue, s.of(`/context-targets?id=${s.pricing.docs.requirements}`))).body).toEqual({ items: [] })
    const link = (who: Person, kind: string, targetId: string) => s.w.call(who, 'POST', s.org(`/work-items/${s.shipping.itemKey}/context`), { kind, targetId })
    const made = await link(sue, 'document', s.shipping.docs.design!)
    expect([made.status, (await link(com, 'document', s.shipping.docs.design!)).status]).toEqual([201, 403])
    expect([said(await link(sue, 'document', s.pricing.docs.design!)), said(await link(sue, 'knowledge_file', s.pricing.fileId)), said(await link(sue, 'document', crypto.randomUUID()))]).toEqual([[404, 'not_found'], [404, 'not_found'], [404, 'not_found']])
    // what somebody with a role on the whole project linked from outside is not taken away by them; it stays for the tests of
    // "no trace of the other part" below, whose activity once named its id
    const theirs = await link(s.P.whole, 'document', s.pricing.docs.design!)
    expect(theirs.status).toBe(201)
    const listed = async (who: Person) => ((await get(who, s.org(`/work-items/${s.shipping.itemKey}/context`))).body as { links: Array<{ id: string }> }).links.map((l) => l.id)
    const [mine, hidden] = [(made.body as { id: string }).id, (theirs.body as { id: string }).id]
    expect([await listed(sue), await listed(s.P.whole)]).toEqual([[mine], [mine, hidden]])
    const unlink = (id: string) => s.w.call(sue, 'DELETE', s.org(`/work-items/${s.shipping.itemKey}/context/${id}`))
    expect([(await unlink(hidden)).status, (await unlink(mine)).status, await listed(s.P.whole)]).toEqual([404, 204, [hidden]])
  })

  test('#1112: comments of a Word file that came back go to a document of the part, and to no other', async () => {
    const add = (who: Person, documentId: string) =>
      s.w.call(who, 'POST', s.org(`/documents/${documentId}/returned-items`), {
        items: [{ key: createHash('sha256').update(crypto.randomUUID()).digest('hex').slice(0, 32), kind: 'comment', author: 'Nina from outside', at: null, text: 'Please say which parcel', words: '', answers: [], paragraph: null, threadId: null, as: 'comment', anchor: null }],
      })
    const { sue, com, vic } = s.P
    expect([(await add(com, s.shipping.docs.requirements!)).status, (await add(vic, s.shipping.docs.requirements!)).status, (await add(sue, s.pricing.docs.requirements!)).status]).toEqual([200, 403, 404])
  })

  test('what only a role on the whole project does is not there for a part', async () => {
    const calls: Array<[string, string, string, unknown?]> = [
      ['settings', 'PATCH', s.of(), { name: 'Mine' }],
      ['archive', 'DELETE', s.of()],
      ['members', 'PUT', s.of(`/members/${s.P.nora.userId}`), { role: 'viewer' }],
      ['new spec', 'POST', s.of('/specs'), { name: 'Mine', type: 'feature', flow: 'requirements-first' }],
      ['new feature', 'POST', s.of('/documents'), { kind: 'feature', name: 'mine', title: 'Mine' }],
      ['move', 'PATCH', s.org(`/documents/${s.features.parcels}/position`), { parentId: null }],
      ['features of a spec', 'PUT', s.org(`/specs/${s.shipping.specId}/features`), { documentIds: [] }],
      ['delete an item', 'DELETE', s.org(`/work-items/${s.shipping.itemKey}`)],
      ['releases', 'GET', s.of('/releases')],
      ['automations', 'GET', s.of('/automations')],
      ['feedback', 'GET', s.of('/feedback')],
      ['repositories', 'GET', s.of('/repositories')],
      ['open points', 'GET', s.of('/open-points')],
      ['templates', 'GET', s.of('/templates')],
    ]
    for (const [what, method, path, body] of calls) expect({ what, status: (await s.w.call(s.P.sue, method, path, body)).status }).toEqual({ what, status: 404 })
  })
})

describe('no trace of the other part', () => {
  /** Every list, search, count, download and page of the project a part is enough for, as `who` gets it. */
  const paths = () => ({
    projects: s.org('/spec-projects'),
    project: s.of(),
    byKey: s.org(`/spec-projects/by-key/${s.project.key}`),
    home: s.of('/home'),
    members: s.of('/members'),
    activity: s.of('/activity?limit=100'),
    specs: s.of('/specs'),
    features: s.of('/features/tree'),
    documents: s.of('/documents?kind=feature'),
    ofSpec: s.org(`/specs/${s.both.specId}/features`),
    changes: s.org(`/documents/${s.features.shipping}/changes`),
    links: s.org(`/documents/${s.both.docs.requirements}/links`),
    backlinks: s.org(`/documents/${s.both.docs.requirements}/backlinks`),
    targets: s.of('/mention-targets?q=a'),
    items: s.of('/work-items'),
    groups: s.of('/work-items/groups?groupBy=status'),
    labels: s.of('/work-items/groups?groupBy=label'),
    itemsCsv: s.of('/work-items/export.csv'),
    statuses: s.of('/work-item-statuses'),
    phases: s.of('/phases'),
    views: s.of('/views'),
    mine: s.org('/work-items'),
    cases: s.of('/test-cases'),
    files: s.of('/knowledge'),
    fileSearch: s.of('/knowledge/search?q=file'),
    search: s.org('/specs-search?q=parcel'),
    searchSecret: s.org(`/specs-search?q=${SECRET}`),
    searchProject: s.org(`/specs-search?q=${SECRET}&projectId=${s.project.id}`),
    chats: s.of('/agent-chats'),
    readiness: s.of('/agent-readiness'),
    models: s.of('/agent-models'),
  })

  test('a supplier finds none of it, in any list, search, count or download', async () => {
    const found: Record<string, unknown> = {}
    const answered: string[] = []
    for (const [what, path] of Object.entries(paths())) {
      const res = await get(s.P.sue, path)
      if (res.status >= 500) found[what] = res.text.slice(0, 200)
      const hit = traces(s, res.text, path)
      if (hit.length > 0) found[what] = hit
      if (res.status === 200) answered.push(what)
    }
    expect(found).toEqual({})
    // the paths are real ones: all but the few that are not routes answer
    expect(Object.keys(paths()).filter((p) => !answered.includes(p))).toEqual([])
  })

  test('the same lists tell somebody with a role on the project of both, so the test above looks where there is something', async () => {
    const quiet: string[] = []
    for (const [what, path] of Object.entries(paths())) {
      const res = await get(s.P.whole, path)
      expect({ what, status: res.status }).toEqual({ what, status: 200 })
      if (traces(s, res.text, path).length === 0) quiet.push(what)
    }
    // these have numbers only (compared below), or say nothing of Pricing to anybody: the caller's own views, chats and items, the
    // people and the statuses of the project, what a feature of Shipping or the spec of both leads to
    expect(quiet.sort()).toEqual(['backlinks', 'changes', 'chats', 'groups', 'home', 'links', 'members', 'mine', 'models', 'phases', 'readiness', 'statuses', 'views'])
  })

  test('their own part is all there, with counts of that part only', async () => {
    const list = async (path: string) => (await get(s.P.sue, path)).body as { items: Array<Record<string, unknown>>; total?: number }
    const projects = SpecProjectsPage.parse((await get(s.P.sue, s.org('/spec-projects'))).body)
    expect(projects.items.map((p) => [p.key, p.myRole, p.description])).toEqual([['SHOP', 'editor', null]])
    const project = SpecProjectDetail.parse((await get(s.P.sue, s.of())).body)
    expect(project).toMatchObject({ key: 'SHOP', description: null, myRole: 'editor', areas: [{ documentId: s.features.shipping, title: `Shipping ${OURS}` }] })
    expect(project.allowed.toSorted()).toEqual(['comment.moderate', 'document.comment', 'document.edit', 'document.read', 'document.suggest', 'project.view', 'suggestion.decide', 'version.name', 'workItem.write'])
    // somebody with a role on all of it has no `areas`
    expect(SpecProjectDetail.parse((await get(s.P.whole, s.of())).body).areas).toBeUndefined()
    expect((await list(s.of('/specs'))).items.map((x) => x.slug).toSorted()).toEqual([s.both.slug, s.shipping.slug].toSorted())
    const features = JSON.stringify((await get(s.P.sue, s.of('/features/tree'))).body)
    expect([features.includes(s.features.shipping), features.includes(s.features.parcels)]).toEqual([true, true])
    const search = (await get(s.P.sue, s.org(`/specs-search?q=${OURS}`))).text
    for (const id of [s.shipping.docs.requirements!, s.shipping.itemId, s.shipping.caseId]) expect(search).toContain(id)
    expect((await get(s.P.sue, s.org(`/specs-search?q=${SHARED}`))).text).toContain(s.both.docs.requirements!)
    const numbers = async (who: Person) => {
      const home = (await get(who, s.of('/home'))).body as { sources: { requirements: number }; prompts: unknown[] }
      return [((await get(who, s.of('/work-items/groups?groupBy=status'))).body as { total: number }).total, home.sources.requirements, home.prompts.length]
    }
    const [items] = (await s.w.t.admin`select count(*)::int as all, count(*) filter (where spec_id = any (${`{${s.shipping.specId},${s.both.specId}}`}::uuid[]))::int as ours from work_items where project_id = ${s.project.id}`) as Array<{ all: number; ours: number }>
    expect(items!.ours).toBeLessThan(items!.all)
    expect({ sue: await numbers(s.P.sue), whole: await numbers(s.P.whole) }).toEqual({ sue: [items!.ours, 2, 0], whole: [items!.all, 4, 1] })
  })
})

describe('a project of their own beside the part', () => {
  test('a comparison of systems is there only when each of its features is, and no pair or look tells of another', async () => {
    const by = { userId: s.P.owner.userId, source: 'person' as const }
    const { projectId, feature } = await s.w.t.db.withOrg(s.A, async (tx) => {
      const { id } = await createProject(tx, s.sctx, by, { name: 'Old shop', key: 'OLDS', visibility: 'private' })
      for (const who of [s.P.sue, s.P.whole]) await putMember(tx, s.sctx, by, id, who.userId, 'editor')
      return { projectId: id, feature: (await createProjectDoc(tx, s.sctx, by, id, { kind: 'feature', name: 'old-prices', title: 'Old prices' })).id }
    }, { userId: by.userId })
    const owner = (method: string, path: string, body?: unknown) => s.w.call(s.P.owner, method, s.org(`/feature-comparisons${path}`), body)
    const same = await owner('PUT', '/pairs', { features: [feature, s.features.pricing], answer: 'same' })
    expect(same.status).toBe(200)
    const comparison = `/${(same.body as { comparisonId: string }).comparisonId}`
    expect((await owner('PUT', '/pairs', { features: [feature, s.features.discounts], answer: 'different' })).status).toBe(200)

    const asked = async (who: Person) => {
      const list = await get(who, s.org('/feature-comparisons'))
      const one = await get(who, s.org(`/feature-comparisons${comparison}`))
      const file = await get(who, s.org(`/feature-comparisons${comparison}/export.md`))
      const candidates = await get(who, s.org(`/feature-comparisons/candidates?projects=${projectId},${s.project.id}`))
      return { listed: (list.body as { items: unknown[] }).items.length, status: [one.status, file.status, candidates.status], traces: [list, one, file, candidates].flatMap((r) => traces(s, r.text)) }
    }
    expect(await asked(s.P.sue)).toEqual({ listed: 0, status: [404, 404, 404], traces: [] })
    expect(await asked(s.P.whole)).toMatchObject({ listed: 1, status: [200, 200, 200] })

    // the same in the database, for a read that forgets to ask
    const rows = (who: Person) => s.w.t.db.withOrg(s.A, async (tx) => {
      const [row] = await tx.named('test.comparisons')<{ comparisons: number; refusals: number }>`
        select (select count(*)::int from feature_comparisons) as comparisons, (select count(*)::int from feature_pair_refusals) as refusals`
      return row
    }, { userId: who.userId })
    expect([await rows(s.P.sue), await rows(s.P.whole)]).toEqual([{ comparisons: 0, refusals: 0 }, { comparisons: 1, refusals: 1 }])
    // the other tests look at somebody who has the part and no other project
    expect((await s.w.call(s.P.owner, 'DELETE', s.org(`/spec-projects/${projectId}/members/${s.P.sue.userId}`))).status).toBe(204)
  })
})

describe('both parts', () => {
  test('a spec that changes features of two parts is there for people of both, who each see of its features their own', async () => {
    const featuresFor = async (who: Person) => JSON.stringify((await get(who, s.org(`/specs/${s.both.specId}/features`))).body)
    const [sue, pia, two] = [await featuresFor(s.P.sue), await featuresFor(s.P.pia), await featuresFor(s.P.two)]
    const has = (text: string) => [text.includes(s.features.shipping), text.includes(s.features.discounts)]
    expect({ sue: has(sue), pia: has(pia), two: has(two) }).toEqual({ sue: [true, false], pia: [false, true], two: [true, true] })
  })

  test('the project says to who may move a feature that somebody has a part of it, and to nobody else', async () => {
    const said = async (who: Person) => ((await get(who, s.of(''))).body as { hasParts?: boolean }).hasParts
    expect([await said(s.P.lead), await said(s.P.whole), await said(s.P.vic), await said(s.P.sue)]).toEqual([true, true, undefined, undefined])
  })

  test('who sees a feature because of a part, with the part it is in; for people who may edit the project', async () => {
    const items = await readers([s.features.parcels, s.features.discounts, s.productId])
    const named = Object.fromEntries(items.map((i) => [i.documentId, i.readers.map((r) => [r.displayName, r.area.title])]))
    expect(named[s.features.parcels]).toEqual([['Cory Comment', `Shipping ${OURS}`], ['Lou Look', `Shipping ${OURS}`], ['Sue Supplier', `Shipping ${OURS}`], ['Tia Two', `Shipping ${OURS}`], ['Vic View', `Shipping ${OURS}`]])
    expect(named[s.features.discounts]).toEqual([['Pia Price', `Pricing ${SECRET}`], ['Tia Two', `Pricing ${SECRET}`]])
    // what is not a feature is in no part
    expect(named[s.productId] ?? []).toEqual([])
    expect((await get(s.P.sue, s.of(`/area-readers?documentIds=${s.features.parcels}`))).status).toBe(404)
    expect((await get(s.P.whole, s.of('/area-readers?documentIds=x'))).status).toBe(400)
  })
})

describe('what can this person see?', () => {
  test('each kind of right, worked out by the rule that decides it', async () => {
    const of = async (who: Person) => {
      const v = await sees(who)
      return [v.sees, v.role, v.features.count, v.specs.count, v.workItems, v.testCases, v.knowledgeFiles.count]
    }
    const count = async (who: Person) => {
      const n = async (path: string) => ((await get(who, path)).body as { items: unknown[] }).items.length
      return [await n(s.of('/specs')), await n(s.of('/work-items')), await n(s.of('/test-cases')), await n(s.of('/knowledge'))]
    }
    const v = await sees(s.P.sue)
    expect([v.sees, v.role, v.areas.map((a) => a.documentId)]).toEqual(['areas', 'editor', [s.features.shipping]])
    expect(v.features.items.map((f) => f.id).toSorted()).toEqual([s.features.shipping, s.features.parcels].toSorted())
    expect(v.specs.items.map((x) => x.id).toSorted()).toEqual([s.shipping.specId, s.both.specId].toSorted())
    // the numbers are those of the person's own lists
    expect([v.specs.count, v.workItems, v.testCases, v.knowledgeFiles.count]).toEqual(await count(s.P.sue))
    expect((await of(s.P.nora)).slice(0, 4)).toEqual(['nothing', null, 0, 0])
    expect((await of(s.P.whole)).slice(0, 2)).toEqual(['project', 'editor'])
    expect((await of(s.P.admin))[0]).toBe('project')
    expect((await of(s.P.lou)).slice(0, 2)).toEqual(['areas', 'viewer'])
    expect((await get(s.P.lead, s.of(`/people/${s.P.outsider.userId}/sees`))).status).toBe(404)
  })
})

describe('a feature that moves, and a spec that changes', () => {
  test('moving a feature to another part takes it, its spec and its items from one and gives them to the other', async () => {
    const status = async (who: Person) => [(await get(who, s.org(`/documents/${s.features.parcels}`))).status, (await get(who, s.org(`/specs/${s.shipping.specId}`))).status, (await get(who, s.org(`/work-items/${s.shipping.itemKey}`))).status]
    const move = (parentId: string | null) => s.w.call(s.P.whole, 'PATCH', s.org(`/documents/${s.features.parcels}/position`), { parentId })
    expect({ sue: await status(s.P.sue), pia: await status(s.P.pia) }).toEqual({ sue: [200, 200, 200], pia: [404, 404, 404] })
    expect((await move(s.features.pricing)).status).toBe(200)
    expect({ sue: await status(s.P.sue), pia: await status(s.P.pia), two: await status(s.P.two) }).toEqual({ sue: [404, 404, 404], pia: [200, 200, 200], two: [200, 200, 200] })
    expect((await move(null)).status).toBe(200)
    expect({ sue: await status(s.P.sue), pia: await status(s.P.pia), whole: await status(s.P.whole) }).toEqual({ sue: [404, 404, 404], pia: [404, 404, 404], whole: [200, 200, 200] })
    expect((await move(s.features.shipping)).status).toBe(200)
    expect(await status(s.P.sue)).toEqual([200, 200, 200])
  })

  test('a spec follows the features it changes', async () => {
    const set = (documentIds: string[]) => s.w.call(s.P.whole, 'PUT', s.org(`/specs/${s.loose.specId}/features`), { documentIds })
    const status = async (who: Person) => (await get(who, s.org(`/specs/${s.loose.specId}`))).status
    expect((await set([s.features.shipping])).status).toBe(200)
    expect([await status(s.P.sue), await status(s.P.pia)]).toEqual([200, 404])
    expect((await set([s.features.pricing])).status).toBe(200)
    expect([await status(s.P.sue), await status(s.P.pia)]).toEqual([404, 200])
    expect((await set([])).status).toBe(200)
    expect([await status(s.P.sue), await status(s.P.pia)]).toEqual([404, 404])
  })

  test('a deleted feature takes its part with it, and gives it back when it is restored', async () => {
    const made = (await s.w.call(s.P.whole, 'POST', s.of('/documents'), { kind: 'feature', name: 'returns', title: 'Returns' })).body as { id: string }
    await s.give(s.P.nora, 'viewer', [made.id])
    expect((await get(s.P.nora, s.org(`/documents/${made.id}`))).status).toBe(200)
    expect((await s.w.call(s.P.lead, 'DELETE', s.org(`/documents/${made.id}`))).status).toBeLessThan(300)
    expect((await get(s.P.nora, s.org(`/documents/${made.id}`))).status).toBe(404)
    // they still have the role, on nothing: the project opens and is empty
    const project = SpecProjectDetail.parse((await get(s.P.nora, s.of())).body)
    expect(project.areas).toEqual([])
    expect(((await get(s.P.nora, s.of('/specs'))).body as { items: unknown[] }).items).toEqual([])
    expect((await members()).items.find((m) => m.displayName === 'Nora None')?.areas).toEqual([])
    expect((await remove(s.P.lead, s.P.nora)).status).toBe(204)
    expect((await get(s.P.nora, s.of())).status).toBe(404)
  })
})

describe('the kill switch', () => {
  test('off: nobody is given a part, and who has one sees nothing of the project; the others are as before', async () => {
    await off.during(async () => {
      expect(said(await put(s.P.lead, s.P.nora, 'viewer', [s.features.shipping], off.app))).toEqual([403, 'feature_disabled'])
      expect((await get(s.P.sue, s.of(), off.app)).status).toBe(404)
      expect((await get(s.P.sue, s.org(`/specs/${s.shipping.specId}`), off.app)).status).toBe(404)
      expect(((await get(s.P.sue, s.org('/spec-projects'), off.app)).body as { items: unknown[] }).items).toEqual([])
      expect((await get(s.P.whole, s.org(`/specs/${s.pricing.specId}`), off.app)).status).toBe(200)
      // who has one can still be looked at, and be taken off
      expect((await get(s.P.lead, s.of('/area-members'), off.app)).status).toBe(200)
    })
  })
})
