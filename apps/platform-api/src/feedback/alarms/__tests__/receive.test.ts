import { AsyncLocalStorage } from 'node:async_hooks'
import { describe, expect, test } from 'bun:test'
import { DbPoolTimeoutError } from '@nexgile/db'
import { batches } from '../../../http/batches.ts'
import type { Call } from '../receive.ts'

const call = (name: string): Call => ({ tool: 'own', alarms: [{ name } as Call['alarms'][number]] })
const titleOf = (c: Call) => c.alarms[0]!.name!

/** Notes each batch; `refuse` makes one fail. */
function taker(refuse: (titles: string[]) => boolean | Error = () => false) {
  const seen: Array<[string, string[]]> = []
  let running = 0
  let most = 0
  const post = batches<Call, never>(async (key, calls) => {
    const titles = calls.map(titleOf)
    seen.push([key, titles])
    most = Math.max(most, ++running)
    await Bun.sleep(5)
    running--
    const refused = refuse(titles)
    if (refused) throw refused === true ? new Error(`refused ${titles.join()}`) : refused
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
  test('while the database has no connection for them, all are told after one wait, and not one after the other (LST-4)', async () => {
    let isBusy = true
    const { post, seen } = taker(() => isBusy && new DbPoolTimeoutError('cowork.task_messages', 5_000))
    const settled = await Promise.allSettled(['a', 'b', 'c', 'd'].map((t) => post('k', call(t))))
    expect(settled.map((s) => s.status === 'rejected' && s.reason instanceof DbPoolTimeoutError)).toEqual([true, true, true, true])
    expect(seen.map(([, t]) => t)).toEqual([['a'], ['b', 'c', 'd']])
    isBusy = false
    expect(await post('k', call('e')) as unknown).toEqual(['e'])
  })
  test('the database goes away while each is tried alone: the rest does not wait for it one by one', async () => {
    const { post, seen } = taker((titles) => titles.length > 1 || (titles[0] === 'c' && new DbPoolTimeoutError('cowork.task_messages', 5_000)))
    const settled = await Promise.allSettled(['a', 'b', 'c', 'd', 'e'].map((t) => post('k', call(t))))
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected', 'rejected'])
    expect(seen.map(([, t]) => t)).toEqual([['a'], ['b', 'c', 'd', 'e'], ['b'], ['c']])
  })
  test('a batch is part of the request of its oldest call, and not of the one that began the batches', async () => {
    const request = new AsyncLocalStorage<string>()
    const seen: Array<string | undefined> = []
    const post = batches<Call, never>(async (_, calls) => {
      seen.push(request.getStore())
      await Bun.sleep(5)
      if (calls.length === 2) throw new Error('refused')
      return calls.map((c) => titleOf(c) as never)
    }, 2)
    await Promise.all(['a', 'b', 'c', 'd'].map((t) => request.run(`request ${t}`, () => post('k', call(t)))))
    expect(seen).toEqual(['request a', 'request b', 'request b', 'request c', 'request d'])
  })
  test('an address that opens nothing says so to each', async () => {
    const { post } = taker()
    expect(await Promise.all(['a', 'b', 'c'].map((t) => post('closed', call(t))))).toEqual([null, null, null])
  })
})
