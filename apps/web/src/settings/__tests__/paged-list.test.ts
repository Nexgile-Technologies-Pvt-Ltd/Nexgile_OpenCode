/**
 * WEB-07 step 1: `SettingsTable`'s list. The first page, "Load more" after it, a refresh that reads as many rows as
 * shown and swaps them in at once, Retry after a failure, and an answer that arrives after a newer request is dropped.
 */
import { describe, expect, test } from 'bun:test'
import { MAX_REFRESH_PAGES, PagedList, type PageAnswer } from '../components/paged-list'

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
