/** Where the secret of a visitor is kept, and for how long on a computer that several people use. */
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { QUIET_MS, VisitorSecret } from '../visitor.ts'

const before = { localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage }
const kept = { localStorage: new Map<string, string>(), sessionStorage: new Map<string, string>() }
beforeEach(() => {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    kept[name].clear()
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: {
      getItem: (key: string) => kept[name].get(key) ?? null,
      setItem: (key: string, value: string) => void kept[name].set(key, value),
      removeItem: (key: string) => void kept[name].delete(key),
    } })
  }
})
afterEach(() => {
  setSystemTime()
  for (const name of ['localStorage', 'sessionStorage'] as const) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: before[name] })
})

test('the browser of one person keeps it for every tab, and nothing before the first message', () => {
  const secret = new VisitorSecret('shop')
  secret.used()
  expect([secret.get(), kept.localStorage.size]).toEqual([null, 0])
  const made = secret.make()
  expect(new VisitorSecret('shop').get()).toBe(made)
  expect([[...kept.localStorage.keys()], kept.sessionStorage.size]).toEqual([['shop'], 0])
  secret.tell()
  secret.forget()
  expect([secret.get(), kept.localStorage.size]).toEqual([null, 0])
})

test('on a shared computer only the tab keeps it: the next page of the website goes on with the talk, and after five quiet minutes none does', () => {
  setSystemTime(new Date('2027-01-02T10:00:00Z'))
  const secret = new VisitorSecret('shop', true)
  secret.used()
  expect(kept.sessionStorage.size).toBe(0)
  const made = secret.make()
  expect(kept.localStorage.size).toBe(0)
  setSystemTime(new Date(Date.now() + QUIET_MS - 1_000))
  const next = new VisitorSecret('shop', true)
  expect(next.get()).toBe(made)
  next.used()
  setSystemTime(new Date(Date.now() + QUIET_MS - 1_000))
  expect(new VisitorSecret('shop', true).get()).toBe(made)
  setSystemTime(new Date(Date.now() + 1_000))
  expect(new VisitorSecret('shop', true).get()).toBeNull()
  expect(kept.sessionStorage.size).toBe(0)
})

test('what a browser of one person has kept is nothing for a page on a shared computer', () => {
  new VisitorSecret('shop').make()
  expect(new VisitorSecret('shop', true).get()).toBeNull()
})
