/** AUT-8: the words of the card "Workstreams that live in a channel" with the real English strings: when a summary comes, what holds one, what the search finds, and what a refused change says. */
import { describe, expect, test } from 'bun:test'
import { CHAT_HOME_HELD, PlatformApiError, type ChatHome } from '@nexgile/platform-client'
import { en } from '../../../specs/__tests__/fixtures'
import { canHost, foundHomes, heldKey, homeProblem, homeRoom, isTime, sameWhen, waitsForSomebody, type When, whenText } from '../workstreams-model'

const say = (key: string, values?: Record<string, string | number>) => en(key, values)
const when = (over: Partial<When> = {}): When => ({ every: 'week', day: 1, at: '09:00', timeZone: 'Europe/Vienna', ...over })
const home = (name: string, room: string | null, over: Partial<ChatHome> = {}) => ({
  id: name, workstream: { name }, room: { name: room, isPrivate: room === null }, title: 'Slack', workspace: { name: 'Checkout' }, owner: { displayName: 'Mia Member' }, held: null, ...when(), ...over,
}) as ChatHome

describe('when a summary comes', () => {
  test('says the day and the time, and the time zone only when it is not the one of the reader', () => {
    // the picture of the issue: "report on Mondays at 9:00, questions at once"
    expect(whenText(when(), say, 'Europe/Vienna')).toBe('report on Mondays at 9:00 AM, questions at once')
    expect(whenText(when({ day: 0, at: '23:59' }), say, 'Europe/Vienna')).toBe('report on Sundays at 11:59 PM, questions at once')
    expect(whenText(when({ every: 'day', at: '00:00' }), say, 'Europe/Vienna')).toBe('report each day at 12:00 AM, questions at once')
    expect(whenText(when(), say, 'America/New_York')).toBe('report on Mondays at 9:00 AM (Europe/Vienna), questions at once')
    expect(whenText(when({ timeZone: 'America/New_York' }), say, undefined)).toContain('(America/New York)')
    expect(new Set([0, 1, 2, 3, 4, 5, 6].map((day) => whenText(when({ day }), say, 'Europe/Vienna'))).size).toBe(7)
    // a day of tomorrow's platform is no reason to show a key
    expect(whenText(when({ day: 9 }), say, 'Europe/Vienna')).toContain('Mondays')
  })
  test('knows a time, and what changed', () => {
    expect(['09:00', '00:00', '23:59', '24:00', '9:00', '', '09:00:30', '12:60'].map(isTime)).toEqual([true, true, true, false, false, false, false, false])
    expect([sameWhen(when(), when()), sameWhen(when(), when({ day: 2 })), sameWhen(when(), when({ at: '10:00' })), sameWhen(when(), when({ timeZone: 'UTC' })), sameWhen(when(), when({ every: 'day' }))]).toEqual([true, false, false, false, false])
    // the day of the week says nothing when it comes each day
    expect(sameWhen(when({ every: 'day', day: 1 }), when({ every: 'day', day: 4 }))).toBe(true)
  })
})

test('each reason why one says nothing has its own sentence; two of them wait for somebody', () => {
  const said = CHAT_HOME_HELD.map((held) => en(heldKey(held)))
  expect(new Set(said).size).toBe(CHAT_HOME_HELD.length)
  for (const sentence of said) expect(sentence).toMatch(/^[A-Z][^{}]+\.$/)
  expect(CHAT_HOME_HELD.filter((held) => waitsForSomebody({ held }))).toEqual(['nobody', 'public'])
  expect(waitsForSomebody({ held: null })).toBe(false)
  for (const odd of ['tomorrow', 'constructor']) expect(en(heldKey(odd as never))).toMatch(/^[A-Z]/)
})

test('the search finds a workstream, its channel, its workspace and who looks after it', () => {
  const all = [home('Faster builds', 'build'), home('Fewer flaky tests', null), home('Søk 🚀', 'dev-orders', { owner: null })]
  const names = (typed: string) => foundHomes(all, typed).map(({ workstream }) => workstream.name)
  expect(names('')).toHaveLength(3)
  expect(names('  BUILD faster ')).toEqual(['Faster builds'])
  expect(names('mia')).toEqual(['Faster builds', 'Fewer flaky tests'])
  expect(names('søk orders')).toEqual(['Søk 🚀'])
  expect(names('checkout slack')).toHaveLength(3)
  expect(names('nobody')).toEqual([])
  expect(homeRoom({ name: null, isPrivate: true }, say)).toBe(en('web.chatPrograms.room.noName'))
})

test('a workstream can live only where the bot is and no other company reads', () => {
  const room = { isThere: true, isArchived: false, isShared: false }
  expect([room, { ...room, isThere: false }, { ...room, isArchived: true }, { ...room, isShared: true }].map(canHost)).toEqual([true, false, false, false])
})

test('each refusal of the platform has a sentence of its own', () => {
  const refused = (code: string, reason?: string, status = 409) => homeProblem(new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(reason && { details: { reason } }) }))
  const reasons = ['limits', 'workspace_away', 'switched_off', 'not_there', 'shared', 'no_threads', 'lives_there', 'too_many']
  const said = reasons.map((reason) => en(refused('conflict', reason).key, refused('conflict', reason).values))
  expect(new Set(said).size).toBe(reasons.length)
  for (const sentence of said) expect(sentence).toMatch(/^[A-Z][^{}]+\.$/)
  // one that is hidden reads like one that is not there, and like one in which the person may not work
  expect(['not_found', 'forbidden'].map((code) => en(refused(code, undefined, 404).key))).toEqual([en('web.chatPrograms.homes.refused.notYours'), en('web.chatPrograms.homes.refused.notYours')])
  // somebody else was faster: the list is read again
  expect(refused('conflict', 'version_conflict').stale).toBe(true)
  const gone = new PlatformApiError({ status: 404, code: 'not_found', message: 'x' })
  expect(homeProblem(gone, true)).toEqual({ key: 'web.chatPrograms.homes.refused.gone', stale: true })
  expect(homeProblem(gone).stale).toBeUndefined()
  expect(en(refused('conflict', 'constructor').key)).toMatch(/^[A-Z]/)
})
