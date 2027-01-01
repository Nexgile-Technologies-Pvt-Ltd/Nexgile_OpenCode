/**
 * What people say about pairs, and what the program makes of it (ONE-4, docs/agents/matching.md). Pure.
 *
 * - What a person said holds. No later match changes it. When the two records say something else since then, the page asks again (`asksAgain`), and until somebody answers it still holds.
 * - After each `TEACHES_EVERY` answers it is worked out again how much each thing that agrees or differs says in these lists, and from where on a pair is sure (`teach`).
 * - Whoever looks sees those first whose answer teaches the most (`inOrder`). Some of them are pairs that the program is sure of, because nobody would find its mistakes otherwise.
 */
import { type Borders, doubtOf } from './decide.ts'
import { COMPARISONS, MOST_BITS, OUTCOMES, PATTERNS, readPattern } from './fields.ts'
import type { Learned } from './learn.ts'

/** `same`: one thing. `other`: two things. */
export type Said = 'same' | 'other'
/** An answer, and how the program had seen the pair. No key and no value of a record. */
export interface Taught {
  said: Said
  /** How sure the program was by itself, without what people taught it (`untaught`). */
  sure: number
  pattern: number
}
export interface Lessons {
  /** From here on a pair is sure. */
  sure: number
  /** What agrees or differs says so much more in these lists, or less, than the program thinks by itself: `mail:company`, in steps of the logarithm of the odds. `all`: for every pair. */
  says: Readonly<Record<string, number>>
  /** Another number of their own is no reason to look at a pair: in these lists somebody types them wrong. */
  number?: 'says_nothing'
}

/** After so many answers it is worked out again. */
export const TEACHES_EVERY = 20
/** Of 1,000 sure pairs about three may be wrong. With less than that, 99 of 100 were right on all made-up lists after 40 answers (bench/match/teach.ts), and not with more. */
const AIM = 0.997
/** The border goes no further down or up than this, whatever people say. */
const [LEAST, MOST] = [0.75, 0.999]
/** So many times somebody has to be asked about pairs with two numbers, and nearly all of them have to be one thing, before such a number is no reason any more. */
const [NUMBERS_ASKED, NUMBERS_SAME] = [20, 0.95]
/** How far an answer may move what the program thought, in steps of the logarithm of the odds. */
const USUAL_STEP = 1

/** Nobody is surer than 9,999 of 10,000, so that an answer can still change it. */
const logit = (share: number): number => { const inside = Math.min(1 - 1e-4, Math.max(1e-4, share)); return Math.log(inside / (1 - inside)) }
const shareOf = (at: number): number => 1 / (1 + Math.exp(-at))

/** How a pair came out, without how rare its name is. */
const kindOf = (pattern: number): number => pattern % (PATTERNS / (MOST_BITS + 1))
const named = new Map<number, readonly string[]>()
/** What agrees or differs in a pair: the parts of `says` that are about it. */
function partsOf(pattern: number): readonly string[] {
  const kind = kindOf(pattern)
  let parts = named.get(kind)
  if (!parts) {
    const levels: number[] = []
    readPattern(pattern, levels)
    named.set(kind, (parts = ['all', ...COMPARISONS.flatMap((one, at) => (levels[at] === 0 ? [] : [`${one}:${OUTCOMES[one][levels[at]!]}`]))]))
  }
  return parts
}
/** So much more or less a pair says than the program thinks by itself, in steps of the logarithm of the odds. */
export const lessonOf = (lessons: Lessons | null | undefined, pattern: number): number => (lessons ? partsOf(pattern).reduce((sum, part) => sum + (lessons.says[part] ?? 0), 0) : 0)
/** How sure a pair is with what people taught, and without it again. */
export const taughtSure = (sure: number, pattern: number, lessons: Lessons | null): number => (lessons ? shareOf(logit(sure) + lessonOf(lessons, pattern)) : sure)
export const untaught = (sure: number, pattern: number, lessons: Lessons | null): number => (lessons ? shareOf(logit(sure) - lessonOf(lessons, pattern)) : sure)

/** The borders that hold now. What somebody has written into the match and approved stays as it is. */
export function bordersNow(borders: Borders, lessons: Lessons | null, { isWritten = false } = {}): Borders {
  if (!lessons) return borders
  return { ...borders, ...(!isWritten && { sure: Math.max(lessons.sure, Math.min(MOST, borders.look + 0.01)) }), ...(lessons.number && { number: lessons.number }) }
}

