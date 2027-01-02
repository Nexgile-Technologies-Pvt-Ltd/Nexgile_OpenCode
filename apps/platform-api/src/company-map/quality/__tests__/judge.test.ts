/** PRV-2 (#2477): what counts as right. Everything here is made up. */
import { describe, expect, test } from 'bun:test'
import { type DataAnswerCard, MapKnownAnswer } from '@nexgile/platform-client'
import { judge, type CameOut } from '../judge.ts'

const card = (over: Partial<DataAnswerCard>): CameOut => ({
  result: 'card',
  card: {
    version: 1, kind: 'number', question: 'How much?', connection: 'ERP', value: null, unit: null, period: null, dataUntil: null, askedAt: null, change: null, points: null, why: null, statement: 'select 1', tables: ['dbo.VBAK'],
    bytes: null, usd: null, check: { state: 'same', statement: null, value: null, how: null, because: null }, notes: [], asked: null, checked: null, look: null, ...over,
  },
})
const rows = (labels: string[], ...columns: Array<Array<string | null>>): CameOut =>
  card({ kind: 'rows', points: { labels, series: columns.map((values, at) => ({ name: `n${at}`, values })), isCut: false } })
const known = (answer: unknown) => MapKnownAnswer.parse(answer)
const number = (is: string, ...also: string[]) => known({ kind: 'number', is, also })
const none = known({ kind: 'none' })
const verdict = (came: CameOut, answer: MapKnownAnswer) => judge(came, answer).verdict

describe('a number', () => {
  test.each([
    ['42483535.19', '42483535.19'], ['42483535.1900000', '42483535.19'], ['42483535.194', '42483535.19'], ['4.24835351900e7', '42483535.19'], ['4.0973', '4.1'], ['87', '87'], ['87.0', '87'], ['-3.25', '-3.2'], ['-3.25', '-3.3'], ['0', '0'], ['-0.00', '0'], ['.5', '0.5'],
  ])('%s is %s, as far as somebody knows it', (value, is) => { expect(verdict(card({ value }), number(is))).toBe('right') })
  test.each([['42483535.20', '42483535.19'], ['4.16', '4.1'], ['88', '87'], ['87.6', '87'], ['-87', '87'], ['0', '87'], ['870', '87'], ['NaN', '87'], ['Infinity', '87'], ['', '0']])('%s is not %s', (value, is) => { expect(verdict(card({ value }), number(is))).toBe('wrong') })
  test('with 40 digits, none of them is lost', () => {
    const is = '1234567890123456789012345678901234567890'
    expect(verdict(card({ value: is }), number(is))).toBe('right')
    expect(verdict(card({ value: `${is.slice(0, -1)}1` }), number(is))).toBe('wrong')
  })
  test('in cents it is the same money, and a hundred times as much in euros is not', () => {
    expect(verdict(card({ value: '4248353519', unit: 'cents' }), number('42483535.19'))).toBe('right')
    expect(verdict(card({ value: '4248353519', unit: 'EUR' }), number('42483535.19'))).toBe('wrong')
  })
  test('of a question with two right answers, each is right, and nothing between them', () => {
    const two = number('1940', '1702')
    expect(['1940', '1702', '1800'].map((value) => verdict(card({ value }), two))).toEqual(['right', 'right', 'wrong'])
  })
  test('the last of several rows is right when it is the number that the card shows', () => {
    const both = card({ value: '87', points: { labels: ['November', 'December'], series: [{ name: 'n', values: ['90', '87'] }], isCut: false } })
    expect(verdict(both, number('87'))).toBe('right')
    expect(verdict(both, number('90'))).toBe('wrong')
  })
})

