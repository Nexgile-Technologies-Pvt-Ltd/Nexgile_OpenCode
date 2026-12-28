/**
 * OLD-4, the pure parts: when two differences are the same one and how one stands (`known.ts`), which rules of the code are still to be
 * looked for (`sort-rules.ts`), what is technical code (`rules.ts`), and the page that a statement is on (`texts.ts`).
 */
import { describe, expect, test } from 'bun:test'
import type { OpenPointState } from '@nexgile/platform-client'
import { textKey } from '@nexgile/spec-model'
import { bySentence, isSameDifference, isSettledThere, standOf, type Decided, type PointOfDifference, type Sides } from '../known.ts'
import { isTechnical } from '../rules.ts'
import { filesToSearch, nextRules, ruleRunsLeft, rulesLeft, sortRules, type ComparedFile, type KnownRule, type RuleNow } from '../sort-rules.ts'

const said = (oldKeys: string[], nowKeys: string[]): Sides => ({ oldKeys, nowSide: 'said', nowKeys })
const code = (oldKeys: string[], nowKeys: string[] = []): Sides => ({ oldKeys, nowSide: nowKeys.length > 0 ? 'code' : 'none', nowKeys })

describe('the same difference', () => {
  test('both sides say the same, or one of them was quoted with a sentence more', () => {
    expect(isSameDifference(said(['a'], ['x']), said(['a'], ['x']))).toBe(true)
    expect(isSameDifference(said(['a', 'b'], ['x']), said(['a'], ['x', 'y']))).toBe(true)
    const one = said(['a', 'b'], ['x'])
    for (const other of [said(['c'], ['x']), said(['a', 'c'], ['x']), said(['a'], ['y']), said([], ['x']), code(['a']), code(['a'], ['x'])]) expect([other, isSameDifference(one, other), isSameDifference(other, one)]).toEqual([other, false, false])
  })
  test('a statement that no document has is the same one whether the lines of code were found or not, but not with other lines', () => {
    expect(isSameDifference(code(['a']), code(['a'], ['l1']))).toBe(true)
    expect(isSameDifference(code(['a'], ['l1']), code(['a'], ['l1', 'l2']))).toBe(true)
    expect(isSameDifference(code(['a'], ['l1']), code(['a'], ['l2']))).toBe(false)
    expect(isSameDifference(code(['a']), code(['b']))).toBe(false)
  })
  test('a rule that no file has is known by its words', () => {
    expect(isSameDifference(said([], ['x']), said([], ['x']))).toBe(true)
    // of a sentence that nobody found nothing is known
    expect(isSameDifference(said(['a'], []), said(['a'], ['x']))).toBe(false)
    expect(isSameDifference(said([], ['x']), said([], ['y']))).toBe(false)
  })
  test('of many, those that share a sentence, in their order, and none that could be missed', () => {
    const all = [said(['a'], ['x']), said(['b'], ['x']), said(['b', 'a'], ['y']), said([], ['x']), code(['a']), said([], ['y', 'x'])]
    const find = bySentence(all)
    expect(find(said(['a', 'b'], ['x']))).toEqual([all[0]!, all[1]!, all[2]!, all[4]!])
    expect(find(said([], ['x']))).toEqual([all[3]!, all[5]!])
    expect(find(said(['none'], ['x']))).toEqual([])
    for (const d of all) expect(find(d).filter((x) => isSameDifference(x, d))).toEqual(all.filter((x) => isSameDifference(x, d)))
  })
})

