/** What an agent hears before a person is asked, when several things are odd about one action (#2215). The whole way is in `at-once.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject, UnfinishedText } from '../../contracts/index.ts'
import { allAtOnce, alsoOf, besideThat, HeardFirst, hearsWith, saidOf } from '../heard-first.ts'
import { asMeant } from '../recipients.ts'
import { Refused } from '../refused.ts'
import { stillOpen } from '../unfinished.ts'

const LANGUAGE = new Refused('other_language', 'It is in German. Nothing has happened. Write it in English.', { texts: 1 })
const OTHERS = new Refused('of_somebody_else', 'It names “5 Oak Road”. Nothing has happened.\nTake it out.', { names: [{ path: '/text' }] })
const ADDRESS = new Refused('address_not_read', 'Nothing that you have read says "ana@hill.test".')

describe('all at once', () => {
  test('one alone is said as it is', () => expect(allAtOnce([LANGUAGE])).toBe(LANGUAGE))

  test('several have a number each, and nothing is said twice', () => {
    const all = allAtOnce([OTHERS, LANGUAGE, ADDRESS])
    expect(all.code).toBe('of_somebody_else')
    expect(all.message).toStartWith('3 things are odd about this, and here is all of it. Nothing has happened. ')
    expect(all.message.match(/Nothing has happened/gu)).toHaveLength(1)
    expect(all.message.split('\n').slice(1)).toEqual(['1. It names “5 Oak Road”. Take it out.', '2. It is in German. Write it in English.', '3. Nothing that you have read says "ana@hill.test".'])
    expect(all.details).toEqual({ names: [{ path: '/text' }], also: [{ code: 'other_language', details: { texts: 1 } }, { code: 'address_not_read' }] })
  })

  test('the record takes it, however long each of them is, and every one of them is still there', () => {
    const { message } = allAtOnce(Array.from({ length: 7 }, (_, n) => new Refused('strangers', `Number ${n} ${'🧾 word '.repeat(5_000)}`)))
    expect(message.length).toBeLessThan(20_000)
    for (let n = 0; n < 7; n++) expect(message).toContain(`${n + 1}. Number ${n} `)
    expect(message).toBe(message.toWellFormed())
  })
})

test('behind something else it says how many more there are, and nothing when there are none', () => {
  expect(besideThat([])).toBe('')
  expect(besideThat([ADDRESS])).toBe('\nOne more thing is odd about this action. Put it right at the same time, so that you write the text only once:\n1. Nothing that you have read says "ana@hill.test".')
  expect(besideThat([ADDRESS, LANGUAGE])).toStartWith('\n2 more things are odd about this action. ')
})

test('a look that finds such a thing goes on, and any other no ends the action', async () => {
  const first = new HeardFirst()
  expect(await first.of(Promise.resolve([1]), [])).toEqual([1])
  expect(await first.of(Promise.reject(LANGUAGE), [])).toEqual([])
  expect(first.told).toEqual([LANGUAGE])
  await expect(first.of(Promise.reject(new Refused('not_allowed')), [])).rejects.toMatchObject({ code: 'not_allowed' })
  await expect(first.of(Promise.reject(new Error('The line broke.')), [])).rejects.toThrow('The line broke.')
  expect(first.told).toHaveLength(1)
})

describe('what was said is found again', () => {
  const all = allAtOnce([OTHERS, LANGUAGE, ADDRESS])

  test('for the agent that goes on', () => {
    expect(hearsWith(all).map(({ code }) => code)).toEqual(['of_somebody_else', 'other_language', 'address_not_read'])
    expect(hearsWith(LANGUAGE)).toEqual([{ code: 'other_language', details: { texts: 1 } }])
    // no for another reason: nothing of it is an offer to put it right
    expect(hearsWith(new Refused('not_allowed', 'No.', { also: [{ code: 'other_language' }] }))).toEqual([])
  })

  test('in the record, by itself, beside others, and behind a gap in the text', () => {
    expect(saidOf(LANGUAGE, 'other_language')).toEqual([{ texts: 1 }])
    expect(saidOf(all, 'other_language')).toEqual([{ texts: 1 }])
    expect(saidOf({ code: 'not_finished', details: { also: alsoOf([LANGUAGE, ADDRESS]) } }, 'address_not_read')).toEqual([undefined])
    expect(saidOf(all, 'only_promised')).toEqual([])
  })

  test('details of another shape bring nothing down', () => {
    for (const details of [undefined, { also: null }, { also: 'x' }, { also: [null, 1, 'x', [], { code: 3 }, {}] }, { also: { code: 'other_language' } }] as Array<JsonObject | undefined>)
      expect(saidOf({ code: 'strangers', ...(details && { details }) }, 'other_language')).toEqual([])
  })
})

describe('an address with a slip of the pen', () => {
  const input = { to: ['ana@hill.test', 'bo@two.test'], 'a/b': { 'c~d': 'ana@hill.test' }, text: 'Write to ana@hill.test, please.', count: 3, none: null }

  test('the other checks look at whom it means, in its own field alone', () => {
    expect(asMeant(input, [{ path: '/to/0', address: 'ana@hill.test', near: ['anna@hill.test', 'anne@hill.test'] }])).toEqual({
      ...input, to: ['anna@hill.test', 'bo@two.test'], 'a/b': { 'c~d': 'anna@hill.test' },
    })
  })

  test('the others in the same text stay', () => {
    const near = [{ path: '/to', address: 'ana@hill.test', near: ['anna@hill.test'] }]
    expect(asMeant({ to: 'bo@two.test, Ana <ana@hill.test>; am@three.test' }, near)).toEqual({ to: 'bo@two.test, anna@hill.test; am@three.test' })
  })

  test('without one that is near, nothing is another one', () => {
    expect(asMeant(input, [])).toBe(input)
    expect(asMeant(input, [{ path: '/to/0', address: 'ana@hill.test', near: [] }])).toBe(input)
  })
})

describe('a person has put a value right, and the text is still open', () => {
  const gap: UnfinishedText = { path: '/text', kind: 'gap', written: '[Name]' }
  const german: UnfinishedText = { path: '/text', kind: 'language', written: 'Guten Tag', language: 'de', theirs: ['en'] }
  const input = { text: 'Guten Tag [Name]', day: '2027-04-03' }

  test('it hears what, each thing once', () => {
    expect(stillOpen({ input, unfinished: [gap, gap, german] }, { ...input, day: '2027-03-04' })).toBe(' The text in it is still yours, and they want it put right too: what was odd about “[Name]”, and it is in another language than the one of whoever gets it.')
    expect(stillOpen({ input, unfinished: [german] }, input)).toBe(' The text in it is still yours, and they want it put right too: it is in another language than the one of whoever gets it.')
  })

  test('when they have written the text themselves, or have left it out, nothing is open', () => {
    expect(stillOpen({ input, unfinished: [gap, german] }, { ...input, text: 'Dear Anna' })).toBe('')
    expect(stillOpen({ input, unfinished: [gap] }, { day: '2027-03-04' })).toBe('')
    expect(stillOpen({ input }, input)).toBe('')
  })

  test('a day in the text on which a letter did not come is still there too, and the one in a field is right by now', () => {
    const cameIn = { says: [{ path: '/day', written: null, day: '2027-04-03' }, { path: '/text', written: 'came on 3 April', day: '2027-04-03' }], late: [], came: ['2027-03-04'] }
    expect(stillOpen({ input, cameIn }, { ...input, day: '2027-03-04' })).toBe(' The text in it is still yours, and they want it put right too: what was odd about “came on 3 April”.')
    expect(stillOpen({ input, cameIn }, { ...input, text: 'Dear Anna' })).toBe('')
  })
})
