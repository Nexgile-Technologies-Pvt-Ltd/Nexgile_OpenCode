/** The goal of a workstream on the page of its number (USE-6): what it says, and that it says nothing that is not so. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { NumberGoal } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapWords } from '../../../studio/ontology/map-text'
import { COMPANY_WORDS } from '../../words'
import { GoalCard } from '../GoalCards'
import { goalWords } from '../words'
import { goal, speak } from './watches'

setupI18n()
beforeAll(() => speak('en'))
const t = i18n.t.bind(i18n)
const html = (one: NumberGoal) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}><GoalCard goal={one} title="Returns paid on time" slug="acme" /></MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const RAW = /companyMap\.[a-z]+|\{\{|\}\}|undefined|\[object|NaN/

describe('the card of a goal', () => {
  test('says how it stands, by which number, until when, and in whose name it is asked', () => {
    const words = textOf(html(goal()))
    for (const part of ['Goal of the workstream “Less returns”', 'Measured by “Returns paid on time” of the company map, over the last 7 days', '91.4%', 'goal: over 95% until', 'It began at 88%.', 'Asked with the rights of Olivia Owner, who set the goal.']) expect(words).toContain(part)
    expect(html(goal())).toContain('href="/o/acme/agents/w/0d000000-0000-4000-8000-000000000001?route=projects%2Fproject%2Fless-returns&amp;show=goal"')
  })
  test('has words in every state, and no value where there is none', () => {
    for (const more of [{}, { until: null }, { days: null, from: null, to: null }, { days: 1 }, { way: 'under', target: 5, unit: 'EUR' }, { unit: '' }, { isPaused: true }, { isOther: true }, { person: null }, { message: 'ERP does not answer.' }] as Array<Partial<NumberGoal>>) {
      expect(textOf(html(goal(more)))).not.toMatch(RAW)
    }
    const none = html(goal({ first: null, value: null, from: null, to: null, measuredAt: null, message: 'Victor Viewer may not ask for the number.' }))
    expect(textOf(none)).toContain('No value yet')
    expect(textOf(none)).toContain('The last time there was no value: Victor Viewer may not ask for the number.')
    expect(none).not.toContain('data-goal-share')
    expect(textOf(none)).not.toMatch(RAW)
  })
  test('a number that means something else, and a goal whose person left, say so', () => {
    expect(html(goal({ isOther: true }))).toContain('data-goal-other')
    expect(html(goal())).not.toContain('data-goal-other')
    expect(textOf(html(goal({ person: null })))).toContain('Set the goal again on its page.')
  })
})

describe('how far it has come', () => {
  const share = (more: Partial<NumberGoal>) => goalWords(t, goal(more)).share
  test('is counted from where it began, in both directions, and never leaves the bar', () => {
    expect(share({ first: '90', value: '92.5', target: 95 })).toBe(0.5)
    expect(share({ way: 'under', first: '20', value: '15', target: 10 })).toBe(0.5)
    expect(share({ first: '90', value: '80', target: 95 })).toBe(0)
    expect(share({ first: '90', value: '90', target: 95 })).toBe(0)
    expect(share({ first: '90', value: '99', target: 95 })).toBe(1)
    expect(share({ first: '95', value: '95', target: 95 })).toBe(0)
    expect(share({ first: null, value: null })).toBeNull()
  })
  test('at the target is not over it, and a value close to it is not written as the target', () => {
    expect(goalWords(t, goal({ value: '95' }))).toMatchObject({ isReached: false, value: '95%' })
    expect(goalWords(t, goal({ value: '94.9996' }))).toMatchObject({ isReached: false, value: '94.9996%' })
    expect(goalWords(t, goal({ value: '95.0001' }))).toMatchObject({ isReached: true, share: 1, value: '95.0001%' })
  })
})
