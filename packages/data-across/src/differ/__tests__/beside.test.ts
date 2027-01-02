/** What an answer about a few records says of the other systems: both values, which one counts, who can decide, and what is said when the one that counts has none. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { planQuestion } from '../../plan/index.ts'
import type { MadeUpSources } from '../../run/__tests__/made-up-sources.ts'
import { runPlan } from '../../run/index.ts'
import { type Beside, type BesideAnswer, besideOf, type FieldDiffers, lookBeside, MOST_RECORDS, sayBeside, sayCounted, type Telling, type UsedField, usedFields } from '../index.ts'
import { ACCOUNTS, made, mapWith, OBJECTS } from './firms.ts'

const NAMES: Record<string, string> = { crm: 'CRM', erp: 'ERP', shop: 'Shop' }
const TELLING: Telling = { nameOf: (part) => NAMES[part]!, deciderOf: () => 'Olivia Owner' }

interface Asking { thing?: object; elsewhere?: string[]; ledElsewhere?: string[]; connections?: string[]; isOpen?: (object: string, columns: readonly string[]) => boolean; away?: string; sources?: MadeUpSources; most?: number }
/** Asks as a person would, looks at the other systems, and gives the lines and the sentences. */
async function ask(sql: string, { thing = {}, elsewhere = [], ledElsewhere, connections = ['crm', 'erp', 'shop'], isOpen = () => true, away, sources: given }: Asking = {}) {
  const askable = askableOf(mapWith(thing), Object.keys(OBJECTS), () => true, ['boss'], { things: ['customer'], connections, elsewhere: { customer: elsewhere }, ...(ledElsewhere && { ledElsewhere }) })
  const checked = checkQuestion(sql, askable, { today: '2026-12-31', limit: 1_000 })
  if (!checked.ok) throw new Error(checked.problems[0]!.message)
  const beside = besideOf({ question: checked.question, tables: askable.tables, isOpen })
  const plan = planQuestion({ question: beside?.question ?? checked.question, tables: askable.tables })
  if (!plan.ok) throw new Error(plan.message)
  const sources = given ?? (await made())
  const source = sources.source(1_000)
  const result = plan.plan.last === null ? { ok: true as const, answer: { rows: await sources.ask(plan.plan.parts[0]!, null) } } : await runPlan(plan.plan, source, { asker: { id: 'u', email: null } })
  if (!result.ok) throw new Error(result.message)
  const before = sources.asked.length
  const answers = await Promise.all((beside?.of ?? []).map((one: Beside): Promise<BesideAnswer> => lookBeside(one, result.answer.rows, (part, among) => {
    if (part.connection === away) throw new Error('away')
    return source.ask(part, among, new AbortController().signal)
  })))
  const width = checked.question.columns.length
  return { rows: result.answer.rows.map((row) => row.slice(0, width)), said: sayBeside(answers, TELLING), notes: plan.plan.notes, answers, asked: sources.asked.slice(before).map(({ connection, keys }) => [connection, keys]), question: checked.question, tables: askable.tables, beside }
}

