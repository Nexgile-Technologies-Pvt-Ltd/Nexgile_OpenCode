import { describe, expect, it } from 'bun:test'
import { composerFitsNotices, composerOnPageMaxHeight, getComposerMaxHeight } from '../composer-height'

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
})
