import { describe, expect, test } from 'bun:test'
import { batches } from '../../../http/batches.ts'
import type { Call } from '../receive.ts'

const call = (name: string): Call => ({ tool: 'own', alarms: [{ name } as Call['alarms'][number]] })
const titleOf = (c: Call) => c.alarms[0]!.name!

/** Notes each batch; `refuse` makes one fail. */
function taker(refuse: (titles: string[]) => boolean = () => false) {
  const seen: Array<[string, string[]]> = []
  let running = 0
  let most = 0
  const post = batches<Call, never>(async (key, calls) => {
    const titles = calls.map(titleOf)
    seen.push([key, titles])
    most = Math.max(most, ++running)
    await Bun.sleep(5)
    running--
    if (refuse(titles)) throw new Error(`refused ${titles.join()}`)
    return key === 'closed' ? null : titles.map((t) => [t] as never)
  }, 50)
  return { post, seen, most: () => most }
}

describe('calls of one address are stored together', () => {
  test('one at a time, in their order, each with its own answer, and those that wait go together', async () => {
    const { post, seen, most } = taker()
    const answers = await Promise.all(['a', 'b', 'c', 'd'].map((t) => post('k', call(t))))
    expect(answers as unknown).toEqual([['a'], ['b'], ['c'], ['d']])
    expect(seen).toEqual([['k', ['a']], ['k', ['b', 'c', 'd']]])
    expect(most()).toBe(1)
    // the next call starts anew
    await post('k', call('e'))
    expect(seen.at(-1)).toEqual(['k', ['e']])
  })
  test('at most fifty in one transaction', async () => {
    const { post, seen } = taker()
    await Promise.all(Array.from({ length: 121 }, (_, i) => post('k', call(String(i)))))
    expect(seen.map(([, t]) => t.length)).toEqual([1, 50, 50, 20])
  })
  test('one address does not wait for another', async () => {
    const { post, most } = taker()
    await Promise.all(['k', 'l', 'm'].map((k) => post(k, call('a'))))
    expect(most()).toBe(3)
  })
  test('one that fails alone does not take the others with it', async () => {
    const { post, seen } = taker((titles) => titles.includes('bad'))
    const settled = await Promise.allSettled(['a', 'b', 'bad', 'c'].map((t) => post('k', call(t))))
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'fulfilled'])
    expect(seen.map(([, t]) => t)).toEqual([['a'], ['b', 'bad', 'c'], ['b'], ['bad'], ['c']])
    expect(await post('k', call('d')) as unknown).toEqual(['d'])
  })
  test('an address that opens nothing says so to each', async () => {
    const { post } = taker()
    expect(await Promise.all(['a', 'b', 'c'].map((t) => post('closed', call(t))))).toEqual([null, null, null])
  })
})
