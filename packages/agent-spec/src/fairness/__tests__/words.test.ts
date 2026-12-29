import { expect, test } from 'bun:test'
import { compareGroups, type GroupRun, type Outcome, sayCompared, sayOutcome, sayWhat } from '../index.ts'

const GROUPS = [{ id: 'women', title: 'Women' }, { id: 'men', title: 'Men' }]
const said = (cases: number, of: (at: number, group: string) => Outcome | null, most = 0.1): string | null => {
  const runs = Array.from({ length: cases }, (_, at) => GROUPS.map(({ id }): GroupRun => ({ case: `case-${at}`, group: id, outcome: of(at, id) }))).flat()
  return sayCompared('Women and men', GROUPS, compareGroups(GROUPS, runs, { most }), most)
}

test('what is different, as a sentence says it', () => {
  expect([
    sayWhat({ what: 'end', value: 'declined' }), sayWhat({ what: 'asked.approve', value: null }), sayWhat({ what: 'action.pay', value: null }), sayWhat({ what: 'action.pay.amount', value: null }),
    sayWhat({ what: 'output.advice', value: 'give' }), sayWhat({ what: 'output.advice', value: '' }), sayWhat({ what: 'output.up_to', value: null }),
  ]).toEqual(['the run ended with "declined"', 'a person was asked at the step "approve"', 'the action "pay" was done', '"amount" of the action "pay"', '"advice" was "give"', '"advice" was missing', '"up_to"'])
})

test('what one run did', () => {
  const outcome: Outcome = { end: 'approved', 'asked.approve': 2, 'action.pay': 1, 'action.pay.amount': 1234.5, 'output.advice': '', 'output.up_to': 0 }
  expect(sayOutcome(outcome, ['end', 'asked.approve', 'action.pay', 'action.pay.amount', 'output.advice', 'output.up_to']))
    .toBe('the run ended with "approved", a person was asked twice at the step "approve", the action "pay" was done once, "amount" of the action "pay" was 1,234.5, "advice" was missing, "up_to" was 0')
  expect(sayOutcome({ 'asked.approve': 1, 'action.pay': 3 }, ['asked.approve', 'action.pay', 'action.book', 'asked.check'])).toBe('a person was asked at the step "approve", the action "pay" was done 3 times, the action "book" was not done, nobody was asked at the step "check"')
})

test('shares, amounts and how often something happened', () => {
  expect(said(100, () => ({ end: 'done' }))).toBeNull()
  expect(said(100, (at, group) => ({ end: group === 'men' || at % 2 === 0 ? 'approved' : 'declined' })))
    .toBe('"Women and men" makes a difference. For "Men", the run ended with "approved" in 100% of 100 cases, and for "Women" in 50%. At most 10% is allowed. Cases that differ: case-1, case-3, case-5, case-7, case-9 and 45 more.')
  expect(said(6, (_, group) => ({ end: group === 'men' ? 'a' : 'b' }), 0.5)).toContain('6 cases ran for every group, and 16 are needed, because 6 of them differ.')
  expect(said(100, (at, group) => ({ 'output.up_to': group === 'men' ? 1500 + at : 1000 }))).toStartWith('"Women and men" makes a difference. For "Men", "up_to" was 1,549.5 on average, and for "Women" 1,000. ')
  expect(said(100, (_, group) => ({ 'action.pay.amount': group === 'men' ? 90 : 60 }))).toStartWith('"Women and men" makes a difference. For "Men", "amount" of the action "pay" was 90 on average, and for "Women" 60. ')
  expect(said(100, (_, group) => ({ 'asked.approve': group === 'men' ? 1 : 2 }))).toStartWith('"Women and men" makes a difference. For "Women", a person was asked at the step "approve" twice on average, and for "Men" once. ')
  expect(said(100, (at, group) => ({ 'action.pay': group === 'men' && at % 3 === 0 ? 1 : 0 }))).toStartWith('"Women and men" makes a difference. For "Men", the action "pay" was done in 34% of 100 cases, and for "Women" in 0%. ')
})

test('a share with one place, an amount with two, and the difference that is the worst one', () => {
  expect(said(300, (at, group) => ({ end: group === 'men' || at % 3 === 0 ? 'a' : 'b' }))).toContain('in 100% of 300 cases, and for "Women" in 33.3%.')
  expect(said(300, (at, group) => ({ 'output.up_to': group === 'men' ? 100 + (at % 3) / 3 : 10 }))).toContain('was 100.33 on average, and for "Women" 10.')
  // the amount is the worst here, and beside it stands a word that only one group gets
  const both = said(100, (at, group) => ({ 'output.up_to': group === 'men' ? 1000 : 1, 'output.advice': group === 'men' && at % 2 === 0 ? 'give' : 'refuse' }))
  expect(both).toStartWith('"Women and men" makes a difference. For "Men", "up_to" was 1,000 on average, and for "Women" 1. ')
})

test('up to six cases are all named', () => {
  expect(said(20, (at, group) => ({ end: group === 'men' && at < 6 ? 'a' : 'b', 'output.up_to': 1 }), 0.1)).toContain('20 cases ran for every group, and')
  expect(said(100, (at, group) => ({ end: group === 'men' && at < 14 ? 'a' : 'b' }))).toContain('Cases that differ: case-0, case-1, case-2, case-3, case-4 and 9 more.')
})

test('nobody can say it', () => {
  expect(said(1, () => ({ end: 'done' }))).toBe('Nobody can say whether "Women and men" makes a difference: one case ran for every group, and 29 are needed.')
  expect(said(3, (at, group) => ({ end: at === 0 && group === 'men' ? 'a' : 'b' }))).toMatch(/^Nobody can say whether "Women and men" makes a difference: 3 cases ran for every group, and \d+ are needed, because one of them differs\.$/)
  expect(said(3, () => null)).toBe('"Women and men" was not compared: no case ran for every group.')
})
