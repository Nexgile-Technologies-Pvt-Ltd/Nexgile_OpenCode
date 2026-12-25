/** Events of a run as the pages tell them: without the values that the reader has no right to, and with the names of the people in them. */
import type { Actor, NewerEvent, RunEvent } from '@nexgile/agent-runtime/contracts'
import { personalFieldsOf, withoutPersonal, type StoredRunRecord } from '@nexgile/agent-runtime/record'
import { personIn } from '@nexgile/agent-runtime/people'
import { namesOfIds } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import { maySeeValues, readerOf } from './may-see.ts'
import { othersDataOf, ownDataOf } from './others-data.ts'

const EventView = z.object({
  number: z.int(),
  at: z.iso.datetime(),
  actor: z.object({ kind: z.enum(['person', 'agent', 'workflow', 'schedule', 'system']), id: z.string().optional(), calledBy: z.string().optional(), key: z.string().optional() }),
  /**
   * Its form is that of its `type` and `v`. The type `newer` stands for an event of a newer version of the Runtime, whose form this one does not
   * know: `wrote` has the `type` and the `v` that it has there, and `fields` what it says without personal data.
   */
  event: z.looseObject({ type: z.string(), v: z.int() }),
  /**
   * The fields are empty when they are not `shown`.
   *
   * - `hidden`: the caller has no right to the values of the case, or only to some of them (`own`)
   * - `other_person`: they rest on what was read with the own access of a person, who is not the caller
   * - `deleted`: the personal data of the case was deleted
   */
  values: z.enum(['shown', 'hidden', 'other_person', 'deleted']),
})

export const Told = z.object({
  events: z.array(EventView),
  /** The names of the people and of the access keys in these events, by id. */
  people: z.record(z.string(), z.string()),
  keys: z.record(z.string(), z.string()),
})

/** The people and the access keys that an event names, with the key of the call of an agent of another kit. */
function idsIn(event: RunEvent | NewerEvent, actor: Actor): { people: string[]; keys: string[] } {
  const people: Array<string | null> = []
  const keys: string[] = actor.kind === 'agent' && actor.key !== undefined ? [actor.key] : []
  if (event.type === 'newer') return { people: [], keys }
  if (event.type === 'run.started') {
    if (event.startedBy.kind === 'person') people.push(event.startedBy.id)
    if (event.startedBy.kind === 'api') keys.push(event.startedBy.id)
  }
  if ('person' in event) people.push(event.person)
  if ('forPerson' in event) people.push(event.forPerson)
  if ('people' in event) people.push(...event.people)
  if ('role' in event) people.push(personIn(event.role))
  if ('decisions' in event) people.push(...event.decisions.map(({ person }) => person))
  return { people: people.filter((id) => id !== null), keys }
}

/** `kept`: events of this run, or a part of them. */
export async function toldOf(runtime: Runtime, { area, runId }: { area: string; runId: string }, kept: Awaited<ReturnType<StoredRunRecord['read']>>, caller: Caller): Promise<z.input<typeof Told>> {
  const seesValues = maySeeValues(caller, area)
  const others = seesValues && kept.length > 0 ? await othersDataOf(runtime, area, runId, readerOf(caller, area)) : null
  const own = !seesValues && kept.length > 0 ? await ownDataOf(runtime, area, runId, readerOf(caller, area).person) : null
  const ids = kept.map(({ event, actor }) => idsIn(event, actor))
  const names = await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set(ids.flatMap(({ people }) => people))], keys: [...new Set(ids.flatMap(({ keys }) => keys))] }), 'runs.told')
  return {
    events: kept.map(({ number, at, actor, event, personalDataDeleted }) => {
      if (event.type === 'newer') return { number, at, actor, event: { type: event.type, v: event.v, wrote: event.wrote, fields: event.fields }, values: 'shown' } as const
      const isPersonal = personalFieldsOf(event.type, event.v).length > 0
      const values = personalDataDeleted ? 'deleted' : !isPersonal ? 'shown' : !seesValues ? (own?.isIn(event, number) ? 'shown' : 'hidden') : others?.isIn(event, number) ? 'other_person' : 'shown'
      return { number, at, actor, event: { ...(values === 'hidden' || values === 'other_person' ? withoutPersonal(event) : event) }, values } as const
    }),
    ...names,
  }
}
