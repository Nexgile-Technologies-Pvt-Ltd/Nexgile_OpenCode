import { describe, expect, test } from 'bun:test'
import { checkExpression, typeOfData } from '@nexgile/agent-spec/expr'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { keptThere, keptWords, noteOfKept, tellOfCut, wouldMeet } from '../kept-otherwise.ts'
import { endOf } from '../text-end.ts'

const INPUT = {
  type: 'object',
  properties: {
    id: { type: 'string' }, subject: { type: 'string' }, name: { type: 'string' }, amount: { type: 'string', format: 'decimal', currency: 'EUR' }, yen: { type: 'string', format: 'decimal', currency: 'JPY' },
    hours: { type: 'string', format: 'decimal' }, count: { type: 'integer' }, due: { type: 'string', format: 'date' }, at: { type: 'string', format: 'date-time' }, from: { type: 'string', format: 'time' },
    account: { type: 'string' }, iban: { type: 'string', format: 'iban' }, mail: { type: 'string', format: 'email' }, done: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string' } },
    to: { type: 'object', properties: { city: { type: 'string' }, zip: { type: 'string' } } },
  },
} as unknown as ObjectData

const expression = (text: string) => {
  const made = checkExpression(text, { input: typeOfData(INPUT), output: typeOfData({ type: 'object', properties: { ...INPUT.properties, status: { type: 'string' }, total: { type: 'string', format: 'decimal' } } } as unknown as ObjectData) })
  if (made.expression === null) throw new Error(made.errors.map(({ message }) => message).join(' '))
  return made.expression
}

interface More {
  expect?: string
  same?: Record<string, string>
  mayDiffer?: string[]
  isDone?: boolean
  signed?: Json
  timeZone?: string
}
function kept(input: JsonObject, output: Json, { expect: text = "${output.status} == 'booked'", same = {}, mayDiffer = [], isDone = true, signed = output, timeZone = 'Europe/Berlin' }: More = {}) {
  const run = { id: 'r', caseId: 'c', startedAt: '2027-01-02T10:00:00Z', timeZone }
  return keptThere({ input: INPUT, expect: expression(text).expr, same: new Map(Object.entries(same).map(([name, one]) => [name, expression(one)])), mayDiffer: new Set(mayDiffer) }, { input, output, run }, signed, { timeZone, isDone })
}
/** Of one field: how, by how much, and whether a person is asked. */
const how = (field: string, sent: Json, seen: Json, more: More = {}): string | null => {
  const { fields } = kept({ [field]: sent }, { [field]: seen }, more)
  return fields.length === 0 ? null : fields.map((one) => `${one.how}${one.by === null ? '' : ` ${one.by}`}${one.isForPerson ? ' person' : ''}`).join(', ')
}
const named = (field: string): More => ({ same: { [field]: `\${output.${field}}` } })

describe('texts', () => {
  const long = 'The pump of hall 2 leaks since Monday, please send somebody'
  test('one that the system has cut, and after how many letters', () => {
    expect(how('subject', long, long.slice(0, 40))).toBe('cut 40')
    expect(how('subject', long, `${long.slice(0, 37)}...`)).toBe('cut 37')
    expect(how('subject', long, `${long.slice(0, 37)}…`)).toBe('cut 37')
    expect(how('subject', 'Überweisung für Müller & Söhne', '?berweisung f?r')).toBe('cut 15')
  })
  test('what is no mistake: other spaces, other lines, other capital letters, a page of it, and "ae" for "ä"', () => {
    for (const [sent, seen] of [[long, `  ${long}\n`], ['a line\r\nand one', 'a line\nand one'], ['Main Street 5', 'MAIN STREET 5'], ['Müller & Sohn', 'Müller &amp; Sohn'], ['Two lines\nof it', '<p>Two lines<br>of it</p>'], ['Jürgen Groß', 'Juergen Gross'], ['Jürgen', 'Jürgen']] as const) expect([seen, how('name', sent, seen)]).toEqual([seen, null])
  })
  test('another text of the same name says nothing, as long as the package does not say that they are the same', () => {
    expect(how('name', 'Example Ltd', 'Somebody else')).toBeNull()
    expect(how('name', 'Example Ltd', 'Somebody else', named('name'))).toBe('other')
    expect(how('name', 'send', 'sent')).toBeNull()
    expect(how('name', 'Yes, please', 'Yes')).toBeNull()
  })
  test('letters that were lost, or became others', () => {
    for (const seen of ['J?rgen Gro?', 'JÃ¼rgen GroÃŸ', 'Jrgen Gro', 'J\uFFFDrgen Gro\uFFFD']) expect([seen, how('name', 'Jürgen Groß', seen)]).toEqual([seen, 'letters'])
    expect(how('name', 'René Éxample', 'Rene Example')).toBe('letters')
    expect(how('name', 'Done ✅', 'Done')).toBe('letters')
    expect(how('name', 'Jurgen', 'J?rgen')).toBeNull()
  })
  test('a field that stayed empty', () => {
    expect(how('subject', long, '')).toBe('empty')
    expect(how('subject', long, null)).toBe('empty')
    expect(how('amount', '5.00', null)).toBe('empty')
    expect(how('amount', '5.00', null, named('amount'))).toBe('empty person')
    expect(kept({ subject: long }, { status: 'booked' }).fields).toEqual([])
    expect(how('subject', '', 'Something')).toBeNull()
  })
})

