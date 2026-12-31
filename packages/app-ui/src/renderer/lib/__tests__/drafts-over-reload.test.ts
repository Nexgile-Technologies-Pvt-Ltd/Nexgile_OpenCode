/** CTL-3: words that the server could not be told before the page loaded again are there afterwards, for the same person only. */
import { describe, expect, test } from 'bun:test'
import { DRAFTS_OVER_RELOAD_KEY, draftsOverReload } from '../drafts-over-reload'

function tab(limit = Number.POSITIVE_INFINITY) {
  const held = new Map<string, string>()
  const storage = {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => { if (value.length > limit) throw new DOMException('full', 'QuotaExceededError'); held.set(key, value) },
    removeItem: (key: string) => { held.delete(key) },
  }
  return { held, page: (member?: string) => draftsOverReload(() => member, () => storage) }
}

describe('drafts over a reload', () => {
  test('the next page of the same person reads them once', () => {
    const { page, held } = tab()
    page('mia').keep([['s1', { text: 'Do not lose this' }], ['s2', { text: '' }]])
    page('mia').keep([['s3', { text: 'nor this' }]])
    expect(page('mia').take()).toEqual({ s1: { text: 'Do not lose this' }, s2: { text: '' }, s3: { text: 'nor this' } })
    expect(held.size).toBe(0)
    expect(page('mia').take()).toEqual({})
  })

  test('what the server has is no longer here, so that it never takes the place of something newer', () => {
    const { page, held } = tab()
    page('mia').keep([['s1', { text: 'one' }], ['s2', { text: 'two' }]])
    page('mia').forget('s1')
    page('mia').forget('unknown')
    expect(page('mia').take()).toEqual({ s2: { text: 'two' } })
    page('mia').keep([['s1', { text: 'one' }]])
    page('mia').forget('s1')
    expect(held.size).toBe(0)
  })

  test('somebody else in the same tab reads nothing of it, and it is gone', () => {
    const { page, held } = tab()
    page('mia').keep([['s1', { text: 'for nobody else' }]])
    expect(page('eddie').take()).toEqual({})
    expect(held.size).toBe(0)
    page('mia').keep([['s1', { text: 'for nobody else' }]])
    page('eddie').keep([['s2', { text: 'mine' }]])
    expect(held.get(DRAFTS_OVER_RELOAD_KEY)).not.toContain('nobody else')
  })

  test('a file that does not fit is left out, and the words stay; a tab without a store loses nothing else', () => {
    const { page } = tab(300)
    const file = { path: 'picture.png', name: 'picture.png', content: { type: 'image' as const, mimeType: 'image/png', size: 900, base64: 'x'.repeat(900) } }
    page('mia').keep([['s1', { text: 'see the picture', attachments: [file as never, { path: '/data/a.txt', name: 'a.txt' }] }]])
    expect(page('mia').take()).toEqual({ s1: { text: 'see the picture', attachments: [{ path: '/data/a.txt', name: 'a.txt' }] } })
    const none = draftsOverReload(() => 'mia', () => { throw new Error('not allowed') })
    none.keep([['s1', { text: 'x' }]])
    none.forget('s1')
    expect(none.take()).toEqual({})
  })

  test('something else in its place is not read', () => {
    const { page, held } = tab()
    for (const broken of ['{', '[]', '"x"', '{"member":"mia"}', '{"member":"mia","drafts":7}']) {
      held.set(DRAFTS_OVER_RELOAD_KEY, broken)
      expect(page('mia').take()).toEqual({})
    }
  })
})
