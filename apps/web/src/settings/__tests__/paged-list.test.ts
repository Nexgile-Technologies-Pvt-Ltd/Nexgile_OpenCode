/**
 * WEB-07 step 1: `SettingsTable`'s list. The first page, "Load more" after it, a refresh that reads as many rows as
 * shown and swaps them in at once, Retry after a failure, and an answer that arrives after a newer request is dropped.
 */
import { describe, expect, test } from 'bun:test'
import { MAX_REFRESH_PAGES, PagedList, REFRESH_HANGS_MS, type PageAnswer } from '../components/paged-list'

/** A server of `rows`, `size` a page, cursors `c<index>`. */
function pages(rows: () => string[], size = 2) {
  const calls: Array<string | undefined> = []
  const fetchPage = async (cursor: string | undefined): Promise<PageAnswer<string>> => {
    calls.push(cursor)
    const start = cursor ? Number(cursor.slice(1)) : 0
    const all = rows()
    const items = all.slice(start, start + size)
    return { items, nextCursor: start + size < all.length ? `c${start + size}` : null }
  }
  return { fetchPage, calls }
}

describe('PagedList', () => {
  test('loading, then the first page with hasMore', async () => {
    const { fetchPage } = pages(() => ['a', 'b', 'c'])
    const list = new PagedList(fetchPage)
    expect(list.getSnapshot().status).toBe('loading')
    await list.load()
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a', 'b'], hasMore: true, error: null })
  })

  test('Load more adds the next page; at the end hasMore is false and Load more does nothing', async () => {
    const { fetchPage, calls } = pages(() => ['a', 'b', 'c'])
    const list = new PagedList(fetchPage)
    await list.load()
    await list.loadMore()
    expect(list.getSnapshot()).toMatchObject({ items: ['a', 'b', 'c'], hasMore: false })
    await list.loadMore()
    expect(calls).toEqual([undefined, 'c2'])
  })

  test('whoever comes back gets as many rows as there were, all at once; where there are fewer now, all of them', async () => {
    const { fetchPage, calls } = pages(() => ['a', 'b', 'c', 'd', 'e'])
    const list = new PagedList(fetchPage)
    const seen: number[] = []
    list.subscribe(() => seen.push(list.getSnapshot().items.length))
    await list.load(4)
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a', 'b', 'c', 'd'], hasMore: true })
    expect(seen.filter((rows) => rows > 0)).toEqual([4])
    expect(calls).toEqual([undefined, 'c2'])

    const fewer = new PagedList(pages(() => ['a', 'b', 'c']).fetchPage)
    await fewer.load(40)
    expect(fewer.getSnapshot()).toMatchObject({ status: 'ready', items: ['a', 'b', 'c'], hasMore: false })
  })

  test('for somebody who comes back to the page, old rows are read again behind those that are shown; fresh ones are not, and a failure is not told', async () => {
    const rows = ['a', 'b', 'c', 'd', 'e']
    let isOff = false
    const { fetchPage, calls } = pages(() => rows)
    const list = new PagedList(async (cursor: string | undefined) => {
      if (isOff) throw new Error('offline')
      return fetchPage(cursor)
    })
    await list.refreshOld(0)
    expect(calls).toEqual([])
    await list.load()
    await list.loadMore()
    await list.refreshOld(60_000)
    expect(calls).toHaveLength(2)
    rows.splice(0, 1)
    const seen = new Set<string>()
    list.subscribe(() => seen.add(`${list.getSnapshot().status} ${list.getSnapshot().items.join('')}`))
    await list.refreshOld(0)
    expect([...seen]).toEqual(['ready bcde'])
    isOff = true
    await list.refreshOld(0)
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['b', 'c', 'd', 'e'], error: null })
    await list.refresh()
    expect(String(list.getSnapshot().error)).toContain('offline')
  })

  test('an empty list is ready with no rows', async () => {
    const list = new PagedList(pages(() => []).fetchPage)
    await list.load()
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: [], hasMore: false })
  })

  test('a failed first page is an error; Retry (load) reads it again', async () => {
    let fail = true
    const list = new PagedList(async () => {
      if (fail) throw new Error('offline')
      return { items: ['a'], nextCursor: null }
    })
    await list.load()
    expect(list.getSnapshot().status).toBe('error')
    fail = false
    await list.load()
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a'] })
  })

  test('a failed Load more keeps the rows and records the error', async () => {
    let calls = 0
    const list = new PagedList(async (cursor) => {
      calls += 1
      if (cursor) throw new Error('offline')
      return { items: ['a'], nextCursor: 'c1' }
    })
    await list.load()
    await list.loadMore()
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a'], loadingMore: false, hasMore: true })
    expect(list.getSnapshot().error).toBeInstanceOf(Error)
    expect(calls).toBe(2)
  })

  test('refresh reads as many rows as were shown and swaps them in at once (a new member shows)', async () => {
    let rows = ['a', 'b', 'c', 'd', 'e']
    const { fetchPage } = pages(() => rows)
    const list = new PagedList(fetchPage)
    await list.load()
    await list.loadMore()
    expect(list.getSnapshot().items).toEqual(['a', 'b', 'c', 'd'])
    rows = ['a', 'x', 'b', 'c', 'd', 'e']
    const seen: Array<readonly string[]> = []
    list.subscribe(() => seen.push(list.getSnapshot().items))
    await list.refresh()
    expect(list.getSnapshot().items).toEqual(['a', 'x', 'b', 'c'])
    expect(list.getSnapshot().hasMore).toBe(true)
    // One swap: the rows never showed half read
    expect(seen).toEqual([['a', 'x', 'b', 'c']])
  })

  for (const first of ['Load more', 'the refresh'] as const) {
    test(`"Load more" and a refresh at the same time, ${first} first: the page asked for is there, once, and what is new too`, async () => {
      let rows = ['a', 'b', 'c', 'd', 'e']
      const server = pages(() => rows)
      // The first page answers last, so an answer in the wrong order shows
      const list = new PagedList(async (cursor) => {
        if (cursor === undefined) await Bun.sleep(5)
        return server.fetchPage(cursor)
      })
      await list.load()
      rows = ['x', 'a', 'b', 'c', 'd', 'e']
      const both = first === 'Load more' ? [list.loadMore(), list.refresh()] : [list.refresh(), list.loadMore()]
      expect(list.getSnapshot()).toMatchObject({ items: ['a', 'b'], loadingMore: true })
      // A second press while the first one waits asks for nothing more
      await Promise.all([...both, list.loadMore()])
      expect(list.getSnapshot()).toMatchObject({ items: ['x', 'a', 'b', 'c'], hasMore: true, loadingMore: false })
      // and the next page goes on from there
      await list.loadMore()
      expect(list.getSnapshot()).toMatchObject({ items: ['x', 'a', 'b', 'c', 'd', 'e'], hasMore: false })
    })
  }

  test('"Load more" during a refresh that fails: the rows stay, the error is said, and the press can be repeated', async () => {
    let fail = false
    const server = pages(() => ['a', 'b', 'c'])
    const list = new PagedList(async (cursor) => {
      if (fail) throw new Error('offline')
      return server.fetchPage(cursor)
    })
    await list.load()
    fail = true
    await Promise.all([list.refresh(), list.loadMore()])
    expect(list.getSnapshot()).toMatchObject({ items: ['a', 'b'], hasMore: true, loadingMore: false })
    expect(list.getSnapshot().error).toBeInstanceOf(Error)
    fail = false
    await list.loadMore()
    expect(list.getSnapshot()).toMatchObject({ items: ['a', 'b', 'c'], hasMore: false, error: null })
  })

  test('a list that is loaded anew during a refresh does not wait for the old one', async () => {
    const server = pages(() => ['a', 'b', 'c'])
    const list = new PagedList(server.fetchPage)
    await list.load()
    await Promise.all([list.refresh(), list.load()])
    await list.loadMore()
    expect(list.getSnapshot()).toMatchObject({ items: ['a', 'b', 'c'], hasMore: false, loadingMore: false })
  })

  test('many refreshes while one runs are one more after it: a long list comes to its end although something changes all the time', async () => {
    let rows = ['a', 'b', 'c', 'd', 'e', 'f']
    const server = pages(() => rows)
    const list = new PagedList(async (cursor) => {
      await Bun.sleep(1)
      return server.fetchPage(cursor)
    })
    await list.load()
    await list.loadMore()
    await list.loadMore()
    server.calls.length = 0
    const first = list.refresh()
    const shown: string[] = []
    list.subscribe(() => shown.push(list.getSnapshot().items.join('')))
    rows = ['x', 'a', 'b', 'c', 'd', 'e', 'f']
    const others = [list.refresh(), list.refresh(), list.refresh()]
    await first
    // whoever asked during the first reading gets what is there after it
    await Promise.all(others)
    expect(server.calls).toEqual([undefined, 'c2', 'c4', undefined, 'c2', 'c4'])
    expect(shown).toHaveLength(2)
    expect(shown.at(-1)).toBe('xabcde')
    // and the next one reads again
    await list.refresh()
    expect(server.calls).toHaveLength(9)
  })

  test('a refresh whose line was lost does not hold up the next one', async () => {
    const now = performance.now.bind(performance)
    let later = 0
    performance.now = () => now() + later
    try {
      let hangs = false
      const list = new PagedList(async () => {
        if (hangs) await new Promise(() => {})
        return { items: ['a'], nextCursor: null }
      })
      await list.load()
      hangs = true
      void list.refresh()
      hangs = false
      const waits = Promise.race([list.refresh().then(() => 'read'), Bun.sleep(20).then(() => 'waits')])
      expect(await waits).toBe('waits')
      later = REFRESH_HANGS_MS
      expect(await Promise.race([list.refresh().then(() => 'read'), Bun.sleep(20).then(() => 'waits')])).toBe('read')
    } finally {
      performance.now = now
    }
  })

  test('quiet: a refresh nobody asked for that fails is not told, unless somebody waits for the next page', async () => {
    let fail = false
    const server = pages(() => ['a', 'b', 'c'])
    const list = new PagedList(async (cursor) => {
      if (fail) throw new Error('offline')
      return server.fetchPage(cursor)
    }, { quiet: true })
    await list.load()
    fail = true
    await list.refresh()
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a', 'b'], error: null })
    for (const both of [() => [list.refresh(), list.loadMore()], () => [list.loadMore(), list.refresh()]]) {
      await Promise.all(both())
      expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a', 'b'], loadingMore: false })
      expect(list.getSnapshot().error).toBeInstanceOf(Error)
    }
  })

  test('an item that moved to a later page is not there twice, and what an answer says beside its items is that of the last page', async () => {
    let total = 3
    const list = new PagedList(async (cursor) => (cursor ? { items: ['b', 'c'], nextCursor: null, total } : { items: ['a', 'b'], nextCursor: 'c2', total }), { keyOf: (item: string) => item })
    await list.load()
    total = 4
    await list.loadMore()
    expect(list.getSnapshot().page).toEqual({ items: ['a', 'b', 'c'], nextCursor: null, total: 4 })
    expect(list.getSnapshot().items).toEqual(['a', 'b', 'c'])
    list.update((items) => items.filter((item) => item !== 'b'))
    expect(list.getSnapshot().page?.items).toEqual(['a', 'c'])
  })

  test('join puts the other parts of two answers together', async () => {
    type Page = { items: string[]; nextCursor: string | null; documents: string[] }
    const list = new PagedList<string, Page>(async (cursor) => (cursor ? { items: ['b'], nextCursor: null, documents: ['two'] } : { items: ['a'], nextCursor: 'c1', documents: ['one'] }), {
      join: (before, next) => ({ ...next, items: [...before.items, ...next.items], documents: [...before.documents, ...next.documents] }),
    })
    await list.load()
    await list.loadMore()
    await list.refresh()
    expect(list.getSnapshot().page).toEqual({ items: ['a', 'b'], nextCursor: null, documents: ['one', 'two'] })
  })

  test('a failed refresh keeps the rows shown', async () => {
    let fail = false
    const list = new PagedList(async () => {
      if (fail) throw new Error('offline')
      return { items: ['a'], nextCursor: null }
    })
    await list.load()
    fail = true
    await list.refresh()
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a'] })
    expect(list.getSnapshot().error).toBeInstanceOf(Error)
  })

  test('a refresh before the first page answered loads instead', async () => {
    const { fetchPage, calls } = pages(() => ['a'])
    const list = new PagedList(fetchPage)
    await list.refresh()
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['a'] })
    expect(calls).toEqual([undefined])
  })

  test('a refresh while the first page is read comes after it: the page is shown as soon as it is there', async () => {
    let rows = ['a']
    const { fetchPage, calls } = pages(() => rows)
    const list = new PagedList(fetchPage)
    const first = list.load()
    rows = ['b']
    const again = Promise.all([list.refresh(), list.refresh()])
    await first
    expect(list.getSnapshot()).toMatchObject({ status: 'ready' })
    await again
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', items: ['b'] })
    expect(calls).toHaveLength(2)
  })

  test('quiet: the error of the first page stays while the list is read again, and goes when there is an answer', async () => {
    let fail = true
    const list = new PagedList(async () => {
      if (fail) throw new Error('offline')
      return { items: ['a'], nextCursor: null }
    }, { quiet: true })
    await list.load()
    const seen: string[] = []
    list.subscribe(() => seen.push(list.getSnapshot().status))
    await list.refresh()
    expect(list.getSnapshot().status).toBe('error')
    fail = false
    await list.refresh()
    expect(seen).toEqual(['ready'])
    expect(list.getSnapshot()).toMatchObject({ items: ['a'], error: null })
  })

  test('a slow first page that answers after a refresh is dropped', async () => {
    let releaseSlow!: () => void
    let call = 0
    const list = new PagedList(async () => {
      call += 1
      if (call === 1) {
        await new Promise<void>(resolve => { releaseSlow = resolve })
        return { items: ['stale'], nextCursor: null }
      }
      return { items: ['fresh'], nextCursor: null }
    })
    const slow = list.load()
    await list.load()
    releaseSlow()
    await slow
    expect(list.getSnapshot().items).toEqual(['fresh'])
  })

  test('a cursor that never ends stops after MAX_REFRESH_PAGES', async () => {
    let calls = 0
    const list = new PagedList<string>(async (cursor) => {
      calls += 1
      return { items: [], nextCursor: `n${(Number(cursor?.slice(1) ?? 0) + 1)}` }
    })
    await list.load()
    calls = 0
    // Pretend many rows are shown, so the refresh wants more than the server ever gives
    list.update(() => Array.from({ length: 10_000 }, (_, i) => `r${i}`))
    await list.refresh()
    expect(calls).toBe(MAX_REFRESH_PAGES)
  })

  test('update changes the rows without a request', async () => {
    const { fetchPage, calls } = pages(() => ['a', 'b'])
    const list = new PagedList(fetchPage)
    await list.load()
    list.update(items => items.filter(i => i !== 'a'))
    expect(list.getSnapshot().items).toEqual(['b'])
    expect(calls).toHaveLength(1)
  })
})

