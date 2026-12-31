/** OLD-5: what the panel, the card of a rule and the card of the step show. Presses, the code and the handbook are in `specs-rule-queue.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { RuleSample } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { cardOf } from '../../old-system/model'
import { step } from '../../old-system/__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { GradeCard, type GradeCardProps } from '../GradeCard'
import { NotGrading } from '../SampleWork'
import { SurePanel, type SurePanelProps } from '../SurePanel'
import { rule, SAMPLE, sample, uid } from './world'

const nothing = () => {}
const RAW_KEY = /specs\.[a-z]+[A-Z]?[\w.]*\.[\w.]+/
const headOf = ({ id, number, createdAt, state, goal, size, graded, figure }: RuleSample) => ({ id, number, createdAt, state, goal, size, graded, figure })
const panel = (over: Partial<RuleSample> = {}, props: Partial<SurePanelProps> = {}) => render(<SurePanel sample={sample(over)} samples={[headOf(sample(over))]} mayDraw onSample={nothing} onDraw={nothing} onPeople={nothing} onEnd={nothing} {...props} />)

describe('How sure can we be?', () => {
  test('the share never stands without its range, with the goal and what is left', () => {
    const text = textOf(panel())
    expect(text).toStartWith('How sure can we be? 94% of the rules are right, between 89% and 97% 148 of 208 rules are graded. It was to be about 140 rules. Now it is 208, because 9 of the graded ones are not right: the more mistakes there are, the more rules it takes to be as sure. Your goal is 97%. About 60 more rules to grade, chosen by chance, most of them where money moves.')
    expect(text).toContain('Not right, and counted so: 4 partly right 3 wrong 2 where the handbook is right')
    expect(text).toContain('Two people graded 15 rules without knowing it. They agree on 14.')
    expect(text).not.toMatch(RAW_KEY)
  })
  test('a sample that takes more rules than it was to says why, beside how many are graded', () => {
    expect(panel()).toContain('data-sure-grown="140/208"')
    expect(panel({ size: 140 })).not.toContain('data-sure-grown')
  })
  test('rules that are left and have other words by now: who draws is told what a new sample is for', () => {
    expect(textOf(panel({ reworded: 1 }))).toContain('1 of the rules that are still to be graded was changed after the draw. The sample asks about its old words. A new sample asks about the words of today.')
    expect(textOf(panel({ reworded: 1_200 }))).toContain('1,200 of the rules that are still to be graded were changed after the draw. The sample asks about their old words.')
    expect(panel()).not.toContain('data-sure-reworded')
    expect(panel({ state: 'enough', stand: 'met', reworded: 3 })).not.toContain('data-sure-reworded')
  })
  test('each area that has enough grades has a figure of its own, also with its range', () => {
    const rows = [...panel().matchAll(/<li[^>]*data-sure-layer="([^"]+)"[^>]*>(.*?)<\/li>/gs)].map((m) => [m[1], textOf(m[2]!)])
    expect(rows).toEqual([
      ['74/104/2100', 'Premiums · money moves 95% are right, between 87% and 98%. 74 of 104 graded, 2,100 rules in all.'],
      ['70/100/6300', 'Claims 94% are right, between 86% and 98%. 70 of 100 graded, 6,300 rules in all.'],
      ['4/4/20', 'Small areas together Too few are graded for a figure. 4 of 4 graded, 20 rules in all.'],
    ])
  })
  test('one rule is not "1 rules", and an area of which chance picked nothing says so in place of "0 of 0 graded"', () => {
    const [first] = sample().layers
    const layers = [{ ...first!, title: 'Jobs', money: false, figure: null, graded: 0, size: 1, rules: 1 }, { ...first!, title: 'Dates', money: false, figure: null, graded: 0, size: 0, rules: 1 }, { ...first!, title: 'Letters', money: false, figure: null, graded: 0, size: 0, rules: 12 }]
    expect([...panel({ layers }).matchAll(/<li[^>]*data-sure-layer="([^"]+)"[^>]*>(.*?)<\/li>/gs)].map((m) => [m[1], textOf(m[2]!)])).toEqual([
      ['0/1/1', 'Jobs Too few are graded for a figure. 0 of 1 graded, 1 rule in all.'],
      ['0/0/1', 'Dates Chance picked none of its rules. It has 1 rule.'],
      ['0/0/12', 'Letters Chance picked none of its rules. It has 12 rules.'],
    ])
  })
  test('no figure before there are enough grades, and what is missing', () => {
    const html = panel({ figure: null, layers: sample().layers.map((l) => ({ ...l, figure: null })), graded: 12, size: 140, more: 128, twice: { graded: 0, agree: 0 }, answers: { right: 12, nearly: 0, wrong: 0, handbook: 0 } })
    const text = textOf(html)
    expect(text).toStartWith('How sure can we be? The figure comes once 20 rules are graded. 12 of 140 rules are graded.')
    expect(html).toContain('role="progressbar"')
    expect(html).not.toContain('data-sure-bar')
    expect(text).not.toContain('Not right')
    expect(text).not.toContain('Two people')
    // no share of anything but the goal
    expect(text.replace('97%', '').match(/%/g)).toBeNull()
  })
  test('a system with fewer than twenty rules has its figure once all are graded, and nothing takes the place of a rule nobody knows', () => {
    const few = { figure: null, population: 19, size: 19, graded: 18, more: 0, unknown: 1 }
    expect(textOf(panel(few))).toStartWith('How sure can we be? There are only 19 rules, so the figure comes once all of them are graded. 18 of 19 rules are graded. Your goal is 97%. Nobody who grades knows 1 of the rules, and there is no other rule to take its place.')
    expect(textOf(panel({ ...few, graded: 17, unknown: 2 }))).toContain('knows 2 of the rules, and there are no other rules to take their place.')
    expect(textOf(panel({ ...few, population: 20, size: 20, graded: 19 }))).toContain('The figure comes once 20 rules are graded.')
    expect(textOf(panel({ figure: null, graded: 3, size: 140, unknown: 1 }))).toContain('The next one of the draw takes its place.')
  })
  test('a sample that somebody ended early says that there is no figure, not when it comes', () => {
    expect(textOf(panel({ figure: null, state: 'ended', graded: 3, more: 0 }))).toStartWith('How sure can we be? There is no figure, because fewer than 20 rules were graded. 3 of 8,420 rules were graded. Somebody ended this sample after 3 rules.')
  })
  test('at the end: enough, with the range and of how many', () => {
    const html = panel({ state: 'enough', stand: 'met', graded: 160, size: 160, firstSize: 160, more: 0, figure: { share: 0.975, from: 0.94, to: 0.99 } })
    expect(textOf(html)).toStartWith('How sure can we be? 98% of the rules are right, between 94% and 99% 160 of 8,420 rules were graded. Enough: the range is as narrow as you wanted. Your goal of 97% is reached.')
    // nobody grades it, so nobody is chosen or ends it
    expect([...html.matchAll(/data-sure-act="(\w+)"/g)].map((m) => m[1])).toEqual(['draw'])
  })
  test('every rule graded: one number is all there is to say', () => {
    const text = textOf(panel({ state: 'all', stand: 'missed', population: 30, graded: 30, size: 30, more: 0, figure: { share: 0.9, from: 0.9, to: 0.9 } }))
    expect(text).toStartWith('How sure can we be? 90% of the rules are right 30 of 30 rules were graded. Enough: every rule was graded, so there is no doubt left. Your goal of 97% is missed: 27 of 30 are right.')
  })
  test('a reader sees no names and draws nothing', () => {
    const html = panel({ people: [] }, { mayDraw: false })
    expect(html).not.toContain('data-sure-act')
    expect(html).not.toContain('data-sure-people')
    expect(textOf(panel())).toContain('2 people grade Anna Actuary 100 graded Ben Broker · grades no more 63 graded')
  })
  test('EAS-6: experts without an account are counted with the people, and it says where their verdicts come from', () => {
    const html = panel({ experts: [{ name: 'Kim', graded: 1200 }] })
    expect(textOf(html)).toContain('3 people grade')
    expect(textOf(html)).toContain('Kim · in Excel 1,200 graded')
    // nobody here grades: only they are there
    expect(textOf(panel({ people: [], experts: [{ name: 'Kim', graded: 1 }] }))).toContain('1 person grades Kim · in Excel 1 graded')
  })
  test('earlier samples can be looked at, each with its own range', () => {
    expect(panel()).not.toContain('data-sure-samples')
    const before = headOf(sample({ id: uid(101), number: 1, state: 'enough', figure: { share: 0.82, from: 0.76, to: 0.87 } }))
    const now = headOf(sample({ figure: null, graded: 3, size: 140 }))
    expect(textOf(panel({}, { samples: [now, before] }))).toContain('Sample 2, Dec 28, 2026: 2 % graded 1, Dec 28, 2026: 82%, between 76% and 87%')
  })
  test('says how it was drawn, with the number that it follows from', () => {
    expect(textOf(panel())).toContain('Drawn on Dec 28, 2026 from 8,420 business rules that rest on code. Number that the draw follows from: 0123456789abcdef0123456789abcdef')
    expect(textOf(panel({ unknown: 2 }))).toContain('Nobody who grades knows 2 of the rules. The next ones of the draw take their place.')
  })
})

const client = { call: () => new Promise(() => undefined) } as unknown as SpecsClient
const card = (over: Partial<GradeCardProps> = {}) =>
  render(<GradeCard rule={rule()} size={40} left={null} client={client} place={{ orgId: uid(8), orgSlug: 'acme', projectId: uid(9), projectKey: 'NEX' }} keysOn busy={false} problem={null} focus={false} before={null} onGrade={nothing} {...over} />)

describe('one rule', () => {
  test('stands in large words with its place in the sample, and five answers with their keys', () => {
    const html = card()
    const text = textOf(html)
    expect(text).toStartWith('Rule REQ-POL-117, for you to grade 12 of 40 Premiums · Reminders A policy that was unpaid for 61 days ends. In the code')
    expect(text).toEndWith('1 Right 2 Partly, let me correct it 3 Wrong 4 The handbook is right 5 I do not know “Right” also counts as your confirmation of the rule in its document.')
    // read out with the button that does it
    const does = /<p id="([^"]+)"[^>]*data-grade-does/.exec(html)![1]!
    expect(html).toMatch(new RegExp(`aria-describedby="${does}"[^>]*data-grade="right"`))
    expect([...html.matchAll(/aria-keyshortcuts="(\d)"[^>]*data-grade="(\w+)"/g)].map((m) => [m[1], m[2]])).toEqual([['1', 'right'], ['2', 'nearly'], ['3', 'wrong'], ['4', 'handbook'], ['5', 'unknown']])
    expect(text).not.toMatch(RAW_KEY)
  })
  test('how many are left for the person, the number that their home says', () => {
    expect(textOf(card({ size: 61, left: 40, rule: rule({ place: 22 }) }))).toStartWith('Rule REQ-POL-117, for you to grade 22 of 61 · 40 left for you')
    expect(textOf(card({ size: 8_420, left: 1_234 }))).toContain('12 of 8,420 · 1,234 left for you')
    expect(card()).not.toContain('data-grade-left')
  })
  test('new words that a check found and nobody accepted stand beside the words to grade, which are still the document’s', () => {
    const html = card({ rule: rule({ newWords: 'A policy that was unpaid for 90 days ends.' }) })
    const text = textOf(html)
    expect(text).toContain('A policy that was unpaid for 61 days ends. The check against the code found new words for this rule, which nobody accepted yet. Grade the words above: the sample is about them. The new words are: A policy that was unpaid for 90 days ends.')
    expect(html).toMatch(/data-grade-new-words.*<mark[^>]*>90<\/mark>/s)
    // the rule still has the words that were drawn: right confirms it
    expect(text).toContain('counts as your confirmation')
    expect(html).not.toContain('data-grade-now')
  })
  test('nobody is told that somebody else grades it too, or that money moves', () => {
    expect(textOf(card({ rule: rule({ money: true }) }))).toBe(textOf(card({ rule: rule({ money: false }) })))
  })
  test('one that was changed since the draw is graded with its words of then, and says so', () => {
    const text = textOf(card({ rule: rule({ now: 'words', nowText: 'A policy that was unpaid for 90 days ends.' }) }))
    expect(text).toContain('A policy that was unpaid for 61 days ends. The rule was changed after it was drawn. Grade the words above: the sample is about them. Now it says: A policy that was unpaid for 90 days ends.')
    expect(textOf(card({ rule: rule({ now: 'code' }) }))).toContain('The code was changed after the rule was drawn. These are the lines of today.')
    // the document says something else by now: a grade confirms nothing there
    expect(text).not.toContain('confirmation')
    expect(textOf(card({ rule: rule({ now: 'code' }) }))).toContain('counts as your confirmation')
    const gone = textOf(card({ rule: rule({ now: 'gone', ruleId: null, feature: null, ref: null, heading: null }) }))
    expect(gone).toStartWith('A rule for you to grade 12 of 40 Premiums A policy that was unpaid for 61 days ends. The rule is no longer in the document. Grade the words above: the sample is about them.')
  })
  test('while an answer is on its way no button can be pressed, and the page says so', () => {
    const html = card({ busy: true })
    expect(html.match(/<button[^>]* disabled=""[^>]*data-grade="/g)).toHaveLength(5)
    expect(textOf(html)).toEndWith('Storing your answer…')
  })
  test('an answer that is changed says what it was, and can stay', () => {
    const text = textOf(card({ before: { answer: 'nearly', right: 'x', onKeep: nothing } }))
    expect(text).toContain('You said: Partly right. Your new answer takes its place.')
    expect(text).toEndWith('Keep my answer')
  })
  test('without the keys the buttons do not name them', () => {
    expect(card({ keysOn: false })).not.toContain('aria-keyshortcuts')
  })
  test('a rule whose sample got smaller meanwhile is not "25 of 20"', () => {
    expect(textOf(card({ rule: rule({ place: 25 }), size: 20 }))).toContain('25 of 25')
  })
})

describe('who does not grade', () => {
  const idle = (over: Partial<RuleSample>, mayDraw: boolean) => textOf(render(<NotGrading sample={sample(over)} mayDraw={mayDraw} onPeople={nothing} />))
  test('EAS-6: a sample that nobody here was asked for goes out as Excel; who cannot draw is not told who was asked, and reads that others grade', () => {
    expect(idle({ people: [] }, true)).toStartWith('This sample goes out as Excel')
    expect(idle({ people: [{ ...sample().people[0]!, mayGrade: false }] }, true)).toStartWith('This sample goes out as Excel')
    expect(idle({}, true)).toStartWith('Others grade this sample')
    expect(idle({ people: [] }, false)).toBe('Others grade this sample You see here how far they are.')
    expect(idle({ people: [], state: 'ended' }, true)).not.toContain('Excel')
  })
})

describe('the card of the step', () => {
  const t = (key: string, values?: Record<string, string | number>) => en(key, values)
  const experts = (over: Partial<RuleSample>) => cardOf(step('experts', 'going', { sample: headOf(sample(over)) }), t)
  test('how much of the sample is graded, then the share with its range', () => {
    expect(experts({ figure: null, graded: 59, size: 159 })).toEqual({ main: '37%', line: 'of the sample is graded' })
    expect(experts({ graded: 158, size: 159 }).main).toBe('99%')
    expect(experts({ state: 'enough' })).toEqual({ main: '94%', line: 'are right, between 89% and 97%' })
    expect(experts({ state: 'all', figure: { share: 0.9, from: 0.9, to: 0.9 } })).toEqual({ main: '90%', line: 'are right, and all were graded' })
  })
  test('a sample that ended before it said anything leaves the card as it was', () => {
    expect(experts({ state: 'ended', figure: null })).toEqual({ main: '148', line: 'of 400 asked rules are confirmed' })
  })
})

test('the sample of the page is the one of this file', () => {
  expect(panel()).toContain(`data-sure-sample="${SAMPLE}"`)
})