describe('a question about one record', () => {
  test('names both values where they differ, and which one counts', async () => {
    const { rows, said, asked } = await ask("select name, country from customer where no = 'C-0002'")
    expect(rows).toEqual([['Lind AG', 'DE']])
    expect(said).toEqual([
      'Name: CRM says "Lind AG", and ERP says "Lind & Söhne AG". CRM counts.',
      'Country of "Lind AG": ERP says "DE", and CRM says "FR" and Shop says "AT". ERP counts.',
    ])
    // each other system once, for the one record
    expect(asked.sort()).toEqual([['crm', 1], ['erp', 1], ['shop', 1]])
  })
  test('says nothing of a name that is only written in another way, and nothing when all say the same', async () => {
    expect((await ask("select name, country from customer where no = 'C-0001'")).said).toEqual([])
  })
  test('nobody has decided: both values, and who can', async () => {
    const { said, notes } = await ask("select name, in_charge from customer where no = 'C-0001'")
    expect(said).toEqual(['Person in charge of "Nordwerk GmbH": CRM says "Berg", and ERP says "Lind". This answer has the one of CRM. Nobody has decided which of them counts. Olivia Owner can.'])
    expect(notes).toEqual(['"Person in charge" of Customer stands in "crm" and "erp", and nobody has decided which of them counts. This answer has the value of "crm". Say so.'])
  })
  test('one system for each country, and a customer is in one of them alone: its value is heard, and whose it is', async () => {
    const { rows, said } = await ask("select name, credit_limit from customer where no = 'C-0002'", { sources: await made({ debtors: [{ kunnr: '0001', name1: 'Nordwerk GmbH', credit_limit: '1000' }] }) })
    expect(rows).toEqual([['Lind AG', null]])
    expect(said).toEqual(['Credit limit of "Lind AG": ERP, which counts, has none, so this is the one of Shop.'])
  })
  test('the system that counts has none: the other one is named, and that it is not the one that counts', async () => {
    const { rows, said, answers } = await ask("select name, country from customer where no = 'C-0003'")
    expect(rows).toEqual([['Kern KG', null]])
    expect(said).toEqual(['Country of "Kern KG": ERP, which counts, has none, so this is the one of CRM (CRM says "PL" and Shop says "AT").'])
    expect(answers[0]!.differs[0]).toMatchObject({ lines: [0], value: null, shown: { column: 1, part: 'erp' }, others: [{ part: 'crm', value: 'PL', said: 'instead' }, { part: 'shop', value: 'AT', said: 'instead' }] })
  })
  test('amounts in another currency are named, and nobody says that they differ', async () => {
    const { said } = await ask("select name, credit_limit from customer where no = 'C-0002'")
    expect(said).toContain('Credit limit of "Lind AG": ERP says "20 EUR", and Shop says "20 USD". ERP counts. They are in different currencies, so nobody has compared them.')
    expect((await ask("select name, credit_limit from customer where no = 'C-0001'")).said).toEqual(['Credit limit of "Nordwerk GmbH": ERP says "1000 EUR", and Shop says "900 EUR". ERP counts.'])
  })
  test('quantities are held against each other in one unit, however each system writes it, and not in two', async () => {
    const store = async (no: string) => (await ask(`select name, stock from customer where no = '${no}'`)).said.filter((one) => one.startsWith('In store'))
    expect(await store('C-0001')).toEqual(['In store of "Nordwerk GmbH": ERP says "12 KGM", and Shop says "13 kg". This answer has the one of ERP. Nobody has decided which of them counts. Olivia Owner can.'])
    expect(await store('C-0002')).toEqual(['In store of "Lind AG": ERP says "12 KGM", and Shop says "12 pcs". This answer has the one of ERP. Nobody has decided which of them counts. Olivia Owner can. They are in different units, so nobody has compared them.'])
  })
  test('a day and the time of it by another clock are one day; another day is named', async () => {
    const since = async (no: string) => (await ask(`select since from customer where no = '${no}'`, { thing: { leads: { since: 'crm' } } })).said
    // 23:30 of the 29th is the 1st of March in Berlin
    expect([await since('C-0001'), await since('C-0002')]).toEqual([[], ['Since: CRM says "2021-05-05", and ERP says "2021-05-07 10:00". CRM counts.']])
  })
  test('a system without this record says nothing', async () => {
    expect((await ask("select name, country from customer where no = 'C-0004'")).said).toEqual([])
    expect((await ask("select name from customer where no = 'C-9999'")).said).toEqual([])
  })
})

