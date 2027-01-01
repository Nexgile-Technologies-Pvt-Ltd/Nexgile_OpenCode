/** Documents that name customers and orders of the company map (USE-11, #2475), when something else happens beside it: a customer who is joined with another one, rights of rows, several bases, two Runtimes, and one that is stopped in the middle. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type DocumentsWorld, documentsWorld, type FoundPart, KIM, MIA, OLIVIA } from './documents-world.ts'

setDefaultTimeout(30_000)

let w: DocumentsWorld
const DAY = 86_400_000
const about = ({ parts }: { parts: FoundPart[] }): Record<string, string[]> => Object.fromEntries(parts.map((part) => [part.title, (part.about ?? []).map(({ key, name }) => [key, name].filter(Boolean).join(' '))]))
const count = async (): Promise<number> => Number((await w.people.sql`select count(*)::int as n from knowledge_document_records`)[0]!.n)
const kinds = async (base = w.base) => (await w.desk.view('finance', OLIVIA, base)).kinds
const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: { code?: string }) => error.code)

beforeAll(async () => {
  w = await documentsWorld()
  const { objects, things } = w.package
  // a customer who was typed in twice, and people of a country who see some of them alone
  await w.customers('alter table $customers add column new_id text')
  Object.assign(objects.customer!.fields, { new_no: { type: 'string', nullable: true, title: 'New number', column: 'new_id', agents_may: ['show', 'join'] } })
  Object.assign(things.customer!.in.crm!, { moved_to: 'new_no' })
  Object.assign(objects.customer!.questions!, { rows: [{ who: 'role:sales-de', where: `segment == "${String(w.rows.customer[0]!.segment)}"` }, { who: 'role:finance-lead', all: true }] })
  w.restart()
  await w.put([
    { key: 'alder.md', title: 'Contract of Alder', text: 'Payment of customer no. C-0001 is due within 30 days.' },
    { key: 'birke.md', title: 'Contract of Birke', text: 'Payment of Birke & Sohn is due within 20 days.' },
    { key: 'order.md', title: 'Note about an order', text: `Payment of the order ${w.rows.order[0]!.order_no} came too late. Order O-999999 was never made.` },
  ])
  for (const thing of ['customer', 'order']) await w.desk.add('finance', OLIVIA, w.base, { package: 'figures', thing })
  await w.compare()
}, 120_000)
afterAll(() => w?.drop(), 60_000)

test('an order is found by its number alone, and only one that its source has', async () => {
  const found = await w.find('olivia', 'payment order', { read: 'find-both' })
  expect(about(found)['Note about an order']).toEqual([String(w.rows.order[0]!.order_no)])
  const asked = await w.find('olivia', 'payment', { read: 'find-both', customer: String(w.rows.order[0]!.order_no) })
  expect(asked.parts.map(({ title }) => title)).toEqual(['Note about an order'])
  expect((await kinds()).map(({ thing, counts }) => [thing, counts])).toEqual([['customer', { records: w.rows.customer.length, documents: 2, asked: 0 }], ['order', { records: 0, documents: 1, asked: 0 }]])
})

test('the rights of the rows count: who sees some customers hears of those alone', async () => {
  expect(w.rows.customer[0]!.segment).not.toBe(w.rows.customer[1]!.segment!)
  const mia = about(await w.find('mia', 'payment'))
  expect([mia['Contract of Alder'], mia['Contract of Birke']]).toEqual([['C-0001 Alder Tools'], []])
  const [not, never] = [await w.find('mia', 'payment', { customer: 'C-0002' }), await w.find('mia', 'payment', { customer: 'C-9999' })]
  expect([not.notes, not.parts]).toEqual([never.notes, never.parts])
})

test('a customer who was joined with another one is the other one, by both numbers, and at once', async () => {
  await w.customers("update $customers set new_id = 'C-0003' where cust_id = 'C-0001'")
  const now = w.rows.customer.find(({ customer_no }) => customer_no === 'C-0003')!.name as string
  // before anybody has read the list again
  expect(about(await w.find('olivia', 'payment'))['Contract of Alder']).toEqual([`C-0003 ${now}`])
  for (const customer of ['C-0001', 'C-0003']) expect([customer, about(await w.find('olivia', 'payment', { customer }))]).toEqual([customer, { 'Contract of Alder': [`C-0003 ${now}`] }])
  w.later(DAY)
  await w.compare()
  for (const customer of ['C-0001', 'C-0003', now]) expect([customer, Object.keys(about(await w.find('olivia', 'payment', { customer })))]).toEqual([customer, ['Contract of Alder']])
  // and back again, when that was a mistake
  await w.customers("update $customers set new_id = null where cust_id = 'C-0001'")
  w.later(DAY)
  await w.compare()
  expect(about(await w.find('olivia', 'payment', { customer: 'C-0001' }))).toEqual({ 'Contract of Alder': ['C-0001 Alder Tools'] })
  expect((await w.find('olivia', 'payment', { customer: 'C-0003' })).parts).toEqual([])
})

test('in several bases as in one, and a base in which nobody has looked is named', async () => {
  await w.put([{ key: 'offer.md', title: 'Offer to Birke', text: 'Payment of the offer to Birke & Sohn is due at once.' }], [], 'offers')
  const before = await w.find('olivia', 'payment', { read: 'find-group', customer: 'C-0002' })
  expect(Object.keys(about(before))).toEqual(['Contract of Birke'])
  expect(before.notes).toContain('In "offers" nobody has looked for a Customer yet, so nothing of it is here. Say so.')
  await w.desk.add('finance', OLIVIA, 'offers', { package: 'figures', thing: 'customer' })
  await w.compare()
  const found = await w.find('olivia', 'payment', { read: 'find-group', customer: 'C-0002' })
  expect(Object.keys(about(found)).sort()).toEqual(['Contract of Birke', 'Offer to Birke'])
  expect(found.notes).not.toContain('nobody has looked')
  const plain = about(await w.find('olivia', 'payment', { read: 'find-group' }))
  expect([plain['Contract of Alder'], plain['Offer to Birke']]).toEqual([['C-0001 Alder Tools'], ['C-0002 Birke & Sohn']])
})

test('of somebody in whose documents nothing fits what was searched, the first parts are there, and only of documents that this person may read', async () => {
  const two = '# Parties\n\nA contract with Birke & Sohn.\n\n# Delivery\n\nTo the hall.'
  await w.put([{ key: 'two.md', title: 'Two parts', text: two }, { key: 'closed.md', title: 'For Olivia alone', text: 'Birke & Sohn are late.', readers: ['person:olivia'] }])
  await w.compare()
  const said = 'No part of the documents about it fits what was searched.'
  const found = await w.find('olivia', 'Zahlungsziel', { customer: 'C-0002' })
  // one of each before the second one of any
  expect(found.parts.map(({ title, place }) => [title, place])).toEqual([['Contract of Birke', 'Line 1'], ['For Olivia alone', 'Line 1'], ['Two parts', 'Parties'], ['Two parts', 'Delivery']])
  expect(found.parts.every(({ about: names }) => names?.[0]?.key === 'C-0002')).toBeTrue()
  expect(found.notes).toContain(said)
  expect((await w.find('mia', 'Zahlungsziel', { customer: 'C-0001' })).parts.map(({ title }) => title)).toEqual(['Contract of Alder'])
  // in several bases, from each of them
  const both = await w.find('olivia', 'Zahlungsziel', { read: 'find-group', customer: 'C-0002' })
  expect(both.parts.map(({ title }) => title).sort()).toEqual(['Contract of Birke', 'For Olivia alone', 'Offer to Birke', 'Two parts', 'Two parts'])
  expect(both.notes).toContain(said)
  // when something fits, it is that alone, and who asks for no customer gets nothing that does not fit
  expect((await w.find('olivia', 'hall', { customer: 'C-0002' })).parts.map(({ place }) => place)).toEqual(['Delivery'])
  for (const read of ['find-contracts', 'find-group']) expect((await w.find('olivia', 'Zahlungsziel', { read })).parts).toEqual([])
  await w.put([], ['two.md', 'closed.md'])
  await w.compare()
})

describe('the background work', () => {
  const many = Array.from({ length: 60 }, (_, at) => ({ key: `many-${at}.md`, title: `Paper ${at}`, text: `Terms of customer no. C-${String((at % 10) + 1).padStart(4, '0')}, sheet ${at}.` }))

  test('one that is stopped in the middle leaves it to the next one, and everything stands there once', async () => {
    await w.put(many)
    const before = await count()
    // it dies after the second part, and holds everything for its time
    let parts = 0
    const dies = w.compare({ documentsAtOnce: 10, isStopped: async () => { if (++parts > 3) throw new Error('killed'); return false } })
    expect(await dies.then(() => 'done', (error: Error) => error.message)).toBe('killed')
    const middle = await count()
    expect([middle > before, middle < before + 60]).toEqual([true, true])
    const found = await w.find('olivia', 'terms sheet', { customer: 'C-0010' })
    expect(found.notes).toContain('The newest documents are still being compared')
    await Promise.all([w.compare({ documentsAtOnce: 7 }), w.compare({ documentsAtOnce: 9 })])
    expect(await count()).toBe(before + 60)
    expect(await w.people.sql`select document_id, part, count(*) from knowledge_document_records where kind_id = ${(await kinds())[0]!.id}::uuid group by 1, 2 having count(*) > 1`).toHaveLength(0)
  })

  test('a list that is too long is not read: only the numbers count, and each of them is asked for', async () => {
    w.later(DAY)
    await w.compare({ mostInList: 10 })
    const found = about(await w.find('olivia', 'payment'))
    expect([found['Contract of Alder'], found['Contract of Birke']]).toEqual([['C-0001 Alder Tools'], []])
    w.later(DAY)
    await w.compare()
    expect(about(await w.find('olivia', 'payment'))['Contract of Birke']).toEqual(['C-0002 Birke & Sohn'])
  })

  test('a list that is the same is not compared again, and a new document alone is', async () => {
    w.lines.length = 0
    w.later(DAY)
    await w.compare()
    await w.put([{ key: 'one-more.md', title: 'One more', text: 'Customer no. C-0004 calls.' }])
    await w.compare()
    const done = w.lines.filter(([event, { thing, base }]) => event === 'documents_compared' && thing === 'customer' && base === w.base).map(([, { documents }]) => documents)
    expect(done).toEqual([0, 1])
  })

  test('the person whose rights it has leaves: nothing is read any more, and after a week nothing of it is left', async () => {
    await w.people.sql`delete from area_roles where person_id = 'olivia' and role = 'finance-lead'`
    w.later(DAY)
    const before = await count()
    await w.compare()
    expect([await count(), (await w.people.sql`select distinct problem from knowledge_record_kinds`).map(({ problem }: { problem: string }) => problem)]).toEqual([before, [expect.stringMatching(/^no_(person|rights)$/)]] as never)
    w.later(8 * DAY)
    await w.compare()
    expect(await count()).toBe(0)
    await w.people.give('olivia', 'finance-lead')
    const [customer] = await kinds()
    expect(customer!.problem).toMatch(/^no_/)
    await w.desk.compare('finance', OLIVIA, w.base, customer!.id)
    await w.compare()
    expect([(await kinds())[0]!.problem, about(await w.find('olivia', 'payment'))['Contract of Alder']]).toEqual([null, ['C-0001 Alder Tools']])
  })

  test('a thing that is gone from the map takes everything of it along at once', async () => {
    const { customer } = w.package.things
    delete w.package.things.customer
    w.later(DAY)
    await w.compare()
    expect(Number((await w.people.sql`select count(*)::int as n from knowledge_document_records r join knowledge_record_kinds k on k.id = r.kind_id where k.thing = 'customer'`)[0]!.n)).toBe(0)
    w.package.things.customer = customer!
  })
})

test('who may not change a base changes nothing here, and a base takes its records along', async () => {
  const [customer] = await kinds()
  expect(await refusal(w.desk.add('finance', MIA, 'offers', { package: 'figures', thing: 'order' }))).not.toBe('done')
  expect(await refusal(w.desk.remove('finance', KIM, w.base, customer!.id))).not.toBe('done')
  expect(await refusal(w.desk.compare('finance', KIM, w.base, customer!.id))).not.toBe('done')
  expect(await refusal(w.desk.add('finance', OLIVIA, w.base, { package: 'figures', thing: 'customer' }))).toBe('is_there')
  expect(await refusal(w.desk.add('finance', OLIVIA, w.base, { package: 'figures', thing: 'nothing' }))).toBe('no_way')
  await w.compare()
  expect(await count()).toBeGreaterThan(0)
  for (const { id } of await kinds()) await w.desk.remove('finance', OLIVIA, w.base, id)
  // each change stands in the record of the area with the person, and without a name or a number of a customer
  const lines = (await w.people.sql`select type, actor_id as who, details::text as details from area_events where type like 'base.records%' order by number`) as Array<{ type: string; who: string; details: string }>
  expect([...new Set(lines.filter(({ who }) => who !== null).map(({ type, who }) => `${type} ${who}`))].toSorted()).toEqual(['base.records_added olivia', 'base.records_compared_again olivia', 'base.records_removed olivia'])
  expect(lines.filter(({ details }) => /C-0|GmbH/.test(details))).toEqual([])
  const inOffers = (await kinds('offers')).map(({ id }) => id)
  expect(await count()).toBe(Number((await w.people.sql`select count(*)::int as n from knowledge_document_records where kind_id = ${inOffers[0]!}::uuid`)[0]!.n))
  await w.bases.remove('finance', OLIVIA, 'offers')
  expect(await count()).toBe(0)
})
