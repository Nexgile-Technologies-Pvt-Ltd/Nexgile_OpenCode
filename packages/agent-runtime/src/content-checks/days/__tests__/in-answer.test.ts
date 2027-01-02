/** GRD-7: what a model writes about days that were moved, and what comes of it. */
import { describe, expect, test } from 'bun:test'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../index.ts'
import type { Json } from '../../../contracts/index.ts'
import { signsIn } from '../../signs.ts'
import { daysAsSigns, holdsDays } from '../in-answer.ts'
import { dayToHide, MOVE_OF_RECORDINGS } from '../kept.ts'

const TAG = 'kfzqt'
const move = { tag: TAG, days: -21 }
const EU = { monthFirst: false, year: 2026 }
const known = new Map([['[date 1 kfzqt]', dayToHide('3 May 2026', EU).kept], ['[date 2 kfzqt]', dayToHide('10.05.2026', EU).kept]])
const forPerson = (text: string) => daysAsSigns(text, { move, known }, { isForTool: false })
const forTool = (text: string) => daysAsSigns(text, { move, known }, { isForTool: true })

describe('a sign of the case', () => {
  test('stays as it is when the model has copied it', () => {
    for (const text of ['Since [date 1 kfzqt 12 April 2026].', 'Since [date 1 kfzqt 12  April 2026].', 'Since [date 1 kfzqt].', 'Of [person 1 kfzqt] nothing is known.']) expect(forPerson(text)).toBe(text)
  })
  test('with another day in it is a day that the model has worked out, or the same one in another form', () => {
    expect(forPerson('Paid on [date 1 kfzqt 26 April 2026].')).toBe('Paid on [date 0 kfzqt 26 April 2026].')
    expect(forTool('[date 1 kfzqt 2026-04-12]')).toBe('[date 0 kfzqt 2026-04-12]')
  })
  test('with words that are no day has its own day again', () => {
    expect(forPerson('Paid on [date 1 kfzqt two weeks later].')).toBe('Paid on [date 1 kfzqt 12 April 2026].')
  })
})

describe('a day without a sign', () => {
  test('is one of the case in what a tool gets', () => {
    expect(forTool('2026-04-26')).toBe('[date 0 kfzqt 2026-04-26]')
    expect(forTool('between 12 April and 3 May 1999')).toBe('between [date 0 kfzqt 12 April] and [date 0 kfzqt 3 May 1999]')
    expect(forTool('04/26/2026 or 04/05/2026')).toBe('[date 0.2 kfzqt 04/26/2026] or [date 0.2 kfzqt 04/05/2026]')
  })
  test('in a text for people is one when it is near, and a day of history is none', () => {
    expect(forPerson('It is due on 26 April 2026, and the war ended on 8 May 1945.')).toBe('It is due on [date 0 kfzqt 26 April 2026], and the war ended on 8 May 1945.')
    expect(forPerson('It is due on 26 April.')).toBe('It is due on [date 0 kfzqt 26 April].')
  })
  test('of history stays one when the model writes its text again, and has read its own one since then', () => {
    const since = new Map([...known, ['[date 3 kfzqt]', dayToHide('8 May 1945', EU).kept]])
    const again = (text: string, before?: string[], isForTool = false) => daysAsSigns(text, { move, known: since }, { isForTool, before })
    expect(again('The war ended on 8 May 1945.')).toBe('The war ended on [date 0 kfzqt 8 May 1945].')
    for (const text of ['The war ended on 8 May 1945.', 'It ended on 8 May 1945, a Tuesday.', 'Ended: 1945-05-08', 'Le 8 mai 1945']) expect(again(text, ['The war ended on 8 May 1945.'])).toBe(text)
    // one that it has worked out is none, also when it says both
    expect(again('Since 8 May 1945. Due on 26 April 2026.', ['Since 8 May 1945. Due on [date 0 kfzqt 26 April 2026].'])).toBe('Since 8 May 1945. Due on [date 0 kfzqt 26 April 2026].')
    // which year is meant nobody can say, and a tool gets no day of history
    expect(again('On 8 May.', ['On 8 May.'])).toBe('On [date 0 kfzqt 8 May].')
    expect(again('8 May 1945', ['The war ended on 8 May 1945.'], true)).toBe('[date 0 kfzqt 8 May 1945]')
  })
  test('nothing else is touched', () => {
    for (const text of ['Order 4711 has 3 parts.', 'Version 10.0.0.1', '', 'No day at all [card 1 kfzqt]']) expect([forTool(text), holdsDays(text)]).toEqual([text, false])
  })
})

/** With every way that a value goes: hidden for the model, its answer, and put back. */
const world = (more: object = {}, tag = TAG) => {
  const values = new MemoryHiddenValues(() => tag)
  const policy = parseContentPolicy({ places: { to_model: { date: 'hide' } }, hiddenAs: { date: 'moved' }, ...more } as Json)
  const checks = createContentChecks({ values, policyOf: () => policy })
  const of = { areaId: 'finance', caseId: 'one' }
  const asModel = async (text: string) => checks.check({ ...of, place: 'to_model', value: text })
  const answered = async <T extends { text: string; inputs: Json[] }>(value: T) => (await checks.reveal({ ...of, value: (await checks.daysInSigns!({ ...of, value })) as unknown as Json })).value as unknown as T
  return { values, checks, of, asModel, answered }
}
const DAY = 86_400_000
const shownIn = (text: string): string[] => signsIn(text).flatMap(({ kind, shown }) => (kind === 'date' ? [shown!] : []))

