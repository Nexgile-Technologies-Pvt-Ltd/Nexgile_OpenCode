/** How a plan is run: who is asked when and for which keys, what happens when a source is away, when there is nothing or too much, and that nothing goes on after the end. */
import { describe, expect, test } from 'bun:test'
import { type AskableTable, askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { NAMING_ACROSS, NAMING_OBJECTS, namingMap, pairedMap, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import type { Row } from '../../join/index.ts'
import { type Plan, type PlanPart, planQuestion, type ToPlan } from '../../plan/index.ts'
import { type AmongKeys, portionsOf, type RunResult, runPlan, type Source } from '../index.ts'
import { MadeUpSources } from './made-up-sources.ts'

const BOSS = askableOf(THREE_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
/** The same company with numbers that changed, and a CRM that says which of several accounts is the first. */
const MOVED = askableOf(THREE_MOVED_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
const plan = (sql: string, more: Partial<ToPlan> = {}, askable = BOSS): Plan => {
  const found = checkQuestion(sql, askable, { today: THREE_TODAY, limit: 100 })
  if (!found.ok) throw new Error(found.problems[0]!.message)
  const made = planQuestion({ question: found.question, tables: askable.tables, rowsOf: () => 100, ...more })
  if (!made.ok) throw new Error(made.message)
  return made.plan
}
const asker = { id: 'u-1', email: 'mia@acme.test' }
/** Rows by the names of their fields. What is not said is empty. */
const rows = (id: string, all: Array<Record<string, string>>, askable = BOSS): { id: string; fields: AskableTable['fields']; rows: Row[] } => {
  const { fields } = askable.tables.find((table) => table.id === id)!
  return { id, fields, rows: all.map((one) => Object.keys(fields).map((name) => one[name] ?? null)) }
}
const sourcesWith = (given: Given, askable = BOSS) => MadeUpSources.with(THREE_OBJECTS.map((id) => rows(id, given[id] ?? [], askable)))
const lines = (result: RunResult): Array<Array<string | null>> => {
  if (!result.ok) throw new Error(`${result.why}: ${result.message}`)
  return result.answer.rows
}
type Given = Record<string, Array<Record<string, string>>>
const COMPANY: Given & Record<'account' | 'invoice', Array<Record<string, string>>> = {
  debtor: [{ kunnr: '0000000001', name: 'One', country: 'DE' }, { kunnr: '0000000002', name: 'Two', country: 'AT' }, { kunnr: '0000000003', name: 'Three' }],
  account: [{ id: 'A1', number: 'C-0001', region: 'North' }, { id: 'A2', number: 'c-2', region: 'South' }, { id: 'A9', number: 'C-9', region: 'South' }, { id: 'A0', region: 'South' }],
  client: [{ id: '1', language: 'de' }, { id: '3', language: 'en' }],
  ticket: [{ id: '1', client_no: '#1', state: 'open', minutes: '10' }, { id: '2', client_no: '1', state: 'open', minutes: '20' }, { id: '3', client_no: '01', state: 'open', minutes: '30' }, { id: '4', client_no: '2', state: 'closed', minutes: '5' }, { id: '5', state: 'open', minutes: '7' }],
  invoice: [{ company: '10', no: '1', kunnr: '0000000001', amount: '100.10' }, { company: '10', no: '2', kunnr: '0000000001', amount: '0.20' }, { company: '20', no: '1', kunnr: '0000000002', amount: '-5' }],
  contact: [{ id: 'P1', account_id: 'A1', surname: 'Kern' }, { id: 'P2', account_id: 'A9', surname: 'Li' }, { id: 'P3', account_id: 'A0', surname: 'Öz' }, { id: 'P4', surname: 'Weiß' }],
}

describe('the normal way', () => {
  test('each part is asked for what belongs to the one before, in portions, and no row comes twice', async () => {
    const sources = await sourcesWith(COMPANY)
    const result = await runPlan(plan('select c.kunnr, c.region, sum(t.minutes) from ticket t join customer c on c.kunnr = t.client_no group by 1, 2 order by 1'), sources.source(1), { asker })
    expect(lines(result)).toEqual([['0000000001', 'North', '60'], ['0000000002', 'South', '5']])
    expect(result.ok && result.answer.columns.map(({ title }) => title)).toEqual(['kunnr', 'region', 'minutes'])
    // two customers have tickets: one question for each of them to the other two sources
    expect(sources.asked.map(({ connection, keys }) => [connection, keys]).sort()).toEqual([['crm', 1], ['crm', 1], ['erp', 1], ['erp', 1], ['support', null]])
    expect(result.parts.map(({ id, rows: count, times, keys }) => [id, count, times, keys])).toEqual([['p0', 5, 1, null], ['p1', 2, 2, 2], ['p2', 2, 2, 2]])
  })
  test('what did customers with an open complaint buy: each invoice once, also of a customer with three complaints', async () => {
    const sources = await sourcesWith(COMPANY)
    const ask = async (choice: string) => lines(await runPlan(plan(`select c.kunnr, sum(i.amount), count(*) from customer c join invoice i on i.kunnr = c.kunnr where ${choice} group by 1 order by 1`), sources.source(), { asker }))
    const open = "select 1 from ticket t where t.client_no = c.kunnr and t.state = 'open'"
    expect(await ask(`exists (${open})`)).toEqual([['0000000001', '100.3', '2']])
    expect(await ask(`not exists (${open})`)).toEqual([['0000000002', '-5', '1']])
    expect(await ask("c.kunnr in (select client_no from ticket where state = 'closed')")).toEqual([['0000000002', '-5', '1']])
    expect(await ask("c.kunnr not in (select client_no from ticket)")).toEqual([])
    // a complaint without a customer says nothing about anybody
    expect(await ask(`exists (${open} and t.id = 5)`)).toEqual([])
  })
  test('what two sources know is multiplied with every digit, also where the product has more than 18 of them', async () => {
    const sources = await sourcesWith({ ...COMPANY, ticket: [{ id: '1', client_no: '1', minutes: '12345' }], invoice: [{ company: '10', no: '1', kunnr: '0000000001', amount: '1234567890123.45' }] })
    const result = await runPlan(plan('select i.amount * t.minutes as one, t.minutes * i.amount as other from customer c join invoice i on i.kunnr = c.kunnr join ticket t on t.client_no = c.kunnr'), sources.source(), { asker })
    expect(lines(result)).toEqual([['15240740603573990.25', '15240740603573990.25']])
  })
  test('a customer that its source has twice is one, also when nobody else is asked, and the answer says so', async () => {
    const sources = await sourcesWith({ ...COMPANY, debtor: [...COMPANY.debtor!, { kunnr: '1', name: 'One again' }] })
    const result = await runPlan(plan('select count(*), count(distinct c.country) from customer c'), sources.source(), { asker })
    expect(lines(result)).toEqual([['3', '2']])
    expect(result.ok && result.notes).toEqual(['1 row of "Debtor" has a key that another row there has too, and only one row of each key counts here. Say so.'])
  })
  test('a contact names a record of the CRM, and the contacts of both records of one customer are those of this customer', async () => {
    const sources = await sourcesWith({ ...COMPANY, account: [...COMPANY.account, { id: 'B1', number: 'C-1' }, { id: 'B2', number: 'C-02' }], contact: [...COMPANY.contact!, { id: 'P5', account_id: 'B1', surname: 'Moser' }] })
    const ask = async (sql: string) => lines(await runPlan(plan(sql), sources.source(), { asker }))
    const join = 'join contact k on k.account_id = c.id'
    expect(await ask(`select c.kunnr, count(k.id) from customer c ${join} group by 1`)).toEqual([['0000000001', '2']])
    // the second customer has two records and no contact, and is one line all the same
    expect(await ask(`select c.kunnr, k.surname from customer c left ${join} order by 1, 2`)).toEqual([['0000000001', 'Kern'], ['0000000001', 'Moser'], ['0000000002', null], ['0000000003', null]])
    expect(await ask(`select c.kunnr, k.surname from customer c left ${join} and k.surname = 'Moser' order by 1`)).toEqual([['0000000001', 'Moser'], ['0000000002', null], ['0000000003', null]])
    expect(await ask(`select c.kunnr, k.surname from customer c left ${join} and k.surname <> c.country order by 1, 2`)).toEqual([['0000000001', 'Kern'], ['0000000001', 'Moser'], ['0000000002', null], ['0000000003', null]])
    expect(await ask('select c.kunnr from customer c where exists (select 1 from contact k where k.account_id = c.id) order by 1')).toEqual([['0000000001']])
    expect(await ask("select c.kunnr from customer c where c.id in (select account_id from contact where surname = 'Moser')")).toEqual([['0000000001']])
    expect(await ask('select c.kunnr from customer c where not exists (select 1 from contact k where k.account_id = c.id) order by 1')).toEqual([['0000000002'], ['0000000003']])
    // from the contact to the customer: also through the record that does not stand for both
    expect(await ask('select k.surname, c.country from contact k join customer c on c.id = k.account_id order by 1')).toEqual([['Kern', 'DE'], ['Moser', 'DE']])
    // what the customer itself is called is asked for beside it, and once
    expect(await ask(`select c.kunnr, c.region, count(k.id) from customer c left ${join} group by 1, 2`)).toEqual([['0000000001', 'North', '2'], ['0000000002', 'South', '0'], ['0000000003', null, '0']])
  })
  test('no key from the first part: nobody else is asked, and the answer is "none" and no mistake', async () => {
    const sources = await sourcesWith({ ...COMPANY, debtor: [] })
    const made = plan('select c.kunnr, c.region, c.language from customer c')
    expect(lines(await runPlan(made, sources.source(), { asker }))).toEqual([])
    expect(sources.asked.map(({ connection }) => connection)).toEqual(['erp'])
    expect(lines(await runPlan(plan('select count(*), sum(t.minutes) from ticket t join customer c on c.kunnr = t.client_no'), sources.source(), { asker }))).toEqual([['0', '0']])
  })
  test('"without a complaint": a customer without a partner stays, and its other parts come along', async () => {
    const sources = await sourcesWith(COMPANY)
    expect(lines(await runPlan(plan('select c.name, c.kunnr from customer c left join ticket t on t.client_no = c.kunnr where t.id is null'), sources.source(), { asker }))).toEqual([[null, '0000000003']])
  })
  test('a customer that is not in the source that leads is none, and a line without one shows nothing of it', async () => {
    const sources = await sourcesWith(COMPANY)
    expect(lines(await runPlan(plan('select k.surname, c.region, c.kunnr from contact k left join customer c on c.id = k.account_id order by k.surname'), sources.source(), { asker }))).toEqual([['Kern', 'North', '0000000001'], ['Li', null, null], ['Weiß', null, null], ['Öz', null, null]])
    expect(lines(await runPlan(plan("select t.id, c.kunnr, c.region from ticket t left join customer c on c.kunnr = t.client_no and c.region = 'North' order by t.id"), sources.source(), { asker }))).toEqual([
      ['1', '0000000001', 'North'], ['2', '0000000001', 'North'], ['3', '0000000001', 'North'], ['4', null, null], ['5', null, null],
    ])
  })
  test('behind ON a customer is meant whole: one that does not fit in one source is not there with the half that another one knows', async () => {
    const sources = await sourcesWith(COMPANY)
    for (const isOnce of [() => true, () => false]) {
      const ask = async (language: string) => lines(await runPlan(plan(`select p.surname, c.region from contact p left join customer c on c.id = p.account_id and c.language = '${language}' where p.id = 'P1'`, { isOnce }), sources.source(), { asker }))
      expect(await ask('de')).toEqual([['Kern', 'North']])
      expect(await ask('en')).toEqual([['Kern', null]])
    }
  })
  test('a case is chosen for a line without a partner too: what is empty fits "<>", and its source never saw that line', async () => {
    const sources = await sourcesWith(COMPANY)
    const ask = async (cases: string) => lines(await runPlan(plan(`select case ${cases} else 'short' end, count(distinct c.kunnr) from customer c left join ticket t on t.client_no = c.kunnr group by 1 order by 1`), sources.source(), { asker }))
    expect(await ask("when t.minutes > 15 then 'long' when t.state <> 'open' then 'other'")).toEqual([['long', '1'], ['other', '2'], ['short', '1']])
    expect(await ask("when t.minutes > 15 then 'long' when t.state = 'closed' then 'other'")).toEqual([['long', '1'], ['other', '1'], ['short', '2']])
    expect(await ask("when t.minutes is null then 'none' when t.state <> 'open' then 'other'")).toEqual([['none', '1'], ['other', '1'], ['short', '1']])
  })
  test('where big and small letters are the same for a source, they are so in the last step too, and never in a key', async () => {
    const sources = await sourcesWith({ ...COMPANY, contact: [{ id: 'P1', account_id: 'A1', surname: 'kern' }], ticket: [{ id: '1', client_no: '1', state: 'Open', minutes: '1', surname: 'Kern' }, { id: '2', client_no: '2', state: 'open', minutes: '2', surname: 'kern' }] })
    // no source can look at this condition alone
    const ask = async (sql: string, any: readonly string[]) => lines(await runPlan(plan(sql), { ...sources.source(), anyCapitals: (connection) => any.includes(connection) }, { asker }))
    const either = "select t.id from ticket t join customer c on c.kunnr = t.client_no where t.state = 'OPEN' or c.region = 'north' order by 1"
    expect(await ask(either, [])).toEqual([])
    expect(await ask(either, ['crm'])).toEqual([['1']])
    expect(await ask(either, ['support'])).toEqual([['1'], ['2']])
    const byState = 'select count(distinct t.state), count(distinct c.region) from ticket t join customer c on c.kunnr = t.client_no'
    expect([await ask(byState, []), await ask(byState, ['support'])]).toEqual([[['2', '2']], [['1', '2']]])
    expect(await ask('select t.id from ticket t join contact p on p.surname = t.surname', ['crm', 'support'])).toEqual([['2']])
  })
  test('a customer that its source has twice is there once, and the answer says so', async () => {
    const sources = await sourcesWith({ ...COMPANY, account: [...COMPANY.account, { id: 'A1b', number: '1', region: 'South' }, { id: 'A1c', number: '0001' }] })
    for (let time = 0; time < 3; time++) {
      const result = await runPlan(plan('select c.kunnr, c.region from customer c order by 1'), sources.source(), { asker })
      expect(lines(result)).toEqual([['0000000001', 'South'], ['0000000002', 'South'], ['0000000003', null]])
      expect(result.ok && result.notes).toEqual(['2 rows of "Account" have a key that another row there has too, and only one row of each key counts here. Say so.'])
    }
    // a contact finds its own account, and through it the customer
    expect(lines(await runPlan(plan("select c.kunnr, count(*) from contact k join customer c on c.id = k.account_id group by 1"), sources.source(), { asker }))).toEqual([['0000000001', '1']])
  })
  test('a row with a new number belongs to that one, and of several rows the first one counts: nobody has to be told', async () => {
    const sources = await sourcesWith({
      ...COMPANY,
      // 3 is 1 by now, 8 is 2, and the 7 that 4 names is not there
      debtor: [...COMPANY.debtor!.slice(0, 2), { kunnr: '0000000003', name: 'Three', country: 'FR', new_no: '1' }, { kunnr: '0000000008', name: 'Eight', country: 'IT', new_no: '0000000002' }, { kunnr: '0000000004', name: 'Four', country: 'ES', new_no: '7' }],
      account: [
        { id: 'A1', number: 'C-0001', region: 'North', entered: '2026-02-01 10:00:00' }, { id: 'B1', number: 'C-1', region: 'South', entered: '2026-02-01 09:59:59' }, { id: 'C1', number: '1', region: 'West' },
        // typed in first, and it names the account that counts
        { id: 'D2', number: 'C-5', region: 'West', merged_into: 'C-0002', entered: '2020-01-01 00:00:00' }, { id: 'A2', number: 'c-2', region: 'South', entered: '2026-05-01 00:00:00' },
      ],
      invoice: [...COMPANY.invoice, { company: '30', no: '1', kunnr: '0000000003', amount: '7' }, { company: '30', no: '2', kunnr: '0000000008', amount: '11' }, { company: '30', no: '3', kunnr: '0000000004', amount: '13' }],
      contact: [{ id: 'P1', account_id: 'D2', surname: 'Kern' }, { id: 'P2', account_id: 'C1', surname: 'Li' }],
    }, MOVED)
    const ask = async (sql: string) => {
      const result = await runPlan(plan(sql, {}, MOVED), sources.source(), { asker })
      if (result.ok) expect(result.notes).toEqual([])
      return lines(result)
    }
    // 4 leads to a number that has no row, and stands for it
    expect(await ask('select c.kunnr, c.country, c.region from customer c order by 1')).toEqual([['0000000001', 'DE', 'South'], ['0000000002', 'AT', 'South'], ['0000000004', 'ES', null]])
    expect(await ask('select c.country, sum(i.amount) from invoice i join customer c on c.kunnr = i.kunnr group by 1 order by 1')).toEqual([['AT', '6'], ['DE', '107.3'], ['ES', '13']])
    // the condition is about the customer, and not about the row that the invoice names
    expect(await ask("select i.company, i.no from invoice i join customer c on c.kunnr = i.kunnr where c.country = 'DE' order by 1, 2")).toEqual([['10', '1'], ['10', '2'], ['30', '1']])
    expect(await ask("select i.no from invoice i join customer c on c.kunnr = i.kunnr where c.country in ('FR', 'IT')")).toEqual([])
    expect(await ask("select c.kunnr from customer c where not exists (select 1 from invoice i where i.kunnr = c.kunnr)")).toEqual([])
    expect(await ask("select count(*) from customer c where c.region = 'North' or c.region = 'West'")).toEqual([['0']])
    expect(await ask('select k.surname, c.kunnr, c.region from contact k join customer c on c.id = k.account_id order by 1')).toEqual([['Kern', '0000000002', 'South'], ['Li', '0000000001', 'South']])
  })
  test('two parts that do not depend on each other are asked at the same time', async () => {
    const sources = await sourcesWith(COMPANY)
    const own = sources.source()
    let [now, most] = [0, 0]
    const slow: Source = { mostKeys: () => 100, async *ask(part, among, signal) { most = Math.max(most, ++now); await Bun.sleep(60); yield* own.ask(part, among, signal); now-- } }
    const from = performance.now()
    expect(lines(await runPlan(plan('select c.kunnr, c.region, c.language from customer c order by 1'), slow, { asker }))).toHaveLength(3)
    expect(most).toBe(2)
    expect(performance.now() - from).toBeLessThan(1_500)
  })
})

describe('keys for the next part', () => {
  test('keys that a database takes as one stand in one question', () => {
    expect(portionsOf(['b', 'A', 'a ', 'Ä', 'c', 'B'], 2)).toEqual([['A', 'a ', 'Ä'], ['B', 'b'], ['c']])
    expect([portionsOf([], 5), portionsOf(['1'], 1), portionsOf(Array.from({ length: 10 }, (_, at) => String(at)), 4).map(({ length }) => length)]).toEqual([[], [['1']], [4, 4, 2]])
  })
  test('of two fields the one with the most different values chooses the rows, and both have to fit', async () => {
    const sources = await sourcesWith({ ticket: [{ id: '1', company: '10', invoice_no: '1' }, { id: '2', company: '20', invoice_no: '1' }, { id: '3', company: '10', invoice_no: '2' }, { id: '4', company: '10', invoice_no: '7' }], invoice: [...COMPANY.invoice, { company: '20', no: '2', amount: '999' }] })
    const seen: Array<AmongKeys | null> = []
    const own = sources.source()
    const source: Source = { mostKeys: () => 100, ask: (part, among, signal) => { seen.push(among); return own.ask(part, among, signal) } }
    expect(lines(await runPlan(plan("select t.id, i.amount from ticket t join invoice i on i.company = t.company and i.no = t.invoice_no where t.id < 9 order by t.id"), source, { asker }))).toEqual([['1', '100.1'], ['2', '-5'], ['3', '0.2']])
    expect(seen).toEqual([null, { columns: ['t1.no'], rule: null, keys: ['1', '2', '7'] }])
  })
  test('with more keys than may go: everything is asked where somebody knows that it is not too much, and else nothing', async () => {
    const debtor = Array.from({ length: 40 }, (_, at) => ({ kunnr: String(at + 1) }))
    const sources = await sourcesWith({ debtor, account: debtor.map(({ kunnr }) => ({ id: `A${kunnr}`, number: kunnr, region: 'North' })) })
    const sql = 'select c.region, count(*) from customer c group by 1'
    const known = await runPlan(plan(sql, { limits: { keys: 20 }, rowsOf: (id) => (id === 'debtor' ? 10 : 100) }), sources.source(), { asker })
    expect([lines(known), known.parts.map(({ keys, rows: count }) => [keys, count])]).toEqual([[['North', '40']], [[null, 40], [null, 40]]])
    // 40 keys for 100 rows: that is more work for a source than its 100 rows in one go. For 400 rows it is not
    const some = async (rows: number) => (await runPlan(plan(sql, { rowsOf: (id) => (id === 'debtor' ? 10 : rows) }), sources.source(100), { asker })).parts.map(({ keys }) => keys)
    expect([await some(100), await some(400)]).toEqual([[null, null], [null, 40]])
    // a key that is made by a rule has no index: with more than four portions, all rows of a table that is not large come in one go
    const inPortions = async (most: number, rows: number) => (await runPlan(plan(sql, { rowsOf: (id) => (id === 'debtor' ? 10 : rows) }), sources.source(most), { asker })).parts[1]!.times
    expect([await inPortions(10, 400), await inPortions(9, 400), await inPortions(9, 600_000)]).toEqual([4, 1, 5])
    const unknown = await runPlan(plan(sql, { limits: { keys: 20 }, rowsOf: () => null }), sources.source(), { asker })
    expect(unknown).toMatchObject({ ok: false, why: 'too_many_keys', part: 'p1', message: '"Debtor" gives more than 20 keys, and "Account" is too large to be asked for everything. Ask for a shorter time, for fewer customers or products, or for totals.' })
  })
})

describe('a thing with many rows of which the map says which one counts', () => {
  const debtor: Array<Record<string, string>> = [
    { kunnr: '1', new_no: '2', country: 'AT' }, { kunnr: '2', country: 'DE' }, { kunnr: '3', new_no: '2', country: 'FR' },
    ...Array.from({ length: 40 }, (_, at) => ({ kunnr: String(at + 10), country: 'CH' })),
  ]
  const ask = async (where: string, more: Partial<ToPlan> = {}) => {
    const sources = await sourcesWith({ debtor }, MOVED)
    return { sources, result: await runPlan(plan(`select kunnr, country from customer where ${where} order by 1`, { rowsOf: () => 5_200_000, ...more }, MOVED), sources.source(), { asker }) }
  }
  test('is asked first for those that fit, and then for every row of these alone', async () => {
    const { sources, result } = await ask("country = 'DE'")
    expect(lines(result)).toEqual([['2', 'DE']])
    // the two that were put to it came too, because one of them could be the one that counts
    expect(result.parts.map(({ id, rows: count, times, keys }) => [id, count, times, keys])).toEqual([['p0', 3, 1, 1], ['p1', 1, 1, null]])
    expect(sources.asked.map(({ keys, rows: count }) => [keys, count])).toEqual([[null, 1], [1, 3]])
    // a row that does not count fits, and the one that counts does not
    expect(lines((await ask("country = 'AT'")).result)).toEqual([])
    expect(lines((await ask("kunnr = '3'")).result)).toEqual([])
    const nobody = await ask("country = 'IT'")
    expect([lines(nobody.result), nobody.sources.asked.length]).toEqual([[], 1])
  })
  test('a row without a number stands for itself, and no key finds it, so it is asked for as the one that fits', async () => {
    const nobodys = [{ country: 'DE', credit: '5' }, { country: 'DE', credit: '7' }, { country: 'IT', credit: '9' }]
    const both = async (where: string) => {
      const sources = await sourcesWith({ debtor: [...debtor, ...nobodys] }, MOVED)
      const of = async (rows: number) => lines(await runPlan(plan(`select kunnr, country, credit from customer where ${where} order by 1, 3`, { rowsOf: () => rows }, MOVED), sources.source(), { asker }))
      const small = await of(100)
      sources.asked.length = 0
      return { small, large: await of(5_200_000), asked: sources.asked.map(({ keys, rows: count }) => [keys, count]) }
    }
    // one with a number and two without, and then only those without
    expect(await both("country = 'DE'")).toEqual({ small: [['2', 'DE', null], [null, 'DE', '5'], [null, 'DE', '7']], large: [['2', 'DE', null], [null, 'DE', '5'], [null, 'DE', '7']], asked: [[null, 3], [1, 3], [null, 3]] })
    expect(await both("country = 'IT'")).toEqual({ small: [[null, 'IT', '9']], large: [[null, 'IT', '9']], asked: [[null, 1], [null, 1]] })
  })
  test('when too many fit: all of its rows, or what to ask in its place where they are too many', async () => {
    const limits = { keys: 20 }
    const all = await ask("country = 'CH'", { limits, rowsOf: () => 2_000_000 })
    expect([lines(all.result).length, all.sources.asked.map(({ rows: count }) => count)]).toEqual([40, [21, 43]])
    expect((await ask("country = 'CH'", { limits })).result).toMatchObject({ ok: false, why: 'too_many_keys', part: 'p0', message: 'More than 20 rows of "Debtor" fit, and it is too large to be asked for everything. Ask for fewer of them, such as one customer or one product.' })
  })
  test('a source that is away says so once, and nobody waits for its keys', async () => {
    const source: Source = { mostKeys: () => 100, async *ask() { await Bun.sleep(1); throw new Error('The ERP does not answer.') } }
    await expect(runPlan(plan("select kunnr from customer where country = 'DE'", { rowsOf: () => 5_200_000 }, MOVED), source, { asker })).rejects.toThrow('The ERP does not answer.')
  })
})

describe('when something fails', () => {
  const SQL = 'select c.kunnr, c.region, c.language from customer c'
  test('a source that is away gives its own sentence, no half answer, and the others stop', async () => {
    const sources = await sourcesWith(COMPANY)
    const own = sources.source()
    const stopped: string[] = []
    const source: Source = {
      mostKeys: () => 100,
      async *ask(part, among, signal) {
        if (part.connection === 'crm') { await Bun.sleep(20); throw new Error('The CRM does not answer. Ask whoever looks after it.') }
        if (part.connection === 'support') { await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })); stopped.push(part.connection); return }
        yield* own.ask(part, among, signal)
      },
    }
    await expect(runPlan(plan(SQL), source, { asker })).rejects.toThrow('The CRM does not answer. Ask whoever looks after it.')
    expect(stopped).toEqual(['support'])
  })
  test('it breaks off in the middle of its rows, and there is no answer', async () => {
    const source: Source = { mostKeys: () => 100, async *ask(part) { yield [part.asks.columns.map(() => '1')]; if (part.connection === 'erp') throw new Error('The ERP went away.') } }
    await expect(runPlan(plan(SQL), source, { asker })).rejects.toThrow('The ERP went away.')
  })
  test('whoever asked goes away: the sources are told, and nothing comes', async () => {
    const ends = new AbortController()
    let told = 0
    // they go while a source is at work: on a busy computer the closed process takes its time before anything is asked
    const source: Source = { mostKeys: () => 100, async *ask(_part: PlanPart, _among, signal) { setTimeout(() => ends.abort(new Error('The person left.')), 50); await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })); told++; yield [] } }
    const running = runPlan(plan(SQL), source, { asker, signal: ends.signal })
    await expect(running).rejects.toThrow('The person left.')
    await Bun.sleep(20)
    expect(told).toBe(1)
  })
  test('more rows than may be put together, or than were asked for, end it with what would work', async () => {
    const many: Source = { mostKeys: () => 100_000, async *ask(part) { for (let at = 0; at < 100; at++) yield Array.from({ length: 100 }, (_, row) => part.asks.columns.map(() => String(at * 100 + row))) } }
    expect(await runPlan(plan(SQL, { limits: { rows: 4_000 } }), many, { asker })).toMatchObject({ ok: false, why: 'too_many_rows', message: 'The sources gave more than 4,000 rows, and "Debtor" 4,100 of them. Ask for a shorter time, for fewer customers or products, or for totals.' })
  })
  test('nobody asks', async () => {
    const sources = await sourcesWith(COMPANY)
    expect(await runPlan(plan(SQL), sources.source(), { asker: { id: '', email: null } })).toMatchObject({ ok: false, why: 'nobody' })
    expect(sources.asked).toEqual([])
  })
})

