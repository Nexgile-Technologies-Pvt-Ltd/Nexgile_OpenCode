/** Events of a run as the pages tell them: without the values that the reader has no right to, and with the names of the people in them. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { personalFieldsOf, withoutPersonal, type StoredRunRecord } from '@nexgile/agent-runtime/record'
import { namesOfIds } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Runtime } from '../runtime.ts'

const EventView = z.object({
  number: z.int(),
  at: z.iso.datetime(),
  actor: z.object({ kind: z.enum(['person', 'agent', 'workflow', 'schedule', 'system']), id: z.string().optional(), calledBy: z.string().optional() }),
  /** Its form is that of its `type` and `v`. */
  event: z.looseObject({ type: z.string(), v: z.int() }),
  /** `hidden`: the caller has no right to the values of the case. `deleted`: the personal data of the case was deleted. The fields are empty then. */
  values: z.enum(['shown', 'hidden', 'deleted']),
})

export const Told = z.object({
  events: z.array(EventView),
  /** The names of the people and of the access keys in these events, by id. */
  people: z.record(z.string(), z.string()),
  keys: z.record(z.string(), z.string()),
})

/** The people and the access keys that an event names. */
function idsIn(event: RunEvent): { people: string[]; keys: string[] } {
  const people: Array<string | null> = []
  const keys: string[] = []
  if (event.type === 'run.started') {
    if (event.startedBy.kind === 'person') people.push(event.startedBy.id)
    if (event.startedBy.kind === 'api') keys.push(event.startedBy.id)
  }
  if ('person' in event) people.push(event.person)
  if ('forPerson' in event) people.push(event.forPerson)
  if ('people' in event) people.push(...event.people)
  if ('decisions' in event) people.push(...event.decisions.map(({ person }) => person))
  return { people: people.filter((id) => id !== null), keys }
}

export async function toldOf({ store }: Pick<Runtime, 'store'>, area: string, kept: Awaited<ReturnType<StoredRunRecord['read']>>, seesValues: boolean): Promise<z.input<typeof Told>> {
  const ids = kept.map(({ event }) => idsIn(event))
  const names = await store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set(ids.flatMap(({ people }) => people))], keys: [...new Set(ids.flatMap(({ keys }) => keys))] }), 'runs.told')
  return {
    events: kept.map(({ number, at, actor, event, personalDataDeleted }) => {
      const isPersonal = personalFieldsOf(event.type, event.v).length > 0
      const values = personalDataDeleted ? 'deleted' : isPersonal && !seesValues ? 'hidden' : 'shown'
      return { number, at, actor, event: { ...(values === 'hidden' ? withoutPersonal(event) : event) }, values } as const
    }),
    ...names,
  }
}
