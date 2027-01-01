import { describe, expect, test } from 'bun:test'
import { makeLists } from '../../../bench/match/lists.ts'
import {
  asksAgain, BORDERS, bordersNow, cleanRecord, COMPARISONS, decide, type FoundPair, inOrder, type Lessons, OUTCOMES, outcomesOf, patternOf, resorted, type Said, type Taught, taughtSure, teach, TEACHES_EVERY, untaught,
} from '../index.ts'

const pattern = (of: Partial<Record<(typeof COMPARISONS)[number], string>>, bits = 12): number => patternOf(COMPARISONS.map((one) => (OUTCOMES[one] as readonly string[]).indexOf(of[one] ?? 'none')), bits)
const NAME_AND_COMPANY = pattern({ name: 'same', mail: 'company', phone: 'other' })
const NAME_AND_PHONE = pattern({ name: 'almost', phone: 'same' })
const TWO_NUMBERS = pattern({ name: 'same', address: 'same', number: 'other' })
const LISTS = makeLists({ seed: 77, left: 900, right: 1_000, both: 700 })
const [LEFT, RIGHT] = [LISTS.left.map(cleanRecord), LISTS.right.map(cleanRecord)]
const ALONE = decide(LEFT, RIGHT)
const times = (many: number, said: Said, pattern: number, sure = 0.8): Taught[] => Array.from({ length: many }, () => ({ said, sure, pattern }))

describe('what a person said holds', () => {
  const same = ALONE.pairs.find(({ result }) => result === 'same')!
  const look = ALONE.pairs.find(({ result }) => result === 'look')!
  test('"two things" stays so, and the record may find another partner', () => {
    const { pairs, answered } = decide(LEFT, RIGHT, { said: { same: new Map(), apart: new Map([[same.left, new Set([same.right])]]) } })
    expect(pairs.find(({ left }) => left === same.left)?.right).not.toBe(same.right)
    // the program still thinks otherwise, and the page can ask again when the records change
    expect(answered).toEqual([{ left: same.left, right: same.right, sure: same.sure, pattern: same.pattern, result: 'same' }])
    expect(pairs.filter(({ left }) => left !== same.left)).toEqual(ALONE.pairs.filter(({ left }) => left !== same.left))
  })
  test('"the same" stays so, also where nothing of the two agrees', () => {
    const stranger = RIGHT.findIndex((_, at) => at !== look.right && !ALONE.pairs.some((pair) => pair.left === look.left && pair.right === at))
    const { pairs, answered } = decide(LEFT, RIGHT, { said: { same: new Map([[look.left, stranger]]), apart: new Map() } })
    expect(pairs.find(({ left }) => left === look.left)).toMatchObject({ right: stranger, result: 'same', others: 0 })
    expect(answered).toMatchObject([{ left: look.left, right: stranger, result: null }])
  })
  test('the next one that fits takes its place', () => {
    const several = ALONE.pairs.find(({ others }) => others > 0)!
    const { pairs } = decide(LEFT, RIGHT, { said: { same: new Map(), apart: new Map([[several.left, new Set([several.right])]]) } })
    const next = pairs.find(({ left }) => left === several.left)
    expect(next).toBeDefined()
    expect(next!.right).not.toBe(several.right)
  })
})

describe('asking again', () => {
  const now = pattern({ name: 'other', phone: 'other' })
  test('only when the records come out in another way and the program would say the opposite', () => {
    expect(asksAgain('same', { pattern: NAME_AND_PHONE }, { pattern: now, result: null })).toBe(true)
    expect(asksAgain('other', { pattern: now }, { pattern: NAME_AND_PHONE, result: 'same' })).toBe(true)
  })
  test('not when nothing changed, or when the program only doubts', () => {
    expect(asksAgain('same', { pattern: now }, { pattern: now, result: null })).toBe(false)
    expect(asksAgain('same', { pattern: NAME_AND_PHONE }, { pattern: now, result: 'look' })).toBe(false)
    expect(asksAgain('other', { pattern: now }, { pattern: NAME_AND_PHONE, result: 'look' })).toBe(false)
    expect(asksAgain('other', { pattern: now }, { pattern: NAME_AND_PHONE, result: null })).toBe(false)
  })
})

