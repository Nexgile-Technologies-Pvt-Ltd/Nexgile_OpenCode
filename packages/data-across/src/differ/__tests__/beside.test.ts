/** What an answer about a few records says of the other systems: both values, which one counts, who can decide, and what is said when the one that counts has none. */
import { describe, expect, test } from 'bun:test'
import { type AskableTable, askableOf, checkQuestion, type MapEntries } from '@nexgile/agent-spec/asked'
import { LinkSchema, MapThingSchema, NumberSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import type { Row } from '../../join/index.ts'
import { planQuestion } from '../../plan/index.ts'
import { MadeUpSources } from '../../run/__tests__/made-up-sources.ts'
import { runPlan } from '../../run/index.ts'
import { type Beside, type BesideAnswer, besideOf, type FieldDiffers, lookBeside, MOST_RECORDS, sayBeside, sayCounted, type Telling, usedFields } from '../index.ts'

const head = { state: 'approved' as const, source: { kind: 'person' as const, ref: 'person:owner@acme.test' }, owner: 'person:owner@acme.test', valid: { from: '2026-01-01', until: null } }
const show = ['show', 'group', 'join'] as const
const text = { type: 'string', agents_may: show }
const object = (id: string, title: string, connection: string, key: string[], fields: Record<string, object>, zone?: string) =>
  ObjectSchema.parse({ id, title, table: `main.${id}`, key, fields, questions: { connection, rows: [{ who: 'role:boss', all: true }], ...(zone && { time_zone: zone }) }, ...head })
const money = (currency: string) => ({ type: 'string', format: 'decimal', currency, title: 'Credit limit', agents_may: ['show', 'add_up'] })
const OBJECTS = {
  account: object('account', 'Account', 'crm', ['no'], { no: text, name: { ...text, title: 'Name' }, country: { ...text, title: 'Country' }, in_charge: { ...text, title: 'Person in charge', personal: true }, since: { type: 'string', format: 'date', title: 'Since', agents_may: show }, secret: { ...text, title: 'Secret' } }),
  debtor: object('debtor', 'Debtor', 'erp', ['kunnr'], { kunnr: text, new_no: text, name1: { ...text, column: 'name1' }, country: { ...text, title: 'Country' }, in_charge: { ...text, title: 'Person in charge' }, credit_limit: money('EUR'), created: { type: 'string', format: 'date-time', title: 'Since', agents_may: show }, secret: { ...text, title: 'Secret', agents_may: 'never' } }, 'Europe/Berlin'),
  shopper: object('shopper', 'Shopper', 'shop', ['id'], { id: { type: 'integer', agents_may: show }, customer: text, country: text, credit_limit: { type: 'string', format: 'decimal', currency_field: 'currency', agents_may: ['show', 'add_up'] }, currency: text }),
  invoice: object('invoice', 'Invoice', 'erp', ['no'], { no: text, kunnr: text, amount: money('EUR') }),
}
const customer = (more: object = {}) => MapThingSchema.parse({
  id: 'customer', title: 'Customer', leading: 'crm', leads: { name: 'crm', country: 'erp', credit_limit: 'erp' }, ...head,
  in: {
    crm: { object: 'account', key: 'no', strip: 'C-', zeros: 'none' }, erp: { object: 'debtor', key: 'kunnr', zeros: 'none', fields: { name: 'name1', since: 'created' } },
    shop: { object: 'shopper', key: 'customer', only: 'digits', zeros: 'none' },
  }, ...more,
})
const mapWith = (thing: object): MapEntries => ({
  objects: OBJECTS, things: { customer: customer(thing) }, examples: {},
  links: { 'invoice-debtor': LinkSchema.parse({ id: 'invoice-debtor', title: 'is for', from: { object: 'invoice', fields: ['kunnr'] }, to: { object: 'debtor', fields: ['kunnr'] }, many: 'from', ...head }) },
  numbers: { limits: NumberSchema.parse({ id: 'limits', title: 'Limits', object: 'debtor', formula: 'sum(credit_limit)', ...head }) },
})
const NAMES: Record<string, string> = { crm: 'CRM', erp: 'ERP', shop: 'Shop' }
const TELLING: Telling = { nameOf: (part) => NAMES[part]!, deciderOf: () => 'Olivia Owner' }

const ACCOUNTS: Array<Record<string, string>> = [
  { no: 'C-0001', name: 'Nordwerk GmbH', country: 'DE', in_charge: 'Berg', since: '2020-03-01', secret: 'a' }, { no: 'C-0002', name: 'Lind AG', country: 'FR', in_charge: 'Lind', since: '2021-05-05', secret: 'b' },
  { no: 'C-0003', name: 'Kern KG', country: 'PL', in_charge: 'Kern' }, { no: 'C-0004', name: 'Only here' },
]
const DEBTORS: Array<Record<string, string>> = [
  { kunnr: '0001', name1: 'NORDWERK GMBH', country: 'DE', in_charge: 'Lind', credit_limit: '1000', created: '2020-02-29 23:30', secret: 'x' }, { kunnr: '0002', name1: 'Lind & Söhne AG', country: 'DE', in_charge: 'Lind', credit_limit: '20', created: '2021-05-07 08:00' },
  { kunnr: '0003', name1: 'Kern KG', in_charge: 'Kern', credit_limit: '5' },
]
const SHOPPERS: Array<Record<string, string>> = [{ id: '1', customer: 'c1', country: 'DE', credit_limit: '900', currency: 'EUR' }, { id: '2', customer: 'c2', country: 'AT', credit_limit: '20', currency: 'USD' }, { id: '3', customer: 'c3', country: 'AT', credit_limit: '5', currency: 'EUR' }]
const INVOICES = [{ no: '1', kunnr: '0001', amount: '10' }, { no: '2', kunnr: '0001', amount: '5' }, { no: '3', kunnr: '0002', amount: '7' }]
const rowsOf = (id: keyof typeof OBJECTS, all: Array<Record<string, string>>) => ({ id, fields: OBJECTS[id].fields as AskableTable['fields'], rows: all.map((one): Row => Object.keys(OBJECTS[id].fields).map((name) => one[name] ?? null)) })
const made = (more: { accounts?: Array<Record<string, string>>; debtors?: Array<Record<string, string>> } = {}) => MadeUpSources.with([rowsOf('account', more.accounts ?? ACCOUNTS), rowsOf('debtor', more.debtors ?? DEBTORS), rowsOf('shopper', SHOPPERS), rowsOf('invoice', INVOICES)])

interface Asking { thing?: object; elsewhere?: string[]; connections?: string[]; isOpen?: (object: string, columns: readonly string[]) => boolean; away?: string; sources?: MadeUpSources; most?: number }
/** Asks as a person would, looks at the other systems, and gives the lines and the sentences. */
async function ask(sql: string, { thing = {}, elsewhere = [], connections = ['crm', 'erp', 'shop'], isOpen = () => true, away, sources: given }: Asking = {}) {
  const askable = askableOf(mapWith(thing), Object.keys(OBJECTS), () => true, ['boss'], { things: ['customer'], connections, elsewhere: { customer: elsewhere } })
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
  test('a field that agents never hear of in the other system', async () => {
    const { said, asked } = await ask("select secret from customer where no = 'C-0001'", { thing: { leads: { secret: 'crm' } } })
    expect([said, asked]).toEqual([[], []])
  })
  test('a column that is hidden in the other system is not asked for, and a hidden key asks nobody', async () => {
    expect((await ask("select name, country from customer where no = 'C-0002'", { isOpen: (object, columns) => object !== 'debtor' || !columns.includes('name1') })).said).toEqual(['Country of "Lind AG": ERP says "DE", and CRM says "FR" and Shop says "AT". ERP counts.'])
    expect((await ask("select name from customer where no = 'C-0002'", { isOpen: (object, columns) => object !== 'account' || !columns.includes('no') })).beside).toBeNull()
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
  const numbers: FieldDiffers = { field: 'country', beside: 'erp', compared: 11_870, differ: 12, spelling: 3, apart: 0, parts: { crm: { there: 11_870, filled: 11_845, alone: 0, differ: 12, spelling: 3, apart: 0, newest: 5 }, erp: { there: 11_870, filled: 11_860, alone: 0, differ: 0, spelling: 0, apart: 0, newest: 4 } } }
  const counted = { things: 11_970, on: '2026-12-31', named: 'customers' }
  const used = async (sql: string, asking?: Asking) => { const { question, tables } = await ask(sql, asking); return usedFields(question, tables).map((one) => ({ one, name: `${one.table.id}.${one.field}${one.isAdded ? ' +' : ''}` })) }

  test('it says for which of its fields the systems could say two things', async () => {
    expect((await used('select count(*) from customer')).map(({ name }) => name)).toEqual([])
    expect((await used("select country, sum(credit_limit) from customer where in_charge = 'Berg' group by 1")).map(({ name }) => name)).toEqual(['customer.credit_limit +', 'customer.country', 'customer.in_charge'])
    expect((await used("select no from customer where exists (select 1 from invoice i where i.kunnr = customer.kunnr) and name like 'Nord%'")).map(({ name }) => name)).toEqual(['customer.name'])
  })
  test('of how many records, that one alone is in the sum, and when it was counted', async () => {
    const [limit, country] = await used('select country, sum(credit_limit) from customer group by 1')
    expect(sayCounted({ used: country!.one, numbers, ...counted }, TELLING)).toEqual(['Country: for 12 of 11,870 customers the systems say two different things. ERP counts. Counted on 2026-12-31.'])
    expect(sayCounted({ used: limit!.one, numbers: { ...numbers, field: 'credit_limit', parts: { ...numbers.parts, shop: { ...numbers.parts.crm!, alone: 7 } } }, ...counted }, TELLING)).toEqual([
      'Credit limit: for 12 of 11,870 customers the systems say two different things. ERP counts, and nothing of another system is in this sum. Counted on 2026-12-31.',
      'Credit limit: 7 of 11,970 customers have none in ERP and one in another system. They are not in it, because it is ERP that counts.',
    ])
    expect(sayCounted({ used: country!.one, numbers: { ...numbers, differ: 0 }, ...counted }, TELLING)).toEqual([])
    expect(sayCounted({ used: country!.one, numbers: null, ...counted }, TELLING)).toEqual([])
  })
  test('nobody has decided: who can, also before anybody has counted', async () => {
    const [charge] = await used('select in_charge, count(*) from customer group by 1')
    expect(sayCounted({ used: charge!.one, numbers: null, ...counted }, TELLING)).toEqual(['Person in charge: Olivia Owner can decide it.'])
    expect(sayCounted({ used: charge!.one, numbers: { ...numbers, field: 'in_charge', differ: 1_032 }, ...counted }, TELLING)).toEqual(['Person in charge: for 1,032 of 11,870 customers the systems say two different things. This answer has the value of CRM, and nobody has decided which of them counts. Olivia Owner can decide it. Counted on 2026-12-31.'])
  })
})
