/**
 * The page of the trial Runtime (HST-1) without a browser: what it says in each state of a trial, to whom, and the words for operators. In the
 * browser: apps/web/e2e/studio/hosted.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_TRIAL_PARTS, STUDIO_TRIAL_PROBLEMS, STUDIO_TRIAL_STATES, STUDIO_TRIAL_STEPS, type StudioTrial, StudioTrialLook, type TrialForOperators, TrialsForOperators } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { matchStudioRoute, studioTrialPath } from '../../paths'
import { studioProblem } from '../../studio-errors'
import { HostedView } from '../HostedPage'
import { daysOf, type Trials } from '../OperatorsCard'
import { enterHref } from '../TrialCard'
import { dollars, endOf, howLong, PARTS, PROBLEMS, stateForOperators, stepsOf, tagOf } from '../trial-words'

setupI18n()
const t = i18n.getFixedT('en')
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)

const NOW = Date.parse('2026-12-28T12:00:00.000Z')
const at = (seconds: number) => new Date(NOW + seconds * 1_000).toISOString()
const DAY = 86_400
const MAKING: StudioTrial = {
  id: IDS.created, state: 'making', steps: STUDIO_TRIAL_STEPS.map((step, i) => ({ step, doneAt: i === 0 ? at(-5) : null })), askedBy: { id: IDS.user, name: 'Olivia Owner' }, createdAt: at(-10), readyAt: null, place: 'Europe (Frankfurt)',
  endsAt: at(14 * DAY), limitUsd: '20', spentUsd: '0', version: null, runtimeId: null, problem: null, ended: null, deleted: null,
}
const READY: StudioTrial = { ...MAKING, state: 'ready', steps: STUDIO_TRIAL_STEPS.map((step) => ({ step, doneAt: at(-5) })), createdAt: at(-60), readyAt: at(-12), version: '1.14.0', runtimeId: IDS.acme, spentUsd: '4.1' }
const ENDED: StudioTrial = {
  ...READY, state: 'ended', runtimeId: null, ended: { why: 'asked', by: { id: IDS.user, name: 'Olivia Owner' } }, deleted: { at: at(-1), parts: STUDIO_TRIAL_PARTS.map((part) => ({ part, goneAt: at(-2) })) },
}
const OFFER: StudioTrialLook['offer'] = { place: 'Europe (Frankfurt)', days: 14, limitUsd: '20', idleMinutes: 30, left: 3 }
const ALL = { use: true, end: true, operate: false }
const lookOf = (trial: StudioTrial | null, over: Partial<StudioTrialLook> = {}): StudioTrialLook => StudioTrialLook.parse({ trial, offer: OFFER, may: ALL, ...over })

const nothing = () => {}
const row = (over: Partial<TrialForOperators> = {}): TrialForOperators => ({
  id: IDS.created, organization: 'Acme Dev', state: 'ready', since: at(-7_200), createdAt: at(-DAY), endsAt: at(13 * DAY), endedAt: null, costUsd: '4.1', limitUsd: '20', problem: null, ...over,
})
const trialsOf = (trials: TrialForOperators[], over: Partial<Trials> = {}): Trials => ({
  list: TrialsForOperators.parse({ trials, next: null, open: trials.length, most: 20, forEverybody: false }), error: null, reading: false, find: '', at: NOW, onFind: nothing, onMore: nothing, again: nothing, put: nothing, ...over,
})
const page = (look: StudioTrialLook | null, over: { error?: unknown; trials?: Trials | null } = {}) =>
  html(<HostedView look={look} error={null} client={{ call: () => { throw new Error('not asked') } } as never} orgId={IDS.acme} orgSlug="acme-dev" now={NOW} trials={null} onRetry={nothing} onChanged={nothing} {...over} />)
const actions = (markup: string) => [...markup.matchAll(/data-trial-action="(\w+)"/g)].map(([, action]) => action)

test('its address, with or without a slash at the end, and nothing below it', () => {
  expect(['runtimes/trial', 'runtimes/trial/'].map(matchStudioRoute)).toEqual([{ page: 'trial' }, { page: 'trial' }])
  for (const rest of ['runtimes/trial/x', 'runtimes/Trial', 'runtimes/trials']) expect(matchStudioRoute(rest), rest).toEqual({ page: 'notFound' })
  expect(studioTrialPath('a b')).toBe('/o/a%20b/studio/runtimes/trial')
  expect(enterHref(IDS.acme)).toBe(`/api/v1/orgs/${IDS.acme}/studio/trial/enter?to=%2Fareas%2Ftrial`)
})

describe('the page', () => {
  test('none yet: what one would be, and the button for whoever may ask', () => {
    const markup = page(lookOf(null))
    expect(actions(markup)).toEqual(['ask'])
    expect(textOf(markup)).toContain('in this place: Europe (Frankfurt). It is there for 14 days, and its models can cost up to $20.')
    expect(textOf(markup)).toContain('Only made-up data. It reaches no system of your company, its content rules are the strictest, and after the last day everything in it is deleted.')
    const viewer = page(lookOf(null, { may: { use: false, end: false, operate: false } }))
    expect([actions(viewer), textOf(viewer).includes('Owners, Admins and Editors can ask for one.')]).toEqual([[], true])
  })

  test('while it is made: what is done, what is under way, and what comes, not by a picture alone', () => {
    const markup = page(lookOf(MAKING))
    expect([...markup.matchAll(/data-trial-step="(\w+)" data-how="(\w+)"/g)].map(([, step, how]) => [step, how])).toEqual([['space', 'done'], ['database', 'now'], ['answers', 'next'], ['connected', 'next']])
    expect(textOf(markup)).toMatch(/nobody else is in it \(done\).*Database made and encrypted \(under way\).*Runtime started, answers \(not yet\)/)
    // it cannot be opened yet, and can be ended
    expect(actions(markup)).toEqual(['end'])
  })

  test('ready, asleep, waking up, and being deleted', () => {
    const ready = textOf(page(lookOf(READY)))
    expect(ready).toContain('Ready in 48 sec')
    expect(ready).toContain('Runtime 1.14.0 started, answers')
    expect(ready).toMatch(/Where Europe \(Frankfurt\) Ends on January 11, 2027 Limit \$20 for models \$4\.10 used so far/)
    const buttons = Object.fromEntries((['ready', 'sleeping', 'waking', 'ending'] as const).map((state) => [state, actions(page(lookOf({ ...READY, state }, state === 'ending' ? { may: { ...ALL, end: false } } : {})))]))
    expect(buttons).toEqual({ ready: ['open', 'end'], sleeping: ['open', 'wake', 'end'], waking: ['open', 'end'], ending: [] })
    // the last three days say that everything goes
    expect(textOf(page(lookOf({ ...READY, endsAt: at(2 * DAY) })))).toContain('Everything in it is deleted then')
    expect(ready).not.toContain('Everything in it is deleted then')
  })

  test('who only looks can neither open nor end it, and reads who can', () => {
    const markup = page(lookOf(READY, { may: { use: false, end: false, operate: false } }))
    expect([actions(markup), textOf(markup).includes('Owners, Admins and Editors can open it.')]).toEqual([[], true])
    // an editor opens the one of somebody else, and does not end it
    expect(actions(page(lookOf(READY, { may: { use: true, end: false, operate: false } })))).toEqual(['open'])
  })

  test('its limit: at the last dollar the page says that no agent works any more', () => {
    expect(page(lookOf({ ...READY, spentUsd: '19.999999' }))).not.toContain('data-trial-used-up')
    for (const spentUsd of ['20', '20.01']) expect(page(lookOf({ ...READY, spentUsd })), spentUsd).toContain('data-trial-used-up')
  })

  test('over: who ended it, each part with the moment when it was gone, and the way to another one', () => {
    const markup = page(lookOf(ENDED, { offer: { ...OFFER, left: 1 } }))
    expect([...markup.matchAll(/data-trial-deleted="(\w+)"/g)].map(([, part]) => part)).toEqual([...STUDIO_TRIAL_PARTS])
    expect(textOf(markup)).toContain('Olivia Owner ended the trial. It was deleted on')
    expect(textOf(markup)).toContain('You can have 1 more.')
    expect(actions(markup)).toEqual(['ask'])
    const none = page(lookOf(ENDED, { offer: { ...OFFER, left: 0 } }))
    expect(actions(none)).toEqual([])
    expect(textOf(none)).toContain('Your organisation has had its 3 trials. The next step is a Runtime in your own network.')
    expect(none).toContain('href="/o/acme-dev/studio/runtimes"')
  })

  test('a name is shown as it was typed', () => {
    const name = '<b>Zoë</b> العربية 🏭'
    expect(page(lookOf({ ...READY, askedBy: { id: IDS.user, name } }))).toContain('Asked for by &lt;b&gt;Zoë&lt;/b&gt; العربية 🏭 on')
    expect(textOf(page(lookOf({ ...READY, askedBy: null })))).toContain('Asked for by')
  })

  test('it could not be read: why, and the last answer stays', () => {
    const markup = page(lookOf(READY), { error: { code: 'network' } })
    expect([markup.includes('data-studio-problem'), actions(markup)]).toEqual([true, ['open', 'end']])
  })
})

describe('for operators', () => {
  test('each organisation with its state, its end and its cost; what is over has no button', () => {
    const markup = page(lookOf(null), { trials: trialsOf([row(), row({ organization: 'Globex <Dev>', state: 'sleeping' }), row({ organization: 'Umbrella', state: 'ended', endedAt: at(-DAY), since: at(-DAY) })]) })
    const text = textOf(markup)
    expect(text).toContain('Off for new organisations')
    expect(text).toContain('3 of 20 places are taken.')
    expect(text).toMatch(/Acme Dev Works .*\$4\.10/)
    expect(text).toContain('Globex &lt;Dev&gt; Fell asleep 2 hours ago')
    expect(text).toContain('Umbrella Deleted yesterday')
    expect(markup.match(/data-operator-act="stop"/g)).toHaveLength(2)
    expect(markup).toContain('aria-label="End the trial of Acme Dev"')
  })
  test('nobody yet, and nobody with this name', () => {
    expect(textOf(page(lookOf(null), { trials: trialsOf([]) }))).toContain('No organisation has had a trial yet.')
    expect(textOf(page(lookOf(null), { trials: trialsOf([], { find: 'x' }) }))).toContain('No trial of an organisation with this name.')
  })
  test('with the switch of the organisation off there is only their part', () => {
    const markup = page(null, { trials: trialsOf([row()]) })
    expect([markup.includes('data-trial-operators="1"'), markup.includes('data-trial="'), markup.includes('data-trial-made-up')]).toEqual([true, false, false])
  })
  test('days: a whole number from 1 to 90, also in the digits of another script or wide ones', () => {
    expect(['1', ' 7 ', '90', '７'].map(daysOf)).toEqual([1, 7, 90, 7])
    for (const wrong of ['', '0', '91', '-1', '1.5', '1e1', 'seven', '0x5', '999999']) expect(daysOf(wrong), wrong).toBeNull()
  })
})

describe('the words', () => {
  test('there is one for each state, step, part and problem', () => {
    for (const state of STUDIO_TRIAL_STATES) {
      expect(tagOf(t, { ...READY, state, readyAt: at(-3 * DAY) }, NOW).text, state).not.toContain('studio.')
      expect(stateForOperators(t, { state, since: at(-60) }, NOW), state).not.toContain('studio.')
    }
    expect(stepsOf(t, MAKING).map(({ text }) => text).filter((text) => text.includes('studio.'))).toEqual([])
    for (const key of [...STUDIO_TRIAL_PARTS.map((part) => PARTS[part]), ...STUDIO_TRIAL_PROBLEMS.map((problem) => PROBLEMS[problem])]) expect(t(key), key).not.toBe(key)
    for (const why of ['over', 'asked', 'operator', 'failed', 'organization'] as const) expect(endOf(t, { ...ENDED, ended: { why, by: null } }), why).toContain('deleted on')
  })
  test('how long it took is said on its first day only', () => {
    expect(tagOf(t, READY, NOW).text).toBe('Ready in 48 sec')
    expect(tagOf(t, { ...READY, createdAt: at(-DAY - 60), readyAt: at(-DAY - 1) }, NOW).text).toBe('Ready')
    expect([howLong(0), howLong(119_000), howLong(120_000), howLong(200_000)]).toEqual(['1 sec', '119 sec', '2 min', '3 min'])
  })
  test('money: whole dollars without cents, and what is less than a cent is not nothing', () => {
    expect(['20', '4.1', '0', '0.0012', '1234.567'].map(dollars)).toEqual(['$20', '$4.10', '$0', '$0.0012', '$1,234.57'])
  })
  test('the two limits have sentences of their own', () => {
    const problem = (limit: string, max: number) => studioProblem({ code: 'limit_reached', status: 422, details: { limit, max } })
    expect([problem('studio_trials_per_org', 3), problem('studio_trials', 20)].map(({ key }) => key)).toEqual(['studio.errors.trialLimit', 'studio.errors.trialPlaces'])
  })
})
