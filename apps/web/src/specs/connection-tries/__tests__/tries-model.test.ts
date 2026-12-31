/** SWI-2: the words of the pages that lead through the try of a connection: each place, each state, each thing that goes wrong. */
import { describe, expect, test } from 'bun:test'
import { CONNECTION_TRY_COSTS, CONNECTION_TRY_WRONGS, TRY_PLACES, TRY_STEP_STATES, type ConnectionTry, type TryPlace } from '@nexgile/platform-client'
import { en, i18n } from '../../__tests__/fixtures'
import { theirWords } from '../their-words'
import { costKey, FAMILIES, nameKey, placeOf, pressKey, SEEN, seenKey, stateWords, stepKeys, stepPage, stepStateKey, systemKey, tryProblem, whyKeys, wrongKey } from '../tries-model'

const one = (over: Partial<ConnectionTry> = {}): ConnectionTry => ({ place: 'zoom_meetings', switch: 'specs.arriving_meetings', state: 'not_tried', steps: 6, done: 0, minutes: 30, cost: 'paid_plan', needs: ['zoom_cloud'], proof: null, trying: null, organizations: 0, everybodySince: null, isOffByHand: false, ...over })
const words = (over: Partial<ConnectionTry>) => {
  const { key, values, tone } = stateWords(one(over))
  return [en(key, values), tone]
}
const refusal = (status: number, reason?: string) => ({ status, code: 'conflict', body: { error: { code: 'conflict', message: '', details: reason ? { reason } : undefined } }, details: reason ? { reason } : undefined })

test('each place, what it costs and each number of a step has words', () => {
  for (const place of TRY_PLACES) for (const key of [nameKey(place), systemKey(place)]) expect([key, i18n.exists(key)]).toEqual([key, true])
  for (const cost of CONNECTION_TRY_COSTS) for (const short of [true, false]) expect([cost, i18n.exists(costKey(cost, short))]).toEqual([cost, true])
  for (const what of SEEN) for (const count of [1, 2]) expect([what, i18n.exists(seenKey(what), { count })]).toEqual([what, true])
  expect(seenKey('from_a_newer_platform')).toBe('specs.tries.seen.other')
  for (const state of TRY_STEP_STATES) for (const isQuestion of [true, false]) expect(i18n.exists(stepStateKey({ state, isQuestion }))).toBe(true)
  expect(stepStateKey({ state: 'passed', isQuestion: true })).not.toBe(stepStateKey({ state: 'passed', isQuestion: false }))
})

