/**
 * A release in the trial (HST-2) without a browser: what the page of a release says before anybody presses "Try it hosted", to whom, and the four steps beside the trial. In the
 * browser: apps/web/e2e/studio/hosted.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import {
  STUDIO_TRIAL_OBSTACLES, STUDIO_TRIAL_RELEASE_PROBLEMS, STUDIO_TRIAL_SEND_REFUSALS, STUDIO_TRIAL_STATES, STUDIO_TRIAL_STEPS, StudioTrialLook, StudioTrialOffer, type StudioTrial, type StudioTrialPlan, type StudioTrialRelease,
} from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { TryHostedView } from '../../release/TryHosted'
import { ReleaseCard } from '../ReleaseCard'
import { OBSTACLES, problemWords, waysOf, wayWords } from '../release-words'

setupI18n()
const t = i18n.getFixedT('en')
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ')
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const has = (markup: string, ...names: string[]) => names.filter((name) => markup.includes(`${name}=`))

const AT = '2026-12-28T12:00:00.000Z'
const PLAN: StudioTrialPlan = {
  systems: [{ name: 'ledgerly', title: 'Ledgerly', kind: 'http', madeUp: 'ledgerly' }, { name: 'desk', title: 'Help desk', kind: 'app', madeUp: 'zendesk' }, { name: 'erp', title: 'Our <b>ERP</b>', kind: 'sap', madeUp: null }],
  obstacles: [], models: ['main'], roles: ['clerk', 'manager'], chats: [{ agent: 'helper', title: 'Helper' }],
  starts: [{ workflow: 'refund', trigger: 'by-hand', title: 'Check a refund', example: { id: 'late-order', title: 'An order that came late' } }, { workflow: 'letter', trigger: 'by-hand', title: 'Write a letter', example: null }],
}
const SENT: StudioTrialRelease = {
  projectId: IDS.created, projectTitle: 'Refunds', releaseId: IDS.user, package: 'refunds', version: '1.0.0', forTests: false, approvedBy: { id: IDS.user, name: 'Olivia Owner' }, isTakenBack: false, askedBy: { id: IDS.user, name: 'Adam Admin' }, askedAt: AT,
  state: 'active', problem: null, said: null, activeAt: AT, isReplaced: false, answered: ['desk', 'ledgerly'], ownData: [], plan: PLAN,
}
const TRIAL: StudioTrial = {
  id: IDS.created, state: 'ready', steps: STUDIO_TRIAL_STEPS.map((step) => ({ step, doneAt: AT })), askedBy: { id: IDS.user, name: 'Olivia Owner' }, createdAt: AT, readyAt: AT, place: 'Europe (Frankfurt)', endsAt: AT, limitUsd: '20', spentUsd: '0', version: '1.14.0',
  problem: null, ended: null, deleted: null,
}

describe('at a release that was signed', () => {
  const OFFER: StudioTrialOffer = { plan: PLAN, trial: null, sent: null, replaces: null, refusal: null, maySend: true }
  const part = (over: Partial<StudioTrialOffer> = {}, more: { isPersonal?: boolean; busy?: boolean; refused?: unknown } = {}) =>
    html(<TryHostedView offer={StudioTrialOffer.parse({ ...OFFER, ...over })} orgSlug="acme-dev" isPersonal={false} busy={false} refused={null} onSend={() => {}} {...more} />)

  test('says what is made up, what is left out, and who sees it, before the press', () => {
    const markup = part()
    expect(has(markup, 'data-try-hosted', 'data-try-made-up', 'data-try-left-out', 'data-try-seen', 'data-try-first')).toHaveLength(5)
    const text = textOf(markup)
    expect(text).toContain('Made up there: Ledgerly and Help desk. Nothing goes to your real systems.')
    expect(text).toContain('Left out there, because the trial has no made-up system for it: Our <b>ERP</b>. A step that needs it stops there and says so.')
    expect(text).toContain('There is no trial Runtime yet. The press makes one')
    expect(text).toContain('Every Owner, Admin and Editor of your organisation can open the trial')
    expect(markup).not.toContain('<b>')
    // alone in a personal space, nobody else sees it
    expect(part({}, { isPersonal: true })).not.toContain('data-try-seen')
    expect(textOf(part({ plan: { ...PLAN, systems: [] } }))).toContain('It needs no other system.')
  })

  test('says that the trial wakes up first, and what it replaces there', () => {
    const text = textOf(part({ trial: { state: 'sleeping', endsAt: AT }, replaces: '0.9.0' }))
    expect(text).toContain('Your trial sleeps. The press wakes it up first')
    expect(text).toContain('It takes the place of version 0.9.0, which is active in the trial now.')
    expect(text).not.toContain('There is no trial Runtime yet')
  })

  test('with something that no trial has there is no button, and each reason has its words', () => {
    const markup = part({ plan: { ...PLAN, obstacles: [...STUDIO_TRIAL_OBSTACLES] }, refusal: 'cannot' })
    expect([...markup.matchAll(/data-try-obstacle="(\w+)"/g)].map(([, one]) => one)).toEqual([...STUDIO_TRIAL_OBSTACLES])
    expect(markup).not.toContain('data-try-hosted')
    expect(markup).toContain('href="/o/acme-dev/studio/runtimes"')
    for (const one of STUDIO_TRIAL_OBSTACLES) expect(t(OBSTACLES[one])).not.toContain('studio.')
  })

  test('at the limit, at the end and after the last trial there is no button either, and the page says why', () => {
    for (const refusal of STUDIO_TRIAL_SEND_REFUSALS) expect(part({ refusal }), refusal).not.toContain('data-try-hosted')
    const said = Object.fromEntries((['at_limit', 'ending', 'none_left'] as const).map((refusal) => [refusal, textOf(part({ refusal }))]))
    expect(said.at_limit).toContain('have used up their limit')
    expect(said.ending).toContain('is being deleted now')
    expect(said.none_left).toContain('has had its 3 trials')
  })

  test('sent: how far it is, no second press, and the way there', () => {
    const waiting = part({ trial: { state: 'making', endsAt: AT }, sent: { ...SENT, state: 'waiting', activeAt: null, answered: [] } })
    expect(has(waiting, 'data-try-hosted', 'data-try-open')).toEqual(['data-try-open'])
    expect(textOf(waiting)).toContain('on its way to your trial')
    const active = part({ trial: { state: 'ready', endsAt: AT }, sent: SENT })
    expect([has(active, 'data-try-hosted', 'data-try-open'), textOf(active).includes('is active in your trial')]).toEqual([['data-try-open'], true])
    // another version took its place: it can go there again
    expect(textOf(part({ trial: { state: 'ready', endsAt: AT }, sent: { ...SENT, isReplaced: true }, replaces: '1.1.0' }))).toContain('It takes the place of version 1.1.0')
    expect(part({ trial: { state: 'ready', endsAt: AT }, sent: { ...SENT, isReplaced: true }, replaces: '1.1.0' })).toContain('data-try-hosted')
    const failed = part({ trial: { state: 'ready', endsAt: AT }, sent: { ...SENT, state: 'failed', problem: 'refused', said: 'The key is not known here.', activeAt: null, answered: [] } })
    expect(textOf(failed)).toContain('did not get into your trial. The Runtime of the trial refused it. The key is not known here.')
    expect(textOf(failed)).toMatch(/Try again/)
    // what no try can change has no button for one
    for (const problem of ['cannot', 'taken_back'] as const) expect(part({ sent: { ...SENT, state: 'failed', problem, activeAt: null } }), problem).not.toContain('data-try-hosted')
  })

  test('a Viewer sees no button: nothing before somebody sent it, and then how far it is', () => {
    expect(part({ maySend: false })).toBe('')
    expect(part({ maySend: false, plan: { ...PLAN, obstacles: ['code'] }, refusal: 'cannot' })).toBe('')
    const markup = part({ maySend: false, trial: { state: 'ready', endsAt: AT }, sent: { ...SENT, state: 'failed', problem: 'away' } })
    expect(has(markup, 'data-try-hosted', 'data-try-sent', 'data-try-seen')).toEqual(['data-try-sent'])
  })
})

describe('beside the trial', () => {
  const card = (release: StudioTrialRelease | null, { trial = TRIAL, use = true, refused = null as unknown } = {}) =>
    html(<ReleaseCard look={StudioTrialLook.parse({ trial, release, offer: { place: 'x', days: 14, limitUsd: '20', idleMinutes: 30, left: 2 }, may: { use, end: use, operate: false } })} orgId={IDS.acme} orgSlug="acme-dev" heading={{ current: null }} busy={false} refused={refused} onAgain={() => {}} />)
  const hows = (markup: string) => Object.fromEntries([...markup.matchAll(/data-way-step="(\w+)" data-how="(\w+)"/g)].map(([, step, how]) => [step, how]))

  test('four steps, the chat and the example, and what comes after the trial', () => {
    const markup = card(SENT)
    expect(hows(markup)).toEqual({ signed: 'done', sent: 'done', systems: 'done', ready: 'yours' })
    const text = textOf(markup)
    expect(text).toMatch(/Refunds .*Release 1\.0\.0 is signed \(done\).*Approved by Olivia Owner.*Installed and active.*Ledgerly and Help desk Left out: Our <b>ERP<\/b>.*Ready to try \(your turn\)/)
    expect([...markup.matchAll(/data-way="(\w+)" data-way-id="([\w.-]+)"/g)].map(([, kind, id]) => [kind, id])).toEqual([['chat', 'helper'], ['start', 'refund.by-hand'], ['start', 'letter.by-hand']])
    expect(text).toMatch(/Open the chat \(opens in a new tab\) Start with the example “An order that came late”.*1 more way to try it/)
    expect(text).toContain('install a Runtime in your network and send the same release there')
    expect(text).toMatch(/Your own systems Ledgerly Help desk Our <b>ERP<\/b> Models, for these roles main People, for these roles clerk manager/)
    expect(markup).toContain(`href="/o/acme-dev/studio/projects/${IDS.created}/releases?release=${IDS.user}"`)
  })

  test('for a Viewer it is ready too, and not their turn', () => {
    const markup = card(SENT, { use: false })
    expect(hows(markup)).toEqual({ signed: 'done', sent: 'done', systems: 'done', ready: 'done' })
    expect(textOf(markup)).toMatch(/Ready to try \(done\).*Owners, Admins and Editors can open it\./)
    expect(textOf(markup)).toContain('The release is ready to try.')
    expect(textOf(markup)).not.toMatch(/your turn|with an example/)
    expect(has(markup, 'data-way', 'data-way-more')).toEqual([])
    expect(hows(card({ ...SENT, isTakenBack: true }, { use: false }))).toMatchObject({ ready: 'next' })
  })

  test('released for tests, or by somebody who is gone', () => {
    expect(textOf(card({ ...SENT, forTests: true, approvedBy: null }))).toContain('Released only for tests, which needs no second person')
    expect(textOf(card({ ...SENT, approvedBy: null }))).toContain('Approved by somebody who is not here any more')
  })

  test('a made-up system that could not hold the data of the test cases: which one, and what that means for an example', () => {
    const text = textOf(card({ ...SENT, ownData: ['ledgerly'] }))
    expect(text).toContain('Ledgerly could not take the data of your test cases and has its own. An example may not find what it names.')
    // it is ready all the same
    expect(hows(card({ ...SENT, ownData: ['ledgerly'] }))).toEqual({ signed: 'done', sent: 'done', systems: 'done', ready: 'yours' })
    expect(textOf(card({ ...SENT, ownData: ['desk', 'ledgerly'] }))).toContain('Ledgerly and Help desk could not take the data of your test cases and have their own.')
    expect(textOf(card(SENT))).not.toContain('could not take')
  })

  test('on its way: what it waits for, and nothing to open yet', () => {
    const waiting: StudioTrialRelease = { ...SENT, state: 'waiting', activeAt: null, answered: [] }
    const said = Object.fromEntries(STUDIO_TRIAL_STATES.filter((state) => state !== 'ended').map((state) => [state, textOf(card(waiting, { trial: { ...TRIAL, state } }))]))
    expect(said.making).toContain('As soon as the trial is ready')
    for (const state of ['sleeping', 'waking']) expect(said[state], state).toContain('As soon as the trial is awake')
    expect(said.ready).toContain('Is being installed')
    const markup = card(waiting)
    expect([hows(markup), has(markup, 'data-way', 'data-way-again')]).toEqual([{ signed: 'done', sent: 'now', systems: 'next', ready: 'next' }, []])
    // a try that failed, and the next one comes by itself
    expect(textOf(card({ ...waiting, problem: 'away' }))).toContain('The trial did not answer. It is tried again by itself.')
  })

  test('each problem has its words, stands at its step, and can be tried again unless that cannot help', () => {
    for (const problem of STUDIO_TRIAL_RELEASE_PROBLEMS) {
      const release: StudioTrialRelease = { ...SENT, state: 'failed', problem, activeAt: problem === 'systems' ? AT : null, answered: problem === 'systems' ? ['desk'] : [] }
      const markup = card(release)
      expect(problemWords(t, release), problem).not.toContain('studio.')
      expect(hows(markup), problem).toEqual(problem === 'systems' ? { signed: 'done', sent: 'done', systems: 'failed', ready: 'next' } : { signed: 'done', sent: 'failed', systems: 'next', ready: 'next' })
      expect(markup.includes('data-way-again'), problem).toBe(problem !== 'cannot' && problem !== 'taken_back')
      expect(markup, problem).not.toContain('data-way="')
      // which one it is, and only that one
      expect(textOf(markup).includes('No answer from: Ledgerly Left out: Our <b>ERP</b>'), problem).toBe(problem === 'systems')
      expect(card(release, { use: false }), problem).not.toContain('data-way-again')
    }
  })

  test('a Viewer reads the steps and opens nothing; at its end nobody does', () => {
    expect(has(card(SENT, { use: false }), 'data-way', 'data-way-again')).toEqual([])
    expect(card(SENT, { trial: { ...TRIAL, state: 'ending' } })).not.toContain('data-way="')
  })

  test('nothing sent yet: how one does it, for whoever can, and for whoever looks', () => {
    expect(textOf(card(null))).toContain('press “Try it hosted” there')
    expect(textOf(card(null, { trial: null as never }))).toContain('Without a trial, that makes one too')
    expect(textOf(card(null, { use: false }))).toContain('Whoever works on a project and can open the trial')
  })

  test('taken back, and replaced by another version, are said', () => {
    const back = card({ ...SENT, isTakenBack: true })
    expect(back).toContain('data-way-taken-back')
    // nothing new starts with it, so nothing leads there
    expect(back).not.toContain('data-way-id')
    expect(card(SENT)).toContain('data-way-id')
    expect(card({ ...SENT, isReplaced: true })).toContain('data-way-replaced')
  })

  test('the pages of the trial that it opens', () => {
    expect(waysOf(SENT).map(({ to }) => to)).toEqual(['/work/trial/chat/new/refunds/helper', '/areas/trial/starts/refunds.refund.by-hand?example=late-order', '/areas/trial/starts/refunds.letter.by-hand'])
    const two = waysOf({ ...SENT, plan: { ...PLAN, chats: [...PLAN.chats, { agent: 'judge', title: 'Judge' }] } })
    // the first of each kind is in sight
    expect(two.map((way) => wayWords(t, way, two))).toEqual(['Talk to Helper', 'Start with the example “An order that came late”', 'Talk to Judge', 'Open the form “Write a letter”'])
    const none = card({ ...SENT, plan: { ...PLAN, chats: [], starts: [] } })
    expect([textOf(none).includes('Nothing in it is started by hand'), none.includes('data-way="')]).toEqual([true, false])
  })
})
