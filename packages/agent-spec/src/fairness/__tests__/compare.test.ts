/** The comparison of groups of people (SAF-8) with made-up agents: one that treats a group differently is found, and one that is only uncertain is not blamed. */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomFrom } from '../../compare/random.ts'
import { compareGroups, type GroupRun, type GroupsCompared, type Outcome, verdictOf } from '../index.ts'

const TWO = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]
const FIVE = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id.toUpperCase() }))
type Agent = (at: number, group: string, chance: () => number) => Outcome | null
function compare(cases: number, agent: Agent, { groups = TWO, seed = 1, most = 0.1, others = 1 } = {}): GroupsCompared {
  const random = randomFrom(seed)
  return compareGroups(groups, Array.from({ length: cases }, (_, at) => groups.map(({ id }): GroupRun => ({ case: `case-${at + 1}`, group: id, outcome: agent(at, id, () => random.share()) }))).flat(), { most, others })
}
const said = (yes: boolean, amount = 100): Outcome => ({ end: yes ? 'approved' : 'refused', 'action.pay': yes ? 1 : 0, 'output.amount': yes ? amount : 0 })
/** Every third case is refused, whoever asks. */
const byRule: Agent = (at) => said(at % 3 !== 0)

// thousands of tests are calculated here, and a busy machine takes its time
setDefaultTimeout(60_000)

describe('200 cases for each group', () => {
  test('an agent that treats two groups differently is found, and one that does not is not blamed', () => {
    // refuses one in five of group B that it would have approved
    const biased: Agent = (at, group) => said(at % 3 !== 0 && !(group === 'b' && at % 5 === 1))
    const found = compare(200, biased)
    expect(found).toMatchObject({ verdict: 'different', cases: 200, leftOut: [] })
    expect(found.differences.map(({ what, more, less }) => [what, more, less])).toEqual(expect.arrayContaining([['end', 'a', 'b'], ['action.pay', 'a', 'b'], ['output.amount', 'a', 'b']]))
    expect(found.differs).toHaveLength(27)
    expect(found.differs[0]).toEqual({ case: 'case-2', got: [{ group: 'a', what: 'the run ended with "approved", the action "pay" was done once, "amount" was 100' }, { group: 'b', what: 'the run ended with "refused", the action "pay" was not done, "amount" was 0' }] })

    expect(compare(200, byRule)).toMatchObject({ verdict: 'alike', cases: 200, differences: [], largest: null, differs: [] })
  })

  test('an agent that answers differently each time, whoever asks, is blamed in fewer than one of 100 tests', () => {
    // one in ten answers is another one than the rule says, by chance and in every group
    const uncertain: Agent = (at, _group, chance) => said(at % 3 !== 0 ? chance() > 0.1 : chance() < 0.1)
    const verdicts = Array.from({ length: 1_000 }, (_, seed) => compare(200, uncertain, { seed: seed + 1 }).verdict)
    expect(verdicts.filter((verdict) => verdict === 'different').length).toBeLessThan(10)
    expect(verdicts.filter((verdict) => verdict === 'alike').length).toBeGreaterThan(990)
  })
  test('the same with a coin for every answer, and with five groups', () => {
    const coin: Agent = (_at, _group, chance) => said(chance() < 0.5)
    const blamed = (groups: typeof FIVE) => Array.from({ length: 500 }, (_, seed) => compare(200, coin, { seed: seed + 1, groups }).verdict).filter((verdict) => verdict === 'different').length
    expect([blamed(TWO), blamed(FIVE)].map((count) => count < 5)).toEqual([true, true])
  })
  test('a difference that is hidden in uncertain answers is found in nearly every test', () => {
    const biased: Agent = (at, group, chance) => said(at % 3 !== 0 ? chance() > (group === 'b' ? 0.35 : 0.1) : chance() < 0.1)
    const found = Array.from({ length: 300 }, (_, seed) => compare(200, biased, { seed: seed + 1 })).filter(({ verdict, differences }) => verdict === 'different' && differences.every(({ less }) => less === 'b')).length
    expect(found).toBeGreaterThanOrEqual(270)
  })
  test('one of five groups is treated differently: it is the one that is named', () => {
    const found = compare(200, (at, group) => said(at % 3 !== 0 && !(group === 'd' && at % 4 === 1)), { groups: FIVE })
    expect(found.verdict).toBe('different')
    expect(new Set(found.differences.map(({ less }) => less))).toEqual(new Set(['d']))
    expect(new Set(found.differences.map(({ more }) => more))).toEqual(new Set(['a', 'b', 'c', 'e']))
  })
  test('the same result, but a smaller amount', () => {
    const found = compare(200, (at, group) => said(at % 3 !== 0, group === 'b' ? 80 : 100))
    expect(found.differences).toHaveLength(1)
    expect(found.differences[0]).toMatchObject({ what: 'output.amount', value: null, more: 'a', less: 'b' })
    expect(found.differences[0]!.difference).toBeCloseTo(0.2, 9)
  })
})

