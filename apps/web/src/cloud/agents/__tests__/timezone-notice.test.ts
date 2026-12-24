/** WEB-12 step 10: when the workspace page offers the browser's time zone, and what Use it writes. */
import { describe, expect, it } from 'bun:test'
import { answeredWorkspaces, markAnswered, mayKeepTimeZone, offersTimeZone, preferencesObject, TIMEZONE_NOTICE_KEY, withTimeZone } from '../timezone-notice'

function memoryPage(refuse = false) {
  const items = new Map<string, string>()
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error('QuotaExceededError')
      items.set(key, value)
    },
  } as unknown as Storage
  return { items, page: { storage: () => storage } }
}

describe('mayKeepTimeZone', () => {
  it('is the workspace’s owner only: the runner refuses the preferences of an editor or a viewer', () => {
    expect(mayKeepTimeZone('owner')).toBe(true)
    expect(mayKeepTimeZone('editor')).toBe(false)
    expect(mayKeepTimeZone('viewer')).toBe(false)
    expect(mayKeepTimeZone(undefined)).toBe(false)
  })
})

describe('offersTimeZone', () => {
  it('offers the browser’s zone when the preferences name none', () => {
    expect(offersTimeZone('', 'Asia/Kolkata')).toBe(true)
    expect(offersTimeZone('{}', 'Asia/Kolkata')).toBe(true)
    expect(offersTimeZone('{"name":"Ada","timezone":""}', 'Asia/Kolkata')).toBe(true)
    expect(offersTimeZone('{"timezone":"   "}', 'Asia/Kolkata')).toBe(true)
  })

  it('does not when they name one, when the browser has none, or when they do not parse', () => {
    expect(offersTimeZone('{"timezone":"Europe/Berlin"}', 'Asia/Kolkata')).toBe(false)
    expect(offersTimeZone('{}', null)).toBe(false)
    expect(offersTimeZone('{}', '')).toBe(false)
    expect(offersTimeZone('{not json', 'Asia/Kolkata')).toBe(false)
    expect(offersTimeZone('[1,2]', 'Asia/Kolkata')).toBe(false)
    expect(offersTimeZone('"text"', 'Asia/Kolkata')).toBe(false)
  })
})

describe('offersTimeZone beside the workspace’s clock', () => {
  it('offers nothing when the clock is in the browser’s zone already', () => {
    expect(offersTimeZone('', 'UTC', 'UTC')).toBe(false)
    expect(offersTimeZone('{}', 'Asia/Kolkata', 'Asia/Kolkata')).toBe(false)
  })

  it('offers the browser’s zone when the clock is in another one or not known yet', () => {
    expect(offersTimeZone('', 'Asia/Kolkata', 'UTC')).toBe(true)
    expect(offersTimeZone('', 'Asia/Kolkata', undefined)).toBe(true)
  })
})

describe('withTimeZone', () => {
  it('sets timezone and updatedAt and keeps every other field', () => {
    const before = JSON.stringify({ name: 'Ada', location: { city: 'Pune' }, notes: 'n', diffViewer: { diffStyle: 'split' }, uiLanguage: 'en', includeCoAuthoredBy: false, updatedAt: 1 })
    const after = JSON.parse(withTimeZone(before, 'Asia/Kolkata', 1_700_000_000_000)!)
    expect(after).toEqual({ name: 'Ada', location: { city: 'Pune' }, notes: 'n', diffViewer: { diffStyle: 'split' }, uiLanguage: 'en', includeCoAuthoredBy: false, timezone: 'Asia/Kolkata', updatedAt: 1_700_000_000_000 })
  })

  it('starts from nothing when there were no preferences, and refuses ones that do not parse', () => {
    expect(JSON.parse(withTimeZone('', 'UTC', 5)!)).toEqual({ timezone: 'UTC', updatedAt: 5 })
    expect(withTimeZone('{oops', 'UTC', 5)).toBeNull()
    expect(preferencesObject('null')).toBeNull()
  })
})

describe('the answered workspaces', () => {
  it('are kept per workspace, the latest first, once each', () => {
    const { page, items } = memoryPage()
    expect(answeredWorkspaces(page)).toEqual([])
    expect(markAnswered(page, 'w1')).toBe(true)
    markAnswered(page, 'w2')
    markAnswered(page, 'w1')
    expect(answeredWorkspaces(page)).toEqual(['w1', 'w2'])
    expect(JSON.parse(items.get(TIMEZONE_NOTICE_KEY)!)).toEqual(['w1', 'w2'])
  })

  it('keep at most 200', () => {
    const { page } = memoryPage()
    for (let i = 0; i < 205; i++) markAnswered(page, `w${i}`)
    const kept = answeredWorkspaces(page)
    expect(kept).toHaveLength(200)
    expect(kept[0]).toBe('w204')
  })

  it('read as none from storage that is refused or holds something else', () => {
    const refused = memoryPage(true)
    expect(markAnswered(refused.page, 'w1')).toBe(false)
    expect(answeredWorkspaces(refused.page)).toEqual([])
    expect(answeredWorkspaces({ storage: () => null })).toEqual([])
    const odd = memoryPage()
    odd.items.set(TIMEZONE_NOTICE_KEY, '{"w1":true}')
    expect(answeredWorkspaces(odd.page)).toEqual([])
    odd.items.set(TIMEZONE_NOTICE_KEY, '["w1", 2, null]')
    expect(answeredWorkspaces(odd.page)).toEqual(['w1'])
  })
})
