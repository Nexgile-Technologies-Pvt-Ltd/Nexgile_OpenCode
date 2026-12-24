/** How a project's right panel shares the row with the project chat. */
import { describe, expect, it } from 'bun:test'
import { PROJECT_CHAT_MIN_WIDTH, PROJECT_PANEL_MIN_WIDTH, browserPanelWidth, clampPanelWidth, rowTooNarrow } from '../workspace/ProjectPanelSash'

describe('a project panel beside the chat', () => {
  it('stands beside the chat only where both keep their least width', () => {
    const least = PROJECT_CHAT_MIN_WIDTH + PROJECT_PANEL_MIN_WIDTH
    // A phone, and a 1360px window with the editor open
    for (const width of [390, 443, least - 1]) expect([width, rowTooNarrow(width)]).toEqual([width, true])
    for (const width of [least, 1066]) expect([width, rowTooNarrow(width)]).toEqual([width, false])
    // Not measured yet
    expect(rowTooNarrow(0)).toBe(false)
  })

  it('leaves the chat its least width when dragged and with a browser', () => {
    expect(clampPanelWidth(2000, 1066)).toBe(1066 - PROJECT_CHAT_MIN_WIDTH)
    expect(clampPanelWidth(10, 1066)).toBe(PROJECT_PANEL_MIN_WIDTH)
    expect(1200 - browserPanelWidth(1200)).toBeGreaterThanOrEqual(PROJECT_CHAT_MIN_WIDTH)
  })
})
