/**
 * What the test walk of the epic found (#2426): a table that is not there passed the check, one name had two meanings and nobody said so, and a thing was approved across which nobody could ask. Run by
 * `bun run test:platform warnings` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { CompanyMapTried, type CompanyMapKind } from '@nexgile/platform-client'
import { companyWorld, from, keyOf, WORDS, type CompanyWorld } from './company-world.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)
type Content = Record<string, unknown>
let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('warnings')
  await m.source('CRM')
  await m.source('ERP', [m.owner, m.admin])
}, 120_000)
beforeEach(async () => { for (const table of ['company_map_entries', 'company_map_texts', 'company_map_versions', 'company_map_decisions', 'company_maps', 'data_tables']) await m.w.t.admin.unsafe(`delete from ${table} where org_id = '${m.c.orgA.id}'`) })
afterAll(async () => { await m?.w.close() }, 60_000)

/** These tables of a database were read. */
async function read(name: 'CRM' | 'ERP', tables: Record<string, string[]>, { system = 'postgresql', isCut = false, state = 'seen' } = {}): Promise<void> {
  const [row] = (await m.w.t.admin`update data_connections set catalogue_at = now(), system = ${system}, catalogue_is_cut = ${isCut} where org_id = ${m.c.orgA.id} and name = ${name} returning id`) as unknown as [{ id: string }]
  await m.w.t.admin`update company_sources set system = ${system} where org_id = ${m.c.orgA.id} and name = ${name}`
  for (const [place, columns] of Object.entries(tables)) {
    const [schema, table] = place.split('.') as [string, string]
    await m.w.t.admin`insert into data_tables (org_id, connection_id, schema_name, name, kind, columns, state) values (${m.c.orgA.id}, ${row.id}, ${schema}, ${table}, 'table', ${JSON.stringify(columns.map((one) => ({ name: one, type: 'text' })))}::text::jsonb, ${state})`
  }
}
const asks = (connection: string): Content => ({ questions: { connection, rows: [{ who: 'role:sales', all: true }] } })
const attempt = async (kind: CompanyMapKind, content: Content, { who = m.editor, id }: { who?: Person; id?: string } = {}) => {
  const answer = await m.w.call(who, 'POST', m.url('/try'), { kind, ...(id !== undefined && { id }), content })
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return CompanyMapTried.parse(answer.body)
}
const outcome = ({ checks }: CompanyMapTried, name: string): [string, string | null] | null => { const one = checks.find((check) => check.name === name); return one ? [one.outcome, one.note] : null }
const NOT_THERE = 'The source has no table or column with this name that you can ask: '
const COLUMNS = ['number', 'customer', 'amount', 'day']

test('a new object whose table or column is not there is told so while somebody writes it, and a right one passes', async () => {
  const object = (more: Content = {}): Content => ({ ...WORDS.object('invoice'), table: 'sales.invoice', ...asks('crm'), ...more })
  // nobody has read the source yet, so nobody can say that something is missing
  expect(outcome(await attempt('object', object()), 'tables')).toEqual(['not_run', 'The tables of crm were not read yet.'])
  await read('CRM', { 'sales.invoice': COLUMNS })
  expect(outcome(await attempt('object', object()), 'tables')).toEqual(['passed', null])
  expect(outcome(await attempt('object', object({ table: 'sales.nothing' })), 'tables')).toEqual(['failed', `${NOT_THERE}sales.nothing.`])
  const fields = { ...(WORDS.object('invoice').fields as Content), net: { type: 'string', title: 'Net' }, paid: { type: 'string', title: 'Paid', column: 'PAID_ON' } }
  expect(outcome(await attempt('object', object({ fields })), 'tables')).toEqual(['failed', `${NOT_THERE}sales.invoice.net, sales.invoice.PAID_ON.`])
  // as soon as the table is chosen, and before the rest of it is written
  expect(outcome(await attempt('object', { title: 'Invoice', table: 'sales.nothing', ...asks('crm') }), 'tables')).toEqual(['failed', `${NOT_THERE}sales.nothing.`])
  // one that agents may not ask says only where it comes from
  expect(outcome(await attempt('object', { ...WORDS.object('invoice'), table: 'sales.nothing', source: from('crm', 'sales.nothing') }), 'tables')).toEqual(['failed', `${NOT_THERE}sales.nothing.`])
})

