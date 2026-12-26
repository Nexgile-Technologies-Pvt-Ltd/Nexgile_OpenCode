import { describe, expect, test } from 'bun:test'
import { processorTime } from '../../__tests__/processor-time.ts'
import type { FoundRule } from '../answer.ts'
import { readDocument } from '../document.ts'
import { AskedOnce, completed, gapsOf, gapsOfCases, type AboutDocument } from '../gaps.ts'
import { QuoteBook } from '../quotes.ts'
import { ruleForm, type Case, type Condition, type Known, type Reading, type Statement } from '../reading.ts'

const amount: Known = { name: 'amount', title: 'Amount', kind: 'amount', unit: 'EUR' }
const country: Known = { name: 'country', title: 'Country', kind: 'choice', unit: null }
const by: Known = { name: 'by', title: 'Who approves', kind: 'role', unit: null }
const allowed: Known = { name: 'allowed', title: 'Allowed', kind: 'yes_no', unit: null }
const when = (ask: string, is: Condition['is'], ...values: (string | boolean)[]): Condition => ({ ask, is, values })
const one = (gives: string | boolean, ...conditions: Condition[]): Case => ({ when: conditions, gives, says: 0 })
const reading = (asks: Known[], gives: Known, cases: Case[], otherwise: Reading['otherwise'] = null): Reading => ({ asks, gives, cases, otherwise })
const gaps = (reads: Reading) => gapsOfCases(reads, ruleForm(reads, [])!).map(({ code, risk, text }) => [code, risk, text])

describe('the cases of a rule are tried out', () => {
  test('two cases that fit at the limit', () => {
    expect(gaps(reading([amount], by, [one('clerk', when('amount', 'at_most', '100')), one('team lead', when('amount', 'at_least', '100'))]))).toEqual([['at_the_limit', 'high', 'What holds at exactly 100 for “Amount”? Two cases fit: “clerk” and “team lead”.']])
  })
  test('no case that fits at the limit', () => {
    expect(gaps(reading([amount], by, [one('clerk', when('amount', 'less', '100')), one('team lead', when('amount', 'more', '100'))]))).toEqual([['at_the_limit', 'high', 'What holds at exactly 100 for “Amount”? The text says what holds below it and above it, and not at the limit itself.']])
  })
  test('a hole between two limits is not covered', () => {
    expect(gaps(reading([amount], by, [one('clerk', when('amount', 'at_most', '100')), one('team lead', when('amount', 'more', '500'))]))).toEqual([['not_covered', 'middle', 'What holds when “Amount” is 100.01 EUR? The text does not say it, and a run stops there.']])
  })
  test('two cases that overlap', () => {
    const [found, ...more] = gaps(reading([amount], by, [one('clerk', when('amount', 'at_most', '500')), one('team lead', when('amount', 'more', '100'))]))
    expect(more).toEqual([])
    expect(found!.slice(0, 2)).toEqual(['several_fit', 'high'])
    expect(found![2]).toMatch(/^Two cases fit when “Amount” is (?:100\.01|499\.99|500\.00) EUR: “clerk” and “team lead”\. Do both hold/)
  })
  test('two cases that fit and decide the same are no question', () => {
    expect(gaps(reading([amount], by, [one('clerk', when('amount', 'at_most', '500')), one('clerk', when('amount', 'more', '100'))]))).toEqual([])
  })
  test('limits that follow each other leave nothing open', () => {
    expect(gaps(reading([amount], by, [one('clerk', when('amount', 'at_most', '100')), one('team lead', when('amount', 'more', '100'), when('amount', 'at_most', '5000')), one('board', when('amount', 'more', '5000'))]))).toEqual([])
  })
  test('a country that the table does not have is asked for, and "otherwise" answers it', () => {
    const cases = [one('Anna', when('country', 'is', 'Germany')), one('Bert', when('country', 'is', 'Austria', 'France'))]
    expect(gaps(reading([country], by, cases))).toEqual([['not_covered', 'middle', 'What holds when “Country” is something else? The text does not say it, and a run stops there.']])
    expect(gaps(reading([country], by, cases, 'Carla'))).toEqual([])
  })
  test('whole numbers have whole neighbours, days the day before and after', () => {
    const days: Known = { name: 'days', title: 'Days', kind: 'number', unit: 'days' }
    expect(gaps(reading([days], by, [one('a', when('days', 'at_most', '30')), one('b', when('days', 'at_least', '31'))]))).toEqual([])
    const parts = { ...days, parts: true as const }
    expect(gaps(reading([parts], by, [one('a', when('days', 'at_most', '30')), one('b', when('days', 'at_least', '31'))]))[0]!.slice(0, 1)).toEqual(['not_covered'])
    const day: Known = { name: 'day', title: 'Day', kind: 'date', unit: null }
    expect(gaps(reading([day], by, [one('old', when('day', 'less', '2026-03-01')), one('new', when('day', 'more', '2026-03-01'))]))[0]![2]).toContain('What holds at exactly 2026-03-01 for “Day”?')
    expect(gaps(reading([day], by, [one('old', when('day', 'less', '2026-03-01')), one('new', when('day', 'at_least', '2026-03-01'))]))).toEqual([])
  })
  test('one case alone asks nothing, because the text says nothing about the others', () => {
    expect(gaps(reading([amount], by, [one('team lead', when('amount', 'more', '100'))]))).toEqual([])
  })
  test('many inputs with many values end', () => {
    const asks = Array.from({ length: 12 }, (_, index): Known => ({ name: `value_${index}`, title: `Value ${index}`, kind: 'number', unit: null }))
    const cases = asks.map((known, index) => one(index % 2 === 0 ? 'a' : 'b', when(known.name, 'more', String(index)), when(known.name, 'less', String(index + 50))))
    const before = processorTime()
    expect(gaps(reading(asks, by, cases)).length).toBeGreaterThan(0)
    expect(processorTime() - before).toBeLessThan(5_000)
  })
})

