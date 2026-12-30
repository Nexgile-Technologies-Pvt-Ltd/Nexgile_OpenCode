/** RUL-3.2: who gets which rules of a send, what a correction is, and what a refusal says. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, RULE_CHECK_LIMITS, SendRuleChecksBody } from '@nexgile/platform-client'
import { answeredOf, areasToChoose, changesRule, checkProblem, chosenFor, correctionOf, inheritedFor, offeredPeople, OFFER_ALL, planOf, refusalOf, rulesOf, withProposed, type Choices } from '../model'
import { area, areasOf, id, person } from './world'

const refusal = (code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status: 409, code, message: 'no', details } as ConstructorParameters<typeof PlatformApiError>[0])
const byId = (areas: ReturnType<typeof area>[]) => new Map(areas.map((a) => [a.feature.id, a]))
const choices = (made: Record<string, string[]>): Choices => new Map(Object.entries(made))
const [ANNA, BEN, CORA] = [id(1), id(2), id(3)]

describe('who gets the rules of a feature', () => {
  const sales = area(10, 'Sales')
  const orders = area(11, 'Orders', { parentId: sales.feature.id, level: 2 })
  const returns = area(12, 'Returns', { parentId: orders.feature.id, level: 3 })
  const areas = [sales, orders, returns]

  test('its own choice counts before that of the features above it, and that before the one for all', () => {
    const made = choices({ '': [ANNA], [sales.feature.id]: [BEN], [returns.feature.id]: [CORA] })
    expect(chosenFor(returns, byId(areas), made)).toEqual({ from: returns.feature.id, people: [CORA] })
    expect(chosenFor(orders, byId(areas), made)).toEqual({ from: sales.feature.id, people: [BEN] })
    expect(chosenFor(area(20, 'Other'), byId(areas), made)).toEqual({ from: '', people: [ANNA] })
    expect(chosenFor(orders, byId(areas), choices({}))).toBeNull()
  })
  test('"nobody" at a feature holds for those under it too, whatever is chosen for all', () => {
    const made = choices({ '': [ANNA], [sales.feature.id]: [] })
    expect(planOf(areas, made, ['concluded'], 1)).toMatchObject({ areas: [], rules: 0, left: 3 })
  })
  test('what a feature would get without its own choice names the one above, not itself', () => {
    const made = choices({ '': [ANNA], [orders.feature.id]: [BEN] })
    expect(inheritedFor(orders, byId(areas), made)).toEqual([ANNA])
    expect(inheritedFor(returns, byId(areas), made)).toEqual([BEN])
    expect(inheritedFor(sales, byId(areas), choices({}))).toEqual([])
  })
  test('features that are above each other in a circle, or under one that is not listed, do not hang it', () => {
    const a = area(30, 'A', { parentId: id(31) })
    const b = area(31, 'B', { parentId: id(30) })
    expect(chosenFor(a, byId([a, b]), choices({ '': [ANNA] }))).toEqual({ from: '', people: [ANNA] })
    expect(chosenFor(area(32, 'C', { parentId: id(99) }), byId([]), choices({ '': [BEN] }))).toEqual({ from: '', people: [BEN] })
    expect(areasToChoose([a, b], ['read'])).toEqual([a, b])
  })
  test('only features with rules to send are offered, and those above them', () => {
    const empty = area(40, 'Empty', { rules: [0, 0, 3] })
    const top = area(41, 'Top', { rules: [0, 0, 0] })
    const under = area(42, 'Under', { parentId: top.feature.id, rules: [1, 0, 0] })
    expect(areasToChoose([empty, top, under], ['concluded', 'without_evidence'])).toEqual([top, under])
    expect(areasToChoose([empty, top, under], ['read'])).toEqual([empty])
    expect(rulesOf(area(1, 'x', { rules: [3, 2, 4] }), ['concluded', 'without_evidence'])).toBe(5)
  })
})

describe('what a send is', () => {
  test('400 rules of forty features go to six people with six choices', () => {
    const tops = Array.from({ length: 6 }, (_, i) => area(100 + i, `Top ${i}`, { rules: [0, 0, 0] }))
    const under = Array.from({ length: 40 }, (_, i) => area(200 + i, `Under ${i}`, { parentId: tops[i % 6]!.feature.id, level: 2, rules: [6, 4, 9] }))
    const plan = planOf([...tops, ...under], choices(Object.fromEntries(tops.map((t, i) => [t.feature.id, [id(i + 1)]]))), ['concluded', 'without_evidence'], 1)
    expect(plan).toMatchObject({ rules: 400, people: 6, left: 0, short: [], tooMany: false })
    expect(plan.areas).toHaveLength(40)
    expect(plan.areas[7]).toEqual({ documentId: under[7]!.feature.id, personIds: [id(2)] })
    expect(SendRuleChecksBody.parse({ areas: plan.areas, needed: 1, states: ['concluded', 'without_evidence'] }).areas).toHaveLength(40)
  })
  test('when two must agree, a feature with one person is named, and one with nobody is only left out', () => {
    const areas = [area(1, 'One'), area(2, 'Two'), area(3, 'Three')]
    const plan = planOf(areas, choices({ [id(1)]: [ANNA], [id(2)]: [ANNA, BEN] }), ['read'], 2)
    expect(plan).toMatchObject({ short: [{ id: id(1), title: 'One' }], left: 1, people: 2, rules: 8 })
  })
  test('the same person twice for a feature is one person', () => {
    expect(planOf([area(1, 'One')], choices({ '': [ANNA, ANNA] }), ['read'], 2)).toMatchObject({ people: 1, short: [{ title: 'One' }] })
  })
  test('more than one send may have is told, not cut', () => {
    const most = RULE_CHECK_LIMITS.rulesPerSend
    expect(planOf([area(1, 'Big', { rules: [most, 0, 0] })], choices({ '': [ANNA] }), ['concluded'], 1).tooMany).toBe(false)
    expect(planOf([area(1, 'Big', { rules: [most, 1, 0] })], choices({ '': [ANNA] }), ['concluded', 'without_evidence'], 1)).toMatchObject({ tooMany: true, rules: most + 1 })
  })
  test('the people proposed fill what is not chosen, as many as are needed', () => {
    const areas = [area(1, 'One', { proposed: [ANNA, BEN, CORA] }), area(2, 'Two', { proposed: [CORA] }), area(3, 'Three')]
    expect(Object.fromEntries(withProposed(areas, choices({ [id(2)]: [BEN] }), 2))).toEqual({ [id(2)]: [BEN], [id(1)]: [ANNA, BEN] })
  })
  test('up to twelve people are all offered; of more, those proposed and those added', () => {
    const people = Array.from({ length: OFFER_ALL + 1 }, (_, i) => person(i + 1, `Person ${i + 1}`))
    const areas = [area(50, 'One', { proposed: [id(4)] })]
    expect(offeredPeople(areasOf(areas, people.slice(0, OFFER_ALL)), [])).toHaveLength(OFFER_ALL)
    expect(offeredPeople(areasOf(areas, people), [id(9)]).map((p) => p.name)).toEqual(['Person 4', 'Person 9'])
  })
})

describe('an answer', () => {
  test('a correction is one line, and says whether it only repeats the rule', () => {
    expect(correctionOf('  Above  1000 euros,\n a second person. ', 'Above 500 euros, a second person.')).toEqual({ right: 'Above 1000 euros, a second person.', same: false })
    expect(correctionOf('above 500 EUROS, a second  person.', 'Above 500 euros, a second person.')).toMatchObject({ same: true })
    expect(correctionOf(' \n ', 'x')).toEqual({ right: null, same: false })
  })
  test('a refusal that says the rule is gone or has other words is told from the rest', () => {
    expect(refusalOf(refusal('not_found'))).toBe('gone')
    expect(refusalOf(refusal('conflict', { reason: 'not_in_text' }))).toBe('gone')
    expect(refusalOf(refusal('conflict', { reason: 'reworded' }))).toBe('reworded')
    expect(refusalOf(refusal('conflict', { reason: 'other' }))).toBeNull()
    expect(refusalOf(new TypeError('fetch failed'))).toBeNull()
  })
  test('each refusal has its own words', () => {
    expect(checkProblem(refusal('feature_disabled'))).toEqual({ key: 'specs.ruleChecks.errors.off' })
    expect(checkProblem(refusal('conflict', { reason: 'reworded' }))).toEqual({ key: 'specs.ruleChecks.errors.reworded' })
    const full = { limit: 'rule_checks_waiting', max: 1000 }
    expect(checkProblem(refusal('limit_reached', { ...full, people: [{ name: 'Anna', waiting: 990 }] }))).toEqual({ key: 'specs.ruleChecks.errors.personFull', values: { name: 'Anna', waiting: 990, max: 1000 } })
    expect(checkProblem(refusal('limit_reached', { ...full, people: [{ name: null, waiting: 990 }] }))).toEqual({ key: 'specs.ruleChecks.errors.full', values: { max: 1000 } })
    expect(checkProblem(refusal('limit_reached', { limit: 'rule_checks_send', max: 2000 }))).toEqual({ key: 'specs.ruleChecks.errors.tooMany', values: { max: 2000 } })
  })
  test('what is answered counts every answer and not what waits', () => {
    expect(answeredOf({ waiting: 50, confirmed: 1, corrected: 2, rejected: 3, unknown: 4, not_mine: 5 })).toBe(15)
  })
})

test('QAL-1: which events may change the rule that somebody reads: those of its own feature, its text, new words for it, and its lines of code', () => {
  const event = (type: string, documentId?: string) => ({ type, ...(documentId ? { documentId } : {}) })
  for (const type of ['requirement_source.changed', 'document.changed', 'document.restored', 'suggestion.changed']) {
    expect([type, changesRule(event(type, id(10)), id(10)), changesRule(event(type, id(11)), id(10)), changesRule(event(type), id(10)), changesRule(event(type), undefined)]).toEqual([type, true, false, false, false])
  }
  expect(changesRule(event('comment.changed', id(10)), id(10))).toBe(false)
})