test('the names of a system that does not tell capitals apart, tables of which everybody sees their own rows, and a list that was cut', async () => {
  const object = (table: string): Content => ({ ...WORDS.object('invoice'), table, ...asks('crm') })
  await read('CRM', { 'dbo.INVOICE': ['NUMBER', 'Customer', 'AMOUNT', 'DAY'] }, { system: 'sqlserver' })
  expect(outcome(await attempt('object', object('dbo.invoice')), 'tables')).toEqual(['passed', null])
  await m.w.t.admin`delete from data_tables where org_id = ${m.c.orgA.id}`
  await read('CRM', { 'sales.invoice': COLUMNS }, { state: 'own_rows' })
  expect(outcome(await attempt('object', object('sales.invoice')), 'tables')).toEqual(['passed', null])
  // one that nobody opened in Cowork is not there for an agent, whoever looks
  await m.w.t.admin`update data_tables set state = 'not_chosen' where org_id = ${m.c.orgA.id}`
  for (const who of [m.editor, m.owner]) expect(outcome(await attempt('object', object('sales.invoice'), { who }), 'tables')).toEqual(['failed', `${NOT_THERE}sales.invoice.`])
  await read('CRM', { 'sales.other': COLUMNS }, { isCut: true })
  // there are more tables than were read: that this one is not among them says nothing
  expect(outcome(await attempt('object', object('sales.further')), 'tables')).toEqual(['passed', null])
})

test('an object comes from its table, also after it got another one, and what a person said about its source stays', async () => {
  const sourceOf = async (key: string) => { const { kind, id } = keyOf(key); return (await m.w.t.admin`select content->'source' as source from company_map_entries where org_id = ${m.c.orgA.id} and kind = ${kind} and entry_id = ${id}`)[0]!.source }
  const write = async (key: string, more: Content) => {
    const { revision, content } = await m.entry(key, m.editor)
    return m.decide(key, { decision: 'change', revision, content: { ...content, ...more } } as never, m.editor)
  }
  await m.add('object/invoice', { table: 'sales.nothing', ...asks('crm') })
  expect(await sourceOf('object/invoice')).toEqual(from('crm', 'sales.nothing'))
  await write('object/invoice', { table: 'sales.invoice' })
  expect(await sourceOf('object/invoice')).toEqual(from('crm', 'sales.invoice'))
  await write('object/invoice', { title: 'Invoices' })
  expect(await sourceOf('object/invoice')).toEqual(from('crm', 'sales.invoice'))
  // it comes from a document, and the table says only where its rows are
  await m.add('object/told', { table: 'sales.told', ...asks('crm'), source: { kind: 'document', ref: 'handbook.pdf', place: 'page 3' } })
  await write('object/told', { table: 'sales.other' })
  expect(await sourceOf('object/told')).toMatchObject({ kind: 'document', ref: 'handbook.pdf' })
  // nobody says in which source it lies: then it comes from whoever wrote it
  await m.add('object/alone', { table: 'sales.alone' })
  expect(await sourceOf('object/alone')).toEqual({ kind: 'person', ref: `person:${m.editor.userId}` })
  await m.add('word/plain', { stands_for: undefined })
  expect(await sourceOf('word/plain')).toMatchObject({ kind: 'person' })
})

