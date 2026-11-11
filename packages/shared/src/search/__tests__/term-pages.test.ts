import { describe, expect, it } from 'bun:test'
import { withSearchTerms } from '../term-pages'

type Page = { items: string[]; next: string | null }
const merge = (pages: Page[], next: string | null): Page => ({ items: pages.flatMap(p => p.items), next })

describe('remote word search', () => {
  it('queries separate terms instead of sending an incompatible phrase', async () => {
    const calls: string[] = []
    const result = await withSearchTerms(' National  Weather ', null, async term => {
      calls.push(term)
      return { items: [term], next: null }
    }, merge)
    expect(calls).toEqual(['national', 'weather'])
    expect(result).toEqual({ items: ['national', 'weather'], next: null })
  })
  it('keeps independent cursors and never restarts an exhausted term', async () => {
    const calls: Array<[string, string | null]> = []
    const fetch = async (term: string, cursor: string | null): Promise<Page> => {
      calls.push([term, cursor])
      return { items: [term], next: term === 'national' && !cursor ? 'page-2' : null }
    }
    const first = await withSearchTerms('national weather', null, fetch, merge)
    const second = await withSearchTerms('national weather', first.next, fetch, merge)
    expect(calls).toEqual([['national', null], ['weather', null], ['national', 'page-2']])
    expect(second.next).toBeNull()
  })
  it('keeps browse and single-term requests unchanged, and does not repeat duplicate words', async () => {
    const calls: Array<[string, string | null]> = []
    const fetch = async (term: string, cursor: string | null): Promise<Page> => {
      calls.push([term, cursor]); return { items: [], next: null }
    }
    await withSearchTerms('', '2', fetch, merge)
    await withSearchTerms('Weather weather', null, fetch, merge)
    expect(calls).toEqual([['', '2'], ['weather', null]])
  })
  it('propagates authentication/rate errors for normal source handling', async () => {
    const error = new Error('Rate limited')
    await expect(withSearchTerms('national weather', null, async () => { throw error }, merge)).rejects.toThrow(error)
  })
})