describe('how it stands', () => {
  const d = said(['a'], ['x'])
  const decision = (more: Partial<Decided> = {}): Decided => ({ ...d, outcome: 'code', point: null, isOverruled: false, answer: null, ...more })
  const point = (state: OpenPointState, ...keys: string[]): PointOfDifference => ({ state, keys: new Set(keys) })
  const stand = (p: PointOfDifference | null, ...decisions: Decided[]) => {
    const { state, by } = standOf(d, p, decisions)
    return [state, by === null ? null : decisions.indexOf(by)]
  }

  test('nobody said anything: open, also while its point waits', () => {
    expect(stand(null)).toEqual(['open', null])
    expect(stand(point('proposed', 'a'))).toEqual(['open', null])
    expect(stand(null, decision(code(['b'])), decision(said(['a'], ['y'])))).toEqual(['open', null])
  })
  test('settled at its open point, for this very statement', () => {
    expect(stand(point('decided', 'a'))).toEqual(['decided', null])
    expect(stand(point('dismissed', 'a', 'b'))).toEqual(['decided', null])
    // the point is about another statement of another file
    expect(stand(point('decided', 'b'))).toEqual(['open', null])
    expect([isSettledThere(said([], ['x']), point('decided')), isSettledThere(d, null), isSettledThere(d, point('open', 'a'))]).toEqual([true, false, false])
    // who said it is the one whose decision counts
    expect(stand(point('decided', 'a'), decision({ point: 'decided' }))).toEqual(['decided', 0])
    expect(stand(point('decided', 'a'), decision({ point: 'decided', isOverruled: true }))).toEqual(['decided', null])
  })
  test('decided in the list: it holds as long as its point does', () => {
    expect(stand(null, decision())).toEqual(['decided', 0])
    expect(stand(point('decided', 'b'), decision({ outcome: 'handbook', point: 'decided' }))).toEqual(['decided', 0])
    // the point was opened again
    expect(stand(point('open', 'a'), decision({ point: 'open' }))).toEqual(['open', null])
    expect(stand(point('open', 'a'), decision({ point: 'proposed' }))).toEqual(['open', null])
    // an older one, without a point, still counts
    expect(stand(point('open', 'a'), decision({ point: 'open' }), decision())).toEqual(['decided', 1])
  })
  test('an expert is asked: about a rule, or with an open point', () => {
    const ask = (more: Partial<Decided>) => decision({ outcome: 'expert', ...more })
    expect(stand(null, ask({ answer: 'waiting' }))).toEqual(['asked', 0])
    expect(stand(null, ask({ point: 'open' }))).toEqual(['asked', 0])
    expect(stand(null, ask({ point: 'decided' }))).toEqual(['decided', 0])
    expect(stand(null, ask({ answer: 'confirmed' }))).toEqual(['decided', 0])
    // its open point still needs somebody who decides it
    expect(stand(point('proposed', 'a'), ask({ answer: 'confirmed' }))).toEqual(['open', 0])
    expect(stand(point('decided', 'b'), ask({ answer: 'confirmed' }))).toEqual(['decided', 0])
    for (const answer of ['corrected', 'rejected', 'unknown', 'not_mine', null] as const) expect(stand(null, ask({ answer }))).toEqual(['open', 0])
    // the newest says what holds
    expect(stand(null, ask({ answer: 'waiting' }), decision())).toEqual(['asked', 0])
    expect(stand(null, decision(), ask({ answer: 'waiting' }))).toEqual(['decided', 0])
  })
})

