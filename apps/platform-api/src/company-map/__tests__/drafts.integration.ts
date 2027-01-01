/** What programs and agents put into the company map (CMP-1, docs/security/company-map.md: C1, C2): drafts, whatever they say, and never in the place of what a person wrote or approved. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyMapCompared, CompanyMapDrafted, CompanyMapEntry } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { putDrafts, type CompanyFind } from '../drafts.ts'
import { companyWorld, from, WORDS, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('draft')
  await m.source('CRM')
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const find = (id: string, more: Record<string, unknown> = {}, kind: CompanyFind['kind'] = 'object') => ({ kind, content: { ...WORDS[kind](id), id, source: from('crm', `sales.${id}`), ...more } as CompanyFind['content'] })
const put = async (entries: unknown[], more: Record<string, unknown> = {}, who: Person = m.editor) => {
  const answer = await m.w.call(who, 'POST', m.url('/drafts'), { from: 'from-sql', entries, ...more })
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return CompanyMapDrafted.parse(answer.body)
}
const compare = async (entries: unknown[], who: Person = m.editor) => CompanyMapCompared.parse((await m.w.call(who, 'POST', m.url('/drafts/compare'), { from: 'from-sql', entries })).body).entries
const head = async () => (await m.w.t.admin`select version, changes::int as changes from company_maps where org_id = ${m.c.orgA.id}`)[0] as { version: number; changes: number }
/** What waits for a decision in the list of this person, with the numbers that the first page says. */
const open = async (who: Person = m.editor) => {
  const { entries, proposed, states, leaving, facets } = await m.list('?state=open', who)
  return { proposed, entries: entries.filter((one) => one.proposed).map(({ kind, id, state }) => `${kind}/${id} ${state}`), adds: entries.length === states.draft + states.tested + states.outdated + leaving + proposed, kinds: facets.kinds.reduce((sum, { count }) => sum + count, 0) === entries.length }
}
const shows = (...entries: string[]) => ({ proposed: entries.length, entries: entries.map((one) => `${one} approved`), adds: true, kinds: true })
const nothing = { added: 0, updated: 0, proposed: 0, unchanged: 0, stayRemoved: 0, withoutSource: 0, notReadable: 0, noSuchSource: 0, sameNames: [] }

test('what a program finds is a draft, also when it says that somebody approved it', async () => {
  const finds = [find('order', { state: 'approved', approved: { by: 'person:me', at: '2026-01-01T00:00:00Z', digest: 'sha256:x' } }), find('invoice'), find('customer'), { ...find('belongs', {}, 'link'), area: 'Sales', open: [{ kind: 'guess', code: 'link', field: 'from', risk: 'middle', text: 'Only 98 of 100 numbers are there.' }] }]
  expect((await compare(finds)).map(({ id, becomes, at, state }) => [id, becomes, at, state])).toEqual([['order', 'added', 0, null], ['invoice', 'added', 1, null], ['customer', 'added', 2, null], ['belongs', 'added', 3, null]])
  expect(await put(finds, { owner: 'role:sales-lead', valid: { from: '2027-01-01', until: null } })).toEqual({ ...nothing, added: 4 })
  const entry = await m.entry('object/order')
  expect([entry.state, entry.approved, entry.counts, entry.owner, entry.content.valid]).toEqual(['draft', null, false, 'role:sales-lead', { from: '2027-01-01', until: null }])
  const link = await m.entry('link/belongs')
  expect([link.area, link.open.map(({ kind }) => kind), link.alone]).toEqual(['Sales', ['guess'], 'guess'])
  expect((await m.list('?state=all', m.viewer)).total).toBe(0)
})

test('the same find again writes nothing, and a new one corrects a draft that nobody touched', async () => {
  const before = await head()
  expect(await put([find('order'), find('invoice')])).toEqual({ ...nothing, unchanged: 2 })
  expect(await head()).toEqual(before)
  expect(await put([find('order', { title: 'Orders' })])).toEqual({ ...nothing, updated: 1 })
  expect((await m.entry('object/order')).title).toBe('Orders')
})

