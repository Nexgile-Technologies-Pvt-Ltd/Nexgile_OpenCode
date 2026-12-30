/** The one word for each connection in the list: what somebody has to do first comes first. */
import { describe, expect, test } from 'bun:test'
import { LOCALES } from '../../i18n/all.ts'
import type { Listed } from '../kinds.ts'
import { daysUntil, endOf, SOON_DAYS, standingOf } from '../state.ts'

const NOW = Date.parse('2027-06-15T09:00:00Z')
const DAY = 86_400_000
const at = (days: number, ms = 0): string => new Date(NOW + days * DAY + ms).toISOString()
type Secret = NonNullable<Listed['secret']>
const kept = (endsAt: string | null = null): Secret => ({ source: 'stored', kept: { changedBy: null, changedAt: at(-30), hasOldKey: false, endsAt, oldUntil: null } } as unknown as Secret)
const MISSING: Secret = { source: 'stored', named: null, kept: null }
const named = (isGiven: boolean): Secret => ({ source: 'named', named: { name: 'shop-key', isGiven }, kept: null })
const ofFunction = (name: string, secret: Secret) => ({ name, ...secret })
const one = (over: Partial<Listed> = {}): Listed => ({ name: 'orders', kind: 'http', pausedAt: null, isOfPeople: false, secret: kept(), functionSecrets: [], ...over }) as Listed
const tested = (question?: string): Partial<Listed> => ({ lastTest: { ok: question === undefined, at: at(-1), ...(question && { question }) } }) as unknown as Partial<Listed>
const ready = (over: object = {}): Partial<Listed> => ({ kind: 'app', ready: { app: 'todoist', system: 'Todoist', way: 'key', account: null, look: null, lacks: null, ...over } }) as unknown as Partial<Listed>
const account = (state: string): Partial<Listed> => ready({ way: 'area', account: { state, agreedBy: null, connectedAt: null } })
const said = (over: Partial<Listed> = {}) => {
  const { tone, words, count } = standingOf(one(over), NOW)
  return [tone, words.slice('connect.state.'.length), ...(count === undefined ? [] : [count])]
}

describe('one word for how it stands', () => {
  test.each<[string, Partial<Listed>, unknown[]]>([
    ['nobody has tested it', {}, ['none', 'untested']],
    ['each person has an account of their own', { isOfPeople: true, secret: null }, ['none', 'people']],
    ['the last test was good', tested(), ['good', 'answers']],
    ['it was paused, whatever else is wrong', { ...tested('sign_in'), secret: MISSING, pausedAt: at(-1) }, ['none', 'paused']],
    ['nobody has given its secret', { secret: MISSING, ...tested() }, ['info', 'noSecret']],
    ['one function of a worker has none', { kind: 'worker', secret: null, functionSecrets: [ofFunction('a', kept()), ofFunction('b', MISSING)] }, ['info', 'noSecret']],
    // outside of the Runtime nobody can see whether it is there
    ['its secret stands in the environment', { secret: { source: 'environment', named: null, kept: null } }, ['none', 'untested']],
    ['its secret is one of the area', { secret: named(true) }, ['none', 'untested']],
    ['its secret is one of the area that nobody has given yet', { secret: named(false), ...tested() }, ['info', 'noSecret']],
    ['it does not answer', tested('reached'), ['bad', 'away']],
    ['nobody trusts its certificate', tested('certificate'), ['bad', 'certificate']],
    ['it does not take the account', tested('sign_in'), ['bad', 'refused']],
    ['the account may not read', tested('can_read'), ['bad', 'cannotRead']],
    ['the account may change something', tested('no_write'), ['bad', 'mayWrite']],
    ['an older Runtime does not say which question it was', { lastTest: { ok: false, at: at(-1) } } as unknown as Partial<Listed>, ['bad', 'wrong']],
    ['a ready system with a key that works', { ...ready({ look: { at: at(-1), account: null, problem: null } }) }, ['good', 'answers']],
    ['a ready system with a key that is refused', ready({ look: { at: at(-1), account: null, problem: { code: 'refused', message: 'x' } } }), ['bad', 'wrong']],
    ['nobody has agreed for the area', account('none'), ['info', 'noAccount']],
    ['the consent has ended', account('over'), ['bad', 'over']],
    ['somebody took the consent back over there', account('taken_back'), ['bad', 'takenBack']],
    ['the area has an account', account('ready'), ['good', 'answers']],
    ['a ready system does not take the key', ready({ look: { at: at(-1), account: null, problem: { code: 'sign_in_needed', message: 'x' } } }), ['bad', 'refused']],
    ['a right is missing', ready({ look: { at: at(-1), account: null, problem: null }, lacks: { rights: [], page: 'https://x.test' } }), ['bad', 'lacks']],
  ])('%s', (_, over, expected) => expect(said(over) as unknown[]).toEqual(expected))
})

describe('the end of a secret', () => {
  test('is said two weeks before, at the last day, and when it is over', () => {
    const ends = (endsAt: string) => said({ secret: kept(endsAt), ...tested() })
    expect([ends(at(SOON_DAYS)), ends(at(SOON_DAYS, -1)), ends(at(6, 1)), ends(at(1))]).toEqual([['good', 'answers'], ['info', 'ends', 13], ['info', 'ends', 6], ['info', 'ends', 1]])
    expect([ends(at(1, -1)), ends(at(0, 1)), ends(at(0)), ends(at(-400))]).toEqual([['info', 'endsToday'], ['info', 'endsToday'], ['bad', 'ended'], ['bad', 'ended']])
  })
  test('what is broken now comes before what ends soon', () => {
    expect([said({ secret: kept(at(3)), ...tested('sign_in') }), said({ secret: kept(at(-1)), ...tested('sign_in') })]).toEqual([['bad', 'refused'], ['bad', 'ended']])
  })
  test('the first one counts, also of a function and of the secret of the events', () => {
    expect(endOf(one({ secret: kept(at(9)), functionSecrets: [ofFunction('a', kept(at(4))), ofFunction('b', MISSING)], eventSecret: kept(at(7)) }))).toBe(NOW + 4 * DAY)
    expect([endOf(one()), endOf(one({ secret: null }))]).toEqual([null, null])
    expect([daysUntil(NOW + 6 * DAY + 1, NOW), daysUntil(NOW + 1, NOW), daysUntil(NOW - 1, NOW)]).toEqual([6, 0, -1])
  })
  test('one day and several have their own words', () => {
    for (const texts of Object.values(LOCALES) as Array<Record<string, string>>) expect([texts['connect.state.ends_one'], texts['connect.state.ends_other']!.includes('{{count}}')]).toEqual([expect.any(String), true])
  })
})