describe('what nobody may hear', () => {
  test('the system that counts is not there for them: whose value it is, and no word of another one', async () => {
    const { rows, said, notes } = await ask("select name, country from customer where no = 'C-0002'", { connections: ['crm'], thing: { leads: {}, in: { crm: { object: 'account', key: 'no', strip: 'C-', zeros: 'none' } } }, elsewhere: ['country'] })
    expect([rows, said, notes]).toEqual([[['Lind AG', 'FR']], [], ['"Country" of Customer is the one of "crm" here.']])
  })
  test('the system that leads is not there for them: whose customers these are, in a count, a list and beside another table', async () => {
    const hidden = { connections: ['erp'], thing: { leading: undefined, leads: {}, in: { erp: { object: 'debtor', key: 'kunnr', zeros: 'none', fields: { name: 'name1' } } } } }
    const note = 'Here "erp" says which ones of "Customer" there are. Whoever may ask more sources can get other ones.'
    for (const sql of ['select count(*) from customer', 'select name from customer', "select name from customer where country = 'DE'"]) {
      expect((await ask(sql, { ...hidden, ledElsewhere: ['customer'] })).notes).toEqual([note])
      expect((await ask(sql, hidden)).notes).toEqual([])
    }
  })
  test('a field that agents never hear of in the other system', async () => {
    const { said, asked } = await ask("select secret from customer where no = 'C-0001'", { thing: { leads: { secret: 'crm' } } })
    expect([said, asked]).toEqual([[], []])
  })
  test('a column that is hidden in the other system is not asked for, and a hidden key asks nobody', async () => {
    expect((await ask("select name, country from customer where no = 'C-0002'", { isOpen: (object, columns) => object !== 'debtor' || !columns.includes('name1') })).said).toEqual(['Country of "Lind AG": ERP says "DE", and CRM says "FR" and Shop says "AT". ERP counts.'])
    expect((await ask("select name from customer where no = 'C-0002'", { isOpen: (object, columns) => object !== 'account' || !columns.includes('no') })).beside).toBeNull()
  })
  test('a column of which the answer itself has a part alone is held against nothing', async () => {
    const { said, asked } = await ask("select name, country from customer where no = 'C-0002'", { isOpen: (object, columns) => object !== 'account' || !columns.includes('name') })
    expect(said).toEqual(['Country of "Lind AG": ERP says "DE", and CRM says "FR" and Shop says "AT". ERP counts.'])
    expect(asked.length).toBe(2)
  })
})

describe('several records', () => {
  test('each that differs, with its name; the lines stay as they were', async () => {
    const { rows, said } = await ask('select no, name, in_charge from customer order by no')
    expect(rows.map((row) => row[2])).toEqual(['Berg', 'Lind', 'Kern', null])
    expect(said).toEqual([
      'Person in charge of "C-0001": CRM says "Berg", and ERP says "Lind". This answer has the one of CRM. Nobody has decided which of them counts. Olivia Owner can.', 'Name of "C-0002": CRM says "Lind AG", and ERP says "Lind & Söhne AG". CRM counts.',
    ])
  })
  test('one record in several lines is asked for once', async () => {
    const { rows, answers, asked } = await ask("select c.name, i.amount from customer c join invoice i on i.kunnr = c.kunnr where c.no = 'C-0001' order by 2")
    expect([rows.length, answers[0]!.records, asked]).toEqual([2, 1, [['erp', 1]]])
  })
  test('with something added up for each record', async () => {
    const { rows, said } = await ask('select c.no, c.name, sum(i.amount) from customer c join invoice i on i.kunnr = c.kunnr group by 1, 2 order by 1')
    expect(rows).toEqual([['C-0001', 'Nordwerk GmbH', '15'], ['C-0002', 'Lind AG', '7']])
    expect(said).toEqual(['Name of "C-0002": CRM says "Lind AG", and ERP says "Lind & Söhne AG". CRM counts.'])
  })
  test('the first ten are named and the others counted; too many are not asked for one by one', async () => {
    const many = (count: number) => ({
      accounts: Array.from({ length: count }, (_, at) => ({ ...ACCOUNTS[0]!, no: `C-${at + 1}`, name: `Name ${at + 1}` })), debtors: Array.from({ length: count }, (_, at) => ({ kunnr: String(at + 1), name1: `Another ${at + 1}`, country: 'DE' })),
    })
    const { said } = await ask('select no, name from customer', { sources: await made(many(25)) })
    expect([said.length, said.at(-1)]).toEqual([11, 'The systems do not say the same about more of these records either: Name of 15.'])
    const { answers, asked } = await ask('select no, name from customer', { sources: await made(many(MOST_RECORDS + 1)) })
    expect([answers[0], asked]).toEqual([{ thing: 'customer', differs: [], away: [], records: null }, []])
  })
  test('a system that is away takes nothing from the answer, and somebody is told', async () => {
    const { rows, said } = await ask("select name, country from customer where no = 'C-0002'", { away: 'shop' })
    expect(rows).toEqual([['Lind AG', 'DE']])
    expect(said.at(-1)).toBe('Shop could not be asked whether it says the same.')
  })
})