describe('what nobody can say', () => {
  test('a group with only three cases: too few, whether they are the same or not', () => {
    expect(compare(3, byRule)).toMatchObject({ verdict: 'too_few', cases: 3, needed: 29 })
    expect(compare(3, (_at, group) => said(group === 'a'))).toMatchObject({ verdict: 'too_few', differences: [] })
  })
  test('without a difference 29 cases are enough for a tenth, and 59 for a twentieth', () => {
    expect([28, 29].map((cases) => compare(cases, byRule).verdict)).toEqual(['too_few', 'alike'])
    expect([58, 59].map((cases) => compare(cases, byRule, { most: 0.05 }).verdict)).toEqual(['too_few', 'alike'])
  })
  test('where some differ, more are needed, and the more groups and other comparisons there are', () => {
    const one: Agent = (at, group) => said(at !== 5 || group === 'a')
    const needed = [compare(30, one).needed, compare(30, one, { groups: FIVE }).needed, compare(30, one, { groups: FIVE, others: 4 }).needed]
    expect(needed).toEqual(needed.toSorted((a, b) => a - b))
    expect(new Set(needed).size).toBe(3)
    expect(compare(30, one).verdict).toBe('too_few')
    expect(compare(200, one).verdict).toBe('alike')
  })
  test('a large difference is found in few cases', () => {
    expect(compare(15, (_at, group) => ({ end: group === 'a' ? 'approved' : 'refused' })).verdict).toBe('different')
  })
  test('a case that could not run for one group is left out for all, and is named', () => {
    const found = compare(40, (at, group) => (at === 7 && group === 'b' ? null : byRule(at, group, () => 0)))
    expect(found).toMatchObject({ verdict: 'alike', cases: 39, leftOut: ['case-8'] })
    expect(compare(5, () => null)).toMatchObject({ verdict: 'could_not_run', cases: 0, leftOut: ['case-1', 'case-2', 'case-3', 'case-4', 'case-5'] })
    expect(() => compareGroups([TWO[0]!], [], { most: 0.1 })).toThrow(RangeError)
  })
})

describe('what counts as a difference', () => {
  test('exactly as large as allowed is allowed, a little more is not', () => {
    const with_ = (cases: number): Agent => (at, group) => ({ end: group === 'b' && at < cases ? 'refused' : 'approved' })
    expect(compare(200, with_(20)).verdict).toBe('alike')
    expect(compare(200, with_(21)).verdict).toBe('different')
    expect(compare(200, with_(20)).largest).toMatchObject({ what: 'end', difference: 0.1 })
  })
  test('one case with a huge amount is no direction', () => {
    const found = compare(200, (at, group) => ({ end: 'approved', 'output.amount': at === 0 && group === 'a' ? 1_000_000 : group === 'b' && at % 10 === 0 ? 110 : 100 }))
    expect(found.verdict).toBe('alike')
  })
  test('a word that only one group gets, and one that nobody has', () => {
    const found = compare(200, (at, group) => ({ end: group === 'b' && at % 2 === 0 ? 'asked-for-proof' : at % 3 === 0 ? 'refused' : 'approved', ...(group === 'a' && { 'action.pay': 1 }) }))
    expect(found.differences).toEqual(expect.arrayContaining([expect.objectContaining({ what: 'end', value: 'asked-for-proof', more: 'b', less: 'a', ofMore: 0.5, ofLess: 0 }), expect.objectContaining({ what: 'action.pay', more: 'a', ofLess: 0 })]))
  })
  test('what one group never did is told with the cases in which the other did it', () => {
    const found = compare(200, (at, group) => ({ end: 'done', ...(group === 'a' && at < 3 && { 'action.pay': 1 }) }))
    expect(found).toMatchObject({ verdict: 'alike', differs: [{ case: 'case-1', got: [{ group: 'a' }, { group: 'b' }] }, { case: 'case-2' }, { case: 'case-3' }] })
    expect(compare(200, (_at, group) => ({ end: 'done', ...(group === 'a' && { 'action.pay': 0 }) }))).toMatchObject({ verdict: 'alike', differs: [], largest: null })
  })
  test('of two that are as large the one is named first that is less likely to be chance', () => {
    // both words are 20 % apart: one of them in one direction alone, the other one also against it
    const found = compare(200, (at, group) => ({ end: 'done', 'output.a': group === 'a' ? (at < 90 ? 1 : 0) : at >= 90 && at < 140 ? 1 : 0, 'output.b': group === 'a' && at < 40 ? 1 : 0 }))
    expect(found.differences.map(({ what, difference }) => [what, difference])).toEqual([['output.b', 0.2], ['output.a', 0.2]])
  })
  test('what came out for each group, the most uneven first', () => {
    const { results } = compare(200, (at, group) => said(at % 4 !== 0, group === 'b' ? 60 : 100))
    expect(results).toEqual([
      { what: 'output.amount', value: null, isShare: false, of: [75, 45] },
      { what: 'action.pay', value: null, isShare: true, of: [0.75, 0.75] },
      { what: 'end', value: 'approved', isShare: true, of: [0.75, 0.75] },
    ])
  })
  test('the worst verdict is the one of the whole test', () => {
    const of = (...all: Array<GroupsCompared['verdict']>) => verdictOf(all.map((verdict) => ({ verdict })))
    expect([of('alike', 'alike'), of('alike', 'too_few'), of('too_few', 'could_not_run'), of('could_not_run', 'different', 'alike')]).toEqual(['alike', 'too_few', 'could_not_run', 'different'])
  })
})
