/**
 * What an event from outside brings to a step. It is looked at where it comes in (SHP-3): the signal waits in the tables of the engine
 * until its run takes it, and stays there with the run, so it holds no value that the area hides.
 */
import { type DataSchema, fitAnswer } from '@nexgile/agent-spec/schema'
import type { ContentNote } from '../content-checks/note.ts'
import type { ContentChecks, Json, RunScope } from '../contracts/index.ts'
import { placeOf } from './problems.ts'

/** `value`: what the step takes, with signs. `problem`: where the event brings something else than the step says. */
export type ToldEvent = { value: Json; note: ContentNote } | { problem: string }

/** The value of the signal. A list, because what a system sends is an object: so no sender can write one that looks as if it was checked. */
export async function lookAtEvent(content: Pick<ContentChecks, 'check'>, { areaId, caseId, runId }: Pick<RunScope, 'areaId' | 'caseId'> & { runId?: string }, takes: DataSchema, brings: Json): Promise<Json> {
  const brought = fitAnswer(takes, brings)
  if (!brought.ok) return [{ problem: placeOf(brought.problems[0]!) }]
  const { value, ...note } = await content.check({ areaId, caseId, place: 'from_outside', value: brought.value as Json, ...(runId !== undefined && { about: { run: runId } }) })
  return [{ value, note }] as unknown as Json
}

/** Null: nobody has looked at it yet. It came before this version, or the step waits since then. */
export const lookedAtEvent = (signal: Json): ToldEvent | null => (Array.isArray(signal) ? (signal[0] as unknown as ToldEvent) : null)