describe('where the map says which row counts, it is held against the one that counts in an answer', () => {
  const erp = { object: 'debtor', key: 'kunnr', zeros: 'none', fields: { name: 'name1', since: 'created' } }
  const lind = async (debtors: Array<Record<string, string>>, more: object) => ask("select name from customer where no = 'C-0002'", { thing: { in: { crm: { object: 'account', key: 'no', strip: 'C-', zeros: 'none' }, erp: { ...erp, ...more } } }, sources: await made({ debtors }) })
  const [now, old] = [{ kunnr: '0002', name1: 'Lind AG' }, { kunnr: '0099', new_no: '0002', name1: 'Lind before', country: 'DE', in_charge: 'Lind' }]

  test('a row with a new number belongs to that one, and the row that has it itself goes before', async () => {
    expect((await lind([old, now], { moved_to: 'new_no' })).said).toEqual([])
    const { said, asked } = await lind([old], { moved_to: 'new_no' })
    expect([said, asked]).toEqual([['Name: CRM says "Lind AG", and ERP says "Lind before". CRM counts.'], [['erp', 1]]])
    // without the word it is another customer
    expect((await lind([old], {})).said).toEqual([])
  })
  test('and a row that left its number says nothing about it any more', async () => {
    const left = { kunnr: '0002', new_no: '0050', name1: 'Somebody else' }
    expect((await lind([left], { moved_to: 'new_no' })).said).toEqual([])
    expect((await lind([left], {})).said).toEqual(['Name: CRM says "Lind AG", and ERP says "Somebody else". CRM counts.'])
  })
  test('of several rows the first one by its day, also when a later one says more', async () => {
    const [first, later] = [{ kunnr: '0002', name1: 'Lind AG', created: '2021-05-07 10:00' }, { kunnr: '00002', name1: 'A later letter', country: 'DE', in_charge: 'Lind', credit_limit: '5', created: '2021-05-07 10:01' }]
    for (const debtors of [[first, later], [later, first]]) expect((await lind(debtors, { first_by: 'created' })).said).toEqual([])
    expect((await lind([later, first], {})).said).toEqual(['Name: CRM says "Lind AG", and ERP says "A later letter". CRM counts.'])
    // one without a day comes last, and of two with the same the one whose own key comes first
    const { created: _, ...without } = later
    expect((await lind([without, first], { first_by: 'created' })).said).toEqual([])
    expect((await lind([first, { ...later, created: first.created }], { first_by: 'created' })).said).toEqual(['Name: CRM says "Lind AG", and ERP says "A later letter". CRM counts.'])
  })
  test('whoever may not read what says which row counts hears nothing of this system', async () => {
    const { said, asked } = await ask("select name from customer where no = 'C-0002'", {
      thing: { in: { crm: { object: 'account', key: 'no', strip: 'C-', zeros: 'none' }, erp: { ...erp, moved_to: 'new_no' } } }, isOpen: (object, columns) => object !== 'debtor' || !columns.includes('new_no'),
    })
    expect([said, asked]).toEqual([[], []])
  })
})

