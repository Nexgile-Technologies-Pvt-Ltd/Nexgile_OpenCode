import { describe, expect, it } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { getHostname, TOOLBAR_TIP_EDGE, toolbarTipPadding } from '../utils'

setupI18n()

describe('toolbarTipPadding', () => {
  it('keeps a toolbar tooltip above the page: its bottom padding reaches 2px past the page\'s top', () => {
    // A 900px window whose page starts 128px down: the page reaches 772px up from the bottom
    expect(toolbarTipPadding(772)).toEqual({ top: TOOLBAR_TIP_EDGE, right: TOOLBAR_TIP_EDGE, bottom: 774, left: TOOLBAR_TIP_EDGE })
  })

  it('with no page drawn (none open, or stepped aside for a menu), only the window\'s edges count', () => {
    expect(toolbarTipPadding(null)).toEqual({ top: 8, right: 8, bottom: 8, left: 8 })
    expect(toolbarTipPadding(0).bottom).toBe(8)
  })
})

describe('getHostname', () => {
  it('returns stripped hostname for https URLs', () => {
    expect(getHostname('https://www.example.com/path?q=1')).toBe('example.com')
  })

  it('returns New Tab for about:blank', () => {
    expect(getHostname('about:blank')).toBe('New Tab')
  })

  it('returns filename for file URLs', () => {
    expect(getHostname('file:///Users/tester/report.html')).toBe('report.html')
  })

  it('returns Local File for file URLs without basename', () => {
    expect(getHostname('file:///Users/tester/folder/')).toBe('Local File')
  })

  it('returns protocol token for custom schemes with empty hostname', () => {
    expect(getHostname('data:text/html,hello')).toBe('data')
  })

  it('falls back to original input for malformed URLs', () => {
    expect(getHostname('not a url')).toBe('not a url')
  })
})
