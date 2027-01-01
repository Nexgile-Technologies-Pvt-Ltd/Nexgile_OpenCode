/**
 * Numbers over things in the company map (ACR-7, docs/security/company-map.md: S1). A thing is there for whoever may ask one of its sources; what a number adds up in the other ones is not. Run by
 * `bun run test:platform numbers-across` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { CompanyMapDrafted, type CompanyMapKey } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { countingEntries } from '../counting.ts'
import { readEntry } from '../store.ts'
import { companyWorld, from, WORDS, type CompanyWorld } from './company-world.ts'

setDefaultTimeout(120_000)
type Content = Record<string, unknown>
let m: CompanyWorld
const PERSON = { kind: 'person', ref: 'The head of finance' }
/** What tables are brought together by says that it may be used for that. */
const fieldsWith = (more: Content): Content => ({ ...(WORDS.object('x').fields as Content), number: { type: 'string', title: 'Number', agents_may: ['show', 'group', 'join'] }, customer: { type: 'string', title: 'Customer', agents_may: ['show', 'join'] }, ...more })
const CUSTOMER = { in: { crm: { object: 'account', key: 'number' }, erp: { object: 'kna1', key: 'number' } }, leading: 'crm', leads: { amount: 'erp' }, source: [from('crm'), from('erp')] }
const across = (formula: string, more: Content = {}): Content => ({ object: undefined, thing: 'customer', day: undefined, formula, source: PERSON, ...more })

