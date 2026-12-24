import { describe, expect, it } from 'bun:test'
import { composerFitsNotices, getComposerMaxHeight } from '../composer-height'

describe('the composer in a low chat', () => {
  it('leaves the folder notices out where they would take the line to type in', () => {
    // The chat pane's least height (200 px) between the Browser panel and the terminal
    expect(composerFitsNotices(getComposerMaxHeight(172, 'freeform'))).toBe(false)
    expect(composerFitsNotices(getComposerMaxHeight(400, 'freeform'))).toBe(true)
    // Not measured yet
    expect(composerFitsNotices(getComposerMaxHeight(Number.POSITIVE_INFINITY, 'freeform'))).toBe(true)
  })
})
