export type AnnotationHost = 'turncard' | 'fullscreen'

export interface AnnotationCanAnnotateOptions {
  hasAddAnnotationHandler: boolean
  hasMessageId: boolean
  isStreaming: boolean
}

export function canAnnotateMessage({
  hasAddAnnotationHandler,
  hasMessageId,
  isStreaming,
}: AnnotationCanAnnotateOptions): boolean {
  return hasAddAnnotationHandler && hasMessageId && !isStreaming
}

/**
 * Whether selected words in a chat answer offer Follow-up (a note) next to Reply. One action, as in
 * Claude: Reply. A plan keeps Follow-up, whose notes are its review comments, and so does a chat
 * that cannot reply (a compact one), so selecting words always offers something.
 */
export function selectionOffersFollowUp({ isPlan, canReply }: { isPlan: boolean; canReply: boolean }): boolean {
  return isPlan || !canReply
}

/**
 * Portal strategy is centralized so host-specific differences are explicit.
 * Fullscreen keeps in-overlay rendering to avoid stack/clip issues with modal hosts.
 */
export function shouldRenderAnnotationIslandInPortal(host: AnnotationHost): boolean {
  return host !== 'fullscreen'
}