test('what a person wrote or approved stays, and the find waits beside it', async () => {
  await m.approve('object/order')
  expect(await put([find('order', { title: 'Sales orders' })], {}, m.owner)).toEqual({ ...nothing, proposed: 1 })
  const waits = await m.entry('object/order')
  expect([waits.state, waits.title, waits.proposals[0]!.changes.map(({ path, after }) => [path, after])]).toEqual(['approved', 'Orders', [[['title'], 'Sales orders']]])
  expect((await compare([find('order', { title: 'Sales orders' })])).map(({ becomes }) => becomes)).toEqual(['unchanged'])
  // so there is something to decide, for whoever may: and whoever only reads is not told
  expect([await open(), await open(m.owner), await open(m.viewer)]).toEqual([shows('object/order'), shows('object/order'), shows()])
  expect([waits.proposed, (await m.entry('object/order', m.viewer)).proposed]).toEqual([true, false])

  const taken = await m.decide('object/order', { decision: 'take', revision: waits.revision, proposal: waits.proposals[0]!.digest }, m.editor)
  expect([taken.entry.state, taken.entry.title, taken.entry.counts, taken.entry.proposals]).toEqual(['draft', 'Sales orders', true, []])
  expect(await open()).toEqual(shows())
  // whoever took it has written it, and whoever put it in could have chosen the words
  for (const who of [m.owner]) expect((await m.entry('object/order', who)).blocks).toEqual(['you_wrote'])
  expect((await m.entry('object/order', m.admin)).blocks).toEqual([])
  expect((await m.entry('object/order', m.viewer)).title).toBe('Orders')
  // what waits beside a draft is not counted besides the draft
  expect((await put([find('order', { title: 'Something else' })])).proposed).toBe(1)
  const draft = await m.entry('object/order')
  expect([draft.state, draft.proposals.length, draft.proposed, await open()]).toEqual(['draft', 1, false, shows()])
  await m.decide('object/order', { decision: 'turn_down', revision: draft.revision, proposal: draft.proposals[0]!.digest, note: '' }, m.editor)
  await m.approve('object/order')

  expect((await put([find('order', { title: 'Wrong' })])).proposed).toBe(1)
  expect(await open()).toEqual(shows('object/order'))
  const wrong = await m.entry('object/order')
  const down = await m.decide('object/order', { decision: 'turn_down', revision: wrong.revision, proposal: wrong.proposals[0]!.digest, note: 'No' }, m.editor)
  expect([down.entry.state, down.entry.proposals, down.entry.title, down.entry.proposed, await open()]).toEqual(['approved', [], 'Sales orders', false, shows()])
  expect(await put([find('order', { title: 'Wrong' })])).toEqual({ ...nothing, unchanged: 1 })
  expect((await m.refused(m.send('object/order', { decision: 'take', revision: down.entry.revision, proposal: wrong.proposals[0]!.digest }, m.editor))).reason).toBe('no_such_proposal')
})

// The place of a number and of a link is the table, and a table has many of them (#2505)
test('a second number and a second link of a table are entries of their own, whatever became of the first ones', async () => {
  await put([find('parcel'), find('sender')])
  const ofParcel = { source: from('crm', 'sales.parcel') }
  const number = (id: string, formula: string, more: object = {}) => find(id, { ...ofParcel, object: 'parcel', formula, ...more }, 'number')
  const link = (id: string, field: string) => find(id, { ...ofParcel, from: { object: 'parcel', fields: [field] }, to: { object: 'sender', fields: ['id'] } }, 'link')
  expect(await put([number('weight', 'sum(kilos)'), link('sent-by', 'sender_id')])).toEqual({ ...nothing, added: 2 })
  // a person sees the same before they take it
  expect((await compare([number('postage', 'sum(price)'), link('paid-by', 'payer_id')])).map(({ id, becomes }) => [id, becomes])).toEqual([['postage', 'added'], ['paid-by', 'added']])
  expect(await put([number('postage', 'sum(price)')])).toEqual({ ...nothing, added: 1 })
  expect(await put([link('paid-by', 'payer_id')])).toEqual({ ...nothing, added: 1 })
  expect(await Promise.all(['number/weight', 'number/postage'].map(async (key) => (await m.entry(key)).content.formula))).toEqual(['sum(kilos)', 'sum(price)'])
  // each is found again, alone and in another order, and a new name for the same formula is the same number
  const before = await head()
  for (const entries of [[number('postage', 'sum(price)')], [link('paid-by', 'payer_id'), link('sent-by', 'sender_id'), number('weight', 'sum(kilos)')]]) expect(await put(entries)).toEqual({ ...nothing, unchanged: entries.length })
  expect(await head()).toEqual(before)
  expect(await put([number('what-it-costs', 'sum(price)', { title: 'What it costs' })])).toEqual({ ...nothing, updated: 1 })
  expect((await m.entry('number/postage')).title).toBe('What it costs')
})