test('one name with two meanings is said to whoever writes it and to whoever decides, in both entries', async () => {
  await m.add('object/invoice', asks('crm'))
  await m.add('word/turnover', { title: 'Turnover', description: 'All invoices that were not cancelled.', stands_for: undefined })
  const number = { ...WORDS.number('turnover'), title: 'Turnover', description: 'All orders.' }
  const said = outcome(await attempt('number', number), 'one name')
  expect(said?.[0]).toBe('failed')
  expect(said?.[1]).toBe('The map also has the word "Turnover". It says: "All invoices that were not cancelled." When both mean the same, let the word stand for the number. When they do not, give one of them another name: whoever asks for "Turnover" now gets two meanings.')
  await m.add('number/turnover', number)
  for (const [key, other] of [['number/turnover', 'word'], ['word/turnover', 'number']] as const) expect([key, (await m.entry(key)).open.map(({ kind, code, text }) => [kind, code, text.startsWith(`The map also has the ${other} "Turnover".`)])]).toEqual([key, [['warning', 'same_name', true]]])
  // it keeps nobody from approving: only a person knows whether both mean the same
  expect((await m.approve('number/turnover')).entry.state).toBe('approved')

  const { revision, content } = await m.entry('word/turnover', m.editor)
  await m.decide('word/turnover', { decision: 'change', revision, content: { ...content, stands_for: { number: 'turnover' } } } as never, m.editor)
  for (const key of ['number/turnover', 'word/turnover']) expect([key, (await m.entry(key)).open]).toEqual([key, []])
  expect(outcome(await attempt('number', number, { id: 'turnover' }), 'one name')).toBeNull()
})

test('what only the whole map says against an entry is approved by itself and not among others, and the one that somebody has open takes the others along', async () => {
  await m.add('object/invoice', asks('crm'))
  await m.approve('object/invoice')
  await m.add('number/turnover', { title: 'Turnover', description: 'All orders.' })
  await m.add('word/turnover', { title: 'Turnover', description: 'All invoices that were not cancelled.', stands_for: undefined })
  await m.add('word/return', { title: 'Return', description: 'Goods that come back to us.', stands_for: undefined })
  const entry = async (key: string) => { const { kind, id, digest, revision } = await m.entry(key); return { kind, id, seen: digest!, revision } }
  const together = async (keys: readonly string[], lead?: string) => m.w.call(m.owner, 'POST', m.url('/decisions'), { decision: 'approve', note: '', entries: await Promise.all(keys.map(entry)), ...(lead !== undefined && { lead: keyOf(lead) }) })
  expect(await Promise.all(['word/turnover', 'word/return'].map(async (key) => (await m.entry(key)).keeps))).toEqual(['against', null])
  const no = await together(['word/return', 'word/turnover'])
  expect([no.status, (no.body as { error: { details: unknown } }).error.details]).toEqual([409, { reason: 'some', entries: [{ kind: 'word', id: 'turnover', reason: 'alone' }] }])
  // all of them or none
  expect((await m.entry('word/return')).state).toBe('draft')
  // whoever has it open has read what speaks against it
  expect((await together(['word/turnover', 'word/return'], 'word/turnover')).status).toBe(200)
  expect(await Promise.all(['word/turnover', 'word/return'].map(async (key) => (await m.entry(key)).state))).toEqual(['approved', 'approved'])
})

