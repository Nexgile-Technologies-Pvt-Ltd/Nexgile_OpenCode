import { describe, expect, it } from 'bun:test'
import {
  DESKTOP_WIDTH,
  PHONE_WIDTH,
  PREVIEW_WIDTHS,
  TABLET_WIDTH,
  bothScale,
  compareChoices,
  comparePair,
  previewFrameWidth,
  restoreState,
  versionCaption,
  versionChoices,
} from '../artifact-browser-model'

// The keys as the English strings say them, so the captions read as a person sees them
const EN: Record<string, string> = {
  'artifacts.browser.versionOption': 'Version {{n}}',
  'artifacts.browser.restoredFrom': 'restored from version {{n}}',
  'artifacts.browser.byYou': 'by you',
  'artifacts.browser.latest': '(latest)',
}
const t = (key: string, values?: Record<string, unknown>) =>
  (EN[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(values?.[name] ?? ''))

describe('the browser view\'s Preview width (as the Coding Agent\'s)', () => {
  it('offers Mobile, Tablet, Desktop, Phone + desktop and Fit, in that order', () => {
    expect(PREVIEW_WIDTHS).toEqual(['mobile', 'tablet', 'desktop', 'both', 'fit'])
  })

  it('draws the page at 390, 768 and 1280 pixels, the phone first beside the desktop, or the window\'s width', () => {
    expect(previewFrameWidth('mobile')).toBe(PHONE_WIDTH)
    expect(PHONE_WIDTH).toBe(390)
    expect(previewFrameWidth('tablet')).toBe(TABLET_WIDTH)
    expect(TABLET_WIDTH).toBe(768)
    expect(previewFrameWidth('desktop')).toBe(DESKTOP_WIDTH)
    expect(DESKTOP_WIDTH).toBe(1280)
    expect(previewFrameWidth('both')).toBe(PHONE_WIDTH)
    expect(previewFrameWidth('fit')).toBeNull()
  })

  it('scales Phone + desktop\'s desktop to the room beside the phone, between a quarter and full size', () => {
    // 1280 + 390 + 16 + 24 fits at full size
    expect(bothScale(1710)).toBe(1)
    expect(bothScale(4000)).toBe(1)
    expect(bothScale(1070)).toBeCloseTo(640 / 1280, 5)
    expect(bothScale(500)).toBe(0.25)
    expect(bothScale(0)).toBe(0.25)
    expect(bothScale(Number.NaN)).toBe(0.25)
  })
})

describe('the browser view\'s versions', () => {
  it('captions a version as the Coding Agent does', () => {
    expect(versionCaption({ n: 3, changeNote: 'Adds a table', author: 'user' }, 3, t)).toBe('Version 3 · Adds a table · by you (latest)')
    expect(versionCaption({ n: 2, changeNote: 'Shorter intro', author: 'agent' }, 3, t)).toBe('Version 2 · Shorter intro')
    expect(versionCaption({ n: 4, restoredFrom: 1, author: 'user' }, 4, t)).toBe('Version 4 · restored from version 1 (latest)')
    // The restore's own note is not said twice
    expect(versionCaption({ n: 4, restoredFrom: 1, changeNote: 'Restored version 1', author: 'user' }, 4, t)).toBe('Version 4 · restored from version 1 (latest)')
    // In a shared workspace: the other person's name, "you" for one's own
    const ana = { id: 'u-ana', name: 'Ana' }
    expect(versionCaption({ n: 1, author: 'user', person: ana }, 2, t, 'u-ben')).toContain('artifacts.browser.byName')
    expect(versionCaption({ n: 1, author: 'user', person: ana }, 2, t, 'u-ana')).not.toContain('byName')
    expect(versionCaption({ n: 1, changeNote: '   ', author: 'agent' }, 2, t)).toBe('Version 1')
  })

  it('lists every version newest first, naming one the list has not read yet by its number', () => {
    const versions = [
      { n: 1, author: 'agent' as const, changeNote: 'First draft' },
      { n: 2, author: 'user' as const, unreadable: true as const },
    ]
    expect(versionChoices(versions, 3, 3, t)).toEqual([
      { n: 3, label: 'Version 3 (latest)', unreadable: false },
      { n: 2, label: 'Version 2 · by you', unreadable: true },
      { n: 1, label: 'Version 1 · First draft', unreadable: false },
    ])
    expect(versionChoices([], 0, 0, t)).toEqual([])
  })

  it('compares the version viewed with any other readable one, the older first', () => {
    const versions = [{ n: 1 }, { n: 2, unreadable: true as const }, { n: 3 }, { n: 4 }]
    expect(compareChoices(versions, 3)).toEqual([4, 1])
    expect(comparePair(3, 1)).toEqual({ from: 1, to: 3 })
    expect(comparePair(1, 4)).toEqual({ from: 1, to: 4 })
  })

  it('restores only an older version, and only while creations can be changed', () => {
    expect(restoreState(3, 3, true)).toBe('latest')
    expect(restoreState(2, 3, true)).toBe('ready')
    expect(restoreState(2, 3, false)).toBe('read-only')
  })
})
