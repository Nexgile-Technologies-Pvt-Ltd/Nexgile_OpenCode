import { expect, test } from 'bun:test'
import { SharedReads } from '../runs/shared-reads.ts'

/** A read that ends when somebody says so. */
function reads(atOnce: number) {
  const shared = new SharedReads(atOnce)
  const begun: string[] = []
  const ends = new Map<string, PromiseWithResolvers<string>>()
  const ask = (key: string, name = key, lane: 'new' | 'old' = 'old') => shared.read(key, lane, () => {
    begun.push(name)
    ends.set(name, Promise.withResolvers<string>())
    return ends.get(name)!.promise
  })
  return { ask, begun, end: (name: string) => ends.get(name)!.resolve(name), fail: (name: string) => ends.get(name)!.reject(new Error(name)) }
}

test('what waits for its turn is read once for all who want it, and no more than a few at the same time', async () => {
  const { ask, begun, end } = reads(2)
  const all = [ask('a'), ask('b'), ...Array.from({ length: 100 }, () => ask('c')), ask('d')]
  expect(begun).toEqual(['a', 'b'])
  end('a')
  await all[0]
  await Bun.sleep(0)
  expect(begun).toEqual(['a', 'b', 'c'])
  end('c')
  expect(new Set(await Promise.all(all.slice(2, 102)))).toEqual(new Set(['c']))
  await Bun.sleep(0)
  expect(begun).toEqual(['a', 'b', 'c', 'd'])
})

test('a read that has begun is not shared: what somebody asks for now may have come since then', async () => {
  const { ask, begun, end } = reads(1)
  const [first, second, third] = [ask('a', 'before'), ask('a', 'after'), ask('a', 'never')]
  end('before')
  expect(await first).toBe('before')
  await Bun.sleep(0)
  end('after')
  expect(await Promise.all([second, third])).toEqual(['after', 'after'])
  expect(begun).toEqual(['before', 'after'])
})

test('one that fails is told to all who waited for it, and the next ones go on', async () => {
  const { ask, end, fail } = reads(1)
  const first = ask('a')
  const those = [ask('b'), ask('b')]
  const last = ask('c')
  fail('a')
  expect((await Promise.allSettled([first]))[0]!.status).toBe('rejected')
  await Bun.sleep(0)
  fail('b')
  expect((await Promise.allSettled(those)).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
  await Bun.sleep(0)
  end('c')
  expect(await last).toBe('c')
})

test('what is new goes before what somebody catches up with, and nobody waits for ever', async () => {
  const { ask, begun, end } = reads(1)
  const all = [ask('first'), ask('old 1'), ask('old 2'), ...Array.from({ length: 12 }, (_, n) => ask(`new ${n}`, `new ${n}`, 'new'))]
  for (let n = 0; n < all.length; n++) {
    end(begun[n]!)
    await Bun.sleep(0)
  }
  await Promise.all(all)
  expect(begun).toEqual(['first', ...Array.from({ length: 10 }, (_, n) => `new ${n}`), 'old 1', 'new 10', 'new 11', 'old 2'])
})