test('the picture says of each proposal the same as its page: what only the whole map says against it keeps it from the sure ones, also where only a few entries are read', async () => {
  const fields = { id: {}, customer: {} }
  await m.add('object/invoice', { ...asks('crm'), fields: { ...fields, id: { agents_may: ['show', 'join'] } } })
  await m.add('object/contact', { ...asks('erp'), fields }, m.admin)
  await m.add('number/turnover', { ...WORDS.number('turnover'), title: 'Turnover', description: 'All orders.' })
  await m.add('word/turnover', { title: 'Revenue', also: ['turnovers'], description: 'All invoices that were not cancelled.', stands_for: undefined })
  await m.add('word/return', { title: 'Return', description: 'Goods that come back to us.', stands_for: undefined })
  await m.add('thing/person', { title: 'Person', in: { crm: { object: 'invoice', key: 'id' }, erp: { object: 'contact', key: 'id' } }, sentence: undefined }, m.admin)
  await m.add('thing/bill', { title: 'Bill', in: { crm: { object: 'invoice', key: 'id' } }, sentence: undefined }, m.admin)
  const all = ['number/turnover', 'word/turnover', 'word/return', 'thing/person', 'thing/bill']
  const page = Object.fromEntries(await Promise.all(all.map(async (key) => [key, (await m.entry(key, m.owner)).keeps] as const)))
  expect(page).toEqual({ 'number/turnover': 'money', 'word/turnover': 'against', 'word/return': null, 'thing/person': 'against', 'thing/bill': null })
  const inGraph = async (path: string) => {
    const { entries } = (await m.w.call(m.owner, 'GET', m.url(path))).body as { entries: Array<{ kind: string; id: string; keeps?: string }> }
    return Object.fromEntries(entries.filter(({ kind, id }) => all.includes(`${kind}/${id}`)).map(({ kind, id, keeps }) => [`${kind}/${id}`, keeps ?? null]))
  }
  expect(await inGraph('/graph')).toEqual(page)
  // the list under "Entries" offers nobody what the page then refuses
  const list = (await m.list('?state=open', m.owner)).entries
  expect(Object.fromEntries(list.filter(({ kind, id }) => all.includes(`${kind}/${id}`)).map(({ kind, id, keeps }) => [`${kind}/${id}`, keeps]))).toEqual(page)
  expect((await m.list('?state=open&kind=thing', m.owner)).entries.map(({ id, keeps }) => [id, keeps])).toEqual([['bill', null], ['person', 'against']])
  for (const key of all) expect(await inGraph(`/graph/parts?of=${encodeURIComponent(key)}`)).toMatchObject({ [key]: page[key] })
  // whoever wrote one is told that, and not what else speaks against it
  expect(Object.values(Object.fromEntries((((await m.w.call(m.editor, 'GET', m.url('/graph'))).body as { entries: Array<{ kind: string; id: string; keeps?: string }> }).entries).filter(({ kind }) => kind === 'word').map(({ id, keeps }) => [id, keeps])))).toEqual(['yours', 'yours'])
})

test('another word for it and another ending are the same name, and a description, another kind or an entry that is out are not', async () => {
  await m.add('object/invoice', asks('crm'))
  await m.add('number/open-orders', { title: 'Open orders', also: ['Backlog'], description: 'What was not delivered.' })
  const word = (title: string, more: Content = {}) => attempt('word', { title, description: 'Something else.', ...more })
  expect(outcome(await word('open order'), 'one name')?.[1]).toStartWith('The map also has the number "Open orders".')
  expect(outcome(await word('Waiting', { also: ['BACKLOG'] }), 'one name')?.[1]).toStartWith('The number "Open orders" is called "BACKLOG" too. It says: "What was not delivered."')
  for (const title of ['Orders', 'Open orders of today', 'Delivered', 'Invoice', '100 %', '…']) expect([title, outcome(await word(title), 'one name')]).toEqual([title, null])
  // two of one kind: one of them is too many
  expect(outcome(await attempt('number', { ...WORDS.number('x'), title: 'Backlog' }), 'one name')?.[1]).toContain('When both mean the same, take one of them out.')
  const now = await m.entry('number/open-orders', m.editor)
  await m.decide('number/open-orders', { decision: 'take_out', revision: now.revision, note: '' }, m.editor)
  expect(outcome(await word('open order'), 'one name')).toBeNull()
})

test('a word that stands for a thing may be called as the number that counts it, and one that stands for nothing may not', async () => {
  await m.add('object/invoice', asks('crm'))
  await m.add('thing/claim', { title: 'Claim', in: { crm: { object: 'invoice', key: 'number' } }, sentence: undefined })
  await m.add('number/claims', { ...WORDS.number('claims'), title: 'Claims', description: 'How many claims there are.' })
  const word = { title: 'Claim', also: ['complaint'], description: 'What a client is not happy with.', stands_for: { thing: 'claim' } }
  expect(outcome(await attempt('word', word), 'one name')).toBeNull()
  expect(outcome(await attempt('word', { ...word, stands_for: undefined }), 'one name')?.[1]).toContain('the number "Claims"')
  await m.add('word/claim', word)
  for (const key of ['word/claim', 'number/claims', 'thing/claim']) expect([key, (await m.entry(key)).open]).toEqual([key, []])
})

