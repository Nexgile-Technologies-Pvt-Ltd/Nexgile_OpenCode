/** The functions that an older browser gets do the same as those of a browser that has them: each is held against the one of this program. */
import { expect, test } from 'bun:test'
import { fillIn } from '../older-browsers.ts'

/** What a page finds in a browser that has none of them. */
function older(): typeof globalThis {
  return { Map: {}, Object: {}, Promise: {}, URL: {}, URLSearchParams: { prototype: {} }, AbortSignal: {} } as unknown as typeof globalThis
}

test('an older browser gets all that is missing, and one that has everything keeps its own', () => {
  const where = older()
  expect(fillIn(where)).toEqual(['Map.groupBy', 'Object.groupBy', 'Promise.withResolvers', 'URL.parse', 'URL.canParse', 'URLSearchParams.prototype.size', 'AbortSignal.any'])
  expect(fillIn(where)).toEqual([])
  const own = [Map.groupBy, Object.groupBy, Promise.withResolvers, URL.parse, URL.canParse, AbortSignal.any]
  expect(fillIn()).toEqual([])
  expect([Map.groupBy, Object.groupBy, Promise.withResolvers, URL.parse, URL.canParse, AbortSignal.any]).toEqual(own)
  // nobody finds them by looking over what an object has
  expect(Object.keys(where.Map)).toEqual([])
})

test('groups', () => {
  const where = older()
  fillIn(where)
  const items = ['a', 'bb', 'cc', 'd', '', 'eee']
  for (const list of [items, [], new Set(items)]) {
    expect([...where.Map.groupBy(list, (item) => item.length)]).toEqual([...Map.groupBy(list, (item) => item.length)])
    expect(where.Object.groupBy(list, (item) => `n${item.length}`)).toEqual(Object.groupBy(list, (item) => `n${item.length}`))
  }
  expect([...where.Map.groupBy(items, (_, index) => index % 2)]).toEqual([...Map.groupBy(items, (_, index) => index % 2)])
  // a key that is an object or not a number is one key
  const key = {}
  expect(where.Map.groupBy([1, 2], () => key).get(key)).toEqual([1, 2])
  expect(where.Map.groupBy([1, 2], () => Number.NaN).size).toBe(1)
  // a name of a person or of a field that every object has
  const odd = where.Object.groupBy(['constructor', '__proto__', 'constructor'], (item) => item)
  expect(Object.keys(odd)).toEqual(['constructor', '__proto__'])
  expect(Object.getPrototypeOf(odd)).toBeNull()
})

test('addresses', () => {
  const where = older()
  fillIn(where)
  for (const [address, base] of [['https://acme.test/a?b=1'], ['/a', 'https://acme.test'], ['/a'], [''], ['http://['], ['mailto:a@acme.test'], ['a', 'not an address']] as Array<[string, string?]>) {
    expect(where.URL.parse(address, base)?.href ?? null).toBe(URL.parse(address, base)?.href ?? null)
    expect(where.URL.canParse(address, base)).toBe(URL.canParse(address, base))
  }
  const size = Object.getOwnPropertyDescriptor(where.URLSearchParams.prototype, 'size')!.get!
  for (const query of ['', 'a=1', 'a=1&a=2&b=']) expect(size.call(new URLSearchParams(query))).toBe(new URLSearchParams(query).size)
})

test('a promise that somebody else ends', async () => {
  const where = older()
  fillIn(where)
  const good = where.Promise.withResolvers<number>()
  good.resolve(3)
  expect(await good.promise).toBe(3)
  const bad = where.Promise.withResolvers<number>()
  bad.reject(new Error('no'))
  await expect(bad.promise).rejects.toThrow('no')
})

test('one signal for several: the first that ends ends it, with its reason', () => {
  const where = older()
  fillIn(where)
  for (const any of [where.AbortSignal.any, AbortSignal.any.bind(AbortSignal)]) {
    const [one, other] = [new AbortController(), new AbortController()]
    const both = any([one.signal, other.signal])
    let heard = 0
    both.addEventListener('abort', () => heard++)
    expect(both.aborted).toBe(false)
    other.abort('second')
    one.abort('first')
    expect([both.aborted, both.reason, heard]).toEqual([true, 'second', 1])
    // one that has ended already
    expect(any([new AbortController().signal, AbortSignal.abort('before')]).reason).toBe('before')
    expect(any([]).aborted).toBe(false)
  }
})