describe('a model that counts', () => {
  test('gets the right number of days, and the day that it works out is the true one', async () => {
    for (let round = 0; round < 40; round++) {
      const { asModel, answered } = world()
      const [from, until, days] = [Date.UTC(2026, round % 12, 1 + round % 28), 0, 3 + ((round * 37) % 400)]
      const iso = (at: number) => new Date(at).toISOString().slice(0, 10)
      const { value, daysAreMoved } = await asModel(`Ordered on ${iso(from)}, delivered on ${iso(from + days * DAY + until)}.`)
      expect(daysAreMoved).toBe(true)
      const [first, second] = shownIn(value).map((one) => Date.parse(one))
      expect((second! - first!) / DAY).toBe(days)
      // the second one can fall on the first one's true day, when both lie as far apart as the case has moved
      expect(iso(first!)).not.toBe(iso(from))
      expect(value.replaceAll(iso(second!), '')).not.toContain(iso(from))
      const later = iso(second! + 14 * DAY)
      const { text, inputs } = await answered({ text: `Pay by ${later}.`, inputs: [{ due: later }] })
      expect(text).toBe(`Pay by ${iso(from + (days + 14) * DAY)}.`)
      expect(inputs).toEqual([{ due: iso(from + (days + 14) * DAY) }])
    }
  })

  test('the days of one case move together, also those that come later, and another case has another number', async () => {
    const { checks, asModel, values, of } = world()
    const one = Date.parse(shownIn((await asModel('on 3 May 2026')).value)[0]!)
    const two = Date.parse(shownIn((await asModel('on 10 May 2026')).value)[0]!)
    expect((two - one) / DAY).toBe(7)
    const moves = new Set<number>()
    for (let i = 0; i < 20; i++) {
      const other = { ...of, caseId: `other-${i}` }
      await checks.check({ ...other, place: 'to_model', value: 'on 3 May 2026' })
      moves.add((await values.movedBy(other, { make: false }))!.days)
    }
    expect(moves.size).toBeGreaterThan(5)
  })

  test('the same day has the same sign, however it is written', async () => {
    const { asModel } = world()
    const { value } = await asModel('3 May 2026, 03.05.2026, May 3rd and 2026-05-03')
    expect(signsIn(value).map(({ sign }) => sign)).toEqual(['[date 1 kfzqt]', '[date 1.2 kfzqt]', '[date 1.3 kfzqt]', '[date 1.4 kfzqt]'])
  })
})

describe('a day that the model knows itself', () => {
  test('is the same one in each of its answers, by however many days those of the case have moved', async () => {
    for (let round = 0; round < 30; round++) {
      const { checks, of, asModel } = world()
      const text = 'The rule is from 13 March 1988, and your order from 3 May 2026.'
      const { value: read } = await asModel('Ordered on 3 May 2026.')
      const first = `The rule is from 13 March 1988, and your order from ${signsIn(read)[0]!.sign.slice(0, -1)} ${shownIn(read)[0]}].`
      const written = (await checks.daysInSigns!({ ...of, value: { text: first, inputs: [] } })).text
      // it is asked to write its answer again, and reads what it has written
      await asModel(written)
      const again = (await checks.daysInSigns!({ ...of, value: { text: first, inputs: [] }, before: [written] })).text
      expect([(await checks.reveal({ ...of, value: written })).value, (await checks.reveal({ ...of, value: again })).value]).toEqual([text, text])
    }
  })
})

describe('where nothing is moved', () => {
  const plain = { text: 'Pay by 26 April 2026.', inputs: [{ due: '2026-04-26' }] as Json[] }
  test('the words of a model stay', async () => {
    const kept: object[] = [{ hiddenAs: {} }, { hiddenAs: { date: 'year' } }, { places: { input: { date: 'hide' } } }, { notKept: ['date'] }]
    for (const more of kept) {
      const { asModel, checks, of } = world(more)
      const { value, daysAreMoved } = await asModel('Ordered on 3 May 2026.')
      expect<unknown[]>([JSON.stringify(more), daysAreMoved, shownIn(value)[0] ?? null]).toEqual([JSON.stringify(more), undefined, 'hiddenAs' in more && 'date' in (more.hiddenAs as object) ? '2026' : null])
      expect(await checks.daysInSigns!({ ...of, value: plain })).toEqual(plain)
    }
  })
  test('nor before the case has read a day', async () => {
    const { checks, of } = world()
    expect(await checks.daysInSigns!({ ...of, value: plain })).toEqual(plain)
  })
  test('what stood there from before says no other day any more', async () => {
    const { asModel, values, checks, of } = world()
    const { value: before } = await asModel('Ordered on 3 May 2026.')
    const later = (more: object) => createContentChecks({ values, policyOf: () => parseContentPolicy({ places: { to_model: { date: 'hide' } }, ...more } as Json) }).check({ ...of, place: 'to_model', value: before })
    expect((await later({})).value).toBe('Ordered on [date 1 kfzqt].')
    expect((await later({ hiddenAs: { date: 'year' } })).value).toBe('Ordered on [date 1 kfzqt].')
    expect((await later({ hiddenAs: { date: 'moved' } })).value).toBe(before)
    expect((await checks.reveal({ ...of, value: before })).value).toBe('Ordered on 3 May 2026.')
  })
})

test('what a model reads of a day is no value that the area looks for', async () => {
  const { asModel } = world({ places: { to_model: { date: 'hide', time: 'hide', age: 'hide' } }, own: [{ name: 'Years', pattern: '20\\d\\d', places: { to_model: 'refuse' } }] })
  const { value } = await asModel('On 3 May, at 14:30, when she was 42 years old.')
  const again = await asModel(value)
  expect(again.value).toBe(value)
  expect(again.found).toEqual([])
})

test('the days of recordings always move by the same', () => {
  expect(MOVE_OF_RECORDINGS).toBe(-182)
})
