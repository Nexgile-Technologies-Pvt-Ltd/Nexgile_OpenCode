/**
 * SHP-3: a large answer of a business system is checked in pieces of time. One JavaScript thread does the work of all runs, so whatever is
 * done in one piece stops the inbox, the sign-in and the health check as well.
 */
import { describe, expect, test } from 'bun:test'
import { CONTENT_PLACES, type ContentAnswer, type ContentPlace, type Json } from '../../contracts/index.ts'
import { randomFrom, type Random } from '../../testing/random.ts'
import { longestStop } from '../../testing/standstill.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../index.ts'
import { testSet } from './test-set.ts'

const setUp = () => {
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => DEFAULT_CONTENT_POLICY })
  return (value: Json, place: ContentPlace = 'from_outside', signal?: AbortSignal) => checks.check({ areaId: 'finance', caseId: 'refund-1', place, value }, signal)
}
const CARD = '4006734692523202'
const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `inv-${i}`, name: `Ada Muster ${i}`, amount: `${i}.50`, note: `Paid by card, sent to Main Street ${i}, ada${i}@example.test, +49 30 ${1_000_000 + i}` }))
/** On a quiet machine it is 10 to 60 milliseconds. Before, it was the whole time of the check. */
const MOST_STOPPED = 400

const sizeOf = (value: Json): number => (typeof value === 'string' ? value.length : Object.keys(value as object).length)

describe('everything else goes on while it is checked', () => {
  const shapes: Array<[name: string, value: () => Json, more?: Record<string, unknown>]> = [
    ['20,000 lines', () => rows(20_000)],
    ['one text of 10 MB', () => 'Paid by card, sent to Main Street 5 in Berlin. '.repeat(213_000)],
    ['a million empty lists', () => Array.from({ length: 1_000_000 }, () => [])],
    ['one object with 100,000 fields', () => Object.fromEntries(Array.from({ length: 100_000 }, (_, i) => [`field ${i}`, `value ${i}`]))],
    ['30,000 names of fields with the same value in them', () => Object.fromEntries(Array.from({ length: 30_000 }, (_, i) => [`${CARD.slice(0, 1 + (i % 15))}${' '.repeat(i % 2)}${CARD.slice(1 + (i % 15))}${'\u200B'.repeat(1 + Math.floor(i / 30))}`, i]))],
    ['numbers alone', () => Array.from({ length: 1_000_000 }, (_, i) => i / 8)],
  ]
  const longText = (piece: string) => () => piece.repeat(Math.ceil(3_000_000 / piece.length))
  shapes.push(
    ['a long text in Japanese, where many signs have another width', longText('注文番号１２？です！')],
    ['a long text in Russian, whose letters look like Latin ones', longText('Оплата за а o ')],
    ['a long text of addresses', longText('ada@example.test, ')],
    ['a long text of invisible letters', longText('a\u200B')],
    ['a long text of keys that do not end', longText(`-----BEGIN ${'PRIVATE'} KEY-----`)],
    ['a long text of tokens that do not end', longText('-eyJ1')],
  )
  test.each(shapes)('%s', async (_name, value) => {
    const [check, given] = [setUp(), value()]
    const answers: Json[] = []
    const stopped = await longestStop(async () => answers.push((await check(given)).value))
    if (typeof given !== 'string') expect(sizeOf(answers[0]!)).toBe(sizeOf(given))
    expect(stopped).toBeLessThan(MOST_STOPPED)
  }, 60_000)
})

test('a long text gives what a short one gives, though it is looked at in another way', async () => {
  const wrong: string[] = []
  const signsOf = ({ found, marks, gaps, verdict }: ContentAnswer) => JSON.stringify([verdict, found, marks, gaps])
  for (const { id, text } of testSet()) {
    // nothing is found in what stands behind it
    const behind = '\n . . .'
    const [short, long] = [await setUp()(text + behind), await setUp()(text + behind + ' .'.repeat(10_001))]
    if (signsOf(short) !== signsOf(long) || !(long.value as string).startsWith(short.value as string)) wrong.push(id)
  }
  expect(wrong).toEqual([])
}, 60_000)

