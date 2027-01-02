/**
 * What the test by chance (life-by-chance.integration.ts) found, written down one by one: a table that moves to another source moves the things over it, nobody approves that a part goes which they do
 * not see, and what is taken out together asks for the same rights as one by one.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyMapHistory } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { companyWorld, from, keyOf, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
/** Writes and approves, and may ask the CRM alone. */
let sales: Person
/** Approves and does not write. */
let approver: Person
beforeAll(async () => {
  m = await companyWorld('moved')
  const member = async (name: string, role: 'editor' | 'viewer') => { const person = await m.w.signIn(uniqueEmail(name)); await addMember(m.w, m.c.orgA.id, person, role); return person }
  sales = await member('sales', 'editor')
  approver = await member('approver', 'viewer')
  await m.give(sales, ['company_map.approve'])
  await m.give(approver, ['company_map.approve', 'data.ask'])
  await m.source('CRM')
  await m.source('HR', [m.editor])
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const table = (source: string, id: string) => ({ source: from(source, `sales.${id}`), questions: { connection: source, rows: [{ who: 'role:sales', all: true }] } })
const open = async (key: string, who: Person) => { const { status, body } = await m.w.call(who, 'GET', m.url(`/entries/${key}`)); return [status, status === 200 ? Object.keys((body.content as { in: object }).in) : null] }
const change = async (key: string, content: Record<string, unknown>, who = m.owner) => { const now = await m.entry(key, who); return m.decide(key, { decision: 'change', revision: now.revision, content: { ...now.content, ...content }, note: '' }, who) }

test('a table that lies in another source from now on takes the thing over it along: whoever may ask none of its sources any more does not read its name, and whoever may ask one now does', async () => {
  await m.addApproved('object/person', table('crm', 'person'), m.owner)
  await m.addApproved('thing/colleague', { title: 'Colleague', in: { crm: { object: 'person', key: 'number' } }, leading: 'crm', source: { kind: 'person', ref: 'The sales team' } }, m.owner)
  const whoSees = async () => [await open('thing/colleague', sales), await open('thing/colleague', m.viewer), await open('thing/colleague', m.editor)]
  const sources = async () => (await m.list('?state=all&kind=thing')).entries.find(({ id }) => id === 'colleague')?.sources
  expect(await whoSees()).toEqual([[200, ['crm']], [200, ['crm']], [200, ['crm']]])
  expect(await sources()).toEqual(['database crm'])

  // the table moves, and nobody writes the thing again. A draft counts for nobody: whoever only reads has the thing until the move is approved
  const before = await m.entry('object/person')
  await change('object/person', table('hr', 'person'))
  expect((await open('thing/colleague', m.viewer))[0]).toBe(200)
  await m.approve('object/person')
  expect(await whoSees()).toEqual([[404, null], [404, null], [200, ['crm']]])
  expect(await sources()).toEqual(['database crm', 'database hr'])
  for (const who of [sales, m.viewer]) for (const path of ['?state=all&limit=100', '?state=all&search=colleague', '/entries/thing/colleague/history']) expect((await m.w.call(who, 'GET', m.url(path))).text).not.toContain('Colleague')

  // and back again
  await change('object/person', { ...table('crm', 'person'), title: before.title })
  await m.approve('object/person')
  expect(await whoSees()).toEqual([[200, ['crm']], [200, ['crm']], [200, ['crm']]])
})

test('nobody approves that a part of a thing goes which they do not see: their page says that there is more, and hides what people said about it', async () => {
  await m.addApproved('object/customer', table('crm', 'customer'), m.owner)
  await m.addApproved('object/worker', table('hr', 'worker'), m.owner)
  const both = { crm: { object: 'customer', key: 'number' }, hr: { object: 'worker', key: 'number' } }
  await m.add('thing/partner', { title: 'Partner', in: both, leading: 'crm', source: { kind: 'person', ref: 'The sales team' } }, m.owner)
  const first = await m.entry('thing/partner')
  await m.decide('thing/partner', { decision: 'approve', seen: first.digest, revision: 1, note: 'The workers council agreed' })
  // somebody who sees all of it writes it without the part in HR
  await change('thing/partner', { in: { crm: both.crm } })
  const page = await m.entry('thing/partner', sales)
  expect({ more: page.more, parts: Object.keys(page.content.in as object), blocks: page.blocks, may: page.may, note: page.approved?.note }).toEqual({ more: true, parts: ['crm'], blocks: ['more'], may: { write: false, approve: false }, note: null })
  for (const body of [{ decision: 'approve', seen: page.digest, revision: page.revision }, { decision: 'reject', revision: page.revision, note: 'no', means: 'back' }, { decision: 'take_out', revision: page.revision }] as const) {
    expect((await m.refused(m.send('thing/partner', body, sales))).reason).toBe('more')
  }
  const together = await m.w.call(sales, 'POST', m.url('/decisions'), { decision: 'approve', entries: [{ kind: 'thing', id: 'partner', seen: page.digest, revision: page.revision }] })
  expect([together.status, together.body.error?.details?.entries]).toEqual([409, [{ kind: 'thing', id: 'partner', reason: 'more' }]])
  expect((await m.list('?kind=thing', sales)).entries.find(({ id }) => id === 'partner')?.keeps).toBe('more')
  const history = await m.w.call(sales, 'GET', m.url('/entries/thing/partner/history'))
  expect(CompanyMapHistory.parse(history.body).decisions.map(({ note }) => note).join('')).toBe('')
  expect(history.text).not.toContain('council')
  // somebody who sees all of it approves it, and from then on it is whole for both
  const whole = await m.approve('thing/partner')
  expect([whole.entry.state, (await m.entry('thing/partner', sales)).more]).toEqual(['approved', false])
})

test('what is taken out together asks for the same rights as one by one: whoever writes takes out what nobody approved, and whoever approves what counts', async () => {
  for (const id of ['one', 'two', 'three']) await m.add(`object/${id}`, table('crm', id), m.owner)
  await m.addApproved('object/counts', table('crm', 'counts'), m.owner)
  const out = async (who: Person, ...keys: string[]) => {
    const entries = await Promise.all(keys.map(async (key) => ({ ...keyOf(key), revision: (await m.entry(key)).revision })))
    return (await m.w.call(who, 'POST', m.url('/decisions'), { decision: 'take_out', entries })).status
  }
  // the same as one by one
  expect((await m.send('object/one', { decision: 'take_out', revision: 1 }, approver)).status).toBe(403)
  expect(await out(approver, 'object/one', 'object/two')).toBe(403)
  expect(await out(m.viewer, 'object/one')).toBe(403)
  // what counts is not theirs, and then none of them goes
  expect(await out(m.editor, 'object/one', 'object/counts')).toBe(403)
  expect((await m.entry('object/one')).state).toBe('draft')
  expect(await out(m.editor, 'object/one', 'object/two')).toBe(200)
  expect(await out(approver, 'object/counts')).toBe(200)
  expect([(await m.entry('object/two')).state, (await m.entry('object/counts')).state, (await m.entry('object/three')).state]).toEqual(['removed', 'removed', 'draft'])
})