describe('the rules that are looked for', () => {
  const T = (n: number) => new Date(1_000 * n)
  const at = T(100)
  const known = (more: Partial<KnownRule> = {}): KnownRule => ({ id: 'k1', ruleId: 'r1', textKey: 'x', state: 'waiting', planFileId: null, version: null, tries: 0, error: null, run: null, lookedAt: null, ...more })
  const now = (more: Partial<RuleNow> = {}): RuleNow => ({ id: 'r1', textKey: 'x', differs: false, ...more })
  const file = (more: Partial<ComparedFile> = {}): ComparedFile => ({ id: 'f1', state: 'done', version: 1, comparedAt: T(10), copyOf: null, characters: 900, ...more })
  const sorted = (k: KnownRule | null, n: RuleNow | null = now(), files = [file()], isWorking = false) => {
    const { changed, gone, rules } = sortRules(k ? [k] : [], n ? [n] : [], files, { isWorking, at })
    // what is not written is what is known
    expect(rules.filter((r) => !changed.includes(r))).toEqual(rules.filter((r) => r === k))
    return { state: rules[0]?.state ?? null, isWritten: changed.length > 0, gone, row: rules[0] }
  }

  test('a new rule waits; one that a finding speaks of differs, and is not looked for', () => {
    expect(sorted(null)).toMatchObject({ state: 'waiting', isWritten: true, row: { id: null, lookedAt: null } })
    expect(sorted(null, now({ differs: true }))).toMatchObject({ state: 'differs', isWritten: true, row: { lookedAt: at } })
    expect(sorted(known({ state: 'differs', lookedAt: T(5) }), now({ differs: true }))).toMatchObject({ state: 'differs', isWritten: false })
    expect(sorted(known({ state: 'only_code', lookedAt: T(50) }), now({ differs: true }))).toMatchObject({ state: 'differs', isWritten: true, row: { id: 'k1' } })
    // the finding is gone with the words of its file
    expect(sorted(known({ state: 'differs', lookedAt: T(5) }))).toMatchObject({ state: 'waiting', isWritten: true, row: { id: 'k1', lookedAt: null } })
  })
  test('other words are another rule', () => {
    for (const state of ['same', 'differs', 'only_code', 'failed', 'waiting'] as const) expect(sorted(known({ state, textKey: 'before', tries: 2, planFileId: 'f1', version: 1, lookedAt: T(50) }))).toMatchObject({ state: 'waiting', isWritten: true, row: { id: 'k1', textKey: 'x', tries: 0, lookedAt: null } })
    expect(sorted(known({ state: 'differs', textKey: 'before', lookedAt: T(5) }), now({ differs: true }))).toMatchObject({ state: 'differs', isWritten: true, row: { textKey: 'x' } })
  })
  test('"the same" holds while its file has that version', () => {
    const same = known({ state: 'same', planFileId: 'f1', version: 1, lookedAt: T(50) })
    expect(sorted(same)).toMatchObject({ state: 'same', isWritten: false })
    for (const files of [[], [file({ version: 2 })], [file({ state: 'waiting' })], [file({ id: 'f2' })]]) expect(sorted(same, now(), files)).toMatchObject({ state: 'waiting', isWritten: true })
  })
  test('"no file speaks of it" holds until a file was compared later; then only those are looked through', () => {
    const only = known({ state: 'only_code', lookedAt: T(50), run: 2 })
    expect(sorted(only)).toMatchObject({ state: 'only_code', isWritten: false })
    expect(sorted(only, now(), [file(), file({ id: 'f2', comparedAt: T(60) })])).toMatchObject({ state: 'waiting', isWritten: true, row: { lookedAt: T(50), tries: 0 } })
    // not one that is not compared
    expect(sorted(only, now(), [file(), file({ id: 'f2', state: 'failed', comparedAt: T(60) }), file({ id: 'f3', comparedAt: null })])).toMatchObject({ state: 'only_code' })
    // a near-copy that came later: only one with words of its own is something to look through
    const copy = (characters: number) => file({ id: 'f2', comparedAt: T(60), copyOf: 'original', characters })
    expect(sorted(only, now(), [file(), copy(0)])).toMatchObject({ state: 'only_code' })
    expect(sorted(only, now(), [file(), copy(40)])).toMatchObject({ state: 'waiting' })
    expect(filesToSearch([{ lookedAt: null }], [file(), copy(0)]).map((f) => f.id)).toEqual(['f1'])
    expect(filesToSearch([{ lookedAt: T(50) }], [file(), file({ id: 'f2', comparedAt: T(60) }), file({ id: 'f3', state: 'waiting', comparedAt: T(60) })]).map((f) => f.id)).toEqual(['f2'])
    expect(filesToSearch([{ lookedAt: T(50) }, { lookedAt: null }], [file(), file({ id: 'f2', comparedAt: T(60) })]).map((f) => f.id)).toEqual(['f1', 'f2'])
  })
  test('one that a run looks for is left alone while the run works, and waits when it does not', () => {
    const looking = known({ state: 'looking', textKey: 'before', tries: 1 })
    expect(sorted(looking, now(), [file()], true)).toMatchObject({ state: 'looking', isWritten: false })
    expect(sorted(looking, null, [file()], true).gone).toEqual([])
    expect(sorted(looking, null).gone).toEqual(['k1'])
    expect(sorted(known({ state: 'looking', tries: 1 }))).toMatchObject({ state: 'waiting', isWritten: true, row: { tries: 1 } })
  })
  test('one that failed stays so, and a rule that is not there any more goes', () => {
    expect(sorted(known({ state: 'failed', tries: 3 }))).toMatchObject({ state: 'failed', isWritten: false })
    expect(sorted(known({ state: 'same' }), null).gone).toEqual(['k1'])
  })
  test('30 at a time, those that nobody looked for first, and fewer after a run that failed', () => {
    const rows = (n: number, more: Partial<KnownRule> = {}) => Array.from({ length: n }, (_, i) => known({ id: `${i}`, ...more }))
    expect(nextRules(rows(70)).map((r) => r.id)).toEqual(Array.from({ length: 30 }, (_, i) => `${i}`))
    expect(nextRules([...rows(3, { lookedAt: T(1) }), ...rows(2)])).toHaveLength(2)
    expect(nextRules(rows(3, { lookedAt: T(1) }))).toHaveLength(3)
    expect([nextRules(rows(70, { tries: 1 })).length, nextRules(rows(70, { tries: 2 })).length, nextRules([...rows(70, { tries: 1 }), ...rows(4)]).length]).toEqual([10, 3, 4])
    expect([nextRules([]), nextRules(rows(4, { state: 'failed' })), nextRules(rows(4, { state: 'looking' }))]).toEqual([[], [], []])
    expect([rulesLeft([...rows(2), ...rows(3, { state: 'looking' }), ...rows(4, { state: 'same' })]), ruleRunsLeft(0), ruleRunsLeft(30), ruleRunsLeft(31)]).toEqual([5, 0, 1, 2])
  })
})

describe('technical code', () => {
  const file = (whole: boolean, ...pieces: Array<[number, number]>) => new Map([['a.ts', { path: 'a.ts', whole, pieces: pieces.map(([lineFrom, lineTo]) => ({ lineFrom, lineTo })) }]]) as unknown as Parameters<typeof isTechnical>[1]
  const lines = (from: number, to: number, path = 'a.ts') => ({ path, from, to })

  test('a whole file, or each of the lines in a piece that is', () => {
    expect(isTechnical(lines(1, 900), file(true))).toBe(true)
    expect(isTechnical(lines(1, 9, 'b.ts'), file(true))).toBe(false)
    expect(isTechnical(lines(10, 20), file(false, [10, 20]))).toBe(true)
    // two pieces, one after the other, whatever their order
    expect(isTechnical(lines(12, 38), file(false, [21, 40], [10, 20]))).toBe(true)
    expect(isTechnical(lines(12, 38), file(false, [10, 25], [20, 40]))).toBe(true)
  })
  test('one line that is not makes it a rule of the business', () => {
    expect(isTechnical(lines(9, 20), file(false, [10, 20]))).toBe(false)
    expect(isTechnical(lines(10, 21), file(false, [10, 20]))).toBe(false)
    expect(isTechnical(lines(12, 38), file(false, [10, 20], [22, 40]))).toBe(false)
    expect(isTechnical(lines(1, 2), file(false))).toBe(false)
  })
})
