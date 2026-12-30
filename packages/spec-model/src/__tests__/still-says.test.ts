import { describe, expect, test } from 'bun:test'
import { stillSays, valueChanges } from '../still-says.ts'

const WAS = 'A contract more than 14 days late with no reminder yet gets a first reminder letter at no fee; the letter counts as one reminder.'
const NOW = WAS.replace('14 days', '21 days')

describe('which values a rule got others for', () => {
  test.each([
    [WAS, NOW, [{ was: '14 days', now: '21 days' }]],
    [WAS, WAS.replace('contract', 'policy'), []],
    ['The fee is 5.00 EUR after 28 days.', 'The fee is 7.50 EUR after 30 days.', [{ was: '5.00 EUR', now: '7.50 EUR' }, { was: '28 days', now: '30 days' }]],
    ['The fee is 5.00 EUR after 28 days.', 'After 30 days the fee is 7.50 EUR.', [{ was: '5.00 EUR', now: '7.50 EUR' }, { was: '28 days', now: '30 days' }]],
    ['At most 80% is lent.', 'A loan needs an approval.', [{ was: '80%', now: null }]],
    ['After two weeks it ends.', 'After 14 days it ends.', []],
    ['Two people sign.', 'Three people sign.', []],
    ['REQ-PRL-014: It ends.', 'REQ-PRL-021: It ends.', []],
  ])('%s', (was, now, expected) => expect(valueChanges(was, now)).toEqual(expected))
})

describe('which of them another sentence still says', () => {
  test.each([
    ['the first letter is due only after more than 14 days late, the second after 28 days', 1],
    ['It waits two weeks.', 1],
    ['at exactly 14, 28 or 60 days the letter does not go out', 1],
    ['after 21 days', 0],
    ['14 people are asked within 3 days', 0],
    ['14–28 days', 1],
    ['at 14 bis 28 Tagen', 1],
    ['14, 28 or 60 months', 0],
    ['14 people are asked', 0],
    ['It ends after 14 months.', 0],
    ['REQ-PRL-014 says so.', 0],
    ['PRMDUE14 runs.', 0],
    ['', 0],
  ])('%s', (other, count) => expect(stillSays(WAS, NOW, other)).toHaveLength(count))

  test('a rule whose numbers did not change asks nothing of the others', () => {
    expect(stillSays(WAS, WAS.replace('letter', 'mail'), '14 days')).toEqual([])
  })
  test('one digit without a unit is in too many sentences', () => {
    expect(stillSays('At most 5 per day.', 'At most 7 per day.', 'After 5, 10 or 20 days.')).toEqual([])
    expect(stillSays('At most 5 days.', 'At most 7 days.', 'Within 5 days.')).toEqual([{ was: '5 days', now: '7 days' }])
  })
})
