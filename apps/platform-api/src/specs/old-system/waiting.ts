/**
 * OLD-1: the old systems of a project that do not go on without a person, for "Waits for you" on its home (SHL-3): somebody who
 * accepted the last document, or comes back another day, finds there which step is next.
 */
import type { OrgTx } from '@nexgile/db'
import type { OldSystemStepName } from '@nexgile/platform-client'
import { nextOrFacts, stepsOf, type FactsEnv, type SystemFacts } from './facts.ts'
import type { Next } from './steps.ts'
import { listSystems } from './store.ts'

/** The home looks at so many: a project has one or two, and each is read from what its steps say of themselves. */
const SYSTEMS_LOOKED_AT = 5

/**
 * The step that waits for this person; null while an agent works, when it goes on by itself, when it waits for somebody else, and once
 * the rules are published: what nobody did until then, nobody has to do.
 */
export function waitingStep(facts: Pick<SystemFacts, 'steps' | 'next'> | { steps: null; next: Next }, system: { goesOn: boolean }, userId: string): OldSystemStepName | null {
  // the code is read together with the sorting, which the page calls "Read"
  const toGoOnWith = (next: Next) => (system.goesOn && next.mayStartItself ? null : next.step === 'sort' && next.action === 'plan' ? 'read' : next.step)
  if (facts.steps === null) return toGoOnWith(facts.next)
  const { steps, next } = facts
  const all = stepsOf(steps)
  if (all.some((s) => s.state === 'unavailable')) return null
  if (next) return toGoOnWith(next)
  // experts who answer are people, and take days: what waits for somebody else waits meanwhile (QAL-2)
  if (all.some((s) => (s.state === 'going' && s.step !== 'experts') || s.reason === 'planning')) return null
  const waits = all.find((s) => s.state === 'needs_you')
  if (waits) {
    const by = waits.step === 'write' && waits.reason === 'documents_to_review' ? waits.numbers?.toReviewBy : null
    return by && by.id !== userId ? null : waits.step
  }
  // as the page of the old system says it: the handbook and the experts are for those who want them
  const { publish, write } = steps
  return publish.state === 'not_begun' && publish.reason === null && (write.numbers?.rules ?? 0) > 0 ? 'publish' : null
}

export async function waitingSystems(env: FactsEnv, tx: OrgTx, projectId: string, userId: string, isAsked: (id: string) => boolean): Promise<Array<{ id: string; name: string; step: OldSystemStepName; since: Date; differences: number }>> {
  const out = []
  for (const system of (await listSystems(tx, projectId)).filter((s) => isAsked(s.id)).slice(0, SYSTEMS_LOOKED_AT)) {
    const facts = await nextOrFacts(env, tx, system)
    const step = waitingStep(facts, { goesOn: system.autoBudgetUsd !== null && system.autoError === null }, userId)
    if (step) out.push({ id: system.id, name: system.name, step, since: system.createdAt, differences: step === 'compare' && facts.steps?.compare.reason === 'differences_to_decide' ? (facts.steps.compare.numbers?.kinds.reduce((sum, k) => sum + k.open, 0) ?? 0) : 0 })
  }
  return out
}
