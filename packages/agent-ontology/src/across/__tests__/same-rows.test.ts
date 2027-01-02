import { describe, expect, test } from 'bun:test'
import { isSame, markOf } from '../marks.ts'
import { compareRows } from '../same-rows.ts'
import { sayField } from '../say-proposal.ts'
import { chance } from '../shape.ts'

const same = (left: string, right: string) => isSame(markOf(left)!, markOf(right)!)

describe('two values', () => {
  test.each([
    ['Nordlicht GmbH', 'NORDLICHT'], ['Nordlicht GmbH & Co. KG', 'Nordlicht'], ['Café Müller', 'Café  Müller'], ['+49 30 1234567', '030/1234567'], ['100', '100.00'], ['Lampen Berger Hamburg', 'Berger Lampen Hamburg'], ['20260331', '20260331'], ['O\'Brien Lights', 'O Brien Lights'], ['株式会社 ﾊﾞｽ', '株式会社 バス'], ['한빛 조명', '한빛 조명'],
  ])('%s is %s', (left, right) => expect(same(left, right)).toBe(true))
  test.each([['Nordlicht GmbH', 'Südlicht GmbH'], ['+49 30 1234567', '+49 30 1234568'], ['100', '1000'], ['Lampen Berger', 'Lampen Kranz'], ['0', '00000001'], ['-5', '5'], ['バス', 'パス'], ['दिन', 'दान']])('%s is not %s', (left, right) => expect(same(left, right)).toBe(false))
  test('nothing is no value', () => { for (const text of [null, '', '  ']) expect(markOf(text)).toBeNull() })
  test('a mark holds nothing of the value', () => {
    const mark = JSON.stringify(markOf('Nordlicht GmbH, +49 30 1234567'))
    for (const part of ['Nord', 'nord', '1234567', '4930', 'GmbH']) expect(mark).not.toContain(part)
  })
})

describe('rows with the same key', () => {
  const next = chance(5)
  const CITIES = ['Berlin', 'Hamburg', 'Kiel', 'Bonn', 'Essen', 'Graz', 'Wien']
  const things = Array.from({ length: 120 }, (_, at) => ({ key: [String(1_000 + at)], name: `Company ${at * 7 + 3}`, city: CITIES[next(7)]!, state: ['open', 'done', 'late'][next(3)]!, price: String(10 + next(900)) }))
  type Thing = (typeof things)[number]
  const side = (columns: string[], values: (thing: Thing, at: number) => (string | null)[], of: readonly Thing[] = things) => ({ columns, rule: {}, rows: of.map((thing, at) => ({ key: thing.key, values: values(thing, at).map(markOf) })) })
  const summary = ({ fields, differ, compared }: ReturnType<typeof compareRows>) => ({ fields: fields.map(({ lead, other, how }) => `${lead}=${other}${how === 'words' ? ' (words)' : ''}`).sort(), differ: differ.map(({ lead, other }) => `${lead}=${other}`), compared })
  const other = side(['NAME1', 'ORT01', 'GBSTK', 'NETPR'], ({ name, city, state, price }) => [name.toUpperCase(), city, { open: 'A', done: 'C', late: 'B' }[state]!, `${price}.00`])

  test('each column finds the one that says the same, and words of a list find each other', () => {
    expect(summary(compareRows(side(['name', 'town', 'status', 'price'], ({ name, city, state, price }) => [name, city, state, price]), other))).toEqual({ fields: ['name=NAME1', 'price=NETPR', 'status=GBSTK (words)', 'town=ORT01'], differ: [], compared: 'same_names' })
  })
  test('some mistakes and empty values change nothing', () => {
    const { fields } = compareRows(side(['name', 'town'], ({ name, city }, at) => [at % 6 === 0 ? 'somebody else' : name, at % 4 === 0 ? null : city]), other)
    expect(fields.map(({ lead, rows, same: alike }) => [lead, rows, alike]).sort()).toEqual([['name', 120, 100], ['town', 90, 90]])
  })
  test('values that have only most of their words in common are counted apart, and said like that (#2427)', () => {
    const mails = (person: (at: number) => string) => side(['email'], (_, at) => [`${person(at)}@lamp${at}-berger${at * 3}.test`])
    const between = (left: (at: number) => string, right: (at: number) => string) => compareRows(mails(left), mails(right)).fields.map(({ rows, same: alike, nearly }) => [rows, alike, nearly])
    expect(between(() => 'info', () => 'office')).toEqual([[120, 120, 120]])
    expect(between(() => 'info', (at) => (at % 4 === 0 ? 'office' : 'info'))).toEqual([[120, 120, 30]])
    expect(between(() => 'info', () => 'info')).toEqual([[120, 120, 0]])
    const say = (nearly: number, how: 'same' | 'words' = 'same') => sayField({ name: 'email', columns: [{ source: 'CRM', column: 'email' }, { source: 'Support', column: 'mail', rows: 120, same: 110, nearly, how }] })
    expect([say(110), say(30), say(0), say(0, 'words')]).toEqual(['say nearly the same', 'say the same or nearly the same', 'say the same', 'have the word that stands for it'].map((words) => `email: email in CRM, mail in Support (110 of 120 rows ${words})`))
  })
  test('the same numbers and other things: nothing says the same, and the columns with one meaning are named', () => {
    const turned = things.toReversed().map((thing, at) => ({ ...thing, key: things[at]!.key }))
    const met = compareRows(side(['name', 'town'], ({ name, city }) => [name, city], turned), other)
    expect(summary(met)).toEqual({ fields: [], differ: ['name=NAME1', 'town=ORT01'], compared: 'same_names' })
  })
  test('a column that says the same in every row is no sign, and a second column with the number is none', () => {
    const one = side(['country', 'number'], ({ key }) => ['DE', `X-${key[0]}`])
    const two = side(['LAND1', 'KUNNR2'], ({ key }) => ['DE', key[0]!.padStart(10, '0')])
    expect(summary(compareRows(one, two))).toEqual({ fields: [], differ: [], compared: null })
  })
  test('few rows say nothing', () => { expect(summary(compareRows(side(['name'], ({ name }) => [name], things.slice(0, 9)), other))).toEqual({ fields: [], differ: [], compared: null }) })
  test('only columns that have nothing to do with each other', () => {
    const marks = side(['remark'], (_, at) => [`remark ${at * 31}`])
    expect(summary(compareRows(marks, side(['BSTNK'], (_, at) => [`${at * 17}-B`])))).toEqual({ fields: [], differ: [], compared: 'others' })
  })
})
