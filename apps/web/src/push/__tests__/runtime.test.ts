/** EVR-1: what an open page answers the service worker, and which notifications it leaves to the platform's messages (`runtime.ts`). */
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { PushState } from '@nexgile/platform-client'
import * as keptTyping from '../../shell/kept-typing'
import * as router from '../../shell/router'
import { sessionStore } from '../../shell/session'
import { answerWorker, isQuietNow, isToldByPush, pushStore } from '../runtime'

const ME = 'me'
const doc = { visibilityState: 'visible', hasFocus: () => isFocused }
let isFocused = true
let isLeader = true
const center = { isLeader: () => isLeader, hasSeen: (id: string) => id === 'seen', subscribe: () => () => undefined }
const had = Object.getOwnPropertyDescriptor(globalThis, 'document')
const spies = [
  spyOn(sessionStore, 'snapshot').mockImplementation((() => ({ state: 'signed-in', session: { user: { id: ME } } })) as never),
  spyOn(router, 'navigateShell').mockImplementation((() => undefined) as never),
  spyOn(keptTyping, 'typedNow').mockImplementation((() => typed) as never),
  spyOn(pushStore, 'snapshot').mockImplementation((() => ({ state })) as never),
  spyOn(pushStore, 'thisDevice').mockImplementation((() => state.devices[0] ?? null) as never),
]
let typed: unknown[] = []
let state: Pick<PushState, 'devices' | 'orgs' | 'settings'>

beforeAll(() => Object.defineProperty(globalThis, 'document', { configurable: true, value: doc }))
afterAll(() => {
  for (const spy of spies) spy.mockRestore()
  if (had) Object.defineProperty(globalThis, 'document', had)
  else delete (globalThis as { document?: unknown }).document
})
beforeEach(() => {
  isFocused = isLeader = true
  typed = []
  doc.visibilityState = 'visible'
  state = { devices: [{ id: 'd1' }] as never, orgs: [{ orgId: 'o1', shows: 'line' }], settings: { quiet: true, quietFrom: 1140, quietTo: 450, quietWeekend: false, timeZone: 'UTC', shows: 'waits' } }
})

describe('"did you tell the person?"', () => {
  const told = (over: object = {}) => answerWorker({ type: 'nexgile:push-told', user: ME, notes: ['other', 'seen'], ...over }, center)
  test('yes, where the page is in front, shows what comes in and got it', () => expect(told()).toBe(true))
  test('no for a page behind another window, a hidden one, a tab that is not the one that shows them, another person, and one that did not come yet', () => {
    isFocused = false
    expect(told()).toBe(false)
    isFocused = true
    doc.visibilityState = 'hidden'
    expect(told()).toBe(false)
    doc.visibilityState = 'visible'
    isLeader = false
    expect(told()).toBe(false)
    isLeader = true
    expect(told({ user: 'somebody else' })).toBe(false)
    expect(told({ notes: ['other'] })).toBe(false)
  })
})

describe('"open this"', () => {
  const open = () => answerWorker({ type: 'nexgile:push-open', path: '/o/acme/x' }, center)
  test('the page goes there', () => {
    expect(open()).toBe(true)
    expect(router.navigateShell).toHaveBeenLastCalledWith('/o/acme/x', { byLink: true })
  })
  test('not where somebody has typed something', () => {
    typed = [{}]
    expect(open()).toBe(false)
  })
  test('a message that is none of the worker’s questions is left alone', () => {
    for (const other of [null, 'x', {}, { type: 'something' }]) expect(answerWorker(other, center)).toBeUndefined()
  })
})

describe('what the platform tells of on this browser', () => {
  const told = (type: string, orgId = 'o1') => isToldByPush({ type, orgId })
  test('a kind that is on, in an organisation with the switch, on a device that is allowed', () => {
    expect(told('thread.failed')).toBe(true)
    // no message for phones; off at first; another organisation; a type nobody knows
    expect([told('api_token.expiring'), told('billing.limit_reached'), told('thread.failed', 'o2'), told('nothing.like_it')]).toEqual([false, false, false, false])
    state.devices = []
    expect(told('thread.failed')).toBe(false)
  })
  test('one that the person turned off is not', () => {
    pushStore.noteRows([{ orgId: null, type: 'thread.failed', channel: 'push', enabled: false }])
    expect(told('thread.failed')).toBe(false)
    pushStore.noteRows([])
  })
})

test('quiet hours hold the messages of the page too', () => {
  expect(isQuietNow(Date.parse('2027-01-05T20:00:00Z'))).toBe(true)
  expect(isQuietNow(Date.parse('2027-01-05T12:00:00Z'))).toBe(false)
  state.settings = null
  expect(isQuietNow(Date.parse('2027-01-05T20:00:00Z'))).toBe(false)
})
