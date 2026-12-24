/**
 * The text of the comment boxes that are open in a thread's Review changes, by file. Like the comments that wait
 * (`kept-comments.ts`) it stays with its thread while the review is closed, until the window reloads.
 */

/** By file path: the line whose box is open, and its text. */
export type TypedComments = Map<string, { line: string; text: string }>

const byThread = new Map<string, TypedComments>()

/** The typed text of one thread's review; changing what it answers changes what the next look finds. */
export function typedCommentsOf(workspaceId: string, projectSlug: string, threadId: string): TypedComments {
  const key = JSON.stringify([workspaceId, projectSlug, threadId])
  let typed = byThread.get(key)
  if (!typed) byThread.set(key, typed = new Map())
  return typed
}
