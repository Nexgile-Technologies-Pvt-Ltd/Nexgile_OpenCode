/** Which value of one kind of column another kind can hold in Notion, and which it cannot (ACT-11, #2145). */
import { describe, expect, test } from 'bun:test'
import { isHeldAsNumber } from '../fields.ts'
import { checkColumn, choicesIn, heldBy, type Move } from '../notion/columns.ts'
import { BadInput } from '../../calls/fill.ts'
import type { Json } from '../../json.ts'

const everybody = { number: async (one: string) => { if (one !== 'mia@acme.test' && one !== 'Mia Member') throw new BadInput('Nobody.'); return 'u-1' } } as unknown as Move['everybody']
const held = (from: string, to: string, value: Json, raw: Json = value, choices: readonly string[] | null = null): Promise<Json> => heldBy({ from, to, everybody, people: new Map(), choices }, raw, value)

test('a number is held when no digit of it is lost', () => {
  for (const text of ['0', '-3', '12.5', '1250.50', '0.1', '9007199254740991', '123456789012345']) expect([text, isHeldAsNumber(text)]).toEqual([text, true])
  for (const text of ['', ' ', '1,5', '1.250,50', '0x10', '1e400', 'about ten', '12 pieces', '9007199254740993', '0.12345678901234567890', 'NaN', 'Infinity', '--1']) expect([text, isHeldAsNumber(text)]).toEqual([text, false])
})

describe('a value in another kind of column', () => {
  test.each<[from: string, value: Json, to: string, after: Json]>([
    ['rich_text', '12.5', 'number', '12.5'], ['rich_text', '1,5', 'number', null], ['checkbox', true, 'number', null],
    ['rich_text', 'Yes', 'checkbox', true], ['rich_text', 'nein', 'checkbox', false], ['rich_text', 'perhaps', 'checkbox', null], ['number', 1, 'checkbox', true],
    ['rich_text', 'Germany', 'select', { name: 'Germany' }], ['rich_text', 'Germany, France', 'select', null], ['rich_text', 'two\nlines', 'select', null], ['rich_text', 'x'.repeat(101), 'select', null],
    ['rich_text', 'Germany, France, Germany', 'multi_select', [{ name: 'Germany' }, { name: 'France' }]], ['select', 'Germany', 'multi_select', [{ name: 'Germany' }]], ['rich_text', ' , ', 'multi_select', null],
    ['rich_text', '2027-03-30', 'date', { start: '2027-03-30' }], ['rich_text', '30.03.2027', 'date', null], ['rich_text', '2027-02-30', 'date', null],
    ['rich_text', 'https://acme.test/a', 'url', 'https://acme.test/a'], ['rich_text', 'javascript:alert(1)', 'url', null], ['rich_text', 'acme.test', 'url', null],
    ['rich_text', 'mia@acme.test', 'email', 'mia@acme.test'], ['rich_text', 'mia@acme.test, eve@evil.test', 'email', null], ['rich_text', 'Mia', 'email', null],
    ['rich_text', '+49 (30) 12-34', 'phone_number', '+49 (30) 12-34'], ['rich_text', 'call me', 'phone_number', null], ['rich_text', '--', 'phone_number', null],
    ['rich_text', 'mia@acme.test', 'people', [{ object: 'user', id: 'u-1' }]], ['rich_text', 'zoe@acme.test', 'people', null],
    ['rich_text', 'https://acme.test/a.pdf', 'files', [{ name: 'https://acme.test/a.pdf', type: 'external', external: { url: 'https://acme.test/a.pdf' } }]], ['rich_text', 'a.pdf', 'files', null],
    ['rich_text', '11111111-2222-4333-8444-555555555555', 'relation', [{ id: '11111111-2222-4333-8444-555555555555' }]], ['rich_text', 'the other row', 'relation', null],
    // only Notion fills these
    ['rich_text', 'x', 'formula', null], ['rich_text', 'x', 'created_time', null], ['rich_text', 'x', 'place', null],
  ])('%s %j as %s', async (from, value, to, after) => {
    const now = await held(from, to, value)
    if (after !== null && to === 'date') expect(now).toMatchObject(after as object)
    else expect(now).toEqual(after)
  })
  test('is written as people would write it', async () => {
    const text = async (from: string, value: Json) => ((await held(from, 'rich_text', value)) as Array<{ text: { content: string } }>).map((one) => one.text.content).join('')
    expect(await Promise.all([text('checkbox', false), text('multi_select', ['Paper', 'Ink']), text('number', 12.5), text('select', '**A** <b>')])).toEqual(['No', 'Paper, Ink', '12.5', '**A** <b>'])
    // no piece is longer than Notion takes, and no sign is torn
    const long = `${'x'.repeat(1_999)}🚚${'y'.repeat(3_000)}`
    const pieces = ((await held('multi_select', 'rich_text', long)) as Array<{ text: { content: string } }>).map((one) => one.text.content)
    expect([pieces.join(''), pieces.map(({ length }) => length)]).toEqual([long, [1_999, 2_000, 1_002]])
  })
  test('becomes one of the choices that somebody has named, and no other one', async () => {
    expect(await held('rich_text', 'select', 'germany', 'germany', ['Germany', 'France'])).toEqual({ name: 'Germany' })
    expect(await held('rich_text', 'select', 'Spain', 'Spain', ['Germany', 'France'])).toBeNull()
    expect(await held('rich_text', 'multi_select', 'Germany, Spain', 'Germany, Spain', ['Germany', 'France'])).toBeNull()
  })
  test('people stay the same people, whatever their names are', async () => {
    expect(await held('created_by', 'people', 'Somebody', { object: 'user', id: 'u-9' })).toEqual([{ object: 'user', id: 'u-9' }])
  })
})

test('a column that Notion would make in another way is refused, with the reason', () => {
  const wrong = (column: Record<string, Json>) => { try { checkColumn(column); return null } catch (error) { return (error as Error).message } }
  expect(wrong({ name: 'Budget', kind: 'number', format: 'euro' })).toBeNull()
  expect(wrong({ name: ' ', kind: 'number' })).toContain('needs a name')
  expect(wrong({ name: 'Budget', kind: 'money' })).toContain('one of these kinds')
  expect(wrong({ name: 'Budget', kind: 'text', format: 'euro' })).toContain('"format" says nothing')
  expect(wrong({ name: 'Seats', kind: 'sum', through: 'Rooms', field: 'Seats' })).toContain('needs "how"')
  expect(wrong({ name: 'Seats', kind: 'sum', through: 'Rooms', field: 'Seats', how: 'guess' })).toContain('cannot work out "guess"')
  expect(choicesIn(['Germany', ' germany ', 'France'], 'Country')).toEqual(['Germany', 'France'])
  expect(() => choicesIn(Array.from({ length: 1_001 }, (_, index) => `${index}`), 'Country')).toThrow('at most 1000 choices')
})