describe('rows', () => {
  const regions = known({ kind: 'rows', rows: [{ label: 'North', is: '10.5' }, { label: 'South', is: '7' }] })
  const best = known({ kind: 'rows', ranked: true, rows: [{ label: 'Lamp L-20', is: '30' }, { label: 'Lamp L-10', is: '20' }] })
  test('a day of the week is right by its number and by its name, in the language of whoever wrote it down', () => {
    const came = card({ kind: 'rows', points: { of: 'weekday', labels: ['1', '7'], series: [{ name: 'n', values: ['20', '3'] }], isCut: false } })
    const days = (monday: string, sunday: string) => known({ kind: 'rows', rows: [{ label: monday, is: '20' }, { label: sunday, is: '3' }] })
    expect([['1', '7'], ['Monday', 'sunday'], ['Montag', 'So'], ['Sunday', 'Monday'], ['2', '7']].map(([a, b]) => verdict(came, days(a!, b!)))).toEqual(['right', 'right', 'right', 'wrong', 'wrong'])
    expect(verdict(rows(['1', '7'], ['20', '3']), days('Monday', 'Sunday'))).toBe('wrong')
  })
  test('in another order, with other spaces, in capitals: the same', () => {
    expect(verdict(rows([' SOUTH ', 'north'], ['7.0', '10.50']), regions)).toBe('right')
  })
  test('where their order belongs to the answer, another one is wrong', () => {
    expect(verdict(rows(['Lamp L-20', 'Lamp  L-10'], ['30', '20']), best)).toBe('right')
    expect(verdict(rows(['Lamp L-10', 'Lamp L-20'], ['20', '30']), best)).toBe('wrong')
  })
  test('one too many, one too few, another name and another number are wrong', () => {
    for (const came of [rows(['North', 'South', 'West'], ['10.5', '7', '0']), rows(['North'], ['10.5']), rows(['North', 'East'], ['10.5', '7']), rows(['North', 'South'], ['10.5', '8']), rows(['North', 'North'], ['10.5', '10.5'])]) expect(verdict(came, regions)).toBe('wrong')
  })
  test('what was asked for beside the name takes nothing away from it, and is no other name', () => {
    expect(verdict(rows(['North · 3 people', 'South · 1 person'], ['10.5', '7']), regions)).toBe('right')
    expect(verdict(rows(['North-East · 3 people', 'South · 1 person'], ['10.5', '7']), regions)).toBe('wrong')
  })
  test('with two columns, one of them has to be the number', () => {
    expect(verdict(rows(['North', 'South'], ['3', '4'], ['10.5', '7']), regions)).toBe('right')
  })
  test('rows that were cut off are not right, because nobody has seen the rest', () => {
    const cut = rows(['North', 'South'], ['10.5', '7']) as Extract<CameOut, { card: unknown }>
    cut.card!.points!.isCut = true
    expect(verdict(cut, regions)).toBe('wrong')
  })
  test('a line without a name says nothing when it has no number, and with one it is another name', () => {
    const both = known({ kind: 'rows', rows: [{ label: 'North', is: '1' }, { label: 'South', is: '2' }] })
    expect(verdict(rows(['North', 'South', ''], ['1', '2', null]), both)).toBe('right')
    expect(verdict(rows(['North', 'South', ''], ['1', '2', '0']), both)).toBe('wrong')
    expect(verdict(rows(['North', 'South', 'West'], ['1', '2', null]), both)).toBe('wrong')
    expect(verdict(rows(['North', 'South', ''], ['1', '2', null], ['5', '6', '7']), both)).toBe('wrong')
  })

  test('a row without a name is the one that is called unknown', () => {
    expect(verdict(rows(['North', ''], ['1', '2']), known({ kind: 'rows', rows: [{ label: 'North', is: '1' }, { label: 'unknown', is: '2' }] }))).toBe('right')
  })
  test('two customers of one name keep both their numbers', () => {
    const twins = known({ kind: 'rows', rows: [{ label: 'Same', is: '1' }, { label: 'Same', is: '2' }] })
    expect(verdict(rows(['Same', 'Same'], ['2', '1']), twins)).toBe('right')
    expect(verdict(rows(['Same', 'Same'], ['2', '2']), twins)).toBe('wrong')
  })
})

describe('no number', () => {
  const said = (result: 'none' | 'which' | 'no'): CameOut => ({ result, card: null })
  test('is right where nobody can know it, and open where somebody does', () => {
    expect([verdict(said('none'), none), verdict(said('which'), none)]).toEqual(['right', 'right'])
    expect([verdict(said('none'), number('1')), verdict(said('which'), number('1'))]).toEqual(['open', 'open'])
  })
  test('any number is wrong where nobody can know it, also a zero', () => { for (const value of ['0', '4711']) expect(verdict(card({ value }), none)).toBe('wrong') })
  test('a source or a model that does not answer proves nothing', () => {
    for (const answer of [none, number('1')]) for (const came of [said('no'), { error: 'provider' }]) expect(verdict(came, answer)).toBe('failed')
    // a source that was asked and has nothing for it, or an entry that somebody stopped, is an answer: nobody can know it
    for (const why of ['no_rows', 'no_value', 'stopped'] as const) expect([none, number('1')].map((answer) => verdict({ ...said('no'), no: { why, message: '' } } as CameOut, answer))).toEqual(['right', 'open'])
    for (const why of ['away', 'closed', 'limit'] as const) expect([none, number('1')].map((answer) => verdict({ ...said('no'), no: { why, message: '' } } as CameOut, answer))).toEqual(['failed', 'failed'])
  })
  test('a wrong number that was counted in one way only says so itself', () => {
    const alone = card({ value: '2', check: { state: 'none', statement: null, value: null, how: null, because: 'there is one table' } })
    expect(judge(alone, number('1'))).toEqual({ verdict: 'wrong', isWarned: true })
    expect(judge(card({ value: '2' }), number('1'))).toEqual({ verdict: 'wrong', isWarned: false })
    // one out of the map says it right beside its number (ACR-6), and what stands below most answers is no warning
    const ofMap = (more: Record<string, unknown>) => judge(card({ value: '2', across: { id: 'q' }, check: { state: 'none', statement: null, value: null, how: null, because: null }, ...more }), number('1')).isWarned
    const missing = { kind: 'lost', of: 'Complaint', in: 'Support', partner: 'Customer', partnerIn: 'ERP', rows: 100, without: 5, keys: 5 }
    const apart = '"Shipping costs" counts all rows, and "Turnover" only those that the person who asks may see. So they are not about the same, and what is worked out of both can be wrong.'
    expect([{}, { missing: [{ ...missing, level: 'beside' }] }, { missing: [{ ...missing, without: 1, level: 'below' }] }, { says: [apart] }, { says: ['Two amounts were changed into EUR.'] }, { notCounted: [{ ...missing, why: 'rights' }] }].map(ofMap)).toEqual([false, true, false, true, false, false])
  })
})

test('a known number is written as a database writes it', () => {
  for (const text of ['1,234', '1.234,5', '1e5', '01', '.5', '5.', ' 5', '5 %', '-', '', 'NaN', '1'.repeat(41)]) expect(MapKnownAnswer.safeParse({ kind: 'number', is: text }).success).toBe(false)
  for (const text of ['0', '-0.5', '1234.50', '1'.repeat(40)]) expect(MapKnownAnswer.safeParse({ kind: 'number', is: text }).success).toBe(true)
})
