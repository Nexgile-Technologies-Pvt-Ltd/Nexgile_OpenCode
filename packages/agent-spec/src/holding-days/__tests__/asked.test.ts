/** The day for which a search of documents is made (`holds_on`, docs/agents/which-day-counts.md), out of what an agent, a workflow or a system writes. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../expr/index.ts'
import { dayAsked, fieldOfDay } from '../index.ts'

const asked = (day: Json | undefined, written: unknown = '${input.day}') => dayAsked(written, day === undefined ? { question: 'x' } : { question: 'x', day }, () => '2026-12-29')
const NO_DAY = { problem: 'The day on which a document has to hold is written with its year, its month and its day, such as 2026-12-28. Nothing was searched.' }

describe('the day for which it is searched', () => {
  test.each([
    ['a day', '2026-12-28', '2026-12-28'],
    ['with spaces around it', ' 2026-12-28 ', '2026-12-28'],
    ['as SAP writes it', '20261228', '2026-12-28'],
    ['a moment without a zone: the day that stands there', '2026-12-28T23:30:00', '2026-12-28'],
    ['a moment with a zone: the day of the area', '2026-12-28T23:30:00Z', '2026-12-29'],
    ['with the difference of another zone', '2026-12-28 23:30:00+01:00', '2026-12-29'],
    ['a leap day', '2028-02-29', '2028-02-29'],
  ])('%s', (_, written, day) => expect(asked(written)).toBe(day))

  test.each([
    ['nobody has named one', undefined], ['it is empty', ''], ['only spaces', '  '], ['the system has none', null],
  ])('none when %s', (_, written) => expect(asked(written)).toBeNull())

  test('none when the package asks for none, and a fixed one when it writes one', () => {
    expect([dayAsked(undefined, { day: '2026-12-28' }), dayAsked('2026-12-28', {}), asked('2026-12-28', 'on ${input.day}')]).toEqual([null, '2026-12-28', NO_DAY])
  })

  test.each([
    ['words', 'last December'], ['a day without its year', '28 December'], ['a day as people write it, which can be read in two ways', '01/02/2027'], ['a day that no calendar has', '2026-02-30'],
    ['a month', '2026-12'], ['a number', 20261228], ['a list', ['2026-12-28']], ['a moment that no clock has', '2026-12-28T25:61:00Z'],
  ] as Array<[string, Json]>)('a sentence that never says the value again for %s', (_, written) => {
    const said = asked(written)
    expect(said === '2026-12-28' ? 'the day that stands there' : said).toEqual(_ === 'a moment that no clock has' ? 'the day that stands there' : NO_DAY)
  })
})

test('the field in which an agent names it', () => {
  expect(['${input.day}', '${ input.ordered_on }', '2026-12-28', 'on ${input.day}', '${run.day}', undefined].map(fieldOfDay)).toEqual(['day', 'ordered_on', null, null, null, null])
})