test('nobody hears of the other meaning who may not ask its source', async () => {
  await m.add('object/invoice', { source: from('erp', 'sales.invoice') }, m.owner)
  await m.add('number/margin', { title: 'Margin', description: 'A secret of the ERP.', source: from('erp') }, m.owner)
  const mine = { title: 'Margin', description: 'What is left.' }
  expect(outcome(await attempt('word', mine), 'one name')).toBeNull()
  expect(outcome(await attempt('word', mine, { who: m.admin }), 'one name')?.[1]).toContain('A secret of the ERP.')
  await m.add('word/margin', { ...mine, stands_for: undefined })
  expect((await m.entry('word/margin', m.editor)).open).toEqual([])
  expect((await m.entry('word/margin', m.admin)).open).toHaveLength(1)
})

test('a thing or a link whose field may not bring tables together says which field of which object', async () => {
  const fields = (...rights: string[]): Content => ({ ...(WORDS.object('x').fields as Content), number: { type: 'string', title: 'Number', agents_may: rights }, customer: { type: 'string', title: 'Customer', agents_may: ['show', 'join'] } })
  await m.add('object/account', { title: 'Account', fields: fields('show', 'join'), ...asks('crm') })
  await m.add('object/client', { title: 'Client', fields: fields('show'), ...asks('crm') })
  await m.add('object/quiet', { title: 'Quiet', fields: fields('show') })
  const thing = (other: string, more: Content = {}): Content => ({ ...WORDS.thing('customer'), title: 'Customer', in: { crm: { object: 'account', key: 'number' }, second: { source: 'crm', object: other, key: 'number', ...more } }, leading: 'crm' })
  const note = 'The rows of "Client" are found by "number", and "Client" does not say that tables may be brought together by this field. So every question that goes this way is refused. Open "Client" and allow it there.'
  expect(outcome(await attempt('thing', thing('client')), 'joins')).toEqual(['failed', note])
  // nobody asks a table that is not for questions, and in one place alone nothing is brought together
  expect(outcome(await attempt('thing', thing('quiet')), 'joins')).toBeNull()
  expect(outcome(await attempt('thing', { ...thing('client'), in: { crm: { object: 'client', key: 'number' } } }), 'joins')).toBeNull()
  await m.add('thing/customer', thing('client'))
  expect((await m.entry('thing/customer')).open).toMatchObject([{ kind: 'warning', code: 'not_joined', field: 'in.second', text: note }])
  const link = (to: string): Content => ({ title: 'belongs to', from: { object: 'account', fields: ['customer'] }, to: { object: to, fields: ['number'] }, many: 'from' })
  expect(outcome(await attempt('link', link('client')), 'joins')).toEqual(['failed', note])
  expect(outcome(await attempt('link', link('account')), 'joins')).toBeNull()

  const { revision, content } = await m.entry('object/client', m.editor)
  await m.decide('object/client', { decision: 'change', revision, content: { ...content, fields: fields('show', 'join') } } as never, m.editor)
  expect((await m.entry('thing/customer')).open).toEqual([])
  expect(outcome(await attempt('link', link('client')), 'joins')).toBeNull()
})

