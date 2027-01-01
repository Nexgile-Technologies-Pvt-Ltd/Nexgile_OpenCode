import { describe, expect, test } from 'bun:test'
import { aroundHanded, handedOn, handOn, pagedAround } from '../sources'
import type { WalkRef } from '../walk-store'

const refOf = (n: number): WalkRef => ({ id: `id-${n}`, key: `OP-${n}`, title: `Point ${n}` })
const numbersOf = (refs: readonly WalkRef[]) => refs.map((ref) => Number(ref.key.slice(3)))

/** A list on a server that gives `size` at once; the cursor is the last one that was given. */
function server(numbers: number[], size: number) {
  const now = { numbers, reads: 0 }
  const read = async (cursor: string | null) => {
    now.reads++
    const from = cursor === null ? 0 : now.numbers.findIndex((n) => n === Number(cursor)) + 1
    const items = now.numbers.slice(from, from + size)
    return { items, nextCursor: from + size < now.numbers.length ? String(items.at(-1)) : null, total: now.numbers.length }
  }
  return { now, read }
}
const upTo = (n: number) => Array.from({ length: n }, (_, i) => n - i)

describe('a list that is read page by page', () => {
  test('what stands around each one is what stands there in the list, whatever the size of the pages', async () => {
    for (const length of [1, 2, 3, 10, 11, 48, 57]) {
      for (const size of length > 50 ? [2, 7, 50] : [1, 2, 7, 50]) {
        const numbers = upTo(length)
        for (const at of numbers) {
          const place = await pagedAround({ read: server(numbers, size).read, refOf })(`OP-${at}`)
          const index = numbers.indexOf(at)
          expect([place.isIn, place.ahead, place.total]).toEqual([true, index, length])
          expect(numbersOf(place.previous)).toEqual(numbers.slice(Math.max(0, index - 10), index).toReversed())
          expect(numbersOf(place.next)).toEqual(numbers.slice(index + 1, index + 11))
        }
      }
    }
  })

  test('no more pages are read than it takes', async () => {
    const { now, read } = server(upTo(5_000), 50)
    const around = pagedAround({ read, refOf })
    await around('OP-5000')
    expect(now.reads).toBe(1)
    await around('OP-4955')
    expect(now.reads).toBe(3)
    // one that is not among them: nobody waits for a hundred answers
    now.reads = 0
    expect(await around('OP-9999')).toMatchObject({ isIn: false, total: 5_000 })
    expect(now.reads).toBe(50)
  })

  test('one that was decided left the list: it goes on with what came after it, also when that is gone too', async () => {
    const { now, read } = server(upTo(9), 4)
    const around = pagedAround({ read, refOf })
    await around('OP-6')
    now.numbers = [9, 8, 7, 5, 4, 3, 2, 1]
    expect(await around('OP-6')).toMatchObject({ isIn: false, ahead: 3, total: 8 })
    now.numbers = [9, 8, 7, 4, 3, 2, 1]
    const place = await around('OP-6')
    expect([place.isIn, place.ahead, place.total]).toEqual([false, 3, 7])
    expect([numbersOf(place.previous), numbersOf(place.next)]).toEqual([[7, 8, 9], [4, 3, 2, 1]])
    // a new one came to the top meanwhile
    now.numbers = [10, 9, 8, 7, 4]
    expect(await around('OP-6')).toMatchObject({ isIn: false, ahead: 4, total: 5 })
    // it is open again
    now.numbers = [10, 9, 8, 7, 6, 4]
    expect(await around('OP-6')).toMatchObject({ isIn: true, ahead: 4, total: 6 })
  })

  test('the last one was decided: nothing comes after it, and all the others stand before it', async () => {
    const { now, read } = server([3, 2, 1], 50)
    const around = pagedAround({ read, refOf })
    await around('OP-1')
    now.numbers = [3, 2]
    const place = await around('OP-1')
    expect([place.isIn, place.ahead, place.total, numbersOf(place.previous), place.next]).toEqual([false, 2, 2, [2, 3], []])
    now.numbers = []
    expect(await around('OP-1')).toEqual({ total: 0, ahead: 0, isIn: false, previous: [], next: [] })
  })

  test('one that was never in the list has all of it before itself: Next opens the first', async () => {
    const place = await pagedAround({ read: server([3, 2, 1], 2).read, refOf })('OP-77')
    expect([place.isIn, place.ahead, place.total, place.previous, numbersOf(place.next)]).toEqual([false, 0, 3, [], [3, 2, 1]])
  })

  test('the order is the one of the page, and one that two answers have is there once', async () => {
    const arrange = (rows: readonly number[]) => [...rows.filter((n) => n % 2 === 0), ...rows.filter((n) => n % 2 === 1)]
    const place = await pagedAround({ read: server([5, 4, 3, 2, 1], 50).read, refOf, arrange })('OP-2')
    expect([numbersOf(place.previous), numbersOf(place.next)]).toEqual([[4], [5, 3, 1]])
    const answers = [{ items: [5, 4], nextCursor: 'a', total: 4 }, { items: [4, 3], nextCursor: null, total: 4 }]
    const twice = await pagedAround({ read: async (cursor) => answers[cursor === null ? 0 : 1]!, refOf })('OP-5')
    expect([twice.total, numbersOf(twice.next)]).toEqual([3, [4, 3]])
  })

  test('an answer that does not come is a failure, not an empty list', async () => {
    const { read } = server(upTo(9), 4)
    const around = pagedAround({ read: async (cursor) => (cursor === null ? read(cursor) : Promise.reject(new Error('no line'))), refOf })
    await expect(around('OP-1')).rejects.toThrow('no line')
  })
})

