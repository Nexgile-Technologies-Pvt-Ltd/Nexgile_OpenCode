/**
 * What a link is about (../ends.ts). Six links that are all called "belongs to" are six lines that nobody can tell apart, so each list says the two ends with it: the entries, the versions, what changed, and who
 * uses something. It says nothing about an end that is not for the person who asks.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyMapUses, CompanyMapVersionChanges, CompanyMapVersions } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { companyWorld, from, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
const get = async (path: string, who: Person = m.admin) => { const answer = await m.w.call(who, 'GET', m.url(path)); expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)]); return answer.body }
const links = async (who?: Person) => (await m.list('?kind=link', who)).entries.map(({ id, title, ends }) => [id, title, ends])
beforeAll(async () => {
  m = await companyWorld('ends')
  await m.source('CRM')
  await m.source('ERP', [m.admin, m.owner])
  await m.addApproved('object/customer', { title: 'Customers', source: from('crm', 'crm.customers') }, m.owner)
  await m.addApproved('object/contact', { title: 'Contacts', source: from('crm', 'crm.contacts') }, m.owner)
  await m.addApproved('object/invoice', { title: 'Invoices', source: from('erp', 'erp.invoices') }, m.owner)
  await m.addApproved('thing/customer', { title: 'Customer', source: from('crm') }, m.owner)
  const to = { object: 'customer', fields: ['number'] }
  await m.addApproved('link/contact-customer', { title: 'belongs to', from: { object: 'contact', fields: ['customer'] }, to, source: from('crm') }, m.owner)
  await m.addApproved('link/invoice-customer', { title: 'belongs to', from: { object: 'invoice', fields: ['customer'] }, to: { thing: 'customer' }, source: from('erp') }, m.owner)
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const CONTACT = { from: 'Contacts', to: 'Customers' }
const INVOICE = { from: 'Invoices', to: 'Customer' }
test('the list, the page of a link, the versions, and who uses a table say what the link is about', async () => {
  expect(await links()).toEqual([['contact-customer', 'belongs to', CONTACT], ['invoice-customer', 'belongs to', INVOICE]])
  expect((await m.list('?kind=object')).entries.map(({ ends }) => ends)).toEqual([undefined, undefined, undefined])
  expect(await m.entry('link/invoice-customer')).toMatchObject({ title: 'belongs to', ends: INVOICE })
  expect((await m.entry('object/customer')).ends).toBeUndefined()
  const { versions } = CompanyMapVersions.parse(await get('/versions'))
  expect(versions.slice(0, 2).map(({ entries }) => entries)).toEqual([[{ kind: 'link', id: 'invoice-customer', title: 'belongs to', ends: INVOICE, became: 'new' }], [{ kind: 'link', id: 'contact-customer', title: 'belongs to', ends: CONTACT, became: 'new' }]])
  const { entries } = CompanyMapVersionChanges.parse(await get('/versions/changes'))
  expect(entries).toMatchObject([{ id: 'invoice-customer', ends: INVOICE }])
  const { uses } = CompanyMapUses.parse(await get('/uses?entries=object%2Fcontact'))
  expect(uses.map(({ title }) => title)).toEqual(['Contacts belongs to Customers'])
})

test('whoever may not ask the source of one end sees neither the link nor what the end is called', async () => {
  expect(await links(m.viewer)).toEqual([['contact-customer', 'belongs to', CONTACT]])
  for (const path of ['', '/versions', '/versions/changes', '/uses?entries=object%2Fcustomer', '/uses?entries=thing%2Fcustomer']) expect([path, JSON.stringify(await get(path, m.viewer)).match(/invoice/i)]).toEqual([path, null])
})

test('a new name of an end is there at once, also for somebody who sees only what counts', async () => {
  const before = await m.entry('object/contact')
  const { entry } = await m.decide('object/contact', { decision: 'change', revision: before.revision, content: { ...before.content, title: 'People' } }, m.owner)
  // it is a draft: whoever writes sees it, and nobody else
  expect((await links())[0]).toEqual(['contact-customer', 'belongs to', { ...CONTACT, from: 'People' }])
  expect(await links(m.viewer)).toEqual([['contact-customer', 'belongs to', CONTACT]])
  await m.decide('object/contact', { decision: 'approve', seen: entry.digest, revision: entry.revision })
  expect(await links(m.viewer)).toEqual([['contact-customer', 'belongs to', { ...CONTACT, from: 'People' }]])
})

test('a link that a program found is called by its two ends already, and they stand there once', async () => {
  await m.addApproved('link/contact-customer-found', { title: 'People → Customer', from: { object: 'contact', fields: ['customer'] }, to: { thing: 'customer' }, source: from('crm') }, m.owner)
  expect((await links()).find(([id]) => id === 'contact-customer-found')).toEqual(['contact-customer-found', 'People → Customer', undefined])
  const { uses } = CompanyMapUses.parse(await get('/uses?entries=object%2Fcontact'))
  expect(uses.map(({ title }) => title)).toContain('People → Customer')
})