test('whatever goes wrong at whichever place has its sentence and three usual reasons, and no sentence shows a gap', () => {
  for (const wrong of [...CONNECTION_TRY_WRONGS, 'from_a_newer_platform']) {
    for (const place of TRY_PLACES) {
      const sentence = en(wrongKey(wrong, place))
      expect([wrong, place, sentence.length > 10, /\{\{|^specs\.|^web\./.test(sentence)]).toEqual([wrong, place, true, false])
      const why = whyKeys(wrong, place)
      expect([wrong, place, why.length, why.every((key) => i18n.exists(key)), new Set(why.map((key) => en(key))).size]).toEqual([wrong, place, 3, true, 3])
    }
  }
})

test('nobody is sent to another system: what a refusal says names the parts and the lists of the one that refused', () => {
  const all = (wrong: string, place: TryPlace) => [wrongKey(wrong, place), ...whyKeys(wrong, place)].map((key) => en(key)).join(' ')
  // which refusals each system gives: knowledge/meetings, knowledge/connections/session.ts
  const refused = ['rights_missing', 'credential_refused', 'credential_expired', 'policy_blocked', 'account_lacks']
  const names: Array<[TryPlace, string[], RegExp]> = [
    ['teams_meetings', refused, /Google|Zoom|Slack|Notion/],
    ['zoom_meetings', ['rights_missing', 'credential_refused', 'credential_expired', 'account_lacks'], /Google|Microsoft|admin consent|delegated|its value/],
    ['google_meet', [...refused, 'api_disabled'], /Drive|Microsoft|Zoom|admin consent|delegated|its value/],
    ['google_drive', ['rights_missing', 'credential_refused', 'policy_blocked', 'api_disabled'], /Meet|Microsoft|Zoom|admin consent|delegated|its value/],
    ['slack', ['rights_missing', 'credential_refused', 'policy_blocked'], /Google|Microsoft|Zoom|admin consent|delegated|its value/],
    ['notion', ['rights_missing', 'credential_refused'], /Google|Microsoft|Zoom|admin consent|delegated|its value/],
  ]
  for (const [place, wrongs, others] of names) for (const wrong of wrongs) expect([place, wrong, all(wrong, place).match(others)?.[0]]).toEqual([place, wrong, undefined])
  expect(all('api_disabled', 'google_meet')).toMatch(/Google Meet REST API or the Google Calendar API/)
  expect(all('rights_missing', 'teams_meetings')).toMatch(/admin consent/)
})

test('a step that is done under Settings or in a project leads there, in the organisation of the try', () => {
  const steps = Object.keys(i18n.getResourceBundle('en', 'translation')).flatMap((key) => {
    const found = /^specs\.tries\.step\.(\w+)\.(\w+)\.here$/.exec(key)
    return found ? [[found[1]!, found[2]!] as const] : []
  })
  expect(steps.length).toBeGreaterThan(25)
  for (const place of TRY_PLACES) {
    for (const [, step] of steps.filter(([family]) => family === FAMILIES[place])) {
      const text = en(stepKeys(place, step).here)
      const page = stepPage(place, step, 'try-it')
      const sends = /^Open Settings, Connections/.test(text) ? '/o/try-it/settings/connections' : /^Open the project|^Open Knowledge|^Open it in Knowledge|Sync now/.test(text) ? '/o/try-it/specs' : null
      if (sends) expect([place, step, page?.href]).toEqual([place, step, sends])
      if (page) expect(en(page.key, { organization: 'Acme' })).toMatch(/Acme.*new tab/)
    }
  }
  expect(stepPage('zoom_meetings', 'connect', 'try-it')?.href).toBe('/o/try-it/settings/connections')
  expect(stepPage('mail', 'service', 'try-it')).toBeNull()
})

test('the words of the other system stand only where it says some, and never an answer of it', () => {
  expect(theirWords('teams_meetings', 'credential_refused')).toContain('AADSTS')
  expect(theirWords('zoom_meetings', 'nothing_chosen')).toBeNull()
  expect(theirWords('zoom_meetings', null)).toBeNull()
})

test('where it stands, in one chip', () => {
  const organization = { id: '00000000-0000-4000-8000-000000000001', slug: 'acme', name: 'Acme' }
  expect(words({})).toEqual(['To be tried with a real account: 6 steps, about 30 minutes', 'waits'])
  expect(words({ state: 'trying', done: 2, trying: { organization, since: '2026-12-30T10:00:00.000Z', by: null } })[0]).toMatch(/Acme.*2 of 6/)
  expect(words({ state: 'on_for_some', organizations: 1 })).toEqual(['On for 1 organisation', 'good'])
  expect(words({ state: 'on_for_some', organizations: 1200 })).toEqual(['On for 1,200 organisations', 'good'])
  expect(words({ state: 'on_for_all' })[1]).toBe('good')
  // off by hand wins: nothing is on, whatever the places say
  expect(words({ state: 'on_for_all', isOffByHand: true })[1]).toBe('quiet')
  const old = { at: '2026-12-01T10:00:00.000Z', by: 'Olivia', version: '1.0.0', isOld: true }
  expect(words({ state: 'tried', proof: old })).not.toEqual(words({ state: 'tried', proof: { ...old, isOld: false } }))
  for (const state of ['not_tried', 'trying', 'tried', 'on_for_some', 'on_for_all'] as const) for (const key of Object.values(pressKey({ state }))) expect(i18n.exists(key)).toBe(true)
})

describe('why a press did nothing', () => {
  test('each reason of the platform in its own words', () => {
    for (const reason of ['tried_elsewhere', 'not_trying', 'off_by_hand', 'no_proof', 'old_proof', 'switch_refused', 'no_organization']) {
      const { key } = tryProblem(refusal(reason === 'no_organization' ? 404 : 409, reason))
      expect([reason, i18n.exists(key), key.startsWith('specs.tries.')]).toEqual([reason, true, true])
    }
  })
})

test('an address that is no place is none', () => {
  expect([placeOf('zoom_meetings'), placeOf('zoom'), placeOf('constructor'), placeOf(undefined)]).toEqual(['zoom_meetings', null, null, null])
})