describe('a list that its page hands on', () => {
  const refs = upTo(5).map(refOf)

  test('it is there on the next page and after a reload, with its place', () => {
    const state = structuredClone({ cameFrom: '/x', ...handOn(refs, 'OP-4') })
    const list = handedOn(state, 'OP-4')!
    expect(list).toEqual({ refs, from: 0, total: 5 })
    const place = aroundHanded(list, new Set(), 'OP-4')
    expect([place.isIn, place.ahead, place.total, numbersOf(place.previous), numbersOf(place.next)]).toEqual([true, 1, 5, [5], [3, 2, 1]])
    // the next one hands on the same list
    expect(handedOn(handOn(list.refs, 'OP-3', list), 'OP-3')).toEqual(list)
  })

  test('of a very long list the part around it is handed on, and its place is the one in the whole list', () => {
    const long = upTo(3_000).map(refOf)
    for (const [n, from] of [[3_000, 0], [2_900, 0], [1_500, 1_000], [1, 2_000]] as const) {
      const list = handedOn(handOn(long, `OP-${n}`), `OP-${n}`)!
      expect([list.refs.length, list.from, list.total]).toEqual([1_000, from, 3_000])
      expect(aroundHanded(list, new Set(), `OP-${n}`)).toMatchObject({ isIn: true, ahead: 3_000 - n, total: 3_000 })
      expect(handedOn(handOn(list.refs, `OP-${n}`, list), `OP-${n}`)).toEqual(list)
    }
  })

  test('who is gone is not counted any more', () => {
    const place = aroundHanded({ refs, from: 0, total: 5 }, new Set(['OP-5', 'OP-2']), 'OP-3')
    expect([place.ahead, place.total, numbersOf(place.previous), numbersOf(place.next)]).toEqual([1, 3, [4], [1]])
  })

  test('nothing to go through: one alone, one that is not in the list, a page that was opened in another way', () => {
    expect(handOn(refs.slice(0, 1), 'OP-5')).toBeUndefined()
    expect(handOn(refs, 'OP-77')).toBeUndefined()
    expect(handedOn(handOn(refs, 'OP-4'), 'OP-77')).toBeNull()
    for (const state of [null, undefined, 1, 'x', {}, { walked: null }, { walked: { refs: [] } }, { walked: { from: 0, total: 1, refs: [['a', 'OP-4']] } }, { walked: { from: -1, total: 5, refs: [['a', 'OP-4', 'x']] } }, { walked: { from: 0, total: 0, refs: [['a', 'OP-4', 'x']] } }, { walked: { from: 0, total: 9, refs: [['a', 'OP-4', 5]] } }]) {
      expect(handedOn(state, 'OP-4')).toBeNull()
    }
  })

  test('a title with emoji is cut between two of its characters', () => {
    const list = handedOn(handOn([{ id: '1', key: 'OP-1', title: '👩'.repeat(300) }, refOf(2)], 'OP-2'), 'OP-2')!
    expect(list.refs[0]!.title).toBe('👩'.repeat(200))
  })
})
