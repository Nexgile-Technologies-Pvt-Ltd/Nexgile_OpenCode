/**
 * ONE-5 (#2445): an answer out of two real databases that do not say the same about the same firm: which value it has, what it says of the other one, and who hears nothing of it. That the same
 * rights, limits and record hold for the second look is seen here with the tables that it asks.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DataAnswerCard } from '@nexgile/platform-client'
import { keptOf } from '../../../data-connections/pages.ts'
import { askMapForAnswer } from '../../ask/with-map.ts'
import { answerFor } from '../runner-routes.ts'
import { type AcrossWorld, acrossWorld } from './across-world.ts'

/** Of each: name, country, person in charge and credit limit in the CRM, and the same in the ERP. */
const FIRMS: ReadonlyArray<[crm: Array<string | null>, erp: Array<string | null> | null]> = [
  [['Nordwerk GmbH', 'DE', 'Berg', '1000.00'], ['Nordwerk GmbH', 'DE', 'Berg', '1000']],
  [['Lind AG', 'FR', 'Lind', '9999'], ['Lind & Söhne AG', 'DE', 'Kern', '250.50']],
  [['Kern KG', 'PL', 'Kern', '77'], ['KERN K.G.', null, 'Kern', null]],
  [["O'Hara'; drop table sales.firms; --", 'IE', null, null], ["O'Hara Ltd", 'IE', 'Berg', '5']],
  [['Nobody else', 'AT', 'Berg', '4'], null],
]
const no = (n: number): string => `C-${String(n).padStart(4, '0')}`
const CREDIT = { type: 'string', format: 'decimal', currency: 'EUR', title: 'Credit limit', description: 'Made up.', agents_may: ['show', 'add_up'] }
const TEXT = (title: string) => ({ type: 'string', title, description: 'Made up.', agents_may: ['show', 'group', 'join'] })
const from = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const IN = { crm: { object: 'crm-firm', key: 'no', strip: 'C-', zeros: 'none' }, erp: { object: 'erp-firm', key: 'kunnr', zeros: 'none', fields: { name: 'name1' } } }
const MAP: Record<string, Record<string, unknown>> = {
  'object/crm-firm': { title: 'Firm of the CRM', table: 'sales.firms', key: ['no'], questions: from('crm'), fields: { no: TEXT('Number'), name: TEXT('Name'), country: TEXT('Country'), in_charge: TEXT('Person in charge'), credit: CREDIT } },
  'object/erp-firm': {
    title: 'Firm of the ERP', table: 'sales.debtors_of_firms', key: ['kunnr'], questions: from('erp'),
    fields: { kunnr: TEXT('Number'), name1: TEXT('Name'), country: TEXT('Country'), in_charge: TEXT('Person in charge'), credit: CREDIT },
  },
  'thing/firm': { title: 'Firm', in: IN, leading: 'crm', leads: { name: 'crm', country: 'erp', credit: 'erp' } },
}

let a: AcrossWorld
/** The one who answers for the thing. */
let decides = ''
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`create table sales.firms (no text primary key, name text, country text, in_charge text, credit numeric(20, 2)); grant select on sales.firms to ${crmShop.reader}`)
    await erpShop.admin.query(`create table sales.debtors_of_firms (kunnr text primary key, name1 text, country text, in_charge text, credit numeric(20, 2)); grant select on sales.debtors_of_firms to ${erpShop.reader}`)
    for (const [at, [crm, erp]] of FIRMS.entries()) {
      await crmShop.admin.query('insert into sales.firms values ($1, $2, $3, $4, $5)', [no(at + 1), ...crm])
      if (erp) await erpShop.admin.query('insert into sales.debtors_of_firms values ($1, $2, $3, $4, $5)', [String(at + 1).padStart(10, '0'), ...erp])
    }
  })
  const [owner] = await a.sql`select display_name as name from users where id = ${a.owner.userId}`
  decides = owner!.name
  for (const [key, content] of Object.entries(MAP)) { await a.write(key, key === 'thing/firm' ? { ...content, owner: `person:${a.owner.userId}` } : content); await a.approve(key) }
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

const about = (n: number, fields = 'name, country, in_charge') => `select ${fields} from firm where no = '${no(n)}'`
const open = () => `This answer has the one of CRM. Nobody has decided which of them counts. ${decides} can.`