test('200,000 rows on each side go through without waiting for each other', async () => {
  const source: Source = {
    mostKeys: () => 100_000,
    async *ask(part) { for (let at = 0; at < 200; at++) yield Array.from({ length: 1_000 }, (_, row) => part.asks.columns.map(() => String(at * 1_000 + row + 1))) },
  }
  expect(lines(await runPlan(plan('select count(*), sum(t.minutes) from ticket t join customer c on c.kunnr = t.client_no where c.score > 0 and c.goal > 0', { rowsOf: () => 200_000, limits: { keys: 10 } }), source, { asker }))).toEqual([['20000100000', '20000100000']])
}, 60_000)

describe('a thing that names a record of another thing', () => {
  // One has two accounts in the CRM, and only the second one has a contact. A contact is a person of the CRM, and the ticket with the same surname
  const NAMES = askableOf(namingMap('crm'), NAMING_OBJECTS, () => true, ['boss'], NAMING_ACROSS)
  const BESIDE = askableOf(namingMap('support'), NAMING_OBJECTS, () => true, ['boss'], NAMING_ACROSS)
  const given: Given = {
    debtor: [{ kunnr: '1', credit: '50' }, { kunnr: '2', credit: '10' }, { kunnr: '3' }],
    account: [{ id: 'A1', number: 'C-1' }, { id: 'B1', number: '01' }, { id: 'A2', number: '2' }, { id: 'B2', number: 'c-2' }],
    person: [{ id: 'P1', account_id: 'B1', surname: 'Kern', age: '40' }, { id: 'P2', account_id: 'A2', surname: 'Li', age: '20' }, { id: 'P3', account_id: 'B2', surname: 'Li', age: '30' }, { id: 'P4', surname: 'Nobody' }],
    ticket: [{ id: '1', surname: 'Kern', minutes: '7' }, { id: '2', surname: 'Li', minutes: '9' }],
  }
  const ask = async (sql: string, askable = NAMES) => lines(await runPlan(plan(sql, {}, askable), (await MadeUpSources.with(NAMING_OBJECTS.map((id) => rows(id, given[id] ?? [], askable)))).source(), { asker }))
  for (const [where, askable] of [['in the part that leads', NAMES], ['in another part', BESIDE]] as const) {
    test(`belongs to the thing, whichever of two records it names (${where})`, async () => {
      expect(await ask('select c.kunnr from customer c where exists (select 1 from contact p where p.account_id = c.id) order by 1', askable)).toEqual([['1'], ['2']])
      expect(await ask('select c.kunnr from customer c where not exists (select 1 from contact p where p.account_id = c.id) order by 1', askable)).toEqual([['3']])
      expect(await ask('select c.kunnr, count(*), sum(p.minutes) from contact p join customer c on c.id = p.account_id group by 1 order by 1', askable)).toEqual([['1', '1', '7'], ['2', '1', '9']])
    })
    test(`with LEFT JOIN a record without one makes no line beside the one that has one (${where})`, async () => {
      expect(await ask('select c.kunnr, p.surname, p.minutes from customer c left join contact p on p.account_id = c.id order by 1, 2', askable)).toEqual([['1', 'Kern', '7'], ['2', 'Li', '9'], ['3', null, null]])
      // what stands behind ON decides about both of them, also when it is about the other side
      expect(await ask('select c.kunnr, p.surname from customer c left join contact p on p.account_id = c.id and p.age > 30 order by 1, 2', askable)).toEqual([['1', 'Kern'], ['2', null], ['3', null]])
      expect(await ask("select c.kunnr, p.surname from customer c left join contact p on p.account_id = c.id and c.kunnr <> '1' order by 1, 2", askable)).toEqual([['1', null], ['2', 'Li'], ['3', null]])
      expect(await ask("select count(distinct c.kunnr), count(p.surname) from customer c left join contact p on p.account_id = c.id and p.age > c.credit", askable)).toEqual([['3', '1']])
    })
  }
})

