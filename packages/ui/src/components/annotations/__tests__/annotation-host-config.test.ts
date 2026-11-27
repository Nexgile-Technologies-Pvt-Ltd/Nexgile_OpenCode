import { describe, expect, it } from 'bun:test'
import { canAnnotateMessage, selectionOffersFollowUp, shouldRenderAnnotationIslandInPortal } from '../annotation-host-config'

describe('annotation host config', () => {
  it('only allows annotation when handler + message context are present and content is not streaming', () => {
    expect(canAnnotateMessage({ hasAddAnnotationHandler: true, hasMessageId: true, isStreaming: false })).toBe(true)
    expect(canAnnotateMessage({ hasAddAnnotationHandler: false, hasMessageId: true, isStreaming: false })).toBe(false)
    expect(canAnnotateMessage({ hasAddAnnotationHandler: true, hasMessageId: false, isStreaming: false })).toBe(false)
    expect(canAnnotateMessage({ hasAddAnnotationHandler: true, hasMessageId: true, isStreaming: true })).toBe(false)
  })

  it('offers Reply alone on a chat answer, and keeps Follow-up on a plan and where Reply is not there', () => {
    expect(selectionOffersFollowUp({ isPlan: false, canReply: true })).toBe(false)
    // A plan's notes are its review comments
    expect(selectionOffersFollowUp({ isPlan: true, canReply: true })).toBe(true)
    // A compact chat has no Reply: selecting words still offers something
    expect(selectionOffersFollowUp({ isPlan: false, canReply: false })).toBe(true)
  })

  it('keeps portal strategy explicit per host', () => {
    expect(shouldRenderAnnotationIslandInPortal('turncard')).toBe(true)
    expect(shouldRenderAnnotationIslandInPortal('fullscreen')).toBe(false)
  })
})