describe('a question about one record', () => {
  test('has the value of the system that counts, names the other one, and says who can decide where nobody has', async () => {
    const { question, answer } = await a.ask(about(2))
    expect(question.message).toBe(null)
    expect(answer!.columns.map(({ title }) => title)).toEqual(['Name', 'Country', 'Person in charge'])
    expect(answer!.rows).toEqual([['Lind AG', 'DE', 'Lind']])
    expect(answer!.differs).toEqual([
      'Name: CRM says "Lind AG", and ERP says "Lind & Söhne AG". CRM counts.', 'Country of "Lind AG": ERP says "DE", and CRM says "FR". ERP counts.', `Person in charge of "Lind AG": CRM says "Lind", and ERP says "Kern". ${open()}`,
    ])
    // the sentence about these two values says it, so the general one is not there a second time
    expect(answer!.notes.join(' ')).not.toContain('nobody has decided')
    expect(answer!.plan.at(-1)).toBe('After that CRM and ERP are asked for the same record, to see whether they say the same.')
    // each other system once more, in the record of this question and of this person, without the key of the record
    const sent = (await a.sent(question.id)).toSorted((x, y) => (x.part < y.part ? -1 : 1))
    expect(sent.map(({ name, state, userId }) => [name, state, userId === a.editor.userId])).toEqual(question.parts.map(({ name }) => [name, 'ok', true]))
    expect(question.parts.map(({ id, name, title, state, keys }) => [id, name, title, state, keys])).toEqual([
      ['p0', 'CRM', 'Firm of the CRM', 'ok', null], ['p1', 'ERP', 'Firm of the ERP', 'ok', 1], ['p2', 'CRM', 'Firm of the CRM', 'ok', 1], ['p3', 'ERP', 'Firm of the ERP', 'ok', 1],
    ])
    expect(sent.slice(2).map(({ statement }) => statement).join(' ')).not.toMatch(/C-0002|0000000002|'2'/)
    expect(JSON.stringify(question)).not.toMatch(/Söhne|Lind|Kern/)
    // a chat reads it before everything else
    expect(answerFor({ question, answer }, { userId: a.editor.userId, manages: false }).rows!.notes.slice(0, 3)).toEqual(answer!.differs)
  })
  test('says nothing where both say the same, or only write it in another way', async () => {
    const said = async (n: number, fields?: string) => (await a.ask(about(n, fields))).answer!.differs
    expect([await said(1), await said(3, 'name, in_charge'), await said(5, 'name, in_charge')]).toEqual([[], [], []])
  })
  test('the system that counts has none: the answer has the other one, and says so', async () => {
    const { answer } = await a.ask(about(3, 'name, country'))
    expect([answer!.rows, answer!.differs]).toEqual([[['Kern KG', 'PL']], ['Country of "Kern KG": ERP, which counts, has none, so this is the one of CRM.']])
  })
  test('a value that looks like a command is a text and nothing else', async () => {
    const { answer } = await a.ask(about(4))
    expect(answer!.differs).toEqual([`Name: CRM says "O'Hara'; drop table sales.firms; --", and ERP says "O'Hara Ltd". CRM counts.`, `Person in charge of "O'Hara'; drop table sales.firms; --": CRM has none, so this is the one of ERP.`])
    expect((await a.crmShop.admin.query('select count(*)::int as n from sales.firms')).rows).toEqual([{ n: FIRMS.length }])
  })
  test('several records: each that differs, by its number', async () => {
    const { answer } = await a.ask('select no, name, credit from firm order by no')
    // the third one has no limit in the ERP, which counts: it has the one of the CRM, and it is said
    expect(answer!.rows.map((row) => Number(row[2]))).toEqual([1_000, 250.5, 77, 5, 4])
    expect(answer!.differs).toEqual([
      'Name of "C-0002": CRM says "Lind AG", and ERP says "Lind & Söhne AG". CRM counts.', 'Credit limit of "C-0002": ERP says "250.5 EUR", and CRM says "9999 EUR". ERP counts.',
      'Credit limit of "C-0003": ERP, which counts, has none, so this is the one of CRM.', `Name of "C-0004": CRM says "O'Hara'; drop table sales.firms; --", and ERP says "O'Hara Ltd". CRM counts.`,
      'Credit limit of "C-0005": ERP, which counts, has none, so this is the one of CRM.',
    ])
  })
  test('no sum has a value of two systems in it, also not beside the records', async () => {
    expect((await a.ask('select sum(credit) as total from firm')).answer!.rows).toEqual([['1255.5']])
    const { answer } = await a.ask('select no, name, sum(credit) as total from firm group by no, name order by no')
    expect(answer!.rows.map((row) => row[2])).toEqual(['1000', '250.5', '0', '5', '0'])
    expect(answer!.facts.join(' ')).toContain('1255.5')
    expect(answer!.differs).toHaveLength(2)
  })
})