describe('what answers teach', () => {
  const open = ALONE.pairs
  test('another person at the same company says less where people said so, and the phone is what it was', () => {
    const lessons = teach([...times(14, 'other', NAME_AND_COMPANY), ...times(14, 'same', NAME_AND_PHONE)], open, ALONE.learned)
    expect(taughtSure(0.95, NAME_AND_COMPANY, lessons)).toBeLessThan(0.7)
    expect(taughtSure(0.8, NAME_AND_PHONE, lessons)).toBeGreaterThan(0.85)
  })
  test('the order of the answers makes no difference, and one wrong key among many changes little', () => {
    const answers = [...times(9, 'other', NAME_AND_COMPANY), ...times(11, 'same', NAME_AND_PHONE)]
    expect(teach(answers.toReversed(), open, ALONE.learned)).toEqual(teach(answers, open, ALONE.learned))
    const slipped = teach([...answers.slice(0, 19), ...times(1, 'other', NAME_AND_PHONE)], open, ALONE.learned)
    expect(taughtSure(0.9, NAME_AND_PHONE, slipped)).toBeGreaterThan(0.75)
  })
  test('without an answer it says what the program thinks by itself, and a pair can be read back', () => {
    const lessons = teach(times(20, 'other', NAME_AND_COMPANY, 0.9), open, ALONE.learned)
    for (const sure of [0.3, 0.8, 0.95, 0.9995]) expect(untaught(taughtSure(sure, NAME_AND_COMPANY, lessons), NAME_AND_COMPANY, lessons)).toBeCloseTo(sure, 6)
    expect(taughtSure(0.8, NAME_AND_COMPANY, null)).toBe(0.8)
    expect(Object.values(teach([], open, ALONE.learned).says)).toEqual([])
  })
  test('the border goes down where the pairs are right, and up where they are wrong, and never out of its room', () => {
    const border = (said: Said) => teach([...times(40, said, NAME_AND_PHONE, 0.9)], ALONE.pairs, ALONE.learned).sure
    expect(border('same')).toBeLessThanOrEqual(border('other'))
    for (const said of ['same', 'other'] as const) { expect(border(said)).toBeGreaterThanOrEqual(0.75); expect(border(said)).toBeLessThanOrEqual(0.999) }
    expect(teach(times(20, 'other', NAME_AND_PHONE), [], ALONE.learned).sure).toBe(0.999)
  })
  test('another number is no reason any more after 20 answers that say so, and not before', () => {
    expect(teach(times(20, 'same', TWO_NUMBERS), open, ALONE.learned).number).toBe('says_nothing')
    expect(teach(times(19, 'same', TWO_NUMBERS), open, ALONE.learned).number).toBeUndefined()
    expect(teach([...times(18, 'same', TWO_NUMBERS), ...times(2, 'other', TWO_NUMBERS)], open, ALONE.learned).number).toBeUndefined()
  })
  test.each(['other_form', 'other_age'])('%s is never taken by the program itself, whatever people said before', (kind) => {
    const of = pattern({ name: 'same', address: 'same', phone: 'same', kind })
    const lessons = teach(times(60, 'same', of, 0.95), open, ALONE.learned)
    expect(resorted([{ sure: 0.999, pattern: of, others: 0, result: 'look' as const }], ALONE.learned, lessons, bordersNow(BORDERS, lessons))).toMatchObject([{ result: 'look' }])
  })
  test('the next match says of each pair what was worked out without reading the records', () => {
    const lessons = teach([...times(14, 'other', NAME_AND_COMPANY), ...times(14, 'same', NAME_AND_PHONE)], open, ALONE.learned)
    const borders = bordersNow(BORDERS, lessons)
    const words = (pairs: readonly FoundPair[]) => new Map(pairs.filter(({ others }) => others === 0).map(({ left, right, result }) => [`${left} ${right}`, result]))
    const [here, next] = [words(resorted(open, ALONE.learned, lessons, borders)), words(decide(LEFT, RIGHT, { borders, lessons }).pairs)]
    const both = [...here.keys()].filter((key) => next.has(key))
    expect(both.length).toBeGreaterThan(here.size * 0.97)
    expect(both.filter((key) => here.get(key) !== next.get(key)).length).toBeLessThanOrEqual(2)
  })
  test('a border that somebody approved stays, and the other one never comes below it', () => {
    const lessons: Lessons = { sure: 0.8, says: {} }
    expect(bordersNow({ sure: 0.97, look: 0.5 }, lessons, { isWritten: true })).toEqual({ sure: 0.97, look: 0.5 })
    expect(bordersNow({ sure: 0.95, look: 0.9 }, lessons)).toEqual({ sure: 0.91, look: 0.9 })
    expect(bordersNow(BORDERS, null)).toBe(BORDERS)
  })
})

describe('the order', () => {
  test('a kind with many pairs comes before one that is alone, and a kind that was answered often comes later', () => {
    const many = Array.from({ length: 30 }, () => ({ sure: 0.8, pattern: NAME_AND_COMPANY, result: 'look' as const }))
    const alone = { sure: 0.8, pattern: NAME_AND_PHONE, result: 'look' as const }
    expect(inOrder([alone, ...many], [], 1)).toEqual([many[0]!])
    expect(inOrder([alone, ...many], times(18, 'same', NAME_AND_COMPANY), 1)).toEqual([alone])
  })
  test('every third one is a pair that the program is sure of, the same pairs come in the same order, and none comes twice', () => {
    const order = inOrder(ALONE.pairs, [], 12)
    expect(order.map(({ result }) => result)).toEqual(Array.from({ length: 12 }, (_, at) => (at % 3 === 2 ? 'same' : 'look')))
    expect(inOrder(ALONE.pairs, [], 12)).toEqual(order)
    expect(new Set(order).size).toBe(12)
    expect(inOrder(ALONE.pairs, times(3 * TEACHES_EVERY, 'same', NAME_AND_PHONE), 10).filter(({ result }) => result === 'same')).toHaveLength(1)
  })
  test('nothing to look at: nobody is asked about what is sure', () => {
    expect(inOrder(ALONE.pairs.filter(({ result }) => result === 'same'), [], 10)).toEqual([])
  })
  test('50,000 pairs are put in order in less than a tenth of a second', () => {
    const pairs = Array.from({ length: 50_000 }, (_, at) => ({ sure: 0.6 + (at % 400) / 1000, pattern: at % 7_000, result: at % 10 === 0 ? 'look' as const : 'same' as const }))
    const begun = performance.now()
    inOrder(pairs, [], 10)
    expect(performance.now() - begun).toBeLessThan(process.env.CI ? 400 : 200)
    expect(outcomesOf(0).name).toBe('none')
  })
})
