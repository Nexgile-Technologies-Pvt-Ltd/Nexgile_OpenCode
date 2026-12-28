/** RVW-5: the order in which the findings of a document are gone through. */
import type { OrgTx } from '@nexgile/db'
import { walkOrder } from '@nexgile/spec-model/review-questions'
import { answersTo, passesOf, questionsOf, stepsOf, threadsOf } from './store.ts'

const NOBODY = '00000000-0000-0000-0000-000000000000'

/**
 * `ids` in their order: those that are done stay in front, as they came, then the others by their weight, their place in the text
 * (`places`) and what depends on what. One that was deleted is left out.
 */
export async function orderedWalk(tx: OrgTx, documentId: string, ids: readonly string[], walkId: string | null, places: ReadonlyMap<string, number>): Promise<string[]> {
  const threads = await threadsOf(tx, documentId, ids)
  const steps = stepsOf(ids, threads, await answersTo(tx, ids), walkId ? await passesOf(tx, walkId, NOBODY) : [])
  const isOpen = new Set(steps.flatMap((s) => (s.state === 'open' ? [s.threadId] : [])))
  const open = [...isOpen].map((id) => threads.get(id)!)
  const questions = await questionsOf(tx, [...isOpen])
  const after = new Map(open.map((t) => [t.id, [...(questions.get(t.id)?.afterIds ?? [])]]))
  // a finding that the answer of another one can settle comes after that one
  for (const q of questions.values()) for (const id of q.answers.flatMap((a) => a.settles)) after.get(id)?.push(q.threadId)
  const order = walkOrder(open.map((t) => ({ id: t.id, kind: t.kind!, position: places.get(t.id) ?? null, after: after.get(t.id) ?? [] })))
  return [...ids.filter((id) => threads.has(id) && !isOpen.has(id)), ...order]
}