test('the card of an answer on a page says it too, and a page that is kept does not keep it', async () => {
  const look = { question: 'What is the credit limit?', unit: null, period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'first' as const, checkColumn: null, checkedHow: null, because: 'There is one way.' }
  const answered = await askMapForAnswer(a.x.env, { orgId: a.x.A, userId: a.editor.userId, manages: false }, { title: 'Credit limit', query: about(2, 'credit'), checkQuery: null, look, noteIds: [], isAgain: false }, new AbortController().signal)
  const { card } = answered as { card: DataAnswerCard }
  expect([card.value, card.differs]).toEqual(['250.5', ['Credit limit: ERP says "250.5 EUR", and CRM says "9999 EUR". ERP counts.']])
  expect(DataAnswerCard.safeParse(card).error).toBeUndefined()
  expect(JSON.stringify(keptOf(card))).not.toContain('9999')
})

test('a card with a list of records: what each one is, its amount, and what the systems say differently', async () => {
  const look = { question: 'What are the credit limits?', unit: null, period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'all' as const, checkColumn: null, checkedHow: null, because: 'There is one way.' }
  const cardOf = async (query: string, more: object = {}) => {
    const answered = await askMapForAnswer(a.x.env, { orgId: a.x.A, userId: a.editor.userId, manages: false }, { title: 'Credit limits', query, checkQuery: null, look: { ...look, ...more }, noteIds: [], isAgain: false }, new AbortController().signal)
    return 'card' in answered ? answered.card : answered
  }
  const of = (two: string) => `select ${two} from firm where no in ('${no(1)}', '${no(2)}') order by no`
  const expected = { value: null, unit: 'EUR', points: { labels: ['Nordwerk GmbH', 'Lind AG'], series: [{ values: ['1000', '250.5'] }] } }
  expect(await cardOf(of('name, credit'))).toMatchObject({ ...expected, differs: [expect.stringContaining('CRM says "Lind AG"'), expect.stringContaining('ERP says "250.5 EUR"')] })
  // named, as a model may, and with the country as the colour
  expect(await cardOf(of('name, credit'), { valueColumn: 'credit_limit' })).toMatchObject(expected)
  expect(await cardOf(of('name, country, credit'))).toMatchObject({ points: { labels: ['Nordwerk GmbH', 'Lind AG'] } })
  // two amounts of which nobody reads whose they are are no answer, and one record is one
  expect(await cardOf(of('credit'))).toMatchObject({ no: { message: expect.stringContaining('what each of them is') }, isForModel: true })
  expect(await cardOf(about(2, 'credit'))).toMatchObject({ unit: 'EUR', differs: [expect.stringContaining('ERP says "250.5 EUR"')] })
  // nothing in it is a number
  expect(await cardOf(of('name, country'))).toEqual({ no: { why: 'other', message: 'No column of the question has numbers.' }, isForModel: true })
}, 60_000)