describe('numbers', () => {
  test('an amount is a hundred or a thousand times as large or as small', () => {
    expect(how('amount', '49.99', '4999')).toBe('larger 100 person')
    expect(how('amount', '50.00', '5000.00')).toBe('larger 100 person')
    expect(how('amount', '1.250', '1250.00')).toBe('larger 1000 person')
    expect(how('amount', '1250.00', '1.25')).toBe('smaller 1000 person')
    expect(how('amount', '0.50', '0.005')).toBe('smaller 100 person')
    expect(how('count', 12, '1200')).toBe('larger 100 person')
  })
  test('of a small whole number by its name alone, that says nothing', () => {
    expect(how('count', 1, 100)).toBeNull()
    expect(how('count', 1, 100, named('count'))).toBe('larger 100 person')
  })
  test('the same amount, written in another way', () => {
    for (const [sent, seen] of [['5000', '5000.00'], ['-5.00', '5'], ['0.10', '.1' as string], ['5', '+5.0']] as const) if (seen !== '.1') expect([seen, how('amount', sent, seen)]).toEqual([seen, null])
    expect(how('count', 7, '7')).toBeNull()
  })
  test('a rounded one: a person looks when somebody would miss it', () => {
    expect(how('amount', '1250.49', '1250')).toBe('rounded person')
    expect(how('amount', '1250.49', '1251')).toBe('rounded person')
    expect(how('amount', '1250.494', '1250.49')).toBe('rounded')
    expect(how('hours', '12.5', '12')).toBe('rounded person')
    expect(how('hours', '1200.25', '1200')).toBe('rounded')
    expect(how('hours', '9.99', '10')).toBe('rounded')
    expect(how('yen', '1000', '1000.00')).toBeNull()
  })
  test('another amount of the same name is another thing, unless the package says that it is the same', () => {
    expect(how('amount', '50.00', '612.40')).toBeNull()
    expect(how('amount', '50.00', '612.40', named('amount'))).toBe('other person')
    expect(kept({ amount: '50.00' }, { total: '612.40' }, { same: { amount: '${output.total}' } }).fields).toMatchObject([{ field: 'amount', how: 'other', now: '612.40' }])
  })
  test('a huge one does not fill the memory', () => {
    expect(how('count', 12, '1e300')).toBeNull()
  })
})