test('a find about a source that somebody may not ask waits for the others alone', async () => {
  await m.source('Payroll', [])
  await m.addApproved('object/depot', { source: from('crm', 'sales.depot') })
  expect(await put([find('depot', { title: 'Depot of the wages', source: [from('crm', 'sales.depot'), from('payroll', 'pay.depot')] })], {}, m.owner)).toEqual({ ...nothing, proposed: 1 })
  expect((await m.entry('object/depot', m.owner)).proposals).toHaveLength(1)
  const answer = await m.w.call(m.editor, 'GET', m.url('/entries/object/depot'))
  const { proposals, proposed, more, title } = CompanyMapEntry.parse(answer.body)
  // that something is there which is not for them is said, because they cannot decide about all of it
  expect([proposals, proposed, more, title, /wages|pay/i.exec(answer.text)]).toEqual([[], false, true, 'Object depot', null])
  // the list tells it to those who can decide it: also to somebody who may ask these two sources and no other
  expect([await open(m.owner), await open()]).toEqual([shows('object/depot'), shows()])
  await m.openFor('payroll', [m.editor])
  await m.source('Archive', [])
  expect([await open(), (await m.entry('object/depot')).proposed]).toEqual([shows('object/depot'), true])
  await m.openFor('payroll', [])

  // and one that names an entry which is not for them is not for them either, while another one beside it is
  await m.addApproved('object/wages', { source: from('payroll', 'pay.wages') }, m.owner)
  await m.addApproved('link/depot-order', { source: from('crm', 'sales.depot'), from: { object: 'depot', fields: ['customer'] }, to: { object: 'order', fields: ['number'] } })
  const link = (more: Record<string, unknown>) => find('depot-order', { source: from('crm', 'sales.depot'), from: { object: 'depot', fields: ['customer'] }, to: { object: 'order', fields: ['number'] }, ...more }, 'link')
  const before = await open()
  expect(await put([link({ to: { object: 'wages', fields: ['number'] } })], {}, m.owner)).toEqual({ ...nothing, proposed: 1 })
  expect([await open(), (await open(m.owner)).entries]).toEqual([before, ['object/depot approved', 'link/depot-order approved']])
  expect(await put([link({ title: 'Orders of a depot' })], { from: 'from-docs' }, m.owner)).toEqual({ ...nothing, proposed: 1 })
  expect(await open()).toEqual(shows('link/depot-order'))
  const { revision, proposals: [theirs, ...others] } = await m.entry('link/depot-order', m.editor)
  expect(others).toEqual([])
  await m.decide('link/depot-order', { decision: 'turn_down', revision, proposal: theirs!.digest, note: '' }, m.editor)
  const both = { ...shows('object/depot', 'link/depot-order'), proposed: 2 }
  expect([await open(), await open(m.owner)]).toEqual([shows(), both])
  // one that somebody wants out besides is counted once
  await m.decide('object/depot', { decision: 'want_out', revision: (await m.entry('object/depot')).revision, note: '' }, m.editor)
  expect(await open(m.owner)).toEqual({ ...both, proposed: 1 })
})

test('what somebody took out stays out, and it is said that it was found again', async () => {
  const now = await m.entry('object/invoice')
  await m.decide('object/invoice', { decision: 'take_out', revision: now.revision, note: '' })
  const link = { ...find('to-invoice', {}, 'link') }
  expect(await put([find('invoice', { title: 'Invoices' }), link])).toMatchObject({ stayRemoved: 1 })
  expect((await m.entry('object/invoice')).state).toBe('removed')
  // an entry that names one that is out is not complete
  expect((await m.entry('link/belongs')).names.find(({ id }) => id === 'invoice')?.state).toBe('removed')
})

