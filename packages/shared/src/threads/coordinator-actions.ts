/**
 * THR-23 (#164): what the coordinator already did, after the app closed or its chat stopped
 * mid-turn. The person's message (or the event) the cut-off turn carried comes back on the next
 * turn; a `start_thread` it already made then would start the same thread twice. So `start_thread`
 * refuses an identical call (the same title and task, whatever their spacing and case) within
 * `REPEAT_WINDOW_MS`, and says which thread it already started.
 */

import type { ThreadRecord } from './types.ts'

/** How long `start_thread` refuses the same call again. */
export const REPEAT_WINDOW_MS = 15 * 60_000

/** Two titles or tasks are the same call: the same words, whatever their spacing and case. */
export function sameWords(a: string | undefined, b: string | undefined): boolean {
  const norm = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  return norm(a) === norm(b)
}

/** The thread an identical `start_thread` made within the repeat window of `now`, if any. */
export function repeatedThread(
  threads: readonly Pick<ThreadRecord, 'id' | 'title' | 'task' | 'createdAt' | 'scheduled'>[],
  call: { title: string; task: string },
  now: number,
): Pick<ThreadRecord, 'id' | 'title' | 'task' | 'createdAt'> | undefined {
  return threads.find(th => !th.scheduled
    && now - Date.parse(th.createdAt) < REPEAT_WINDOW_MS
    && sameWords(th.title, call.title)
    && sameWords(th.task, call.task))
}

/** What the refused repeat tells the coordinator. */
export function repeatedThreadMessage(thread: Pick<ThreadRecord, 'id' | 'title' | 'createdAt'>): string {
  return `You already started "${thread.title}" (${thread.id}) at ${thread.createdAt} with this same title and task, likely before the app closed or your turn was cut off. Do not start it again: carry on from there (list_threads shows how it is going).`
}