describe('days and times', () => {
  test('a day that the clock of the system has moved', () => {
    expect(how('due', '2027-02-15', '2027-02-14')).toBe('day -1 person')
    expect(how('due', '2027-03-01', '2027-02-28')).toBe('day -1 person')
    expect(how('due', '2027-02-15', '2027-02-14T23:00:00Z', { timeZone: 'America/New_York' })).toBe('day -1 person')
    expect(how('due', '2027-02-15', '2027-02-16')).toBe('day 1 person')
    expect(how('due', '2027-02-15', '2027-02-20')).toBeNull()
    expect(how('due', '2027-02-15', '2027-02-20', named('due'))).toBe('other person')
  })
  test('midnight of that day, by the clock of the run, is the same day', () => {
    expect(how('due', '2027-02-15', '2027-02-14T23:00:00Z')).toBeNull()
    expect(how('due', '2027-02-15', '2027-02-15T00:00:00Z')).toBeNull()
    expect(how('due', '2027-02-15', '2027-02-15T00:00:00')).toBeNull()
  })
  test('the day and the month have changed places', () => {
    expect(how('due', '2027-04-03', '2027-03-04')).toBe('day_month person')
    expect(how('due', '2027-04-04', '2027-04-04')).toBeNull()
  })
  test('a time that is some hours off', () => {
    expect(how('at', '2027-02-15T10:00:00+01:00', '2027-02-15T10:00:00Z')).toBe('time 60 person')
    expect(how('at', '2027-02-15T10:00:00Z', '2027-02-15T08:00:00Z')).toBe('time -120 person')
    for (const same of ['2027-02-15T09:00:00Z', '2027-02-15 09:00:00', '2027-02-15T10:00', '2027-02-15T10:00:00.000+01:00', '2027-02-15']) expect([same, how('at', '2027-02-15T10:00:00+01:00', same)]).toEqual([same, null])
    expect(how('at', '2027-02-15T10:00:00+01:00', '2027-02-14')).toBe('day -1 person')
    expect(how('at', '2027-02-15T10:00:00Z', '2027-02-15T10:07:00Z')).toBeNull()
    expect(how('from', '09:30', '08:30:00')).toBe('time -60 person')
    expect(how('from', '09:30', '09:30:00')).toBeNull()
  })
})

describe('numbers of something', () => {
  test('the zeros in front are gone, and the last digits are others', () => {
    expect(how('account', '0012345', '12345')).toBe('zeros person')
    expect(how('account', '0012345', 12345)).toBe('zeros person')
    expect(how('account', '00123-45', '123-45')).toBe('zeros person')
    expect(how('account', '123456789012', '1.23457E+11')).toBe('digits person')
    expect(how('account', '12345678901234567', '12345678901234568')).toBe('digits person')
    expect(how('account', '12345678', '12345679')).toBeNull()
    expect(how('account', '12345678', '12345679', named('account'))).toBe('other person')
  })
  test('the same one, written with other spaces', () => {
    expect(how('iban', 'DE02 1203 0000 0000 2020 51', 'DE02120300000000202051')).toBeNull()
    expect(how('account', '+49 431 1234-5', '+49431 12345')).toBeNull()
    expect(how('mail', 'Ada@Example.test', 'ada@example.test')).toBeNull()
  })
  test('one that was cut is no number of it any more', () => {
    expect(how('iban', 'DE02120300000000202051', 'DE0212030000000020')).toBe('cut 18 person')
    expect(how('mail', 'accounts.payable@example.test', 'accounts.payable@exa')).toBe('cut 20 person')
  })
})

describe('where it looks', () => {
  test('in the record itself, in the one thing of the answer, and in fields of fields', () => {
    const long = 'A subject that is longer than the system likes'
    expect(kept({ subject: long }, { ticket: { subject: long.slice(0, 20), status: 'x' } }).fields).toMatchObject([{ field: 'subject', how: 'cut', by: 20, now: long.slice(0, 20) }])
    expect(kept({ subject: long }, { items: [{ subject: long.slice(0, 20) }] }).fields).toHaveLength(1)
    expect(kept({ subject: long }, { items: [{ subject: long.slice(0, 20) }, { subject: 'Another one' }] }).fields).toEqual([])
    expect(kept({ to: { city: 'Lübeck', zip: '01234' } }, { to: { city: 'L?beck', zip: 1234 } }).fields).toMatchObject([{ field: 'to.city', how: 'letters' }, { field: 'to.zip', how: 'zeros' }])
  })
  test('a field that the check itself compares counts like one that the package names', () => {
    expect(how('amount', '50.00', '612.40', { expect: '${output.amount} == ${input.amount}' })).toBe('other person')
    expect(how('amount', '1250.494', '1250.49', { expect: '${output.amount} == ${input.amount}', isDone: false })).toBe('rounded')
    // what stands there can be the old one as long as it is not done
    expect(how('amount', '50.00', '612.40', { expect: '${output.amount} == ${input.amount}', isDone: false })).toBeNull()
    expect(how('amount', '50.00', null, { expect: '${output.amount} == ${input.amount}', isDone: false })).toBeNull()
    expect(how('subject', 'A subject that is too long', 'A subject', { isDone: false })).toBeNull()
  })
  test('a field that may differ is never told, and one that cannot be worked out neither', () => {
    expect(how('amount', '50.00', '5000', { mayDiffer: ['amount'] })).toBeNull()
    expect(kept({ amount: '50.00' }, { other: 1 }, { same: { amount: '${output.total}' } }).fields).toEqual([])
  })
  test('lists count only when the package names them, and another order is the same', () => {
    expect(how('tags', ['a', 'b'], ['a'])).toBeNull()
    expect(how('tags', ['a', 'b'], ['b', 'a'], named('tags'))).toBeNull()
    expect(how('tags', ['a', 'b'], ['a'], named('tags'))).toBe('other')
    expect(how('done', true, false)).toBeNull()
    expect(how('done', true, false, named('done'))).toBe('other')
  })
  test('what nobody may see has no value, and a hidden one has its sign', () => {
    const sent = { name: 'Jürgen Example' }
    expect(kept(sent, { name: 'J?rgen Example' }, { signed: null }).fields).toMatchObject([{ now: null }])
    expect(kept(sent, { name: 'J?rgen Example' }, { signed: { name: '[name:1a2b]' } }).fields).toMatchObject([{ now: '[name:1a2b]' }])
  })
  test('a text that stands there whole is told with its length', () => {
    expect(kept({ subject: 'A subject of this length', id: '7', name: 'Short' }, { subject: 'A subject of this length', id: '7', name: 'Short' })).toEqual({ fields: [], whole: [{ field: 'subject', letters: 24 }] })
  })
})

