/**
 * DOC-2.2: said in the page when the person opened an unread comment thread (`specs.comments.markRead` answered), so
 * that a feature tree beside the document clears its unread mark at once instead of at its next read. Opening a thread
 * changes nothing anyone else sees, so the project's event stream does not carry it.
 */
const COMMENT_READ_EVENT = 'nexgile:specs-comment-read'

export function commentRead(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(COMMENT_READ_EVENT))
}

/** Calls `handler` each time a thread is opened in this page; returns the function that stops it. */
export function onCommentRead(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(COMMENT_READ_EVENT, handler)
  return () => window.removeEventListener(COMMENT_READ_EVENT, handler)
}
