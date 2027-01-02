/**
 * ACR-6 (#2461): which rows of one source have no partner in another stands in the answer, and with too many of them there is no number. Two real databases: `across-world.ts`, with invoices of
 * customers that the CRM does not know.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { isBesideNote } from '@nexgile/shared/databases/answer-notes'
import type { DataEnv } from '../../../data-connections/env.ts'
import { lookInMap } from '../../ask/with-map.ts'
import { acrossView } from '../asked.ts'
import { type AcrossWorld, acrossWorld, BY_REGION, COMPLAINTS, CUSTOMERS, debtorNo, euros, INVOICES, ONE_SOURCE, openTurnover, regionOf, TURNOVER_OF_OPEN } from './across-world.ts'

/** Invoices of customers that nobody else knows, each of 10. */
const STRANGERS = 3
const MARK = '0000999'
let a: AcrossWorld
beforeAll(async () => { a = await acrossWorld(async ({ erpShop }) => { await erpShop.admin.query(strangers(1, STRANGERS)) }) }, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

/** From here on `n` of them, for two customers each. */
const strangers = (from: number, n: number): string => `insert into sales.invoices select 500000 + n, '${MARK}' || lpad((n % 2)::text, 3, '0'), 10, '2026-03-15' from generate_series(${from}, ${from + n - 1}) n`
const withStrangers = async <T>(n: number, run: () => Promise<T>): Promise<T> => {
  await a.erpShop.admin.query(strangers(1_000, n - STRANGERS))
  try { return await run() } finally { await a.erpShop.admin.query(`delete from sales.invoices where no >= 501000`) }
}
const INVOICE = { of: 'Invoice', in: 'ERP', partner: 'Customer', partnerIn: 'CRM' }
const OF_ALL = INVOICES.length

describe('an answer over two sources', () => {
  test('says where it comes from, and how many rows are missing in it', async () => {
    const begun = a.x.env.now()
    const { answer, question } = await a.ask(BY_REGION)
    expect(answer!.from.map(({ source, about, rows, isAddedUp }) => [source, about, rows, isAddedUp === true])).toEqual([['CRM', 'Account', CUSTOMERS, false], ['ERP', 'Invoice', CUSTOMERS + 2, true]])
    for (const { at } of answer!.from) expect(Date.parse(at)).toBeGreaterThanOrEqual(begun)
    expect(answer!.partners).toEqual({ missing: [{ ...INVOICE, kind: 'lost', rows: OF_ALL + STRANGERS, without: STRANGERS, keys: 2, level: 'below' }], notCounted: [] })
    // whoever reads only a text reads it first
    expect(answer!.notes[0]).toBe(`3 of ${(OF_ALL + STRANGERS).toLocaleString('en-US')} rows of "Invoice" in "ERP" (0.2 %) have no "Customer" in "CRM", so they are not in this answer.`)
    // what was asked for that alone is on the record as every other question, and is not taken for a part of the number
    const extra = question.parts.filter(({ isExtra }) => isExtra)
    expect(extra.map(({ name, state }) => [name, state])).toEqual([['ERP', 'ok']])
    expect((await a.sent(question.id)).filter(({ part }) => extra.some(({ id }) => id === part)).map(({ state, userId }) => [state, userId])).toEqual([['ok', a.editor.userId]])
  })
  test('says that a database shows its login only some rows, by a rule of its own, and the card says it beside the number', async () => {
    const later = () => { a.x.w.clock.now += 11 * 60_000 }
    await a.erpShop.admin.query(`create policy early on sales.invoices as restrictive using (no <= 40)`)
    later()
    try {
      const said = 'ERP: The database shows this connection only some rows of sales.invoices, by a rule of its own. There can be others, and nothing here counts them.'
      const { answer } = await a.ask(BY_REGION)
      expect(answer!.notes.filter((note) => note.includes('by a rule of its own'))).toEqual([said])
      expect((await a.ask(ONE_SOURCE)).answer).toMatchObject({ rows: [['40']], notes: [said] })
      expect(isBesideNote(said)).toBe(true)
    } finally {
      await a.erpShop.admin.query('drop policy early on sales.invoices')
      later()
    }
    expect((await a.ask(ONE_SOURCE)).answer!.notes).toEqual([])
  })
  const ofOpen = async () => { const { answer, question } = await a.ask(TURNOVER_OF_OPEN); return { rows: answer!.rows, partners: answer!.partners, extra: question.parts.filter(({ isExtra }) => isExtra).map(({ name, state }) => [name, state]) } }
  test('of customers who were chosen by a complaint counts those whom the other source does not know, and not the invoices of everybody else', async () => {
    const { answer } = await a.ask(TURNOVER_OF_OPEN)
    expect(answer!.from.map(({ source, about, rows, isAddedUp }) => [source, about, rows, isAddedUp === true])).toEqual([['CRM', 'Complaint', 30, true], ['CRM', 'Account', 30, false], ['ERP', 'Invoice', 30, true]])
    expect(await ofOpen()).toEqual({ rows: [[openTurnover()]], partners: { missing: [], notCounted: [] }, extra: [['ERP', 'ok']] })
    const two = [13, 26].map(debtorNo)
    const gone = await a.erpShop.admin.query('delete from sales.debtors where customer_no = any($1) returning *', [two])
    try {
      expect(await ofOpen()).toMatchObject({ partners: { missing: [{ in: 'CRM', partner: 'Customer', partnerIn: 'ERP', rows: 30, without: 2, keys: 2, level: 'beside' }], notCounted: [] } })
    } finally { await a.erpShop.admin.query('insert into sales.debtors select no, 1000 from unnest($1::text[]) no', [gone.rows.map(({ customer_no }) => customer_no)]) }
  }, 30_000)
  test('of whom a third is not in the other source at all, because they never bought anything: the number is given, and what can be missing in it is said', async () => {
    const complained = COMPLAINTS.filter(({ state }) => state === 'open').map(({ customer }) => customer)
    const never = complained.slice(0, 10).map(debtorNo)
    const [gone, unsold] = [await a.erpShop.admin.query('delete from sales.debtors where customer_no = any($1) returning *', [never]), await a.erpShop.admin.query('delete from sales.invoices where customer_no = any($1) returning *', [never])]
    try {
      const { rows, partners, extra } = await ofOpen()
      const rest = new Set(complained.slice(10))
      expect(rows).toEqual([[euros(INVOICES.filter(({ customer }) => rest.has(customer)).reduce((sum, { cents }) => sum + cents, 0))]])
      // ten of thirty are more than the border, and no more of them can be missing than the two for whom there are invoices that belong to nobody in the CRM
      expect(partners).toMatchObject({ missing: [{ ...INVOICE, without: STRANGERS, keys: 2, level: 'beside' }, { in: 'CRM', partner: 'Customer', partnerIn: 'ERP', rows: 30, without: 10, level: 'below' }], notCounted: [] })
      // what was asked for that has its line from then on, and before it none
      expect(extra).toEqual([['ERP', 'ok'], ['ERP', 'ok'], ['CRM', 'ok']])
    } finally {
      await a.erpShop.admin.query('insert into sales.debtors select no, 1000 from unnest($1::text[]) no', [gone.rows.map(({ customer_no }) => customer_no)])
      await a.erpShop.admin.query('insert into sales.invoices select * from jsonb_populate_recordset(null::sales.invoices, $1)', [JSON.stringify(unsold.rows)])
    }
    expect(await ofOpen()).toEqual({ rows: [[openTurnover()]], partners: { missing: [], notCounted: [] }, extra: [['ERP', 'ok']] })
  }, 30_000)
  test('counts them also where there are more than fit into one question to a source, so that it is asked several times', async () => {
    const [from, many] = [700_000, 2_100]
    const each = `from generate_series(${from + 1}, ${from + many}) n`
    await a.crmShop.admin.query(`insert into sales.accounts select 'C-' || n, 'Made up ' || n, 'North', n || '@buyers.test' ${each}`)
    await a.crmShop.admin.query(`insert into sales.complaints select n, 'C-' || n, 'open' ${each}`)
    await a.erpShop.admin.query(`insert into sales.debtors select lpad(n::text, 10, '0'), 1000 ${each}`)
    // a list that is known to be large is asked for its numbers, and not for all of its rows
    const known = (rows: number) => a.sql`update data_tables set row_count = ${rows} where connection_id = ${a.erp.id} and name = 'debtors'`
    await known(1_000_000)
    try {
      expect(await ofOpen()).toEqual({ rows: [[openTurnover()]], partners: { missing: [], notCounted: [] }, extra: [['ERP', 'ok']] })
      await a.erpShop.admin.query(`delete from sales.debtors where customer_no::bigint > ${from + 2_000}`)
      const { partners } = await ofOpen()
      expect(partners.notCounted).toEqual([])
      expect(partners.missing).toContainEqual(expect.objectContaining({ in: 'CRM', partner: 'Customer', partnerIn: 'ERP', without: 100 }))
    } finally {
      await known(CUSTOMERS)
      await a.crmShop.admin.query(`delete from sales.complaints where id > ${from}`)
      await a.crmShop.admin.query(`delete from sales.accounts where account_no = any(select 'C-' || n ${each})`)
      await a.erpShop.admin.query(`delete from sales.debtors where customer_no::bigint > ${from}`)
    }
  }, 60_000)
  test('gives the number all the same where only the count of them fails, and says that nobody counted', async () => {
    await a.erpShop.admin.query(`revoke select on sales.debtors from ${a.erpShop.reader}`)
    try {
      expect(await ofOpen()).toMatchObject({ rows: [[openTurnover()]], partners: { missing: [], notCounted: [{ in: 'CRM', partner: 'Customer', partnerIn: 'ERP', why: 'failed' }] } })
    } finally { await a.erpShop.admin.query(`grant select on sales.debtors to ${a.erpShop.reader}`) }
  }, 30_000)
  test('says nothing of it where each row has its partner, and has one source and nothing to put together where it needs one', async () => {
    await a.erpShop.admin.query(`update sales.invoices set customer_no = '0000000001' where no > 500000`)
    try { expect((await a.ask(BY_REGION)).answer!.partners).toEqual({ missing: [], notCounted: [] }) } finally { await a.erpShop.admin.query(`delete from sales.invoices where no > 500000`); await a.erpShop.admin.query(strangers(1, STRANGERS)) }
    const one = (await a.ask(ONE_SOURCE)).answer!
    expect([one.rows, one.from.map(({ source, about }) => [source, about]), one.partners]).toEqual([[[String(OF_ALL + STRANGERS)]], [['ERP', 'Invoice']], { missing: [], notCounted: [] }])
  })
  test('keeps no row and no key of it', async () => {
    const { question } = await a.ask(BY_REGION)
    const kept = JSON.stringify([await a.record(question.id), await a.sql`select * from data_questions`, await a.sql`select * from data_questions_across`, await a.sql`select details from audit_events`])
    expect([kept.includes(MARK), kept.includes('"isExtra"')]).toEqual([false, true])
  })
})

describe('the border', () => {
  test('of 2 percent: what is more than that stands beside the number', () => withStrangers(30, async () => {
    const { answer } = await a.ask(BY_REGION)
    expect([answer!.partners.missing.map(({ without, level }) => [without, level]), answer!.rows.length]).toEqual([[[30, 'beside']], 2])
  }), 30_000)
  test('of 20 percent: there is no number, no row reaches anybody, and the sentence says what can be asked', () => withStrangers(400, async () => {
    const { answer, question, instead } = await a.ask(BY_REGION)
    expect(instead).toEqual({ missing: { ...INVOICE, kind: 'lost', rows: 1_600, without: 400, keys: 2, level: 'no_number' }, alone: [{ of: 'Invoice', in: 'ERP' }] })
    expect([answer, question.state, question.reason, question.rows]).toEqual([null, 'refused', 'no_partner', null])
    expect(question.message).toStartWith(`Only 1,200 of 1,600 rows of "Invoice" in "ERP" have a "Customer" in "CRM". 25% would be missing, which is more than the 20% that the company map allows, so there is no number`)
    for (const way of ['the same about "Invoice" alone', 'which rows of "Invoice" have no "Customer"', 'So there is no number: say this']) expect(question.message).toContain(way)
    // and both of what it names can be answered
    expect((await a.ask(ONE_SOURCE)).answer!.rows).toEqual([['1600']])
    expect((await a.ask('select count(*) as n from invoice i where not exists (select 1 from customer c where c.customer_no = i.customer_no)')).answer!.rows).toEqual([['400']])
    // the audit log says why, without a value
    const [log] = await a.sql`select details from audit_events where action = 'data.asked_across' and details->>'reason' = 'no_partner'`
    expect([log === undefined, JSON.stringify(log).includes('1600'), JSON.stringify(log).includes('1,600')]).toEqual([false, false, false])
  }), 30_000)
  test('is another one where the company says so', async () => {
    const own = (await a.map(a.editor, 'GET', '/entries/thing/customer')).content
    const borders = (beside: number, no_number: number) => a.change('thing/customer', { in: { ...own.in, erp: { ...own.in.erp, missing: { beside, no_number } } } })
    try {
      await borders(0, 50)
      expect((await a.ask(BY_REGION)).answer!.partners.missing).toMatchObject([{ without: STRANGERS, level: 'beside' }])
      await borders(0, 0)
      expect((await a.ask(BY_REGION)).question).toMatchObject({ state: 'refused', reason: 'no_partner' })
    } finally { await a.change('thing/customer', { in: own.in }) }
  }, 60_000)
})

describe('whoever may see only some of the partners', () => {
  test('is not told that one is missing, and not how many', async () => {
    await a.set(a.crm, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'accounts', sees: 'own', column: 'region', is: 'field', field: 'region' }, { schema: 'sales', name: 'complaints', sees: 'all', column: null, is: null, field: null }] } })
    await a.fields(a.editor, { region: ['North'] })
    const { answer, question } = await a.ask(BY_REGION)
    expect([answer!.rows.map(([region]) => region), answer!.partners]).toEqual([['North'], { missing: [], notCounted: [{ ...INVOICE, why: 'rights' }] }])
    expect(answer!.notes.join(' ')).toContain('may see only some rows there')
    // half of all customers are not for them: what was asked only to count them was not asked at all
    expect((await a.sent(question.id)).map(({ name }) => name).sort()).toEqual(['CRM', 'ERP'])
    // neither is the border a way to hear of it
    await withStrangers(900, async () => expect((await a.ask(BY_REGION)).answer!.partners.notCounted).toHaveLength(1))
  }, 60_000)
  test('and who looks after the connection, and gets every row of a table for which nobody has said yet who sees which, is told', async () => {
    await a.set(a.crm, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'complaints', sees: 'all', column: null, is: null, field: null }] } })
    expect((await a.ask(BY_REGION)).question).toMatchObject({ state: 'refused', reason: 'part' })
    const { answer } = await a.ask(BY_REGION, { who: a.admin })
    expect(answer!.partners).toMatchObject({ missing: [{ ...INVOICE, without: STRANGERS, keys: 2, level: 'below' }], notCounted: [] })
    expect(answer!.notes.join(' ')).not.toContain('may see only some rows there')
  }, 60_000)
  const notSeen = (of: string, partner: string): string => `Where a row of "${of}" has no "${partner}" here, there can be one that the person who asks may not see: they see only some rows of "${partner}".`
  const saysOf = async (question: string): Promise<[rows: unknown, says: string[]]> => { const { answer } = await a.ask(question); return [answer!.rows, answer!.notes.filter((note) => note.startsWith('Where a row'))] }
  test('hears that a complaint without a customer, or a customer without an invoice, can have one that is not for them', async () => {
    const WITHOUT = 'select count(*) as n from complaint t where not exists (select 1 from account c where c.account_no = t.account_no)'
    const UNSOLD = 'select count(*) as n from customer c where not exists (select 1 from invoice i where i.customer_no = c.customer_no)'
    expect([await saysOf(WITHOUT), await saysOf(UNSOLD)]).toEqual([[[['0']], []], [[['0']], []]])
    await a.set(a.crm, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'accounts', sees: 'own', column: 'region', is: 'field', field: 'region' }, { schema: 'sales', name: 'complaints', sees: 'all', column: null, is: null, field: null }] } })
    await a.fields(a.editor, { region: ['North'], own_invoices: ['0000000001'] })
    const inTheNorth = COMPLAINTS.filter(({ customer }) => regionOf(customer) === 'North').length
    expect(await saysOf(WITHOUT)).toEqual([[[String(COMPLAINTS.length - inTheNorth)]], [notSeen('Complaint', 'Account')]])
    // the customers that they see have an invoice each, and there are the right ones
    expect(await saysOf(UNSOLD)).toEqual([[['0']], []])
    await a.set(a.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'invoices', sees: 'own', column: 'customer_no', is: 'field', field: 'own_invoices' }, { schema: 'sales', name: 'debtors', sees: 'all', column: null, is: null, field: null }] } })
    const [[[n]], says] = (await saysOf(UNSOLD)) as [string[][], string[]]
    expect([Number(n) > 100, says]).toEqual([true, [notSeen('Account', 'Invoice')]])
  }, 60_000)
})
