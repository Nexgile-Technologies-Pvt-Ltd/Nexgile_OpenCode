/**
 * SPC-16: the lists the Specs pages read whole (projects, specs). The first page shows at once, `complete` once the
 * last page is in; a refresh swaps the rows in only when complete; an older answer is dropped; a failure keeps rows.
 */
import { describe, expect, test } from 'bun:test'
import { ListStore, ListStoreCache } from '../list-store'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Pages of `size` numbers 0..total-1; `cursor` is the next start. */
function pages(total: number, size = 2, calls: Array<string | undefined> = []) {
  return async (cursor: string | undefined) => {
    calls.push(cursor)
    const start = cursor ? Number(cursor) : 0
    const items = Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, i) => start + i)
    return { items, nextCursor: start + size < total ? String(start + size) : null }
  }
}

describe('ListStore', () => {
  test('reads every page; the first page shows before the others', async () => {
    const seen: Array<{ items: number; complete: boolean }> = []
    const store = new ListStore(pages(5), 10)
    store.subscribe(() => seen.push({ items: store.getSnapshot().items.length, complete: store.getSnapshot().complete }))
    expect(store.getSnapshot().status).toBe('loading')
    await store.start()
    expect(store.getSnapshot()).toEqual({ status: 'ready', items: [0, 1, 2, 3, 4], complete: true, error: null, truncated: false })
    expect(seen.filter(s => s.items > 0)).toEqual([{ items: 2, complete: false }, { items: 4, complete: false }, { items: 5, complete: true }])
  })

  test('an empty list is ready and complete', async () => {
    const store = new ListStore(pages(0), 10)
    await store.start()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', items: [], complete: true, truncated: false })
  })

  test('stops at maxPages and says the list was cut; an exact fit is not cut', async () => {
    const cut = new ListStore(pages(7), 3)
    await cut.start()
    expect(cut.getSnapshot()).toMatchObject({ items: [0, 1, 2, 3, 4, 5], complete: true, truncated: true })
    const exact = new ListStore(pages(6), 3)
    await exact.start()
    expect(exact.getSnapshot()).toMatchObject({ items: [0, 1, 2, 3, 4, 5], complete: true, truncated: false })
  })

  test('a cursor that does not move ends the read (no endless loop)', async () => {
    let calls = 0
    const store = new ListStore(async () => {
      calls += 1
      return { items: [calls], nextCursor: 'same' }
    }, 10)
    await store.start()
    expect(calls).toBe(2)
    expect(store.getSnapshot()).toMatchObject({ items: [1, 2], complete: true, truncated: false })
  })

  test('a refresh keeps the rows on screen until the new list is complete', async () => {
    let total = 3
    const store = new ListStore(async (cursor: string | undefined) => pages(total)(cursor), 10)
    await store.start()
    total = 5
    const snapshots: number[][] = []
    store.subscribe(() => snapshots.push([...store.getSnapshot().items]))
    await store.refresh()
    expect(snapshots).toEqual([[0, 1, 2, 3, 4]])
  })

  test('a failed first read is an error; Retry reads again', async () => {
    let fail = true
    const store = new ListStore(async (cursor: string | undefined) => {
      if (fail) throw Object.assign(new Error('down'), { status: 503 })
      return pages(2)(cursor)
    }, 10)
    await store.start()
    expect(store.getSnapshot()).toMatchObject({ status: 'error', items: [], complete: false })
    fail = false
    await store.refresh()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', items: [0, 1], complete: true, error: null })
  })

  test('a failed refresh keeps the rows and records the error', async () => {
    let fail = false
    const store = new ListStore(async (cursor: string | undefined) => {
      if (fail) throw new Error('down')
      return pages(2)(cursor)
    }, 10)
    await store.start()
    fail = true
    await store.refresh()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', items: [0, 1], complete: true })
    expect(store.getSnapshot().error).toBeInstanceOf(Error)
  })

  test('a later page that fails leaves a part, which a whole reading ends; a list that was whole is never one', async () => {
    let fail = true
    const store = new ListStore(async (cursor: string | undefined) => {
      if (fail && cursor) throw new Error('down')
      return pages(3)(cursor)
    }, 10)
    await store.start()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', items: [0, 1], complete: true, isPart: true })
    await store.refresh()
    expect(store.getSnapshot()).toMatchObject({ items: [0, 1], isPart: true })
    fail = false
    await store.refresh()
    expect(store.getSnapshot()).toMatchObject({ items: [0, 1, 2], isPart: false, error: null })
    fail = true
    await store.refresh()
    expect(store.getSnapshot()).toMatchObject({ items: [0, 1, 2], isPart: false })
    expect(store.getSnapshot().error).toBeInstanceOf(Error)
  })

  test('an answer that comes after a newer read started is dropped', async () => {
    const slow = deferred<{ items: string[]; nextCursor: string | null }>()
    let call = 0
    const store = new ListStore<string>(async () => {
      call += 1
      return call === 1 ? slow.promise : { items: ['new'], nextCursor: null }
    }, 10)
    const first = store.start()
    await store.refresh()
    slow.resolve({ items: ['old'], nextCursor: null })
    await first
    expect(store.getSnapshot().items).toEqual(['new'])
  })

  test('update changes the rows without a request', async () => {
    const calls: Array<string | undefined> = []
    const store = new ListStore(pages(2, 2, calls), 10)
    await store.start()
    store.update(items => [9, ...items])
    expect(store.getSnapshot().items).toEqual([9, 0, 1])
    expect(calls).toEqual([undefined])
  })

  test('start twice: the second reads again instead of starting over', async () => {
    const calls: Array<string | undefined> = []
    const store = new ListStore(pages(2, 2, calls), 10)
    await store.start()
    await store.start()
    expect(calls).toEqual([undefined, undefined])
    expect(store.getSnapshot().status).toBe('ready')
  })
})