describe('pairs of two lists without a number in common', () => {
  const MAPS = { erp: pairedMap('erp', false), crm: pairedMap('crm', false), only: pairedMap('erp', true) }
  const askableOf3 = Object.fromEntries(Object.entries(MAPS).map(([name, { map }]) => [name, askableOf(map, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)])) as Record<keyof typeof MAPS, typeof BOSS>
  /** Of four clients the first two have the number of a debtor, and for the second one it is the wrong one. */
  const GIVEN: Given = {
    debtor: [{ kunnr: '1', country: 'DE' }, { kunnr: '2', country: 'AT' }, { kunnr: '3', country: 'FR' }, { kunnr: '4', new_no: '2', country: 'PL' }],
    account: [{ id: 'A1', number: 'C-1', region: 'North' }, { id: 'A2', number: 'C-2', region: 'South' }, { id: 'A3', region: 'West' }],
    client: [{ id: '1', score: '10' }, { id: '2', score: '20' }, { id: '77', score: '70' }, { id: '88', score: '80' }, { id: '99', score: '90' }],
  }
  const PAIRS: Record<string, Array<{ from: string; to: string }>> = { 'client-first': [{ from: '2', to: '3' }, { from: '77', to: '1' }, { from: '88', to: '4' }], 'first-other': [{ from: '3', to: 'A3' }] }
  const run = async (sql: string, which: keyof typeof MAPS = 'erp', pairs: Parameters<typeof runPlan>[2]['pairs'] = async (match) => ({ pairs: PAIRS[match]! })) => {
    const askable = askableOf3[which]
    const sources = await sourcesWith(GIVEN, askable)
    const asked: string[] = []
    const result = await runPlan(plan(sql, {}, askable), sources.source(), { asker, pairs: async (match, signal) => { asked.push(match); return pairs(match, signal) } })
    return { result, sources, asked }
  }
  const SCORES = 'select kunnr, score from customer where score is not null order by kunnr, score'

  test('a record counts for its partner, also when its own number says somebody else, and for the new number of a partner who moved', async () => {
    const { result, asked } = await run('select c.country, sum(x.score) as score, count(*) as n from client x join customer c on c.kunnr = x.id group by 1 order by 1')
    // 1 by its number and 77 by the match; 88 is the same as debtor 4, who is 2 by now; 2 is 3, whatever stands in it; of 99 nobody knows anything
    expect(lines(result)).toEqual([['AT', '80', '1'], ['DE', '80', '2'], ['FR', '20', '1']])
    expect(asked).toEqual(['client-first'])
    expect(result.ok && result.notes).toEqual(['For 3 records without a number in common, or with a wrong one, the match "Clients" says which one of the other source it is.'])
  })
  test('who has no partner and no number stands for itself', async () => {
    expect(lines((await run('select x.id from client x where not exists (select 1 from customer c where c.kunnr = x.id)')).result)).toEqual([['99']])
  })
  test('the match of another part is made only when the question needs it, and each match once', async () => {
    expect((await run('select kunnr, region from customer')).asked).toEqual(['first-other'])
    expect(lines((await run("select region from customer where kunnr = '3'")).result)).toEqual([['West']])
    expect((await run('select kunnr, country from customer')).asked).toEqual([])
    expect((await run('select kunnr, region, score from customer')).asked.sort()).toEqual(['client-first', 'first-other'])
  })
  test('without pairs the numbers count as ever, and the answer says what is missing', async () => {
    const without = await run(SCORES, 'erp', async () => ({ why: 'There was no room.' }))
    expect(lines(without.result)).toEqual([['1', '10'], ['2', '20']])
    expect(without.result.ok && without.result.notes).toEqual(['The match "Clients" finds records that have no number in common with the others, and it gives no pairs now. There was no room. So these records are not in this answer, or stand in it without a partner. Say so.'])
    // and where nobody can look for them, as on a page of an older kind
    const sources = await sourcesWith(GIVEN, askableOf3.erp)
    const nobody = await runPlan(plan(SCORES, {}, askableOf3.erp), sources.source(), { asker })
    expect(nobody.ok && [nobody.answer.rows, nobody.notes[0]]).toEqual([[['1', '10'], ['2', '20']], expect.stringContaining('gives no pairs now')])
  })
  test('with a match in place of a rule, a number of its own that looks like one of the others says nothing', async () => {
    const { result } = await run('select x.id, c.country from client x join customer c on c.kunnr = x.id order by 1', 'only')
    expect(lines(result)).toEqual([['2', 'FR'], ['77', 'DE'], ['88', 'AT']])
  })
  test('of two partners of one record the first one counts, and a partner that nobody sees is none', async () => {
    const two = await run('select x.id, c.kunnr from client x join customer c on c.kunnr = x.id order by 1', 'erp', async () => ({ pairs: [{ from: '77', to: '3' }, { from: '77', to: '1' }, { from: '88', to: '12345' }] }))
    expect(lines(two.result)).toEqual([['1', '1'], ['2', '2'], ['77', '3']])
  })
  test('a match that fails ends the question, and no source is asked any more', async () => {
    const askable = askableOf3.erp
    const sources = await sourcesWith(GIVEN, askable)
    await expect(runPlan(plan(SCORES, {}, askable), sources.source(), { asker, pairs: async () => { throw new Error('The program ended.') } })).rejects.toThrow('The program ended.')
    expect(sources.asked.filter(({ connection }) => connection === 'support')).toEqual([])
  })
})
