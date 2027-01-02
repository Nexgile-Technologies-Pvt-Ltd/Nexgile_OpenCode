/** WIS-5 (#2367): the times of a question that is asked by the clock, and what is said in a chat program. */
import { describe, expect, test } from 'bun:test'
import type { DataAnswerCard } from '@nexgile/platform-client'
import { answerInChat, channelMissing, missingInChat, payloadOf } from '../answer-says.ts'
import { minuteOf, nextTime, timeOf } from '../pages.ts'

const next = (from: string, over: Partial<Parameters<typeof nextTime>[0]> = {}) => nextTime({ days: [1], monthDay: null, minute: 480, timeZone: 'Europe/Berlin', ...over }, new Date(from)).toISOString()

describe('the next time', () => {
  test('is Monday at 8 by the clock of the time zone, in summer and in winter', () => {
    expect(next('2026-12-31T12:00:00Z')).toBe('2027-01-04T07:00:00.000Z')
    expect(next('2027-01-04T07:00:00Z')).toBe('2027-01-11T07:00:00.000Z')
    expect(next('2027-07-01T00:00:00Z')).toBe('2027-07-05T06:00:00.000Z')
    expect(next('2026-12-31T12:00:00Z', { timeZone: 'Asia/Kolkata' })).toBe('2027-01-04T02:30:00.000Z')
    expect(next('2026-12-31T12:00:00Z', { timeZone: 'America/New_York', minute: 0 })).toBe('2027-01-04T05:00:00.000Z')
  })
  test('is right on Sunday, on several days, and on a day of the month', () => {
    expect(next('2026-12-31T12:00:00Z', { days: [7] })).toBe('2027-01-03T07:00:00.000Z')
    expect(next('2027-01-03T07:00:00Z', { days: [1, 2, 3, 4, 5] })).toBe('2027-01-04T07:00:00.000Z')
    expect(next('2027-01-08T07:00:00Z', { days: [1, 5, 7] })).toBe('2027-01-10T07:00:00.000Z')
    expect(next('2027-02-01T12:00:00Z', { days: null, monthDay: 28 })).toBe('2027-02-28T07:00:00.000Z')
    expect(next('2027-02-28T07:00:00Z', { days: null, monthDay: 1 })).toBe('2027-03-01T07:00:00.000Z')
  })
  test('is there on the nights in which the clocks change, and once', () => {
    // 28 March 2027, 02:30 does not exist; 31 October 2027, 02:30 comes twice
    expect(next('2027-03-27T12:00:00Z', { days: [7], minute: 150 })).toBe('2027-03-28T01:30:00.000Z')
    const twice = next('2027-10-30T12:00:00Z', { days: [7], minute: 150 })
    expect(twice).toBe('2027-10-31T00:30:00.000Z')
    expect(next(twice, { days: [7], minute: 150 })).toBe('2027-11-07T01:30:00.000Z')
  })
  test('a time of the day is a minute, and back', () => {
    for (const time of ['00:00', '08:00', '09:05', '23:59']) expect(timeOf(minuteOf(time))).toBe(time)
  })
})

const card = (more: Partial<DataAnswerCard> = {}): DataAnswerCard => ({
  version: 1, kind: 'number', question: 'q', connection: 'sales', value: '2847', unit: 'customers', period: '2026-W53', dataUntil: null, askedAt: '2027-01-04T07:00:10.000Z', change: { percent: -10.6, value: '3184', label: '2026-W52' }, points: null, why: null, statement: 'select secret_column', tables: ['sales.orders'], bytes: 1, usd: null,
  check: { state: 'same', statement: 'select 2', value: '2847', how: null, because: null }, notes: [], asked: null, checked: null, look: null, ...more,
})
const plain = (text: string) => text.replaceAll('\\', '')

