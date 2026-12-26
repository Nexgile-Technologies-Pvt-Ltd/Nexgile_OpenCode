/** One action that was done, for the person who thinks about taking it back: what it did, what would take it back, and who has done so already. */
import type { UndoLook } from '@nexgile/agent-runtime/gateway'
import { undoKey, type Json, type JsonObject } from '@nexgile/agent-runtime/contracts'
import { getRunFacts, listApprovalsOfRequest, listRuns, namesOfIds } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import { Fields, fieldsOf, inOrder } from '../inbox/fields.ts'
import { RunOf, runOf } from '../inbox/run-of.ts'
import type { Runtime } from '../runtime.ts'
import { PackageNames } from './package-names.ts'
import { namesOfRun, packageOf } from './packages.ts'

const Values = z.record(z.string(), z.unknown())

export const ActionView = z.object({
  /** The receipt of the action: the number of its attempt in the ledger. */
  id: Id,
  state: z.enum(['claimed', 'sent', 'done', 'failed', 'unknown']),
  action: z.string(),
  /** When it got this state. */
  at: Time,
  /** `deleted`: the personal data of the case is deleted, and the values with it. */
  values: z.enum(['shown', 'deleted']),
  input: Values,
  inputFields: Fields,
  /** What the system answered. */
  output: z.unknown(),
  outputFields: Fields,
  /** What a person would do with it. Null: it cannot be taken back, and `why` says it. */
  undo: z.object({ action: z.string(), input: Values, inputFields: Fields }).nullable(),
  why: z.object({ reason: z.enum(['is_undo', 'final', 'did_not_happen', 'unknown', 'not_in_release', 'missing_field', 'no_release']), message: z.string() }).nullable(),
  /** Who has taken it back, or is about to: `done`, or nobody knows it yet. Null: nobody, or it failed. */
  undone: z.object({ id: Id, state: z.enum(['claimed', 'sent', 'done', 'failed', 'unknown']), at: Time, person: z.string().nullable() }).nullable(),
  /** Another person has to approve it, and was asked. After the yes (`given`) it is asked for once more, and then it happens. */
  approval: z.object({ id: Id, state: z.enum(['open', 'given', 'used', 'refused', 'over', 'withdrawn']) }).nullable(),
  run: RunOf.extend({ state: z.string() }),
  you: z.object({ mayUndo: z.boolean() }),
  names: PackageNames,
})
export type ActionView = z.input<typeof ActionView>

export async function actionView(runtime: Runtime, area: string, look: UndoLook, isOperator: boolean): Promise<ActionView | null> {
  const { attempt, undo, why, undoneBy } = look
  const { runId } = attempt.scope
  const found = await runtime.store.inArea(area, async (tx) => {
    const [run] = await listRuns(tx, { ids: [runId], limit: 1 })
    const facts = run && (await getRunFacts(tx, runId))
    if (!facts) return null
    const person = undoneBy && typeof undoneBy.note.forPerson === 'string' ? undoneBy.note.forPerson : null
    const { people } = await namesOfIds(tx, { people: person === null ? [] : [person] })
    const approval = (await listApprovalsOfRequest(tx, { runId, requestKey: undoKey(attempt.attemptId) }))[0] ?? null
    return { run: { ...(await runOf(tx, run, null)), state: run.state }, release: facts.release.digest, valuesDeleted: facts.valuesDeleted, person: person && (people[person] ?? person), approval }
  }, 'actions.view')
  if (!found) return null
  const actions = (await packageOf(runtime, area, found.release))?.actions ?? {}
  const toolOf = (id: string) => (Object.hasOwn(actions, id) ? actions[id] : undefined)
  const [tool, undoes] = [toolOf(attempt.actionId), undo && toolOf(undo.actionId)]
  return {
    id: attempt.attemptId, state: attempt.state, action: attempt.actionId, at: new Date(attempt.changedAt), values: found.valuesDeleted ? 'deleted' : 'shown',
    input: inOrder(tool?.input, attempt.input) as JsonObject, inputFields: fieldsOf(tool?.input), output: inOrder(tool?.output, (attempt.output ?? null) as Json), outputFields: fieldsOf(tool?.output),
    undo: undo && { action: undo.actionId, input: inOrder(undoes?.input, undo.input) as JsonObject, inputFields: fieldsOf(undoes?.input) }, why,
    undone: undoneBy && { id: undoneBy.attemptId, state: undoneBy.state, at: new Date(undoneBy.changedAt), person: found.person },
    approval: found.approval && { id: found.approval.id, state: found.approval.state }, run: found.run,
    you: { mayUndo: isOperator && undo !== null && undoneBy === null && found.approval?.state !== 'open' },
    names: await namesOfRun(runtime, area, { release: found.release, workflow: found.run.workflow }),
  }
}
