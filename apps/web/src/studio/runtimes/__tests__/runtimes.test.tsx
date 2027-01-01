/**
 * The page with the connected Runtimes (STU-12) without a browser: what it says in each state of a Runtime, to whom, and when a code was
 * used. In the browser: apps/web/e2e/studio/runtimes.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_RUNTIME_STATES, type StudioRuntime, type StudioRuntimeNumbers } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { matchStudioRoute, studioRuntimesPath } from '../../paths'
import { studioProblem } from '../../studio-errors'
import { codeStateOf, CodeSteps } from '../dialogs'
import { NumbersView } from '../Numbers'
import { clockLine, dollars, STATES, troubleLines } from '../runtime-words'
import { RuntimesView, type RuntimesViewProps } from '../RuntimesPage'

setupI18n()
const t = i18n.getFixedT('en')
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')

const NOW = Date.parse('2026-12-20T08:00:00.000Z')
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()
const FRESH: StudioRuntime = {
  id: IDS.created, name: 'Berlin', state: 'waiting', createdAt: at(-60), createdBy: null, codeExpiresAt: at(10), pairedAt: null, takenBackAt: null, lastSeenAt: null, version: null, clockBehindMs: null, takes: [], health: null, areas: [],
}
const CONNECTED: StudioRuntime = {
  ...FRESH, state: 'connected', codeExpiresAt: null, pairedAt: at(-50), lastSeenAt: at(-1), version: '1.4.0', takes: ['releases', 'try'], health: { ready: true, parts: [], troubles: [] },
  areas: [
    { id: 'finance', isTest: false, open: 1_204, active: [{ package: 'refund', version: '1.2.0', digest: 'a'.repeat(64) }, { package: 'invoice', version: '2.0.0', digest: 'b'.repeat(64) }], models: [], files: false, chat: false, code: 'not_here', pins: false, texts: false },
    { id: 'sandbox', isTest: true, open: 1, active: [], models: [], files: false, chat: false, code: 'not_here', pins: false, texts: false },
  ],
}
const nothing = () => {}
const page = (runtimes: StudioRuntime[] | null, over: Partial<RuntimesViewProps> = {}) =>
  html(<RuntimesView list={runtimes && { runtimes, limit: 50, ours: null }} error={null} client={{ call: () => { throw new Error('not asked') } } as never} orgId={IDS.acme} orgSlug="acme-dev" mayManage offersTrial={false} now={NOW} onRetry={nothing} onConnect={nothing} onAction={nothing} {...over} />)
const actions = (markup: string) => [...markup.matchAll(/data-runtime-action="(\w+)"/g)].map(([, action]) => action)

describe('the page', () => {
  test('its address, with or without a slash at the end, and nothing below it', () => {
    expect(['runtimes', 'runtimes/'].map(matchStudioRoute)).toEqual([{ page: 'runtimes' }, { page: 'runtimes' }])
    for (const rest of [`runtimes/${IDS.acme}`, 'runtimes/x', 'Runtimes']) expect(matchStudioRoute(rest), rest).toEqual({ page: 'notFound' })
    expect(studioRuntimesPath('a b')).toBe('/o/a%20b/studio/runtimes')
  })
  test('the one that Nexgile runs for a first try is marked, belongs to no unit, and has its actions on a page of its own', () => {
    const markup = page([{ ...CONNECTED, name: 'Trial', isTrial: true }, { ...CONNECTED, id: IDS.beta }])
    expect(actions(markup)).toHaveLength(4)
    expect(markup.match(/data-runtime-trial/g)).toHaveLength(1)
    expect(markup.match(/href="\/o\/acme-dev\/studio\/runtimes\/trial"/g)).toHaveLength(1)
  })
  test('of a Runtime with many areas the first twelve stand there, with a way to all of them, and a sentence where Studio hears of no more', () => {
    const withAreas = (count: number) => page([{ ...CONNECTED, areas: Array.from({ length: count }, (_, at) => ({ ...CONNECTED.areas[1]!, id: `plant-${at + 1}` })) }])
    const shown = (markup: string) => markup.match(/data-runtime-area="/g)?.length
    expect([shown(withAreas(12)), shown(withAreas(13)), shown(withAreas(200))]).toEqual([12, 12, 12])
    expect(withAreas(12)).not.toContain('data-runtime-areas-all')
    expect(textOf(withAreas(13))).toContain('Show all 13 areas')
    expect(withAreas(199)).not.toContain('data-runtime-areas-most')
    expect(textOf(withAreas(200))).toContain('Studio hears of no more than 200 areas of one Runtime.')
  })
  test('the way to a trial shows only where Nexgile runs them, also to who connects nothing', () => {
    for (const mayManage of [true, false]) for (const runtimes of [[], [CONNECTED]]) {
      expect(page(runtimes, { mayManage })).not.toContain('data-trial-link')
      expect(page(runtimes, { mayManage, offersTrial: true }).match(/data-trial-link/g)).toHaveLength(1)
    }
  })
  test('one for real work that Nexgile runs is marked, has its actions on its own page, and is offered only where there is a place for it', () => {
    const markup = page([{ ...CONNECTED, name: 'Hosted', isHosted: true }, { ...CONNECTED, id: IDS.beta }])
    expect(actions(markup)).toHaveLength(4)
    expect([markup.match(/data-runtime-hosted/g), markup.match(/data-runtime-trial/g)]).toEqual([['data-runtime-hosted'], null])
    expect(markup.match(/href="\/o\/acme-dev\/studio\/runtimes\/hosted"/g)).toHaveLength(1)
    for (const runtimes of [[], [CONNECTED]]) {
      expect(page(runtimes)).not.toContain('data-hosted-link')
      const both = page(runtimes, { offersTrial: true, offersHosted: true })
      expect([both.match(/data-hosted-link/g), both.match(/data-trial-link/g)].map((all) => all?.length)).toEqual([1, 1])
    }
  })
  test('none yet: who may connect one has the button, once; others read who can', () => {
    expect(page([]).match(/data-connect-runtime/g)).toHaveLength(1)
    expect(page([FRESH]).match(/data-connect-runtime/g)).toHaveLength(1)
    // whoever has none finds how one is installed (#2211)
    expect(page([])).toMatch(/<a href="[^"]+\/docs\/agents\/install\.md"[^>]*data-how-to-install/)
    expect(page([FRESH])).not.toContain('data-how-to-install')
    const viewer = page([], { mayManage: false })
    expect(viewer).not.toContain('data-connect-runtime')
    expect(viewer).not.toContain('data-how-to-install')
    expect(textOf(viewer)).toContain('Owners and admins can connect one.')
  })
  test('before the first answer it says so; after a failure the last list stays beside the problem', () => {
    expect(textOf(page(null))).toContain('Loading the Runtimes…')
    const failed = page([CONNECTED], { error: { status: 0, code: 'network' } })
    expect(failed).toContain('data-studio-problem="cloud.common.offline"')
    expect(textOf(failed)).toContain('Berlin')
    expect(textOf(page(null, { error: { status: 0, code: 'network' } }))).not.toContain('Loading the Runtimes…')
  })
  test('a connected one: last contact, version, areas with what is active, and what it takes', () => {
    const markup = page([CONNECTED])
    const text = textOf(markup)
    for (const part of ['Berlin Connected', 'Last contact: 1 minute ago', 'Version 1.4.0', 'finance 1,204 open runs Active: refund 1.2.0 and invoice 2.0.0', 'sandbox For tests 1 open run No agent is active here.', 'Its settings let Studio send: the list of releases and drafts to try in an area for tests.', 'Runs of the last 30 days']) expect(text).toContain(part)
    for (const not of ['data-runtime-clock', 'data-runtime-troubles', 'role="alert"']) expect(markup).not.toContain(not)
    expect(textOf(page([{ ...CONNECTED, takes: [] }]))).toContain('Its settings let Studio send nothing.')
    // a package of a project that is shut to them is left out, so for them "none" is only what they see
    expect(textOf(page([CONNECTED], { mayManage: false }))).toContain('No agent that you see is active here.')
  })
  test('one that runs no tests from Studio says what it needs for that, and where that is written', () => {
    const none = page([CONNECTED])
    expect(textOf(none)).toContain('It runs no tests from Studio yet. Its settings have to allow them, and it needs an area for tests, with a test system for each connection of the agent. How to set that up')
    expect(none).toMatch(/<a href="[^"]+\/docs\/agents\/connect-studio\.md#the-tests-of-a-draft"/)
    // it takes them, but has no area for them, and the other way round
    expect(page([{ ...CONNECTED, takes: ['tests'], areas: CONNECTED.areas.filter(({ isTest }) => !isTest) }])).toContain('data-runtime-no-tests')
    expect(page([{ ...CONNECTED, takes: ['tests'] }])).not.toContain('data-runtime-no-tests')
    // nobody knows it of one that was never heard, one that was taken back runs nothing, and those that Nexgile runs are set up there
    for (const over of [FRESH, { ...CONNECTED, state: 'taken_back', pairedAt: null, takenBackAt: at(-5) }, { ...CONNECTED, isTrial: true }, { ...CONNECTED, isHosted: true }] as StudioRuntime[]) expect(page([over]), over.state).not.toContain('data-runtime-no-tests')
  })
  test('each other state says what it means, and what to do', () => {
    const line = (over: Partial<StudioRuntime>) => /data-runtime-line="">(.*?)<\/p>/.exec(page([{ ...CONNECTED, ...over }]))![1]
    expect(line({ ...FRESH })).toMatch(/^Its code works until .*Nobody has used it yet\.$/)
    expect(line({ ...FRESH, codeExpiresAt: null })).toBe('Its code does not work any more. Make a new one to connect it.')
    expect(line({ state: 'silent', lastSeenAt: at(-600) })).toMatch(/^Studio has heard nothing since .*goes on working in its network/)
    expect(line({ state: 'silent', lastSeenAt: null })).toContain('Studio has not heard from it yet')
    expect(line({ state: 'taken_back', pairedAt: null, takenBackAt: at(-5) })).toMatch(/^Its key was taken back on /)
    expect(Object.keys(STATES).sort()).toEqual([...STUDIO_RUNTIME_STATES].sort())
    // what a silent one said is of the past
    expect(textOf(page([{ ...CONNECTED, state: 'silent' }]))).toContain('Areas, as it said last')
    expect(textOf(page([{ ...CONNECTED, codeExpiresAt: at(5) }]))).toContain('The Runtime that uses the code takes the place of this one.')
  })
  test('who may manage has the actions that make sense now; a viewer and an editor see all the rest and none of them', () => {
    expect(actions(page([CONNECTED]))).toEqual(['code', 'rename', 'takeBack', 'remove'])
    expect(textOf(page([FRESH]))).toContain('Take the code back')
    // nothing is left to take back
    expect(actions(page([{ ...FRESH, codeExpiresAt: null }]))).toEqual(['code', 'rename', 'remove'])
    const viewer = page([CONNECTED], { mayManage: false })
    expect(actions(viewer)).toEqual([])
    expect(textOf(viewer)).toContain('refund 1.2.0')
    expect(viewer).toContain('data-runtime-numbers')
  })
  test('what is wrong there: the clock, the parts that do not answer, and what operators have to repair', () => {
    const wrong = page([{ ...CONNECTED, clockBehindMs: 600_000, health: { ready: false, parts: ['database', 'objects'], troubles: [{ code: 'model.model_gone', count: 3 }, { code: 'release.key_ends_soon', count: 1 }, { code: 'release.taken_back', count: 1 }, { code: 'constructor.odd', count: 1 }] } }])
    const text = textOf(wrong)
    expect(text).toContain('The clock of its server is 10 minutes behind.')
    expect(text).toContain("These parts of it don't answer: database and objects.")
    expect(text).toContain('A model does not exist any more (3 times) The time of a release key ends soon, or is over A release was taken back in Studio Something has to be repaired (constructor.odd)')
    // a silent one is not ready because nobody knows
    expect(textOf(page([{ ...CONNECTED, state: 'silent', health: { ready: false, parts: ['database'], troubles: [] } }]))).not.toContain("don't answer")
  })
  test('the longest name, other scripts and signs of HTML stay a text', () => {
    for (const name of ['x'.repeat(100), 'القاهرة <b>', '柏林 🏭']) expect(page([{ ...CONNECTED, name }])).toContain(name.replace('<b>', '&lt;b&gt;'))
  })
})

describe('the words', () => {
  test('the clock: behind, ahead, and one minute', () => {
    expect([null, 600_000, -7_200_000, 61_000, -61_000].map((ms) => clockLine(t, ms))).toEqual([null, 'The clock of its server is 10 minutes behind.', 'The clock of its server is 120 minutes ahead.', 'The clock of its server is 1 minute behind.', 'The clock of its server is 1 minute ahead.'])
  })
  test('every kind that the Runtime has is said in the words of its Console, and one of a newer Runtime with its code', () => {
    const start = 'problems.about.'
    const inConsole = Object.entries(JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../agent-console/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>).filter(([key]) => key.startsWith(start) && key !== `${start}other`)
    expect(inConsole.length).toBeGreaterThan(30)
    for (const [key, text] of inConsole) expect(troubleLines(t, [{ code: key.slice(start.length), count: 1 }])).toEqual([{ about: key.slice(start.length), count: 1, text }])
    expect(troubleLines(t, [{ code: 'new.thing', count: 4 }])).toEqual([{ about: 'new.thing', count: 4, text: 'Something has to be repaired (new.thing)' }])
  })
  test('costs keep the parts of a cent below a dollar', () => {
    expect(['0', '0.00321', '0.5', '12.345', '1204.5'].map(dollars)).toEqual(['$0.00', '$0.0032', '$0.50', '$12.35', '$1,204.50'])
  })
  test('a full organisation reads how many Runtimes it can have', () => {
    expect(studioProblem({ status: 422, code: 'limit_reached', details: { limit: 'studio_runtimes_per_org', max: 50 } })).toMatchObject({ key: 'studio.errors.runtimeLimit', values: { max: 50 } })
  })
})

describe('a code', () => {
  const pairing = { code: '8KZW-3M4T-Q0XR-7HJN', expiresAt: at(15) }
  test('waits, was used, or does not work any more', () => {
    const [none, old, now] = [{ pairedAt: null }, { pairedAt: at(-50) }, { pairedAt: at(0), codeExpiresAt: null }]
    expect(codeStateOf(pairing, none, { pairedAt: null, codeExpiresAt: at(15) })).toBe('waiting')
    // the Runtime that was connected before goes on, and is not the one that this code is for
    expect(codeStateOf(pairing, old, { pairedAt: at(-50), codeExpiresAt: at(15) })).toBe('waiting')
    expect([codeStateOf(pairing, none, now), codeStateOf(pairing, old, now)]).toEqual(['connected', 'connected'])
    // its time is over; it was taken back; somebody else made another one, before or after a Runtime came
    expect(codeStateOf(pairing, none, { pairedAt: null, codeExpiresAt: null })).toBe('over')
    expect(codeStateOf(pairing, old, { pairedAt: at(-50), codeExpiresAt: null })).toBe('over')
    expect(codeStateOf(pairing, none, { pairedAt: null, codeExpiresAt: at(20) })).toBe('over')
    expect(codeStateOf(pairing, none, { pairedAt: at(1), codeExpiresAt: at(20) })).toBe('over')
  })
  test('is shown with the address and the command as long as it works, and not after', () => {
    const steps = (state: 'waiting' | 'connected' | 'over') => html(<CodeSteps pairing={pairing} state={state} address="https://studio.example.test" />)
    // first the code alone, for the page Studio of the Console (#2101), then what somebody at the server does without it
    expect(textOf(steps('waiting'))).toMatch(/on its page Studio.*8KZW-3M4T-Q0XR-7HJN.*Is there no such page\?.*studio pair --code 8KZW-3M4T-Q0XR-7HJN/s)
    expect(textOf(steps('waiting'))).toContain('https://studio.example.test')
    expect([steps('connected'), steps('over')].map((markup) => markup.includes(pairing.code))).toEqual([false, false])
    expect(textOf(steps('connected'))).toContain('The Runtime is connected.')
  })
})

describe('the numbers', () => {
  const counts = { started: 1_200, done: 1_100, failed: 4, canceled: 1, overdue: 0, costUsd: '12.5' }
  const numbers: StudioRuntimeNumbers = { from: '2026-11-21', to: '2026-12-20', days: [{ day: '2026-12-20', ...counts }, { day: '2026-12-19', ...counts, costUsd: '0' }], packages: [{ area: 'finance', package: 'refund', ...counts, costUsd: '12.5' }], more: false }
  const cells = (markup: string, row: string) => [...new RegExp(`data-numbers-row="${row}">(.*?)</tr>`).exec(markup)![1]!.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell]) => cell)
  test('by package and by day, each count under its column', () => {
    const markup = html(<NumbersView numbers={numbers} />)
    expect([...markup.matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/g)].slice(1, 7).map(([, head]) => head)).toEqual(['Started', 'Done', 'Failed', 'Cancelled', 'Overdue', 'Cost of models'])
    expect(cells(markup, 'finance refund')).toEqual(['1,200', '1,100', '4', '1', '0', '$12.50'])
    expect(cells(markup, '2026-12-19')).toEqual(['1,200', '1,100', '4', '1', '0', '$0.00'])
    expect(textOf(markup)).toContain('Dec 20, 2026')
    expect(textOf(markup)).not.toContain('with the most runs')
    expect(textOf(html(<NumbersView numbers={{ ...numbers, more: true }} />))).toContain('This is the 1 agent with the most runs.')
  })
  test('none yet', () => {
    expect(textOf(html(<NumbersView numbers={{ ...numbers, days: [], packages: [] }} />))).toContain('It told no run in the last 30 days.')
  })
})
