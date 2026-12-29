/**
 * DOC-2.2: said in the page when the person opened an unread comment thread (`specs.comments.markRead` answered), so
 * that a feature tree beside the document clears its unread mark at once instead of at its next read. Opening a thread
 * changes nothing anyone else sees, so the project's event stream does not carry it. The person's notices about the thread
 * are read with it (`notifications/visited.ts`).
 */
const COMMENT_READ_EVENT = 'nexgile:specs-comment-read'

export function commentRead(threadId: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(COMMENT_READ_EVENT, { detail: threadId }))
}

/** Calls `handler` with its id each time a thread is opened in this page; returns the function that stops it. */
export function onCommentRead(handler: (threadId: string) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => handler(String((event as CustomEvent<unknown>).detail ?? ''))
  window.addEventListener(COMMENT_READ_EVENT, heard)
  return () => window.removeEventListener(COMMENT_READ_EVENT, heard)
}

/** Whether the person has this thread in front of them, as far as its last comment: the next one is drawn there before their eyes. */
export function isThreadInView(threadId: string): boolean {
  const comments = document.querySelector(`[data-comment-thread-view="${CSS.escape(threadId)}"] [data-comment-list]`)
  if (!comments) return false
  const { height, bottom } = comments.getBoundingClientRect()
  return height > 0 && bottom > 0 && bottom < window.innerHeight
}