test('some are not taken, and it is said how many and why', async () => {
  const report = await put([
    { kind: 'object', content: { title: 'No source' } }, find('half', { weight: 1.5 }), find('huge', { description: 'x'.repeat(4_200_000) }), find('turned', { fields: { number: { type: 'string', title: 'Number \u202E rebmuN' } } }), find('elsewhere', { source: from('no-such-base', 'x') }), find('number-of', { object: 'nothing' }, 'number'), find('fine'),
  ])
  expect(report).toEqual({ ...nothing, added: 1, withoutSource: 1, notReadable: 3, noSuchSource: 2 })
  expect((await m.w.call(m.editor, 'POST', m.url('/drafts'), { from: 'from-sql', owner: 'person:nobody@acme.test', entries: [find('other')] })).status).toBe(400)
  expect((await m.w.call(m.editor, 'POST', m.url('/drafts'), { from: 'from-sql', entries: [find('other')], only: [1] })).status).toBe(400)
})

test('what names a find that is not taken is not taken either, nor what names that one', async () => {
  const before = await head()
  // nobody has this source, so for the map there is no such object
  const ghost = find('ghost', { source: from('nowhere', 'sales.ghost'), questions: { connection: 'nowhere', rows: [{ who: 'role:sales', all: true }] } })
  const thing = { ...find('haunted', { in: { crm: { object: 'ghost', key: 'number' } }, leading: 'crm' }, 'thing') }
  const word = { ...find('spook', { stands_for: { thing: 'haunted' } }, 'word') }
  expect(await put([word, thing, ghost])).toEqual({ ...nothing, noSuchSource: 3 })
  expect(await head()).toEqual(before)
})

test('a person takes over some of them, and what these name comes along', async () => {
  const finds = [find('region'), find('shop'), { ...find('shop-region', { from: { object: 'shop', fields: ['number'] }, to: { object: 'region', fields: ['number'] } }, 'link') }, find('unwanted')]
  expect((await compare(finds))[2]!.brings).toEqual([1, 0])
  expect(await put(finds, { only: [2] })).toEqual({ ...nothing, added: 3 })
  expect((await m.w.call(m.admin, 'GET', m.url('/entries/object/unwanted'))).status).toBe(404)
})

test('of a thing that somebody sees only a part of, a find changes nothing', async () => {
  await m.source('ERP', [])
  const thing = find('customer', { in: { crm: { object: 'customer', key: 'number' }, erp: { object: 'kna1', key: 'number' } }, leading: 'crm' }, 'thing')
  await put([find('kna1', { source: from('erp', 'kna1') }), thing], {}, m.owner)
  expect((await m.entry('thing/customer', m.editor)).more).toBe(true)
  const smaller = find('customer', { in: { crm: { object: 'customer', key: 'number' } }, leading: 'crm' }, 'thing')
  expect(await put([smaller])).toEqual({ ...nothing, added: 1 })
  expect(Object.keys((await m.entry('thing/customer')).content.in as object)).toEqual(['crm', 'erp'])
  expect((await m.entry('thing/customer-2')).state).toBe('draft')
})

test('two of the same name are said to whoever brings one of them in, and to nobody who brings in something else', async () => {
  const parcels = { kind: 'object' as const, name: 'parcels', ids: ['parcel', 'parcel-b'] }
  expect((await put([find('parcel', { title: 'Parcels' })])).sameNames).toEqual([])
  expect((await put([find('parcel-b', { title: 'Parcels' })])).sameNames).toEqual([parcels])
  // the first one again is about them too, also when nothing of it is new
  expect(await put([find('parcel', { title: 'Parcels' })])).toEqual({ ...nothing, unchanged: 1, sameNames: [parcels] })
  expect(await put([find('pallet')])).toEqual({ ...nothing, added: 1 })
})

test('what an agent found by itself can be approved by everybody, and a thousand finds come in at once', async () => {
  const actor = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  const env = { audit: m.w.deps.auditSink, now: m.w.deps.now }
  const finds = Array.from({ length: 1_000 }, (_, n) => find(`table-${n}`))
  const started = performance.now()
  const report = await m.inA((tx) => putDrafts(env, tx, actor, { userId: m.editor.userId, standing: { role: 'owner' }, isPerson: false }, { from: 'map-agent', finds, standing: { owner: 'role:sales-lead', valid: { from: '2027-01-01', until: null } }, writer: null }))
  console.info(`1,000 finds: ${Math.round(performance.now() - started)} ms`)
  expect(report.added).toBe(1_000)
  const entry = CompanyMapEntry.parse(await m.entry('object/table-7'))
  expect([entry.blocks, (await m.entry('object/table-7', m.owner)).blocks]).toEqual([[], []])
})