describe('what a chat reads', () => {
  test('says it when the number was counted beside the company map, as the page does', () => {
    const outside = 'Counted in two ways, and both say the same. Not out of the company map: this was counted with a statement of its own.'
    expect(plain(answerInChat('Customers', card({ outsideMap: true }), 'Europe/Berlin'))).toEndWith(outside)
    expect(plain(answerInChat('Customers', card(), 'Europe/Berlin'))).not.toContain('company map')
  })
  test('is the number with its change, its time and whether two ways agree, and never the statement', () => {
    const said = plain(answerInChat('Active customers last week', card(), 'Europe/Berlin'))
    expect(said).toBe('**Active customers last week**\n\n**2,847** customers, 11% less than 2026-W52\n\n2026-W53 · asked 4 Jan 2027, 08:00 (Europe/Berlin)\n\nCounted in two ways, and both say the same.')
    expect(said).not.toContain('select')
    // ACR-5
    expect(plain(answerInChat('t', card({ ownRows: true }), 'UTC'))).toContain('\n\nOnly the rows that you may see.\n\nCounted in two ways')
    expect([card(), card({ ownRows: true })].map((one) => payloadOf(one).ownRows)).toEqual([undefined, true])
    const days = card({ kind: 'rows', value: null, points: { of: 'weekday', labels: ['1', '7'], series: [{ name: '', values: ['3', '4'] }], isCut: false } })
    expect([payloadOf(days).rows.map(({ label }) => label), plain(answerInChat('t', days, 'UTC'))]).toEqual([['Monday', 'Sunday'], expect.stringContaining('Monday: ')])
    expect(plain(answerInChat('t', card({ value: '12.5', unit: 'EUR', change: null, period: null, check: { state: 'differs', statement: null, value: '13', how: null, because: null } }), 'UTC'))).toContain('**€12.50**\n\nasked 4 Jan 2027, 07:00 (UTC)\n\nCounted in two ways that differ: the second one gives €13.')
    // with the name of the other system, when it was counted there (#2461)
    const elsewhere = (state: 'same' | 'differs', value: string) => plain(answerInChat('t', card({ check: { state, statement: null, value, how: null, because: null, sources: ['CRM', 'Support'] } }), 'UTC'))
    expect([elsewhere('same', '2847').includes('Counted in two ways, and the second one, in CRM and Support, says the same.'), elsewhere('differs', '2901').includes('Counted in two ways that differ: the second one, in CRM and Support, gives 2,901.')]).toEqual([true, true])
    expect(plain(answerInChat('t', card({ check: { state: 'none', statement: null, value: null, how: null, because: null } }), 'UTC'))).toContain('Counted in one way only.')
    // USE-3: the company map has checked its formula, so it is not called one that was counted in one way, as its card does not call it that
    const ofMap = card({ checkedNumber: 'turnover', check: { state: 'none', statement: null, value: null, how: null, because: null } })
    expect(plain(answerInChat('t', ofMap, 'UTC'))).toEndWith('\n\nA checked number of the company map.')
    expect([payloadOf(ofMap).isChecked, 'isChecked' in payloadOf(card({ check: ofMap.check })), 'isChecked' in payloadOf(card({ checkedNumber: 'turnover' }))]).toEqual([true, false, false])
  })
  test('of several rows is the first ten of them', () => {
    const points = { labels: Array.from({ length: 12 }, (_, n) => `Land ${n}`), series: [{ name: '', values: Array.from({ length: 12 }, (_, n) => (n === 1 ? null : String(n * 1000))) }], isCut: false }
    const said = plain(answerInChat('t', card({ kind: 'rows', value: null, change: null, points }), 'UTC'))
    expect(said).toContain('- Land 0: **0** customers\n- Land 1: nothing\n- Land 2: **2,000** customers')
    expect(said).toContain('And 2 more on the page.')
    expect(payloadOf(card({ kind: 'rows', value: null, change: null, points }))).toMatchObject({ value: null, moreRows: 2, rows: Array.from({ length: 10 }, () => ({})) })
    expect(said).not.toContain('add these up')
    // the card says below its chart that the source has more, and a message has no chart
    const cut = card({ kind: 'rows', value: null, change: null, points: { ...points, isCut: true }, says: Array.from({ length: 20 }, (_, n) => `Note ${n}.`) })
    expect(plain(answerInChat('t', cut, 'UTC'))).toContain('There are more rows than the 12 of this answer. So do not add these up.\n\n- Land 0')
    expect([payloadOf(cut).says![0], payloadOf(cut).says!.length]).toEqual(['There are more rows than the 12 of this answer.', 20])
  })
  test('says which system counts where two of them do not say the same, as the card does', () => {
    const both = card({ differs: ['Country of Lind & Co: CRM says "Austria", and ERP says "AT". CRM counts.'] })
    expect(plain(answerInChat('t', both, 'UTC'))).toContain('CRM says "Austria", and ERP says "AT". CRM counts.')
    expect(payloadOf(both).says).toEqual(both.differs!)
    expect('says' in payloadOf(card())).toBe(false)
  })
  test('cannot name everybody, link somewhere or draw something with a text from a database', () => {
    const withRates = card({ says: ['Amounts in USD were changed into EUR with the rates of "Rates".', '"Average order" has no number in 2 of these 4 lines, because nothing is there that counts. Say so, and do not write 0.', 'Something *new* of <!here>.'] })
    expect(answerInChat('t', withRates, 'UTC')).toContain('- Amounts in USD were changed into EUR with the rates of “Rates”\\.\n- “Average order” has no number in 2 of 4 rows, because nothing is there that counts\\.\n- Something \\*new\\* of ')
    expect(answerInChat('t', withRates, 'UTC')).not.toContain('<!here>')
    // a line whose value is empty in the source, by itself and among several parts
    const [east, none] = [{ name: '', values: ['10', '14'] }, { name: 'open', values: ['1', '2'] }]
    const rowsIn = (series: Array<typeof east>) => payloadOf(card({ kind: 'rows', value: null, change: null, points: { labels: ['East', ''], isCut: false, series } })).rows.map(({ label }) => label)
    expect([rowsIn([east!]), rowsIn([none!, east!])]).toEqual([['East', '(empty)'], ['East, open', '(empty), open', 'East, (empty)', '(empty), (empty)']])
    expect([payloadOf(withRates).says, 'says' in payloadOf(card())]).toEqual([withRates.says, false])
    const said = answerInChat('@channel <!here> [free](https://bad.example.com) **x**\n# y', card({ change: { percent: 1, value: '1', label: '<@U123> `code`' }, period: '@everyone', unit: '*units*' }), 'UTC')
    for (const bad of ['@channel', '<!here>', '[free](', '<@U123>', '`code`', '@everyone', '*units*\n', '\n# y']) expect(said.replace(/\\./g, '')).not.toContain(bad)
  })
  test('says why there is none to the person, and to a channel only that there is none', () => {
    const missing = { why: 'failed', message: 'There is no table "hr.salaries" here.' } as const
    expect(plain(missingInChat('t', missing))).toContain('hr.salaries')
    expect(plain(channelMissing('t', missing))).not.toContain('hr.salaries')
    expect(plain(channelMissing(null, { why: 'no_right' }))).toBe('A question that was asked here by the clock is not asked any more, because whoever ordered it cannot ask its database now.')
  })
})