beforeAll(async () => {
  m = await companyWorld('across')
  await m.source('CRM')
  await m.source('ERP', [m.owner, m.admin])
  // region is only in the CRM and weight only in the ERP; both have the amount
  await m.addApproved('object/account', { source: from('crm', 'crm.accounts'), fields: fieldsWith({ region: { type: 'string', title: 'Region', agents_may: ['show', 'group'] } }) }, m.owner)
  await m.addApproved('object/kna1', { source: from('erp', 'dbo.KNA1'), fields: fieldsWith({ weight: { type: 'string', format: 'decimal', title: 'Weight', agents_may: ['show', 'add_up'] } }) }, m.owner)
  await m.addApproved('thing/customer', CUSTOMER, m.owner)
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const status = async (key: string, who = m.editor) => (await m.w.call(who, 'GET', m.url(`/entries/${key}`))).status
const needs = async (key: string) => { const [kind, id] = key.split('/') as [CompanyMapKey['kind'], string]; return (await m.inA((tx) => readEntry(tx, { kind, id })))!.needs }
const change = async (key: string, content: Content, who = m.owner) => {
  const now = await m.entry(key, who)
  const answer = await m.w.call(who, 'PUT', m.url(`/entries/${key}`), { revision: now.revision, content: { ...now.content, ...content } })
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
}

test('a number is there for who may ask the sources in which it adds up, and not for everybody who sees the thing', async () => {
  for (const [id, formula, more] of [
    ['credit', 'sum(amount)', {}], ['regions', 'count_different(region)', { unit: undefined }], ['customers', 'count()', { unit: undefined }],
    // the field is the one of the CRM, and the condition looks into the ERP
    ['heavy', 'count(weight > 10)', { unit: undefined }], ['german', 'count_different(region)', { unit: undefined, where: 'weight > 1' }],
    // a number in a formula takes its sources with it, and so does the table whose name stands in front of a field
    ['share', 'credit / customers', {}], ['named', 'sum(kna1.weight)', { unit: undefined }],
  ] as const) await m.addApproved(`number/${id}`, across(formula, more), m.owner)
  const seen: Record<string, number[]> = {}
  for (const id of ['credit', 'regions', 'customers', 'heavy', 'german', 'share', 'named']) seen[id] = [await status(`number/${id}`, m.admin), await status(`number/${id}`, m.editor), await status(`number/${id}`, m.viewer)]
  const [open, closed] = [[200, 200, 200], [200, 404, 404]]
  expect(seen).toEqual({ credit: closed, regions: open, customers: open, heavy: closed, german: closed, share: closed, named: closed })
  const listed = async (who = m.editor) => (await m.list('?state=all&kind=number', who)).entries.map(({ id }) => id).sort()
  expect([await listed(), await listed(m.admin)]).toEqual([['customers', 'regions'], ['credit', 'customers', 'german', 'heavy', 'named', 'regions', 'share']])
  // whoever looks at the table hears which numbers are made of it
  expect(await needs('number/share')).toEqual(['crm', 'crm|erp', 'erp'])
})

test('another part counts for a field: the number is for other people from then on, in the draft and in what counts', async () => {
  expect([await status('number/credit'), await status('number/share')]).toEqual([404, 404])
  await change('thing/customer', { leads: { amount: 'crm' } })
  // the draft of the thing says so, and the text that counts does not yet
  expect([await status('number/credit'), await status('number/credit', m.viewer)]).toEqual([200, 404])
  await m.approve('thing/customer')
  expect([await status('number/credit'), await status('number/credit', m.viewer), await status('number/share', m.viewer), await status('number/heavy', m.viewer)]).toEqual([200, 200, 200, 404])
  await change('thing/customer', { leads: { amount: 'erp' } })
  await m.approve('thing/customer')
  expect([await status('number/credit'), await status('number/credit', m.viewer), await status('number/share', m.viewer)]).toEqual([404, 404, 404])

  // the table of the part that leads gets a field that only the other one had
  await change('thing/customer', { leads: undefined })
  await m.approve('thing/customer')
  expect(await status('number/heavy', m.viewer)).toBe(404)
  await change('object/account', { fields: fieldsWith({ region: { type: 'string', title: 'Region', agents_may: ['show', 'group'] }, weight: { type: 'string', format: 'decimal', title: 'Weight', agents_may: ['show', 'add_up'] } }) })
  await m.approve('object/account')
  expect(await status('number/heavy', m.viewer)).toBe(200)
  await change('thing/customer', { leads: { amount: 'erp', weight: 'erp' } })
  await m.approve('thing/customer')
  expect(await status('number/heavy', m.viewer)).toBe(404)
})

test('nobody writes a number about a source that they may not ask, and hears nothing of what is there', async () => {
  const send = (content: Content, who = m.editor) => m.w.call(who, 'POST', m.url('/entries'), { kind: 'number', content: { ...WORDS.number('mine'), id: 'mine', ...content } })
  const said = async (content: Content) => { const answer = await send(content); expect(answer.status).toBe(400); return JSON.stringify(answer.body.error.details ?? answer.body.error.message) }
  // one field is in the ERP and the other is nowhere: the same answer but for the name
  expect((await said(across('sum(amount)'))).replaceAll('amount', 'X')).toBe((await said(across('sum(amuont)'))).replaceAll('amuont', 'X'))
  expect((await said(across('count(weight > 1)'))).replaceAll('weight', 'X')).toBe((await said(across('count(wieght > 1)'))).replaceAll('wieght', 'X'))
  expect((await said(across('credit + 1'))).replaceAll('credit', 'X')).toBe((await said(across('cerdit + 1'))).replaceAll('cerdit', 'X'))
  expect((await said(across('sum(kna1.weight)'))).replaceAll('kna1', 'X')).toBe((await said(across('sum(kna2.weight)'))).replaceAll('kna2', 'X'))
  expect((await said(across('count()', { rates: { object: 'kna1' } }))).replaceAll('kna1', 'X')).toBe((await said(across('count()', { rates: { object: 'kna2' } }))).replaceAll('kna2', 'X'))
  // the same by a program
  const put = async (content: Content, who = m.editor) => CompanyMapDrafted.parse((await m.w.call(who, 'POST', m.url('/drafts'), { from: 'x', entries: [{ kind: 'number', content: { ...WORDS.number('found'), id: 'found', ...content } }] })).body)
  expect([(await put(across('sum(amount)'))).noSuchSource, (await put(across('credit + 1'))).noSuchSource, (await put(across('count_different(region)', { unit: undefined, source: from('crm') }))).added]).toEqual([1, 1, 1])
  // and the table that leads when somebody counts
  await change('thing/customer', { leading: 'erp' })
  expect(await said(across('count()', { unit: undefined }))).toContain('in a source that you cannot ask')
  await change('thing/customer', { leading: 'crm' })
})

test('an example about a thing is there for who may ask the sources of its columns and numbers, and nobody writes one about the others', async () => {
  const example = (query: string): Content => ({ question: 'Which of them?', query, source: PERSON })
  const QUERIES: Record<string, [query: string, seenBySales: boolean]> = {
    'by-region': ['SELECT region, customers FROM customer GROUP BY region', true], 'all-of-them': ['SELECT count(*) AS n FROM customer', true], 'named-so': ['SELECT c.region AS weight, count(*) AS n FROM customer c GROUP BY weight', true],
    'as-of-now': ['SELECT count(*) AS n FROM customer WHERE region > now() OR region > current_date', true],
    'heavy-ones': ['SELECT count(*) AS n FROM customer WHERE weight > 10', false], 'amounts': ['SELECT region, sum(amount) AS amount FROM customer GROUP BY region', false],
    'with-credit': ['SELECT region, credit() FROM customer GROUP BY region', false], 'with-its-title': ['SELECT credit', false],
    'chosen': ['SELECT count(*) AS n FROM customer c WHERE EXISTS (SELECT 1 FROM kna1 k WHERE k.number = c.number)', false], 'chosen-by-weight': ['SELECT count(*) AS n FROM account a WHERE EXISTS (SELECT 1 FROM customer c WHERE c.weight > 1)', false],
  }
  for (const [id, [query]] of Object.entries(QUERIES)) await m.add(`example/${id}`, example(query), m.owner)
  const seen = Object.fromEntries(await Promise.all(Object.keys(QUERIES).map(async (id) => [id, [await status(`example/${id}`, m.admin), await status(`example/${id}`)]])))
  expect(seen).toEqual(Object.fromEntries(Object.entries(QUERIES).map(([id, [, isSeen]]) => [id, [200, isSeen ? 200 : 404]])))
  expect((await m.entry('example/by-region', m.owner)).names.map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['number/customers', 'thing/customer'])

  const send = (query: string) => m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'example', content: { ...WORDS.example('mine'), id: 'mine', ...example(query) } })
  const said = async (query: string) => { const answer = await send(query); expect([query, answer.status]).toEqual([query, 400]); return JSON.stringify(answer.body.error.details) }
  // what is in the ERP, and what is nowhere
  for (const [closed, nowhere] of [['weight', 'wieght'], ['amount', 'amuont'], ['credit', 'cerdit']]) {
    for (const query of ['SELECT region, sum(WORD) AS n FROM customer GROUP BY region', 'SELECT c.WORD FROM customer c', 'SELECT WORD() FROM customer', 'SELECT count(*) AS n FROM account a WHERE EXISTS (SELECT 1 FROM customer c WHERE c.WORD > 1)']) {
      expect((await said(query.replace('WORD', closed!))).replaceAll(closed!, 'X')).toBe((await said(query.replace('WORD', nowhere!))).replaceAll(nowhere!, 'X'))
    }
  }
  expect((await said('SELECT count(*) AS n FROM kna1')).replaceAll('kna1', 'X')).toBe((await said('SELECT count(*) AS n FROM kna2')).replaceAll('kna2', 'X'))
  const put = async (query: string) => CompanyMapDrafted.parse((await m.w.call(m.editor, 'POST', m.url('/drafts'), { from: 'x', entries: [{ kind: 'example', content: { ...WORDS.example('found'), id: 'found', ...example(query), source: from('crm') } }] })).body)
  expect([(await put('SELECT weight FROM customer')).noSuchSource, (await put('SELECT credit() FROM customer')).noSuchSource, (await put('SELECT region, customers FROM customer GROUP BY region')).added]).toEqual([1, 1, 1])
})

