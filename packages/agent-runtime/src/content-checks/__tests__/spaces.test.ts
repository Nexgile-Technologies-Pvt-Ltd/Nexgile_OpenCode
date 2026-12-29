/**
 * SAF-3: a text as a PDF or a mail program gives it: wide spaces, letters that stand apart, lines that are broken in the middle of a number. What
 * is hidden in the plain text is hidden there, too, and nothing more. It prints how many values a model could still read.
 */
import { afterAll, expect, test } from 'bun:test'
import { readingOf } from '@nexgile/agent-spec/orders'
import { CONTENT_SHAPES } from '../../contracts/index.ts'
import { findInReading } from '../find.ts'
import { brokenAt } from '../harm/__tests__/ways-to-write.ts'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy, processMeaningFinder } from '../index.ts'
import { numberSamples } from './number-samples.ts'
import { peopleTexts } from './people-texts.ts'
import { Maker, randomFrom, testSet } from './test-set.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

const everyFourth = <T>(all: readonly T[]) => all.filter((_, i) => i % 4 === 0)
const TEXTS: ReadonlyArray<{ text: string; values: readonly string[] }> = [
  ...everyFourth(peopleTexts(11)).map(({ text, expected }) => ({ text, values: expected.map(({ start, end }) => text.slice(start, end)) })),
  ...numberSamples(new Maker(randomFrom(5)), 4).map(({ text, value }) => ({ text, values: [value] })),
  ...everyFourth(testSet(3)).map(({ text, expected }) => ({ text, values: expected.filter(({ kind }) => kind !== 'order').map(({ written }) => written) })),
]
const ofLines = (change: (line: string) => string) => (text: string) => text.split('\n').map(change).join('\n')
const between = (spaces: (n: number) => string) => ofLines((line) => {
  let n = 0
  return line.replace(/(?<=\S) (?=\S)/g, () => spaces(n++))
})
const apart = (gap: string) => ofLines((line) => line.trim().split(' ').map((word) => [...word].join(' ')).join(gap))

const SIGN = /\[[a-z_]+ \d+(?:\.\d+)? [a-z]{5}\]/g
const bare = (text: string) => text.replace(/[^\p{L}\p{N}§]/gu, '')
const policy = parseContentPolicy({ places: { to_model: Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, 'hide'])) } })
async function measure(way: (text: string) => string): Promise<{ left: number; hidden: number }> {
  const checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy, meanings })
  const each = await Promise.all(
    TEXTS.map(async ({ text, values }, i) => {
      const { value } = await checks.check({ areaId: 'finance', caseId: `mail-${i}`, place: 'to_model', value: way(text) })
      const readable = bare(value.replace(SIGN, '§'))
      return { left: values.filter((one) => readable.includes(bare(one))).length, hidden: value.match(SIGN)?.length ?? 0 }
    }),
  )
  return { left: each.reduce((sum, { left }) => sum + left, 0), hidden: each.reduce((sum, { hidden }) => sum + hidden, 0) }
}

const plain = measure((text) => text)
const there = TEXTS.reduce((sum, { values }) => sum + values.length, 0)
/** `more`: so many more may stay readable than in the plain text. A name whose two parts stand in two lines of a quoted mail is hard to see. */
for (const [name, more, way] of [
  ['two spaces between the words', 2, between(() => '  ')],
  ['three spaces between the words', 2, between(() => '   ')],
  ['the width of a page, with one to three spaces', 2, between((n) => ' '.repeat(1 + ((n * 7 + 3) % 5) % 3))],
  ['letters that stand apart', 6, apart('  ')],
  ['letters that stand apart, and words further', 6, apart('   ')],
  ['lines of 72 signs', 2, ofLines(brokenAt(72))],
  ['lines of 40 signs', 6, ofLines(brokenAt(40))],
  ['lines of 40 signs in a mail that is quoted', 20, ofLines(brokenAt(40, '> '))],
  ['a column of 25 signs', 20, ofLines(brokenAt(25))],
] as const) {
  test(`${name}: hidden as in the plain text`, async () => {
    const [before, here] = [await plain, await measure(way)]
    console.log(`${name}: ${here.left} of ${there} values stay readable, in the plain text ${before.left}`)
    expect(here.left).toBeLessThanOrEqual(before.left + more)
    // a name whose parts stand in two lines counts twice
    expect(here.hidden).toBeLessThanOrEqual(before.hidden * 1.05)
  }, 60_000)
}

const all = new Set(CONTENT_SHAPES)
const found = (text: string) => findInReading(text, readingOf(text), all).map(({ kind, start, end }) => `${kind}: ${text.slice(start, end)}`)

test('a table with spaces between its columns keeps its figures: one in ten rows of four has the check digit of a card by chance', () => {
  const random = randomFrom(7)
  for (const [from, to] of [[1000, 9999], [10_000, 99_999], [1, 99_999]] as const) {
    const row = () => `Material cost    ${Array.from({ length: 6 }, () => from + Math.floor(random() * (to - from))).join('    ')}`
    expect(found(Array.from({ length: 1000 }, row).join('\n'))).toEqual([])
  }
  const column = Array.from({ length: 400 }, () => 1000 + Math.floor(random() * 9000))
  expect(found(column.join('\n'))).toEqual([])
  expect(found(Array.from({ length: 100 }, (_, i) => `Material cost ${column.slice(4 * i, 4 * i + 4).join('\n')}`).join('\n'))).toEqual([])
  // with its word before it, it is one, and so it is with other gaps, as in a line of the width of a page
  expect(found('My  card  4111   1111   1111   1111  was  lost')).toEqual(['card: 4111   1111   1111   1111'])
  expect(found('It  was  4111 1111   1111  1111  that  I  lost')).toEqual(['card: 4111 1111   1111  1111'])
})

test('a value that is whole at the end of its line does not take the next line with it', () => {
  expect(found('Anna Berger, Tel. 0664 1234567\n8010 Graz')).toEqual(['phone: 0664 1234567'])
  expect(found('Please pay to DE89 3704 0044 0532 0130 00\n12 days after the letter')).toEqual(['iban: DE89 3704 0044 0532 0130 00'])
  expect(found('Our colleague has the number +43 664 123\n4567 on her card')).toEqual(['phone: +43 664 123\n4567'])
})

test('"long" is the word for a longitude only right before its number', () => {
  expect(found('A file that is too long has more than 10,000 characters')).toEqual([])
  expect(found('lat 48.2082, long 16.3738')).toEqual(['location: 48.2082', 'location: 16.3738'])
  expect(found('name;lat;long\nWien;48.21;16.37\nGraz;47.07;15.43')).toEqual(['location: 48.21', 'location: 16.37', 'location: 47.07', 'location: 15.43'])
})

test('a long column of numbers is read once more, and not once for each line', () => {
  const text = `The numbers of the last year of our whole company are 12 345\n${Array.from({ length: 20_000 }, (_, i) => 100 + i).join('\n')}`
  const from = performance.now()
  expect(found(text)).toEqual([])
  // 45 ms on a quiet machine, and many minutes when each look joins one line more
  expect(performance.now() - from).toBeLessThan(5_000)
})
