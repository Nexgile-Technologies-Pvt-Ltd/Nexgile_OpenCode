/**
 * CTL-13: the task of a thread that waits to start, as it was given, where a rule for messages asks before it goes to a model. The record has signs in its place. When
 * the thread starts, its chat gets these words, and the person is asked there. In memory only: after a restart the signs stay.
 */
import type { ThreadRecord } from '@nexgile/shared/threads'

/** What there is of a thread in words. */
export interface ThreadWords {
  task: string
  /** What its chat shows in the place of the task. */
  shown?: string
}

const MOST = 200
const given = new Map<string, { kept: string; words: ThreadWords }>()

export function holdGivenWords(threadId: string, kept: string, words: ThreadWords): void {
  given.delete(threadId)
  given.set(threadId, { kept, words })
  if (given.size > MOST) given.delete(given.keys().next().value!)
}

/** Something was added to the task meanwhile. */
export function addToGivenWords({ id, task }: Pick<ThreadRecord, 'id' | 'task'>, kept: string, added: string, isAsked: boolean): void {
  const before = given.get(id)
  if (before || isAsked) holdGivenWords(id, kept, { ...before?.words, task: `${before?.kept === task ? before.words.task : task}${added}` })
}

/** Once. The words of the record where nothing is held, or where somebody changed the task since. */
export function takeGivenWords({ id, task, outside }: Pick<ThreadRecord, 'id' | 'task' | 'outside'>): ThreadWords {
  const held = given.get(id)
  given.delete(id)
  const shown = outside?.text
  return held?.kept === task ? { shown, ...held.words } : { task, shown }
}