test('a system that leads for a field which it keeps out of every answer says so, when another system has the field open (#2427)', async () => {
  const field = (may: unknown): Content => ({ type: 'string', title: 'Town', agents_may: may })
  const fields = (town: Content): Content => ({ ...(WORDS.object('x').fields as Content), number: { type: 'string', title: 'Number', agents_may: ['show', 'join'] }, ...town })
  await m.add('object/buyer', { title: 'Buyer', fields: fields({ city: field(['show', 'group']), street: field('never'), phone: field(['join']) }), ...asks('crm') })
  await m.add('object/debtor', { title: 'Debtor', fields: fields({ ort01: field(['join']), street: field('never'), phone: field('never') }), ...asks('crm') })
  const thing = (leads: Content, more: Content = {}): Content => ({
    ...WORDS.thing('purchaser'), title: 'Purchaser', in: { crm: { object: 'buyer', key: 'number' }, second: { source: 'crm', object: 'debtor', key: 'number', fields: { city: 'ort01' } } }, leading: 'crm', leads, source: from('crm'), ...more,
  })
  const note = 'For "city" the value of "second" counts, and "Debtor" keeps "ort01" out of every answer. So nobody gets an answer about "city" any more. Open "Debtor" and say what may be done with this field, or let another system lead.'
  expect(outcome(await attempt('thing', thing({ city: 'second' })), 'leads')).toEqual(['failed', note])
  // the other one leads, nobody does, or the field is closed in both, also where tables may be brought together by it: then nothing was lost by the decision
  for (const leads of [{ city: 'crm' }, {}, { street: 'second' }, { phone: 'second' }]) expect(outcome(await attempt('thing', thing(leads)), 'leads')).toBeNull()
  await m.add('thing/purchaser', thing({ city: 'second' }))
  expect((await m.entry('thing/purchaser')).open).toMatchObject([{ kind: 'warning', code: 'leads_kept', field: 'leads.city', text: note }])

  const { revision, content } = await m.entry('object/debtor', m.editor)
  await m.decide('object/debtor', { decision: 'change', revision, content: { ...content, fields: fields({ ort01: field(['show']), street: field('never') }) } } as never, m.editor)
  expect((await m.entry('thing/purchaser')).open).toEqual([])
})

test('a thing that is called like the table in it gets an id of its own, and one that has the id of the table all the same says that no question finds it (#2427)', async () => {
  const shop = { title: 'Shop', in: { crm: { object: 'shop', key: 'number' } }, source: from('crm') }
  await m.add('object/shop', { title: 'Shop', ...asks('crm') })
  const made = async (kind: CompanyMapKind, content: Content) => { const answer = await m.w.call(m.editor, 'POST', m.url('/entries'), { kind, content }); return [answer.status, answer.body.entry?.id, answer.body.entry?.open] }
  // by its title, as the form, an assistant and the graph make one. The title of the table may be the same
  expect(await made('thing', { ...WORDS.thing('x'), ...shop })).toEqual([201, 'shop-2', []])
  expect(await made('object', { ...WORDS.object('x'), title: 'Shop 2', source: from('crm', 'sales.other_shops') })).toEqual([201, 'shop-2-2', []])

  // a file or a program says the id, and has it
  const text = (entry: { open: Array<{ kind: string; code: string; text: string }>; keeps: unknown }) => [entry.open.map(({ kind, code, text: words }) => [kind, code, words.split('. ')[0]]), entry.keeps]
  await m.add('thing/shop', { ...shop, title: 'Our shops' })
  const same = await m.entry('thing/shop')
  expect(text(same)).toEqual([[['warning', 'same_id', 'The table "Shop" has the id "shop" too']], 'against'])
  expect(outcome(await attempt('thing', same.content, { id: 'shop' }), 'one name')).toEqual(['failed', same.open[0]!.text])
  // of two that wait only the thing says it, and the list says the same as the page
  expect(text(await m.entry('object/shop'))).toEqual([[], null])
  expect(Object.fromEntries((await m.list('?limit=50', m.owner)).entries.map(({ kind, id, keeps }) => [`${kind}/${id}`, keeps]))).toMatchObject({ 'thing/shop': 'against', 'object/shop': null, 'thing/shop-2': null })

  // of a table that nobody can ask no question is meant
  const put = async (content: Content) => { const now = await m.entry('object/shop', m.editor); return m.decide('object/shop', { decision: 'change', revision: now.revision, content } as never, m.editor) }
  const { questions: _questions, ...quiet } = (await m.entry('object/shop')).content
  await put(quiet)
  expect(text(await m.entry('thing/shop'))).toEqual([[], null])
  for (const key of ['object/shop', 'thing/shop']) await m.approve(key)
  // when somebody wants to have it asked, the table says what it would take away
  await put({ ...quiet, ...asks('crm') })
  expect(text(await m.entry('object/shop'))).toEqual([[['warning', 'same_id', 'The thing "Our shops" has the id "shop" too']], 'against'])
  expect((await m.list('?kind=object', m.owner)).entries.find(({ id }) => id === 'shop')?.keeps).toBe('against')
})