test('what is wrong with a number is said while somebody writes it, with the links and things around it', async () => {
  const problems = async (id: string, content: Content) => (await m.add(`number/${id}`, content, m.owner)).problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
  await m.addApproved('object/invoice', { source: from('erp', 'dbo.INVOICES'), fields: fieldsWith({}) }, m.owner)
  expect(await problems('late', across('sum(invoice.amount)'))).toEqual([])
  expect(await problems('by-region', across('sum(invoice.amount, region == "North")'))).toEqual(['formula: No link of the map leads from "Object invoice" to "Object account". Draw one. So "sum" cannot be worked out with fields of both.'])
  await m.addApproved('link/invoice-customer', { from: { object: 'invoice', fields: ['customer'] }, to: { thing: 'customer' }, many: 'from', source: from('erp') }, m.owner)
  expect((await m.entry('number/by-region', m.owner)).problems).toEqual([])
  expect(await problems('twice', across('sum(amount, invoice.customer == "1")'))).toEqual(['formula: One row of "Thing customer" can have several of "Object invoice", so it would count once for each of them. So "sum" cannot be worked out with fields of both.'])
  expect(await problems('typed', across('sum(amuont)'))).toEqual(['formula: The thing "customer" has no field "amuont". Did you mean "amount"?'])
  expect(await problems('first', across('count()', { unit: undefined }))).toEqual([])
  expect(await problems('second', across('first + 1', { unit: undefined }))).toEqual([])
  await change('number/first', { formula: 'second + 1' })
  expect((await m.entry('number/first', m.owner)).problems.map(({ message }) => message)).toEqual([expect.stringContaining('go round in a circle')])
  expect(await problems('nobody', across('count()', { thing: 'customer', unit: undefined, rates: { object: 'invoice' }, day: 'day' }))).toEqual([expect.stringContaining('"rates"')])
  expect((await m.refused(m.send('number/typed', { decision: 'approve', seen: (await m.entry('number/typed')).digest, revision: 1, note: '' }))).reason).toBe('not_complete')
})

test('a number that is made of one that does not count says so, and gives no answer', async () => {
  const missing = async (id: string) => {
    const { entries } = await m.inA(async (tx) => countingEntries(tx, { userId: m.admin.userId, standing: (await memberNow(tx, m.admin.userId))!, isPerson: true }, { now: m.w.deps.now(), keys: [{ kind: 'number', id }] }))
    return entries[0]?.missing.map((key) => `${key.kind}/${key.id}`)
  }
  expect([await missing('share'), await missing('named')]).toEqual([[], []])
  await m.decide('number/credit', { decision: 'stop', revision: (await m.entry('number/credit')).revision, note: 'Counted twice' })
  await m.decide('object/kna1', { decision: 'stop', revision: (await m.entry('object/kna1')).revision, note: 'The table moved' })
  expect([await missing('share'), await missing('named')]).toEqual([['number/credit'], ['object/kna1']])
})