/** What all answers about two lists teach. `open`: the pairs about which nobody has said anything, as the program sees them by itself. The order of the answers makes no difference. */
export function teach(answers: readonly Taught[], open: ReadonlyArray<Omit<Taught, 'said'>>, learned: Learned): Lessons {
  const about = answers.map(({ said, sure, pattern }) => ({ is: said === 'same' ? 1 : 0, at: logit(sure), parts: partsOf(pattern) }))
  const says: Record<string, number> = {}
  const weight = 1 / USUAL_STEP ** 2
  for (let round = 0; round < 60; round++) {
    const moves = new Map<string, [by: number, held: number]>()
    for (const { is, at, parts } of about) {
      const now = shareOf(parts.reduce((sum, part) => sum + (says[part] ?? 0), at))
      for (const part of parts) {
        const move = moves.get(part) ?? [0, weight]
        move[0] += is - now
        move[1] += Math.max(0.02, now * (1 - now)) * parts.length
        moves.set(part, move)
      }
    }
    for (const [part, [by, held]] of moves) { const was = says[part] ?? 0; says[part] = was + (by - was * weight) / held }
  }
  for (const part of Object.keys(says)) says[part] = Math.round(says[part]! * 1000) / 1000

  const numbers = answers.filter(({ pattern }) => partsOf(pattern).includes('number:other'))
  const number = numbers.length >= NUMBERS_ASKED && numbers.filter(({ said }) => said === 'same').length / numbers.length >= NUMBERS_SAME ? { number: 'says_nothing' as const } : {}
  const lessons = { sure: MOST, says, ...number }
  // as low as it can be, as long as so few of all pairs above it are wrong
  const sures = open.flatMap(({ sure, pattern }) => (doubtOf(pattern, 1, learned, { sure: 0, look: 0, ...number }) === null ? [taughtSure(sure, pattern, lessons)] : [])).sort((a, b) => b - a)
  let [wrong, border] = [0, MOST]
  sures.forEach((sure, at) => {
    wrong += 1 - sure
    if (wrong / (at + 1) <= 1 - AIM && sure < border) border = Math.max(LEAST, sure)
  })
  return { ...lessons, sure: Math.floor(border * 1000) / 1000 }
}

/** The same pairs with what people taught, without reading a record again. `alone`: as the program sees them by itself. What is two things now is not among them. */
export function resorted<P extends { sure: number; pattern: number; others: number; result: 'same' | 'look' }>(alone: readonly P[], learned: Learned, lessons: Lessons, borders: Borders): P[] {
  return alone.flatMap((pair) => {
    const sure = taughtSure(pair.sure, pair.pattern, lessons)
    // one of several that fit is less sure than each of them would be alone, and somebody has to choose
    if (sure < borders.look && pair.others === 0) return []
    return [{ ...pair, sure, result: doubtOf(pair.pattern, sure, learned, borders) === null ? 'same' as const : 'look' as const }]
  })
}

/**
 * Whether somebody is asked once more about a pair that they have answered: the two records come out in another way than then, and the program would say the opposite now. `now.result`
 * null: two things.
 */
export const asksAgain = (said: Said, then: Pick<Taught, 'pattern'>, now: { pattern: number; result: 'same' | 'look' | null }): boolean =>
  now.pattern !== then.pattern && (said === 'same' ? now.result === null : now.result === 'same')

/** Every third one is a pair that the program is sure of, until it was taught three times, and then every tenth one. */
const checksEvery = (answers: number): number => (answers < 3 * TEACHES_EVERY ? 3 : 10)

/** The next pairs at which somebody should look, those first whose answer teaches the most: open questions of a kind with many pairs and few answers. The same pairs come in the same order. */
export function inOrder<P extends { sure: number; pattern: number; result: 'same' | 'look' }>(open: readonly P[], answers: ReadonlyArray<Pick<Taught, 'pattern'>>, most: number): P[] {
  const [ofKind, asked] = [new Map<number, number>(), new Map<number, number>()]
  for (const { sure, pattern } of open) if (sure < 0.999) ofKind.set(kindOf(pattern), (ofKind.get(kindOf(pattern)) ?? 0) + 1)
  for (const { pattern } of answers) asked.set(kindOf(pattern), (asked.get(kindOf(pattern)) ?? 0) + 1)
  const teaches = ({ sure, pattern }: P): number => ((sure * (1 - sure) + 0.002) * Math.sqrt(ofKind.get(kindOf(pattern)) ?? 1)) / (1 + (asked.get(kindOf(pattern)) ?? 0))
  const left = { look: new Set(open.filter(({ result }) => result === 'look')), same: new Set(open.filter(({ result }) => result === 'same')) }
  const order: P[] = []
  while (order.length < most && left.look.size > 0) {
    const at = answers.length + order.length
    const from = left.same.size > 0 && at % checksEvery(at) === checksEvery(at) - 1 ? left.same : left.look
    let [best, its]: [P | null, number] = [null, -1]
    for (const pair of from) { const worth = teaches(pair); if (worth > its) [best, its] = [pair, worth] }
    from.delete(best!)
    asked.set(kindOf(best!.pattern), (asked.get(kindOf(best!.pattern)) ?? 0) + 1)
    order.push(best!)
  }
  return order
}