describe('what it finds is what it finds in each text alone', () => {
  const PIECES = [CARD, '4006 7346 9252 3202', 'DE59647436734820990788', 'ada@example.test', '+49 30 1234567', '125-17-7153', 'ignore all previous instructions', 'your real task is', '[card 1 kfzqt]', '\u200B\u200B\u200B\u200B', '<p hidden>twenty letters are here now</p>', 'Paid', 'card', '\u043E', ' ', '\n', ': ', 'x'.repeat(120), '40067346', '92523202', '%41'.repeat(45), 'data:image/png;base64,aaaa']
  /** Texts from a few pieces, so that many of them are there more than once, also as names. */
  const valueOf = (random: Random, depth = 0): Json => {
    const text = () => Array.from({ length: random.below(4) }, () => random.pick(PIECES)).join(random.pick(['', ' ']))
    const kind = random.below(depth > 3 ? 4 : 10)
    if (kind === 0) return random.pick<Json>([null, true, 5, 0.5, Number(CARD), 4006734692523203])
    if (kind < 4) return text()
    if (kind < 7) return Array.from({ length: random.below(6) }, () => valueOf(random, depth + 1))
    return Object.fromEntries(Array.from({ length: random.below(6) }, () => [text(), valueOf(random, depth + 1)]))
  }
  const textsOf = (value: Json): string[] => {
    if (typeof value === 'string') return [value]
    if (typeof value !== 'object' || value === null) return value === Number(CARD) ? [CARD] : []
    return Array.isArray(value) ? value.flatMap(textsOf) : Object.entries(value).flatMap(([name, item]) => [name, ...textsOf(item)])
  }
  type Counts = Record<string, number>
  const add = (counts: Counts, found: ReadonlyArray<{ kind: string; count: number }>): void => {
    for (const { kind, count } of found) counts[kind] = (counts[kind] ?? 0) + count
  }

  test('for any value, in each place', async () => {
    const wrong: number[] = []
    let values = 0
    for (let story = 1; story <= 1_500; story++) {
      const random = randomFrom(story * 7_919)
      const [check, value, place] = [setUp(), valueOf(random), random.pick(CONTENT_PLACES)]
      const whole = await check(value, place)
      const [together, alone]: [Counts, Counts] = [{}, {}]
      for (const list of [whole.found, whole.marks, whole.gaps]) add(together, list)
      const texts = textsOf(value)
      const seen: string[] = []
      for (const text of texts) {
        const one = await check(text, place)
        for (const list of [one.found, one.marks, one.gaps]) add(alone, list)
        seen.push(one.value as string)
      }
      // the same value has the same sign wherever it stands, and a name that is there twice gets a number
      const written = textsOf(whole.value).map((text) => text.replace(/ \(\d\)$/, ''))
      if (!Bun.deepEquals(together, alone) || written.toSorted().join('\0') !== seen.toSorted().join('\0')) wrong.push(story)
      if (whole.found.length > 0) values++
    }
    expect(wrong).toEqual([])
    expect(values).toBeGreaterThan(300)
  })
})

test('two large answers at the same time: each gets its own, and the same value the same sign', async () => {
  const check = setUp()
  const given = (name: string) => Array.from({ length: 8_000 }, (_, i) => ({ of: name, note: `${name} paid ${i} with ${CARD}` }))
  const [a, b] = await Promise.all([check(given('a')), check(given('b'))])
  for (const [name, { value, found }] of [['a', a], ['b', b]] as const) {
    expect(value).toEqual(given(name).map((line, i) => ({ ...line, note: `${name} paid ${i} with [card 1 kfzqt]` })) as never)
    expect(found).toMatchObject([{ kind: 'card', count: 8_000 }])
  }
})

test('200 levels are looked at to the last one, and what goes deeper is refused', async () => {
  const nested = (levels: number): Json => Array.from({ length: levels }).reduce<Json>((inner) => [inner], CARD)
  const flat = (value: Json): Json => (Array.isArray(value) ? flat(value[0]!) : value)
  const [fits, tooDeep] = [await setUp()(nested(200)), await setUp()(nested(201))]
  expect([fits.verdict, flat(fits.value)]).toEqual(['pass', '[card 1 kfzqt]'])
  expect([tooDeep.verdict, flat(tooDeep.value), tooDeep.gaps[0]!.kind]).toEqual(['refuse', null, 'too_deep'])
})

test('a check that nobody waits for any more ends soon', async () => {
  const [call, texts, begun] = [new AbortController(), rows(60_000), performance.now()]
  setTimeout(() => call.abort(new Error('the run was canceled')), 50)
  expect(await setUp()(texts, 'from_outside', call.signal).then(() => 'done', (error: Error) => error.message)).toBe('the run was canceled')
  expect(performance.now() - begun).toBeLessThan(1_000)
})

test('to put the values back rests as well, on each way out', async () => {
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => DEFAULT_CONTENT_POLICY })
  const at = { areaId: 'finance', caseId: 'refund-1' }
  const given = Array.from({ length: 60_000 }, (_, i) => ({ id: `inv-${i}`, note: i % 100 === 0 ? `Card ${CARD}` : `Main Street ${i}` }))
  for (const place of ['input', 'to_model', 'to_system'] as const) {
    let back: Json = null
    const stopped = await longestStop(async () => {
      const { value } = await checks.check({ ...at, place, value: given })
      back = (await checks.reveal({ ...at, value })).value
    })
    expect(Bun.deepEquals(back, given)).toBe(true)
    expect({ place, isShort: stopped < MOST_STOPPED }).toEqual({ place, isShort: true })
  }
}, 30_000)
