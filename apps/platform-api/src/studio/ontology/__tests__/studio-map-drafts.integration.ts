/**
 * ONT-6 on PostgreSQL through platform-api: drafts of a program in the map of a project, and several entries that one click approves.
 * Run by `bun run test:platform studio` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_MAP_LIMITS as L, StudioMapApproved, StudioMapConflict, StudioMapDrafted, StudioVersionList, type StudioMapDrafts, type StudioMapKey } from '@nexgile/platform-client'
import { parse } from 'yaml'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { studioEnv } from '../../env.ts'
import { putDrafts } from '../drafts.ts'
import { readEntry } from '../store.ts'
import { DRAFTS, keyOf, mapWorld, type MapWorld } from './map-world.ts'

setDefaultTimeout(120_000)

let m: MapWorld
beforeAll(async () => {
  m = await mapWorld('ont6d')
}, 120_000)
beforeEach(() => {
  m.w.clock.now += 130_000
})
afterAll(() => m?.w.close(), 60_000)

type Draft = StudioMapDrafts['entries'][number]
const table = (name: string, more: Record<string, unknown> = {}): Draft => ({
  kind: 'object',
  content: { id: name, title: `The ${name}`, table: `public.${name}`, key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database', ref: 'orders', place: `public.${name}`, found_by: { method: 'key' } }, owner: 'role:shop-lead', valid: { from: '2020-01-01', until: null }, ...more } as Draft['content'],
})
const put = async (id: string, entries: Draft[], who: Person = m.c.members.A.editor) => {
  const answer = await m.w.call(who, 'POST', m.url(id, '/drafts'), { from: 'from-sql', entries })
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
  return StudioMapDrafted.parse(answer.body)
}
const seen = async (id: string, keys: string[]) => Promise.all(keys.map(async (key) => { const entry = await m.entry(id, key); return { ...keyOf(key), seen: entry.digest!, revision: entry.revision } }))
const together = (id: string, entries: Array<StudioMapKey & { seen: string; revision: number }>, who = m.c.members.A.admin) => m.w.call(who, 'POST', m.url(id, '/approvals'), { entries, note: 'Looked at in the meeting.' })
const versionsOf = async (id: string) => StudioVersionList.parse((await m.w.call(m.c.members.A.viewer, 'GET', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}/versions`)).body).versions
const auditOf = async (id: string, action: string) => (await auditRows(m.w.t.admin, m.c.orgA.id, action)).filter((row) => row.target_id === id)

describe('drafts of a program', () => {
  test('wait outside the package, with what is open about them, and are no news the second time', async () => {
    const id = await m.project()
    const guess = { kind: 'guess' as const, code: 'which_owner', field: 'owner', risk: 'middle' as const, text: 'Who is responsible for customers?', value: 'role:shop-lead', reason: 'The table is in the shop.' }
    const drafts: Draft[] = [{ ...table('customer'), open: [guess] }, table('order'), { kind: 'link', content: { id: 'order-customer', title: 'Order to customer', from: 'order', to: 'customer', source: { kind: 'database', ref: 'orders', place: 'public.order.customer_id' } } as Draft['content'] }]
    expect(await put(id, drafts)).toEqual({ added: 3, updated: 0, proposed: 0, unchanged: 0, stayRemoved: 0, withoutSource: 0, notReadable: 0, sameNames: [] })
    const entry = await m.entry(id, 'object/customer')
    expect(entry).toMatchObject({ state: 'draft', inPackage: false, alone: 'guess', risk: 'middle', open: [guess], sources: ['database orders'] })
    expect((await versionsOf(id)).length).toBe(1)
    expect(await put(id, drafts)).toMatchObject({ added: 0, unchanged: 3 })
    // so somebody who has it open can still approve it
    expect((await m.entry(id, 'object/customer')).revision).toBe(entry.revision)
    expect((await m.approve(id, 'object/customer')).entry).toMatchObject({ state: 'approved', open: [], inPackage: true })
    expect((await auditOf(id, 'studio.map.drafts_put')).map((row) => [row.actor_id, row.details])).toEqual([
      [m.c.members.A.editor.userId, { from: 'from-sql', added: 3, updated: 0, proposed: 0, unchanged: 0, stayRemoved: 0 }],
      [m.c.members.A.editor.userId, { from: 'from-sql', added: 0, updated: 0, proposed: 0, unchanged: 3, stayRemoved: 0 }],
    ])
  })

  test('another find changes a draft that nobody touched, and waits beside what a person changed or approved', async () => {
    const id = await m.project([])
    await put(id, [table('mine'), table('approved'), table('untouched'), table('gone')])
    const mine = await m.entry(id, 'object/mine')
    await m.decide(id, 'object/mine', { decision: 'change', revision: mine.revision, content: { ...mine.content, title: 'As we call it' } })
    await m.approve(id, 'object/approved')
    await m.decide(id, 'object/gone', { decision: 'reject', revision: (await m.entry(id, 'object/gone')).revision, note: 'A copy.', means: 'out' })
    const found = (name: string) => table(name, { fields: { id: { type: 'integer' }, name: { type: 'string' } } })
    expect(await put(id, ['mine', 'approved', 'untouched', 'gone'].map(found))).toMatchObject({ added: 0, updated: 1, proposed: 2, stayRemoved: 1 })
    expect(await m.entry(id, 'object/untouched')).toMatchObject({ state: 'draft', proposals: [], content: { fields: { name: { type: 'string' } } } })
    expect(await m.entry(id, 'object/mine')).toMatchObject({ title: 'As we call it', proposals: [{ changes: expect.any(Array) }] })
    const approved = await m.entry(id, 'object/approved')
    expect(approved).toMatchObject({ state: 'approved', proposals: [{ changes: [{ path: ['fields', 'name'], after: { type: 'string' } }] }] })
    expect((parse((await m.file(id, 'ontology/objects/approved.yaml'))!) as { fields: object }).fields).toEqual({ id: { type: 'integer' } })
    expect((await m.entry(id, 'object/gone')).state).toBe('removed')
    expect((await m.map(id, '?state=removed')).total).toBe(1)
    // the same again is no news for the one that is out either
    const { revision } = await m.entry(id, 'object/gone')
    await put(id, [found('gone')])
    expect((await m.entry(id, 'object/gone')).revision).toBe(revision)
  })

  describe('the owner and the days, said once for all of them', () => {
    const bare = (name: string, more: Record<string, unknown> = {}): Draft => { const { owner: _owner, valid: _valid, ...content } = table(name, more).content as Record<string, unknown>; return { kind: 'object', content: { ...content, ...more } as Draft['content'] } }
    const say = (id: string, entries: Draft[], standing: Record<string, unknown>, who: Person = m.c.members.A.editor) => { m.w.clock.now += 10_000; return m.w.call(who, 'POST', m.url(id, '/drafts'), { from: 'from-sql', entries, ...standing }) }
    const said = async (...call: Parameters<typeof say>) => { const answer = await say(...call); expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)]); return StudioMapDrafted.parse(answer.body) }
    const FROM = { from: '2026-01-01', until: null }

    test('50 drafts of a database are approved with one click, and without them none of the 50', async () => {
      const id = await m.project([])
      const entries = Array.from({ length: 50 }, (_, at) => bare(`table-${at}`))
      const keys = entries.map(({ content }) => `object/${content.id}`)
      await put(id, entries)
      const refused = await together(id, await seen(id, keys))
      expect(refused.status).toBe(409)
      expect(StudioMapConflict.parse(refused.body.error.details).entries).toHaveLength(50)
      expect(await said(id, entries, { owner: 'role:shop-lead', valid: FROM })).toMatchObject({ updated: 50, unchanged: 0 })
      expect(StudioMapApproved.parse((await together(id, await seen(id, keys))).body).approved).toHaveLength(50)
      expect(parse((await m.file(id, 'ontology/objects/table-7.yaml'))!)).toMatchObject({ state: 'approved', owner: 'role:shop-lead', valid: FROM })
      // the program looks again in the night, and somebody says another owner: what is approved stays
      expect(await said(id, entries, { owner: 'role:other' })).toMatchObject({ updated: 0, proposed: 0, unchanged: 50 })
      expect((await m.entry(id, 'object/table-7'))).toMatchObject({ state: 'approved', owner: 'role:shop-lead' })
    })

    test('what a person decided about one entry stays, a wrong owner can be said again, and a new find keeps the owner', async () => {
      const id = await m.project([])
      const entries = [bare('mine'), bare('other'), bare('own', { owner: 'role:finance-head' })]
      await said(id, entries, { owner: 'role:shop-laed', valid: FROM })
      const mine = await m.entry(id, 'object/mine')
      await m.decide(id, 'object/mine', { decision: 'give', revision: mine.revision, owner: `person:${m.c.members.A.admin.email}` })
      expect(await said(id, entries, { owner: 'role:shop-lead' })).toMatchObject({ updated: 1, unchanged: 2 })
      const owners = async () => Promise.all(['mine', 'other', 'own'].map(async (name) => { const { owner, content } = await m.entry(id, `object/${name}`); return [owner, content.valid] }))
      const now = [[`person:${m.c.members.A.admin.email}`, FROM], ['role:shop-lead', FROM], ['role:finance-head', FROM]]
      expect(await owners()).toEqual(now)

      const fields = { id: { type: 'integer' }, name: { type: 'string' } }
      expect(await put(id, [bare('mine', { fields }), bare('other', { fields })])).toMatchObject({ updated: 1, proposed: 1 })
      expect(await owners()).toEqual(now)
      // the difference that the page shows is the field alone, and whoever takes it keeps the owner and the days
      const { proposals, revision } = await m.entry(id, 'object/mine')
      expect(proposals[0]!.changes.map(({ path }) => path)).toEqual([['fields', 'name']])
      const { entry } = await m.decide(id, 'object/mine', { decision: 'take', revision, proposal: proposals[0]!.digest })
      expect(entry).toMatchObject({ owner: `person:${m.c.members.A.admin.email}`, content: { fields, valid: FROM }, blocks: [] })
    })

    test('by which clock a day begins too, and a table that is read again keeps what people have said about its questions', async () => {
      const id = await m.project([])
      const time = { type: 'string', format: 'date-time', agents_may: ['show', 'group'] }
      const orders = (more: object = {}) => bare('orders', { fields: { id: { type: 'integer', agents_may: ['show', 'join'] }, placed_at: time, note: { type: 'string', agents_may: ['show'] }, ...more }, questions: { connection: 'warehouse', rows: [] } })
      await said(id, [orders(), bare('days', { questions: { connection: 'warehouse', rows: [] } })], { owner: 'role:shop-lead', valid: FROM, timeZone: 'europe/berlin' })
      const first = await m.entry(id, 'object/orders')
      expect([first.content.questions, (await m.entry(id, 'object/days')).content.questions]).toEqual([{ connection: 'warehouse', rows: [], time_zone: 'Europe/Berlin' }, { connection: 'warehouse', rows: [] }])
      // a person says who sees what, and closes a column
      const rows = [{ who: 'role:finance-lead', all: true }]
      const fields = { ...(first.content.fields as object), note: { type: 'string', agents_may: 'never' } }
      await m.decide(id, 'object/orders', { decision: 'change', revision: first.revision, content: { ...first.content, fields, questions: { ...(first.content.questions as object), rows } } })
      // months later the table has one more column, and the program that reads it knows nothing of all this
      const late = { type: 'boolean', agents_may: ['show', 'group'] }
      expect(await said(id, [orders({ late })], { timeZone: 'America/New_York' })).toMatchObject({ proposed: 1 })
      const { proposals, revision } = await m.entry(id, 'object/orders')
      expect(proposals[0]!.changes.map(({ path }) => path)).toEqual([['fields', 'late']])
      const { entry } = await m.decide(id, 'object/orders', { decision: 'take', revision, proposal: proposals[0]!.digest })
      expect(entry.content).toMatchObject({ fields: { ...fields, late }, questions: { connection: 'warehouse', rows, time_zone: 'Europe/Berlin' } })
      for (const timeZone of ['', 'Berlin', 5, null]) expect((await say(id, [orders()], { timeZone })).status, String(timeZone)).toBe(400)
    })

    test('an owner who is not here or may not approve, and days that cannot be, are refused, and nothing is taken in', async () => {
      const id = await m.project([])
      const why = async (standing: Record<string, unknown>) => { const { status, body } = await say(id, [bare('one')], standing); return [status, body.error.details?.reason ?? body.error.code] }
      const { editor, admin } = m.c.members.A
      expect(await why({ owner: 'person:nobody@acme.test' })).toEqual([409, 'no_such_owner'])
      // a person of another organisation is nobody here
      expect(await why({ owner: `person:${m.c.members.B.admin.email}` })).toEqual([409, 'no_such_owner'])
      expect(await why({ owner: `person:${editor.email}` })).toEqual([409, 'owner_may_not'])
      for (const owner of ['shop-lead', 'role:Shop Lead', 'role:', 'person:', 'program:x']) expect(await why({ owner }), owner).toEqual([409, 'no_such_owner'])
      for (const standing of [{ owner: '' }, { owner: 5 }, { owner: null }, { valid: null }, { valid: { from: '2026-02-30', until: null } }, { valid: { from: '2026-01-02', until: '2026-01-01' } }, { valid: { from: '2026-01-01' } }, { valid: { until: '2026-01-01' } }, { valid: { ...FROM, state: 'approved' } }]) expect((await why(standing))[0], JSON.stringify(standing)).toBe(400)
      expect((await m.map(id)).total).toBe(0)
      // one day is a time too
      await said(id, [bare('one')], { owner: `person:${admin.email}`, valid: { from: '2026-01-01', until: '2026-01-01' } })
      expect(await m.entry(id, 'object/one')).toMatchObject({ owner: `person:${admin.email}`, blocks: ['last_day_is_over'] })
      expect((await say(id, [bare('two')], { owner: 'role:shop-lead' }, m.c.members.A.viewer)).status).toBe(403)
    })
  })

  test('a new find for an action that cannot be taken back asks both people again', async () => {
    const id = await m.project([])
    const written = parse(DRAFTS.find((file) => file.path === 'ontology/actions/book-refund.yaml')!.content) as Draft['content']
    const refund = (title: string): Draft => ({ kind: 'action', content: { ...written, title } })
    await put(id, [refund('Pay it back')])
    const first = await m.entry(id, 'action/book-refund')
    expect([first.approvals.needed, first.blocks]).toEqual([2, []])
    await m.approve(id, 'action/book-refund')
    expect((await m.entry(id, 'action/book-refund')).approvals.given.length).toBe(1)
    await put(id, [refund('Pay it back at once')])
    // also when the program finds the first words once more
    await put(id, [refund('Pay it back')])
    expect((await m.entry(id, 'action/book-refund')).approvals.given).toEqual([])
  })

  test('nobody approves with a file: what it says about its state counts for nothing', async () => {
    const id = await m.project([])
    await put(id, [table('forged', { state: 'approved', approved: { by: 'person:a@acme.test', at: '2027-01-01T00:00:00Z', digest: `sha256:${'0'.repeat(64)}`, tested: true } })])
    const entry = await m.entry(id, 'object/forged')
    expect(entry).toMatchObject({ state: 'draft', approved: null, approvalNotKnown: false })
    expect(Object.keys(entry.content)).not.toContain('approved')
    const { state: _state, ...file } = (await m.w.call(m.c.members.A.editor, 'POST', m.url(id, '/drafts'), { from: 'from-sql', entries: [{ ...table('forged'), state: 'approved' }] })) as { status: number; state?: unknown }
    expect(file.status).toBe(400)
  })

  test('an id that no entry can have, a find without a source, a value that no entry can have, and an entry of a person with the same table', async () => {
    const id = await m.project([{ path: 'ontology/objects/invoices.yaml', content: 'id: invoices\ntitle: Our invoices\nshare: 0.5\nsource: { kind: database, ref: orders, place: public.invoice }\n' }])
    const { source: _source, ...without } = table('without').content as Record<string, unknown>
    const report = await put(id, [table('Größe & Co'), { kind: 'object', content: without as Draft['content'] }, table('half', { share: 0.5 }), table('invoice'), table('con'), table('CON')])
    expect(report).toMatchObject({ added: 3, proposed: 1, withoutSource: 1, notReadable: 1 })
    expect((await m.map(id)).entries.map((entry) => entry.id).sort()).toEqual(['invoices', 'the-con', 'the-con-2', 'the-groesse-co'])
    expect(await m.entry(id, 'object/invoices')).toMatchObject({ title: 'Our invoices', digest: null, proposals: [{}] })
  })

  test('one entry of more than 4 MB is left out and counted, and the others come in', async () => {
    const id = await m.project([])
    expect(await put(id, [table('huge', { description: '注'.repeat(1_400_000) }), table('large', { description: 'n'.repeat(4_000_000) }), table('small')])).toMatchObject({ added: 2, notReadable: 1 })
    expect((await m.map(id)).entries.map((entry) => entry.id).sort()).toEqual(['large', 'small'])
  })

  test('the same name from two databases is said, and nothing is joined', async () => {
    const id = await m.project([])
    const other = table('customer')
    ;(other.content as Record<string, any>).source = { kind: 'database', ref: 'service', place: 'public.customer' }
    await put(id, [table('customer')])
    expect(await put(id, [other])).toMatchObject({ added: 1, sameNames: [{ kind: 'object', name: 'the customer', ids: ['customer', 'customer-2'] }] })
  })

  test('a document that is kept here comes with its file, so its words are shown only to who may read it', async () => {
    const id = await m.project([])
    const fileId = await addKnowledgeFile(m.w.t.admin, { orgId: m.c.orgA.id, projectId: null, name: 'handbook.pdf', createdBy: m.c.members.A.owner.userId, chunks: [] })
    const editor = m.c.members.A.editor
    const find = (quote: string) => ({ kind: 'rule' as const, content: { id: 'refund-limit', title: 'The limit', source: { kind: 'document' as const, ref: 'handbook.pdf', quote } } })
    const env = studioEnv(m.w.deps)
    const actor = { userId: editor.userId, audit: { type: 'user' as const, id: editor.userId }, meta: {} } as unknown as Parameters<typeof putDrafts>[2]
    // a program outside of the platform names a document without its file
    await put(id, [find('At most 500 euros.')], editor)
    expect((await m.entry(id, 'rule/refund-limit')).origins).toMatchObject([{ access: 'not_kept', file: null, quote: 'At most 500 euros.' }])
    // the same find with the file, for example after it was uploaded
    await m.inA((tx) => putDrafts(env, tx, actor, id, { from: 'from-documents', finds: [find('At most 500 euros.')], documents: { 'handbook.pdf': fileId, 'other.pdf': crypto.randomUUID() } }))
    expect((await m.inA((tx) => readEntry(tx, id, keyOf('rule/refund-limit'))))!.documents).toEqual({ 'handbook.pdf': fileId })
    expect((await m.entry(id, 'rule/refund-limit')).origins).toMatchObject([{ access: 'open', file: fileId, quote: 'At most 500 euros.' }])
    await m.w.t.admin`update knowledge_files set status = 'deleted' where id = ${fileId}`
    expect((await m.entry(id, 'rule/refund-limit')).origins).toMatchObject([{ access: 'closed', file: null, quote: null }])
  })

  test('5,000 drafts with 60 fields each', async () => {
    const id = await m.project()
    const fields = Object.fromEntries(Array.from({ length: 60 }, (_, n) => [n === 0 ? 'id' : `field_${n}`, { type: 'string', title: `Field ${n}` }]))
    const drafts = Array.from({ length: 5_000 }, (_, n) => table(`thing-${n}`, { fields }))
    const times: number[] = []
    for (const changedOnes of [0, 0, 100]) {
      const start = performance.now()
      const report = await put(id, drafts.map((draft, n) => (n < changedOnes ? table(`thing-${n}`, { fields, description: 'Now with words' }) : draft)))
      times.push(performance.now() - start)
      expect([report.added, report.updated, report.unchanged]).toEqual(times.length === 1 ? [5_000, 0, 0] : [0, changedOnes, 5_000 - changedOnes])
    }
    console.log(`5,000 drafts entries: ${times.map((ms) => `${Math.round(ms)} ms`).join(', ')}`)
    expect(Math.max(...times)).toBeLessThan(20_000)
    // more than a map can have is refused, and nothing of it stays
    await m.w.t.admin`insert into studio_map_entries (org_id, project_id, kind, entry_id, in_package, state, content, about, title, risk, rank)
      select org_id, project_id, kind, 'more-' || n, false, 'draft', content, about, title, risk, rank from studio_map_entries, generate_series(1, ${L.entries - 5_005 - 1}) n where project_id = ${id} and entry_id = 'thing-1'`
    const full = await m.w.call(m.c.members.A.editor, 'POST', m.url(id, '/drafts'), { from: 'from-sql', entries: [table('one-more'), table('two-more')] })
    expect([full.status, full.body.error.details]).toEqual([422, { limit: 'studio_map_entries_per_project', max: L.entries }])
    expect((await m.map(id, '?state=all')).total).toBe(L.entries - 1)
    expect((await put(id, [table('one-more')])).added).toBe(1)
    // the same finds again, and a change of one of them, need no room
    expect(await put(id, [table('one-more', { description: 'Now with words' })])).toMatchObject({ added: 0, updated: 1 })

    // what somebody takes out makes room for as much: it is only remembered, so that no program brings it in again (#1684)
    const takeOut = async (key: string) => m.decide(id, key, { decision: 'reject', means: 'out', revision: (await m.entry(id, key)).revision, note: 'No agent needs it.' })
    await takeOut('object/thing-2')
    expect(await put(id, [table('two-more'), table('thing-2')])).toMatchObject({ added: 1, stayRemoved: 1 })
    const all = await m.map(id, '?state=all')
    expect([all.total, all.states.removed]).toEqual([L.entries, 1])
    expect((await put(id, [table('two-more')])).unchanged).toBe(1)
    // and it comes back only when there is room for it
    const bringBack = async () => m.send(id, 'object/thing-2', { decision: 'bring_back', revision: (await m.entry(id, 'object/thing-2')).revision })
    const refused = await bringBack()
    expect([refused.status, refused.body.error.details]).toEqual([422, { limit: 'studio_map_entries_per_project', max: L.entries }])
    await takeOut('object/two-more')
    expect((await bringBack()).status).toBe(200)
  })
})

describe('several entries with one click', () => {
  test('are approved in one version, each with a decision and an audit row of its own', async () => {
    const id = await m.project()
    await put(id, [table('customer'), table('order')])
    const keys = ['object/invoice', 'object/customer', 'read/get-invoice']
    const answer = await together(id, await seen(id, keys))
    expect(answer.status).toBe(200)
    expect(StudioMapApproved.parse(answer.body)).toEqual({ approved: keys.map(keyOf), version: 2 })
    expect((await versionsOf(id))[0]).toMatchObject({ version: 2, madeBy: 'review', message: 'Approved 3 entries of the map, such as "Invoice"', files: DRAFTS.length + 1, changedFiles: 3 })
    for (const key of keys) {
      const entry = await m.entry(id, key)
      expect(entry).toMatchObject({ state: 'approved', inPackage: true, history: [{ decision: 'approve', version: 2, note: 'Looked at in the meeting.' }] })
      expect(parse((await m.file(id, entry.file))!)).toMatchObject({ state: 'approved', approved: { digest: entry.digest } })
    }
    expect((await auditOf(id, 'studio.entry.approved')).map((row) => [row.details.entry, row.details.together]).sort()).toEqual(keys.map((key) => [key, 3]).sort())
    expect((await m.entry(id, 'object/order')).state).toBe('draft')
    // one entry is fine too, and is called by its name
    expect((await together(id, await seen(id, ['object/order']))).status).toBe(200)
    expect((await versionsOf(id))[0]!.message).toBe('Approved "The order"')
  })

  test('never an action, a rule about money or a guess, and then none of the others either', async () => {
    const id = await m.project()
    await put(id, [{ ...table('guessed'), open: [{ kind: 'guess', code: 'x', risk: 'low', text: 'A guess.' }] }, table('sure')])
    for (const key of ['action/book-refund', 'rule/refund-allowed', 'object/guessed']) {
      const answer = await together(id, await seen(id, ['object/sure', key]))
      expect([key, answer.status, StudioMapConflict.parse(answer.body.error.details)]).toEqual([key, 409, { reason: 'some', entries: [{ ...keyOf(key), reason: 'alone' }] }])
    }
    expect((await versionsOf(id)).length).toBe(1)
    expect((await m.map(id, '?state=approved')).total).toBe(0)
    expect(await auditOf(id, 'studio.entry.approved')).toEqual([])
  })

  test('when one of them changed, was decided or cannot be approved, the answer names each, and nothing happens', async () => {
    const id = await m.project()
    await put(id, ['a', 'b', 'c', 'd'].map((name) => table(name)))
    await put(id, [table('nobody', { owner: undefined })])
    const page = await seen(id, ['object/a', 'object/b', 'object/c', 'object/d', 'object/nobody', 'object/invoice'])
    await m.decide(id, 'object/b', { decision: 'reject', revision: page[1]!.revision, note: 'No.', means: 'out' }, m.c.members.A.owner)
    await put(id, [table('c', { description: 'Something new' })])
    await m.approve(id, 'object/d')
    const before = await versionsOf(id)
    const answer = await together(id, [...page, { ...keyOf('object/never-there'), seen: page[0]!.seen, revision: 1 }])
    expect(StudioMapConflict.parse(answer.body.error.details)).toEqual({
      reason: 'some', entries: [{ ...keyOf('object/b'), reason: 'decided' }, { ...keyOf('object/c'), reason: 'changed' }, { ...keyOf('object/d'), reason: 'decided' }, { ...keyOf('object/nobody'), reason: 'no_owner' }, { ...keyOf('object/never-there'), reason: 'not_there' }],
    })
    // the right revision and another digest: the person has not seen these words
    const forged = await together(id, [{ ...page[0]!, seen: page[1]!.seen }])
    expect(forged.body.error.details.entries).toEqual([{ ...keyOf('object/a'), reason: 'changed' }])
    expect(await versionsOf(id)).toEqual(before)
    expect((await m.entry(id, 'object/a')).state).toBe('draft')
  })

  test('an entry that is out is not approved, and a version with words of the person who approves is a version of that person', async () => {
    const id = await m.project([])
    await put(id, [table('out'), table('own'), table('found')])
    await m.decide(id, 'object/out', { decision: 'reject', revision: (await m.entry(id, 'object/out')).revision, note: 'No.', means: 'out' })
    expect((await together(id, await seen(id, ['object/found', 'object/out']))).body.error.details.entries).toEqual([{ ...keyOf('object/out'), reason: 'nothing_to_approve' }])
    const own = await m.entry(id, 'object/own')
    await m.decide(id, 'object/own', { decision: 'change', revision: own.revision, content: { ...own.content, title: 'In my words' } })
    expect((await together(id, await seen(id, ['object/found', 'object/own']))).status).toBe(200)
    expect((await versionsOf(id))[0]).toMatchObject({ madeBy: 'person', message: 'Approved 2 entries of the map, such as "The found"' })
  })

  test('the same entry twice, none, and more than 50 are refused before anything is read', async () => {
    const id = await m.project()
    const [one] = await seen(id, ['object/invoice'])
    for (const entries of [[one!, one!], [], Array.from({ length: L.together + 1 }, (_, n) => ({ ...one!, id: `x-${n}` }))]) expect((await together(id, entries)).status).toBe(400)
  })

  test('50 at once take a moment, and are marked as fast', async () => {
    const id = await m.project()
    const names = Array.from({ length: L.together }, (_, n) => `t-${n}`)
    await put(id, names.map((name) => table(name)))
    const page = await seen(id, names.map((name) => `object/${name}`))
    const start = performance.now()
    expect((await together(id, page)).status).toBe(200)
    console.log(`50 approvals entries: ${Math.round(performance.now() - start)} ms`)
    expect((await auditOf(id, 'studio.map.approved_fast')).map((row) => row.details)).toEqual([{ count: 50, seconds: 120 }])
  })

  test('two people with the same list at the same moment: one of them approves', async () => {
    const id = await m.project()
    await put(id, [table('a'), table('b')])
    const page = await seen(id, ['object/a', 'object/b'])
    const answers = await Promise.all([m.c.members.A.admin, m.c.members.A.owner].map((who) => together(id, page, who)))
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect((await versionsOf(id)).length).toBe(2)
    expect((await m.entry(id, 'object/a')).history.length).toBe(1)
  })
})