describe('what everybody means and nobody says', () => {
  test('who has to do it stays in the title of what is computed', () => {
    const [reads, title] = [reading([amount], allowed, [one(true, when('amount', 'at_most', '50'))]), (role: string | null, read: Reading) => completed(read, role).reading.gives.title]
    expect(title('complaint desk', reads)).toBe('complaint desk: Allowed')
    expect(title(null, reads)).toBe('Allowed')
    expect(title('complaint desk', { ...reads, gives: { ...allowed, title: 'The Complaint desk may offer it' } })).toBe('The Complaint desk may offer it')
    expect(title('complaint desk', { ...reads, otherwise: false })).toBe('complaint desk: Allowed')
    expect(title('x'.repeat(119), reads)).toHaveLength(120)
    expect(title('clerk', reading([amount], by, [one('team lead', when('amount', 'more', '500')), one('clerk', when('amount', 'at_most', '500'))]))).toBe('Who approves')
    expect(reads.gives.title).toBe('Allowed')
  })
  test('one case with a role says when that role is needed', () => {
    expect(completed(reading([amount], by, [one('team lead', when('amount', 'more', '500'))]), null)).toEqual({ reading: reading([amount], { name: 'needed', title: 'team lead: Who approves', kind: 'yes_no', unit: null }, [one(true, when('amount', 'more', '500'))], false), points: [] })
  })
  test('yes without a no takes the opposite, and says that it is a guess', () => {
    const { reading: full, points } = completed(reading([amount], allowed, [one(false, when('amount', 'more', '500'))]), null)
    expect(full.otherwise).toBe(true)
    expect(points).toMatchObject([{ kind: 'guess', code: 'otherwise', field: 'expressions', risk: 'low', value: true, text: 'The text says when “Allowed” is no. The draft takes yes for all other cases.' }])
  })
  test('yes and no in different cases, and an "otherwise" of the text, stay as they are', () => {
    for (const reads of [reading([amount], allowed, [one(false, when('amount', 'more', '500')), one(true, when('amount', 'at_most', '400'))]), reading([amount], allowed, [one(false, when('amount', 'more', '500'))], true), reading([amount], by, [one('a', when('amount', 'more', '500')), one('b', when('amount', 'at_most', '500'))])]) expect(completed(reads, null)).toEqual({ reading: reads, points: [] })
  })
})

