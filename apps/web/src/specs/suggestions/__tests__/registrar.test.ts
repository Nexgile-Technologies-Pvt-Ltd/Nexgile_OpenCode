/**
 * SPC-04 step 3: a writer's suggestion records, registered once each after the first mark: sent again after a network
 * error, a 5xx, 429 or 401 (1, 2, 4 … 60 s, at once when back online), kept in storage until they are, and dropped
 * with a report on a refusal that will not change.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type RegisterSuggestionBody } from '@nexgile/platform-client'
import { createRegistrar, REGISTER_BACKOFF_MS, registerRetryable } from '../registrar'
import { fakeTimers, settle } from './fake-editor'

const body = (id: string): RegisterSuggestionBody => ({ id, kind: 'insert', anchor: { quote: { exact: 'x' } } })
const err = (status: number, code: string) => new PlatformApiError({ status, code: code as never, message: code })

function memoryStorage() {
  const items = new Map<string, string>()
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
}

function fakeWindow() {
  const listeners = new Map<string, () => void>()
  return {
    addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
    removeEventListener: (type: string) => void listeners.delete(type),
    fire: (type: string) => listeners.get(type)?.(),
    has: (type: string) => listeners.has(type),
  }
}

describe('registerRetryable', () => {
  test('no answer, 401, 408, 429 and 5xx are sent again; a refusal and the client’s own check are not', () => {
    expect([err(0, 'network'), err(0, 'timeout'), err(401, 'unauthenticated'), err(408, 'timeout'), err(429, 'rate_limited'), err(503, 'unavailable'), new Error('x')].map(registerRetryable)).toEqual([true, true, true, true, true, true, true])
    expect([err(0, 'validation_failed'), err(400, 'validation_failed'), err(403, 'forbidden'), err(404, 'not_found'), err(409, 'suggestion_id_taken')].map(registerRetryable)).toEqual([false, false, false, false, false])
  })
})

describe('createRegistrar', () => {
  test('one call per id; a failure waits 1, 2, 4 s, at most 60 s; online sends at once; storage keeps what waits', async () => {
    const timers = fakeTimers()
    const storage = memoryStorage()
    const win = fakeWindow()
    const sent: string[] = []
    let fail = true
    const r = createRegistrar({
      register: async (b) => {
        sent.push(b.id)
        if (fail) throw err(0, 'network')
      },
      storage,
      storageKey: 'q',
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      target: win as never,
    })
    r.add(body('a'))
    await settle()
    expect(sent).toEqual(['a'])
    expect(JSON.parse(storage.items.get('q')!)).toEqual([body('a')])
    expect(timers.pending()).toEqual([REGISTER_BACKOFF_MS.first])
    for (const wait of [2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000]) {
      timers.run()
      await settle()
      expect(timers.pending()).toEqual([wait])
    }
    fail = false
    win.fire('online')
    await settle()
    expect(r.pending()).toEqual([])
    expect(storage.items.has('q')).toBe(false)
    expect(timers.pending()).toEqual([])
    r.stop()
    expect(win.has('online')).toBe(false)
  })

  test('one that is added while another is on its way is sent after it, also when that one is refused', async () => {
    const sent: string[] = []
    const answers: (() => void)[] = []
    const r = createRegistrar({
      register: (b) => {
        sent.push(b.id)
        return new Promise((done, refuse) => answers.push(b.id === 'b' ? () => refuse(err(404, 'not_found')) : () => done(undefined)))
      },
      storageKey: 'q',
    })
    for (const id of ['a', 'b', 'c']) r.add(body(id))
    expect(sent).toEqual(['a'])
    for (const all of [['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c']]) {
      answers.pop()!()
      await settle()
      expect(sent).toEqual(all)
    }
    expect(r.pending()).toEqual([])
  })

  test('ids left in storage by a closed page are sent when it starts; a lasting refusal drops the id and reports it', async () => {
    const storage = memoryStorage()
    storage.setItem('q', JSON.stringify([body('old1'), body('old2'), { not: 'a body' }]))
    const given: Array<[string, string]> = []
    const sent: string[] = []
    const r = createRegistrar({
      register: async (b) => {
        sent.push(b.id)
        if (b.id === 'old1') throw err(409, 'suggestion_id_taken')
      },
      storage,
      storageKey: 'q',
      onGiveUp: (id, e) => given.push([id, (e as PlatformApiError).code]),
      target: null,
    })
    await r.flush()
    expect(sent).toEqual(['old1', 'old2'])
    expect(given).toEqual([['old1', 'suggestion_id_taken']])
    expect(r.pending()).toEqual([])
    expect(storage.items.has('q')).toBe(false)
  })

  test('storage that cannot be read or written keeps the ids for the page', async () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    const timers = fakeTimers()
    const r = createRegistrar({ register: () => Promise.reject(err(503, 'unavailable')), storage: broken, storageKey: 'q', setTimer: timers.setTimer, clearTimer: timers.clearTimer, target: null })
    r.add(body('a'))
    await settle()
    expect(r.pending()).toEqual(['a'])
    r.stop()
    expect(timers.pending()).toEqual([])
  })
})