describe('a list whose next page begins at a number of rows', () => {
  /** A list in pages of three. `then` changes it before the answer with this number. */
  function counted(all: string[], then: Record<number, () => void> = {}) {
    const calls: number[] = []
    const fetchPage = async (cursor: string | undefined): Promise<PageAnswer<string>> => {
      const start = Number(cursor ?? 0)
      then[calls.push(start)]?.()
      return { items: all.slice(start, start + 3), nextCursor: start + 3 < all.length ? String(start + 3) : null }
    }
    return { calls, list: new PagedList(fetchPage, { keyOf: (row) => row, counts: true }) }
  }
  const shown = (list: PagedList<string>) => list.getSnapshot().items.join('')

  test('the last row is read once more with the next page, and stands there once', async () => {
    const { calls, list } = counted([...'abcdefgh'])
    await list.load()
    await list.loadMore()
    expect(shown(list)).toBe('abcde')
    await list.loadMore()
    await list.loadMore()
    expect(shown(list)).toBe('abcdefgh')
    expect(list.getSnapshot()).toMatchObject({ hasMore: false, loadingMore: false })
    expect(calls).toEqual([0, 2, 4, 6])
  })

  test('somebody took a row away that was read already: none of those behind it is left out', async () => {
    const all = [...'abcdefgh']
    const { list } = counted(all)
    await list.load()
    all.splice(1, 1)
    await list.loadMore()
    expect(shown(list)).toBe('acdef'.slice(0, shown(list).length))
    while (list.getSnapshot().hasMore) await list.loadMore()
    expect(shown(list)).toBe('acdefgh')
  })

  test('a row that got another place, with as many rows as before, is noticed too', async () => {
    const all = [...'abcdefgh']
    const { list } = counted(all)
    await list.load()
    all.push(`${all.shift()}`)
    while (list.getSnapshot().hasMore) await list.loadMore()
    expect(shown(list)).toBe('bcdefgha')
  })

  test('the row was taken away on this page: the next one does not begin one too late', async () => {
    const all = [...'abcdefgh']
    const { list } = counted(all)
    await list.load()
    all.splice(2, 1)
    list.update((items) => items.filter((row) => row !== 'c'))
    while (list.getSnapshot().hasMore) await list.loadMore()
    expect(shown(list)).toBe('abdefgh')
  })

  test('a refresh of several pages notices it as well, and the rest of the list went meanwhile', async () => {
    const all = [...'abcdefgh']
    const { list } = counted(all, { 5: () => all.splice(0, 1) })
    await list.load()
    await list.loadMore()
    await list.loadMore()
    await list.refresh()
    expect(shown(list)).toBe('bcdefgh')
    all.splice(2)
    await list.refresh()
    expect(shown(list)).toBe('bc')
    expect(list.getSnapshot().hasMore).toBe(false)
  })

  test('a list that never stands still is read to its end all the same', async () => {
    const all = [...'abcdefgh']
    let number = 0
    const { calls, list } = counted(all, Object.fromEntries(Array.from({ length: 100 }, (_, at) => [at + 1, () => all.unshift(`${number++}`)])))
    await list.load(8)
    expect(new Set(list.getSnapshot().items).size).toBe(list.getSnapshot().items.length)
    expect(list.getSnapshot()).toMatchObject({ status: 'ready', loadingMore: false })
    expect(calls.length).toBeLessThan(15)
  })

  test('a place in base64, as the reports give it, is read the same way', async () => {
    const all = Array.from({ length: 30 }, (_, n) => `row ${n}`)
    const packed = (n: number) => Buffer.from(String(n)).toString('base64url')
    const places: Array<string | undefined> = []
    const list = new PagedList(async (cursor: string | undefined) => {
      places.push(cursor)
      const start = cursor === undefined ? 0 : Number(Buffer.from(cursor, 'base64url').toString())
      return { items: all.slice(start, start + 10), nextCursor: start + 10 < all.length ? packed(start + 10) : null }
    }, { keyOf: (row) => row, counts: true })
    await list.load()
    all.splice(4, 1)
    while (list.getSnapshot().hasMore) await list.loadMore()
    expect(list.getSnapshot().items).toEqual(all)
    expect(places.slice(0, 2)).toEqual([undefined, packed(9)])
  })

  test('the page does not answer while the list is read anew: the rows stay, and the press can be repeated', async () => {
    const all = [...'abcdefgh']
    let isOff = true
    const { list } = counted(all, { 3: () => { if (isOff) throw new Error('offline') } })
    await list.load()
    all.splice(0, 1)
    await list.loadMore()
    expect(list.getSnapshot()).toMatchObject({ items: ['a', 'b', 'c'], loadingMore: false, hasMore: true })
    expect(String(list.getSnapshot().error)).toContain('offline')
    isOff = false
    await list.loadMore()
    expect(shown(list).startsWith('bcd')).toBe(true)
  })
})