describe('an answer that is not about single records', () => {
  test.each(['select count(*) from customer', 'select country, count(*) from customer group by 1', 'select distinct name from customer', 'select sum(credit_limit) from customer', 'select no from invoice', 'select no from customer'])('%s: nobody else is asked', async (sql) => {
    const { beside } = await ask(sql)
    expect(beside).toBeNull()
  })
  const numbers: FieldDiffers = { field: 'country', beside: 'erp', compared: 11_870, differ: 12, spelling: 3, apart: 0, parts: { crm: { there: 11_870, filled: 11_845, missing: 25, differ: 12, spelling: 3, apart: 0, newest: 5 }, erp: { there: 11_870, filled: 11_870, missing: 0, differ: 0, spelling: 0, apart: 0, newest: 4 } } }
  const counted = { things: 11_970, isPart: false, on: '2026-12-31' }
  const used = async (sql: string, asking?: Asking) => { const { question, tables } = await ask(sql, asking); return usedFields(question, tables).map((one) => ({ one, name: `${one.table.id}.${one.field}${one.isAdded ? ' +' : ''}` })) }

  test('it says for which of its fields the systems could say two things', async () => {
    expect((await used('select count(*) from customer')).map(({ name }) => name)).toEqual([])
    expect((await used("select country, sum(credit_limit) from customer where in_charge = 'Berg' group by 1")).map(({ name }) => name)).toEqual(['customer.credit_limit +', 'customer.country', 'customer.in_charge'])
    expect((await used("select no from customer where exists (select 1 from invoice i where i.kunnr = customer.kunnr) and name like 'Nord%'")).map(({ name }) => name)).toEqual(['customer.name'])
  })
  test('of how many records, that one alone is in the sum, and when it was counted', async () => {
    const [limit, country] = await used('select country, sum(credit_limit) from customer group by 1')
    expect(sayCounted({ used: country!.one, numbers, ...counted }, TELLING)).toEqual(['Country: the systems say two different things about 12 of 11,870 records of "Customer". ERP counts. Counted on 2026-12-31.'])
    expect(sayCounted({ used: limit!.one, numbers: { ...numbers, field: 'credit_limit', parts: { ...numbers.parts, erp: { ...numbers.parts['erp']!, missing: 7 } } }, ...counted }, TELLING)).toEqual([
      'Credit limit: the systems say two different things about 12 of 11,870 records of "Customer". ERP counts, and nothing of another system is in this sum. Counted on 2026-12-31.',
      'Credit limit: 7 of 11,970 records of "Customer" have none in ERP, but another system has a value for each of these 7. Those values are not in this answer, because ERP counts.',
    ])
    expect(sayCounted({ used: country!.one, numbers: { ...numbers, differ: 0 }, ...counted }, TELLING)).toEqual([])
    expect(sayCounted({ used: country!.one, numbers: null, ...counted }, TELLING)).toEqual([])
    const single = { ...numbers, compared: 1, differ: 1, parts: { ...numbers.parts, erp: { ...numbers.parts['erp']!, missing: 1 } } }
    expect(sayCounted({ used: country!.one, numbers: single, ...counted, things: 2 }, TELLING)).toEqual([
      'Country: the systems say two different things about 1 of 1 record of "Customer". ERP counts. Counted on 2026-12-31.',
      'Country: 1 of 2 records of "Customer" has none in ERP, but another system has a value for it. That value is not in this answer, because ERP counts.',
    ])
  })
  test('another system leads since they were counted: what is missing is what that one does not have', async () => {
    const [, { one }] = await used('select country, sum(credit_limit) from customer group by 1') as [unknown, { one: UsedField }]
    const thing = one.table.thing!
    const since = { ...one, table: { ...one.table, thing: { ...thing, from: { ...thing.from, country: { ...thing.from['country']!, part: 'crm' } } } } }
    expect(sayCounted({ used: since, numbers, ...counted }, TELLING)).toEqual([
      'Country: the systems say two different things about 12 of 11,870 records of "Customer". CRM counts. Counted on 2026-12-31.',
      'Country: 25 of 11,970 records of "Customer" have none in CRM, but another system has a value for each of these 25. Those values are not in this answer, because CRM counts.',
    ])
  })
  test('nobody has decided: who can, also before anybody has counted', async () => {
    const [charge] = await used('select in_charge, count(*) from customer group by 1')
    expect(sayCounted({ used: charge!.one, numbers: null, ...counted }, TELLING)).toEqual(['Person in charge: several systems have it. This answer has the value of CRM, and nobody has decided which of them counts. Olivia Owner can.'])
    expect(sayCounted({ used: charge!.one, numbers: { ...numbers, field: 'in_charge', differ: 1_032, parts: { ...numbers.parts, crm: { ...numbers.parts['crm']!, missing: 0 } } }, ...counted }, TELLING)).toEqual(['Person in charge: the systems say two different things about 1,032 of 11,870 records of "Customer". This answer has the value of CRM, and nobody has decided which of them counts. Olivia Owner can. Counted on 2026-12-31.'])
  })
})