describe('the whole list for somebody who was faster than it', () => {
  test('answers once the last page is in, at once when it is there already', async () => {
    const answers = [deferred<{ items: number[]; nextCursor: string | null }>(), deferred<{ items: number[]; nextCursor: string | null }>()]
    let asked = 0
    const store = new ListStore(() => answers[asked++]!.promise, 10)
    void store.start()
    let whole: readonly number[] | null = null
    const waiting = store.whole(60_000).then((items) => (whole = items))
    answers[0]!.resolve({ items: [1, 2], nextCursor: '2' })
    await Bun.sleep(5)
    expect(store.getSnapshot().items).toEqual([1, 2])
    expect(whole).toBeNull()
    answers[1]!.resolve({ items: [3], nextCursor: null })
    expect(await waiting).toEqual([1, 2, 3])
    expect(await store.whole(60_000)).toEqual([1, 2, 3])
  })

  test('a server that fails or is slow holds nobody up', async () => {
    const failed = deferred<never>()
    const store = new ListStore<number>(() => failed.promise, 10)
    void store.start()
    const waiting = store.whole(60_000)
    failed.reject(new Error('away'))
    expect(await waiting).toEqual([])
    const slow = new ListStore<number>(() => new Promise(() => {}), 10)
    void slow.start()
    expect(await slow.whole(5)).toEqual([])
  })
})

describe('ListStoreCache', () => {
  test('one store per key (organisation and project), forgotten by clear (sign-out)', () => {
    const cache = new ListStoreCache()
    const make = () => new ListStore(pages(1), 1)
    const a = cache.get('projects:org-a', make)
    expect(cache.get('projects:org-a', make)).toBe(a)
    expect(cache.get('projects:org-b', make)).not.toBe(a)
    expect(cache.size).toBe(2)
    cache.clear()
    expect(cache.size).toBe(0)
    expect(cache.get('projects:org-a', make)).not.toBe(a)
  })
})