describe('the questions of the fixed list', () => {
  const about = (text: string, more: Partial<AboutDocument> = {}): AboutDocument => ({ document: readDocument({ name: 'orders.md', text }), roles: [], dates: [], ...more })
  const statement = ({ document }: AboutDocument, quote: string): Statement => { const found = new QuoteBook(document).find(quote); if (typeof found === 'string') throw new Error(found); return { document, found } }
  const rule = (of: AboutDocument, quote: string, more: Partial<FoundRule> = {}): FoundRule => ({ title: 'Orders', statements: [statement(of, quote)], reading: null, misread: null, unclear: null, role: null, from: null, until: null, orders: false, points: [], model: 'm', ...more })
  const TEXT = 'Orders of more than 500 are approved by the team lead. If the team lead is away, the head of sales approves them.'
  const reads = (unit: string | null = null) => reading([{ ...amount, unit }], by, [one('team lead', when('amount', 'more', '500'))])

  test('each is asked once in a document', () => {
    const of = about(TEXT)
    const asked = new AskedOnce()
    const codes = () => { const own = reads(); return gapsOf(rule(of, 'Orders of more than 500', { reading: own }), of, own, asked).map(({ code }) => code) }
    expect(codes()).toEqual(['currency', 'who_instead', 'from_when', 'missing_data'])
    expect(codes()).toEqual(['currency'])
  })
  test('a person who stands in, a day of the document and a day of the rule answer them', () => {
    const plain = about(TEXT)
    const standIn = { title: 'team lead', statement: statement(plain, 'If the team lead is away'), standIn: 'head of sales' }
    const dated = { statement: statement(plain, 'If the team lead is away'), from: '2026-01-01', until: null }
    const codes = (of: AboutDocument, more: Partial<FoundRule> = {}) => gapsOf(rule(of, 'Orders of more than 500', { reading: reads('EUR'), ...more }), of, null, new AskedOnce()).map(({ code }) => code)
    expect(codes(plain)).toEqual(['who_instead', 'from_when'])
    expect(codes({ ...plain, roles: [standIn] })).toEqual(['from_when'])
    expect(codes({ ...plain, dates: [dated] })).toEqual(['who_instead'])
    expect(codes(plain, { from: '2026-02-01' })).toEqual(['who_instead'])
    // A day on which something ends does not say when it began
    expect(codes({ ...plain, dates: [{ ...dated, from: null, until: '2026-12-31' }] })).toEqual(['who_instead', 'from_when'])
  })
  test('the only currency of a document is a guess, two of them are a question', () => {
    const currency = (text: string) => { const own = reads(); const of = about(text); const [point] = gapsOf(rule(of, 'Orders of more than 500'), of, own, new AskedOnce()); return { point, unit: own.asks[0]!.unit } }
    expect(currency(`${TEXT} A tip is at most 5 euros.`)).toMatchObject({ unit: 'EUR', point: { kind: 'guess', code: 'currency', risk: 'middle', value: 'EUR' } })
    expect(currency(`${TEXT} A tip is at most 5 euros or 5 pounds.`)).toMatchObject({ unit: null, point: { kind: 'question', code: 'currency', risk: 'high' } })
    expect(currency(TEXT)).toMatchObject({ unit: null, point: { kind: 'question', text: 'In which currency is “Amount”? The sentence does not say it.' } })
  })
  test('nobody asks who stands in for a whole team', () => {
    const of = about('Orders are decided by the clerks, the fraud desk, the works council committee, the boss, the head of sales or the Buchhaltung.')
    const asks = (role: string) => gapsOf(rule(of, 'Orders are decided by the clerks', { role }), of, null, new AskedOnce()).some(({ code }) => code === 'who_instead')
    expect(['clerks', 'fraud desk', 'works council committee', 'Buchhaltung'].map(asks)).toEqual([false, false, false, false])
    expect(['boss', 'head of sales', 'clerk', 'Abteilungsleiter', 'Leiter der Buchhaltung'].map(asks)).toEqual([true, true, true, true, true])
    expect(['members of the board', 'team in Berlin'].map(asks)).toEqual([false, false])
  })
})