describe('who hears it', () => {
  test('whoever may not ask the other system hears whose value they have, and neither what the other one says nor that it says something', async () => {
    await a.set(a.erp, { audience: { of: 'people', people: [a.admin.userId] } })
    const { question, answer } = await a.ask(about(2, 'name, country'))
    expect([question.message, answer!.rows, answer!.differs]).toEqual([null, [['Lind AG', 'FR']], []])
    expect(answer!.notes).toEqual(['"Country" of Firm is the one of "crm" here.'])
    expect(JSON.stringify([answer, question])).not.toMatch(/ERP|erp|Söhne/)
    expect((await a.ask(about(2, 'name, country'), { who: a.admin })).answer!.rows).toEqual([['Lind AG', 'DE']])
  })
  test('whoever may not ask the system that leads hears whose firms are counted: two people get two numbers, and both are told why', async () => {
    await a.set(a.crm, { audience: { of: 'people', people: [a.admin.userId] } })
    const count = 'select count(*) as firms from firm'
    const { question, answer } = await a.ask(count)
    // the CRM has five, and one of them is not in the ERP
    expect([question.message, answer!.rows, answer!.notes]).toEqual([null, [['4']], ['Here "erp" says which ones of "Firm" there are. Whoever may ask more sources can get other ones.']])
    expect(JSON.stringify([answer, question])).not.toMatch(/CRM|crm/)
    const look = { question: 'How many firms do we have?', unit: null, period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'first' as const, checkColumn: null, checkedHow: null, because: 'There is one way.' }
    const onPage = await askMapForAnswer(a.x.env, { orgId: a.x.A, userId: a.editor.userId, manages: false }, { title: 'Firms', query: count, checkQuery: null, look, noteIds: [], isAgain: false }, new AbortController().signal)
    const { card } = onPage as { card: DataAnswerCard }
    expect([card.value, card.says]).toEqual(['4', answer!.notes])
    const { answer: whole } = await a.ask(count, { who: a.admin })
    expect([whole!.rows, whole!.notes]).toEqual([[['5']], []])
    // the other system is hidden, and the one that leads is there: these are all of them
    await a.reset()
    await a.set(a.erp, { audience: { of: 'people', people: [a.admin.userId] } })
    const { answer: led } = await a.ask(count)
    expect([led!.rows, led!.notes]).toEqual([[['5']], []])
  })
  test('whoever gets only some rows of the other system hears nothing of the one that is not theirs, also not that there is one', async () => {
    const table = { schema: 'sales', name: 'debtors_of_firms', sees: 'own' as const, column: 'country', is: 'field' as const, field: 'country' }
    await a.fields(a.editor, { country: ['IE'] })
    await a.fields(a.admin, { country: ['IE', 'DE'] })
    await a.set(a.erp, { rows: { by: 'column', tables: [table] } })
    try {
      // the one of Ireland is theirs, and the two systems disagree about it
      expect((await a.ask(about(4, 'name'))).answer!.differs).toEqual([expect.stringContaining("O'Hara Ltd")])
      // of a record that is hidden in the ERP, and of one that the ERP never had, every word is the same
      const words = async (n: number, name: string) => { const { answer } = await a.ask(about(n)); return [answer!.rows, [answer!.notes, answer!.differs, answer!.facts, answer!.plan].map((all) => JSON.stringify(all).replaceAll(name, 'x'))] as const }
      const [[hidden, ofHidden], [none, ofNone]] = [await words(2, 'Lind AG'), await words(5, 'Nobody else')]
      expect([hidden, none]).toEqual([[['Lind AG', 'FR', 'Lind']], [['Nobody else', 'AT', 'Berg']]])
      expect(ofHidden).toEqual(ofNone)
      expect(ofHidden.join(' ')).not.toMatch(/Söhne|Kern|DE"/)
      expect((await a.ask(about(2), { who: a.admin })).answer!.differs!.join(' ')).toContain('Söhne')
    } finally {
      await a.fields(a.editor, {})
      await a.fields(a.admin, {})
    }
  })
  test('a hidden column of the other system is not asked for', async () => {
    await a.set(a.erp, { hidden: [{ schema: null, table: 'debtors_of_firms', column: 'name1', shown: 'nothing' }] })
    const { question, answer } = await a.ask(about(2, 'name'))
    expect([answer?.rows, answer?.differs]).toEqual([[['Lind AG']], []])
    expect((await a.sent(question.id)).map(({ name }) => name)).toEqual(['CRM'])
  })
  test('nobody who lost the right to one of them while it ran gets an answer that it is in', async () => {
    const letGo = await a.hold(a.erpShop)
    await a.erpShop.admin.query(`alter table sales.debtors_of_firms enable row level security; create policy waits on sales.debtors_of_firms for select to ${a.erpShop.reader} using (sales.waits())`)
    try {
      const id = Bun.randomUUIDv7()
      const asked = a.ask(about(2, 'name'), { id })
      await a.runsIn(id, 'ERP')
      await a.set(a.erp, { audience: { of: 'people', people: [a.admin.userId] } })
      await letGo()
      const { question, answer } = await asked
      expect([question.state, question.reason, answer]).toEqual(['stopped', 'rights', null])
    } finally {
      await letGo()
      await a.erpShop.admin.query('alter table sales.debtors_of_firms disable row level security; drop policy waits on sales.debtors_of_firms')
    }
  }, 30_000)
})

describe('the other system gives no answer', () => {
  test('the first answer stands, and says which one was not heard', async () => {
    await a.erpShop.admin.query(`revoke select on sales.debtors_of_firms from ${a.erpShop.reader}`)
    try {
      const { question, answer } = await a.ask(about(2, 'name'))
      expect([question.state, answer?.rows, answer?.differs]).toEqual(['ok', [['Lind AG']], ['ERP could not be asked whether it says the same.']])
      expect(question.parts.map(({ name, state }) => [name, state])).toEqual([['CRM', 'ok'], ['ERP', 'failed']])
    } finally { await a.erpShop.admin.query(`grant select on sales.debtors_of_firms to ${a.erpShop.reader}`) }
  })
  test('whoever stops the question gets none', async () => {
    const letGo = await a.hold(a.erpShop)
    await a.erpShop.admin.query(`alter table sales.debtors_of_firms enable row level security; create policy waits on sales.debtors_of_firms for select to ${a.erpShop.reader} using (sales.waits())`)
    try {
      const [id, stop] = [Bun.randomUUIDv7(), new AbortController()]
      const asked = a.ask(about(2, 'name'), { id, signal: stop.signal })
      await a.runsIn(id, 'ERP')
      stop.abort()
      const { question, answer } = await asked
      expect([question.state, question.reason, answer]).toEqual(['stopped', 'stopped', null])
    } finally {
      await letGo()
      await a.erpShop.admin.query('alter table sales.debtors_of_firms disable row level security; drop policy waits on sales.debtors_of_firms')
    }
  }, 30_000)
})
