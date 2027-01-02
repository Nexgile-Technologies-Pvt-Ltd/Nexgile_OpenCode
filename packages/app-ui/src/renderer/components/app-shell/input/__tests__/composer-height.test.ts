import { describe, expect, it } from 'bun:test'
import { composerFitsNotices, composerOnPageMaxHeight, composerTextMaxHeight, getComposerMaxHeight } from '../composer-height'

describe('the composer in a low chat', () => {
  it('leaves the folder notices out where they would take the line to type in', () => {
    // The chat pane's least height (200 px) between the Browser panel and the terminal
    expect(composerFitsNotices(getComposerMaxHeight(172, 'freeform'))).toBe(false)
    expect(composerFitsNotices(getComposerMaxHeight(400, 'freeform'))).toBe(true)
    // Not measured yet
    expect(composerFitsNotices(getComposerMaxHeight(Number.POSITIVE_INFINITY, 'freeform'))).toBe(true)
  })

  it('has room for its line and its buttons on a page of its own, however little is left', () => {
    const onPage = (available: number) => composerOnPageMaxHeight(getComposerMaxHeight(available, 'freeform'))
    for (const available of [0, 58, 200]) expect(onPage(available)).toBe(168)
    expect(onPage(400)).toBe(264)
    expect(onPage(2_000)).toBe(584)
  })

  it('keeps two lines of text in sight where the chat scrolls as a whole, and leaves room for the rest of it', () => {
    // 52 px for one line with the space around it, 24 for each one more; 255 px is the least that a box in such a chat is told
    expect(composerTextMaxHeight(getComposerMaxHeight(255, 'freeform'))).toBe(84)
    expect(composerTextMaxHeight(getComposerMaxHeight(400, 'freeform'))).toBe(132)
  })
})
