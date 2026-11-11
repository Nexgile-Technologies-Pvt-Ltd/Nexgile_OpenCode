import { describe, expect, it } from 'bun:test'
import { withBrowseFallback } from '../browse-fallback'

describe('registry browse fallback', () => {
  it('keeps successful searches and their cursors unchanged', async () => {
    const page = await withBrowseFallback('design', null, async (query, cursor) => {
      expect(query).toBe('design')
      expect(cursor).toBeNull()
      return { items: ['design'], next: '2' }
    })
    expect(page).toEqual({ items: ['design'], next: '2' })
  })
  it('falls back after HTTP 500 and keeps subsequent pages in browse mode', async () => {
    const calls: unknown[] = []
    const fetchPage = async (query: string, cursor: string | null) => {
      calls.push([query, cursor])
      if (query) throw { status: 500 }
      return { items: [cursor ?? 'first'], next: cursor ? null : '2' }
    }
    const first = await withBrowseFallback('smit', null, fetchPage)
    expect(first.searchError).toContain('Search is unavailable')
    expect(first.next).toBe('browse:2')
    const second = await withBrowseFallback('smit', first.next, fetchPage)
    expect(second.items).toEqual(['2'])
    expect(second.searchError).toBeTruthy()
    expect(second.next).toBeNull()
    expect(calls).toEqual([['smit', null], ['', null], ['', '2']])
  })
  it('does not retry authentication failures, rate limits, or failed browsing', async () => {
    for (const status of [401, 403, 429]) {
      let calls = 0
      await expect(withBrowseFallback('smit', null, async () => { calls++; throw { status } })).rejects.toEqual({ status })
      expect(calls).toBe(1)
    }
    let calls = 0
    await expect(withBrowseFallback('', null, async () => { calls++; throw { status: 500 } })).rejects.toEqual({ status: 500 })
    expect(calls).toBe(1)
  })
})