describe('before the next one', () => {
  const known = (how: 'cut' | 'letters' | 'rounded' | 'zeros' | 'day' | 'day_month' | 'digits', field: string, by: number | null = null) => ({ field, how, by, times: 2, lastAt: new Date('2027-01-02T10:00:00Z') })
  test('only what this one would meet too', () => {
    expect(wouldMeet(known('cut', 'subject', 10), { subject: 'Eleven more' })).toEqual({ letters: 11 })
    expect(wouldMeet(known('cut', 'subject', 11), { subject: 'Eleven more' })).toBeNull()
    expect(wouldMeet(known('cut', 'subject', 10), {})).toBeNull()
    expect(wouldMeet(known('letters', 'name'), { name: 'Jurgen' })).toBeNull()
    expect(wouldMeet(known('letters', 'name'), { name: 'Jürgen' })).not.toBeNull()
    expect(wouldMeet(known('rounded', 'hours'), { hours: '12.00' })).toBeNull()
    expect(wouldMeet(known('rounded', 'hours'), { hours: '12.5' })).not.toBeNull()
    expect(wouldMeet(known('zeros', 'to.zip'), { to: { zip: '12345' } })).toBeNull()
    expect(wouldMeet(known('zeros', 'to.zip'), { to: { zip: '01234' } })).not.toBeNull()
    expect(wouldMeet(known('day', 'due', -1), { due: '2027-02-15' })).not.toBeNull()
    expect(wouldMeet(known('day_month', 'due'), { due: '2027-02-15' })).toBeNull()
    expect(wouldMeet(known('digits', 'account'), { account: '12345' })).toBeNull()
  })
  test('where a text will end', () => {
    expect(endOf('The pump  of hall 2 leaks', 12)).toEqual({ stays: 'The pump of ', lost: 'hall 2 leaks' })
    expect(endOf('äöü✅x', 4)).toEqual({ stays: 'äöü✅', lost: 'x' })
  })
  test('the words for an agent hold no value', () => {
    expect(noteOfKept([{ field: 'subject', how: 'cut', by: 40, isForPerson: false }, { field: 'due', how: 'day', by: -1, isForPerson: true }])).toBe('It was done, and something else stands there than what was sent: of "subject" it has kept the first 40 characters only; "due" is a day earlier. Say what stands there, and not what was sent. Put it right when you can.')
    expect(keptWords({ field: 'at', how: 'time', by: -90, isForPerson: true })).toBe('"at" is 90 minutes earlier')
    expect(tellOfCut([{ field: 'subject', by: 40, letters: 63, day: '2027-01-02' }])).toContain('keeps only the first 40 characters of "subject", as it showed on 2027-01-02, and yours has 63. Nothing has happened.')
  })
})
