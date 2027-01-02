/** Events of a run as the pages tell them: without the values that the reader has no right to, and with the names of the people in them. */
import type { Actor, NewerEvent, RunEvent } from '@nexgile/agent-runtime/contracts'
import { hasPersonal, type PageEvent, type PageSize, withoutPersonal } from '@nexgile/agent-runtime/record'
import { personIn } from '@nexgile/agent-runtime/people'
import { readName } from '@nexgile/agent-runtime/stops'
import { eventsThatLeft, namesOfIds, outsidePerson } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { type Caller, isProgramKey } from '../http/caller.ts'
import { namesOutside } from '../inbox/outside-view.ts'
import type { Runtime } from '../runtime.ts'
import { maySeeValues, readerOf } from './may-see.ts'
import { isOfProgram, othersDataOf, ownDataOf } from './others-data.ts'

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
   * - `conversation`: they were said in the conversation of another person with an agent, and only this person reads them
   * - `deleted`: the personal data of the case was deleted
   * - `left`: they left the record after the run, because the terms of a system do not allow to keep them. An event `results.left` says which system
   * - `too_large`: they are too large for a page with other events. Ask for this event alone, with the number before it as `after` and 1 as
   *   `limit`, or take the export
   * - `lost`: the object store has no bytes for them any more, or other ones. An event of which nothing else is left has the type `newer` too, and
   *   `fields` is empty. Whoever runs the Runtime can bring the bytes back from a copy
   */
  values: z.enum(['shown', 'hidden', 'other_person', 'conversation', 'deleted', 'left', 'too_large', 'lost']),
  /** How large the values are, when they are `too_large`. */
  bytes: z.int().optional(),
})

export const Told = z.object({
  events: z.array(EventView),
  /** The names of the people and of the access keys in these events, by id. */
  people: z.record(z.string(), z.string()),
  keys: z.record(z.string(), z.string()),
})

/** A page of events holds at most so much. An event with more stands in it without its values. */
export const EVENTS_PAGE: PageSize = { ofOne: 250_000, ofAll: 5_000_000 }
/** For one event alone. */
export const WHOLE_EVENT: PageSize = { ofOne: Number.MAX_SAFE_INTEGER, ofAll: Number.MAX_SAFE_INTEGER }

/** The people and the access keys that an event names, with the key of the call of an agent of another kit. */
function idsIn(event: RunEvent | NewerEvent, actor: Actor): { people: string[]; keys: string[] } {
  // whoever took back what was given out stands only there
  const people: Array<string | null> = [actor.kind === 'person' ? actor.id : null]
  const keys: string[] = actor.kind === 'agent' && actor.key !== undefined ? [actor.key] : []
  if (event.type === 'newer') return { people: people.filter((id) => id !== null), keys }
  if (event.type === 'run.started' || event.type === 'case.came_again') {
    if (event.startedBy.kind === 'person') people.push(event.startedBy.id)
    if (event.startedBy.kind === 'api') keys.push(event.startedBy.id)
  }
  if ('person' in event) people.push(event.person)
  if ('forPerson' in event) people.push(event.forPerson)
  if ('people' in event) people.push(...event.people)
  if ('role' in event) people.push(personIn(event.role))
  if ('agreedBy' in event) people.push(event.askedBy, event.agreedBy)
  // also one who has done nothing yet: of eight suppliers, the record says who was asked and who does not have to answer any more
  if ('outsideId' in event) people.push(outsidePerson(event.outsideId))
  if ('decisions' in event) people.push(...event.decisions.map(({ person }) => person))
  const known = people.filter((id) => id !== null)
  return { people: known, keys: [...keys, ...known.flatMap(keyOf)] }
}
/** A run that is stopped names whoever did it, and that can be a program. */
const keyOf = (person: string): string[] => {
  const who = readName(person)
  return who.kind === 'access_key' ? [who.id] : []
}

/** In place of the id of a person, for a key that was made for one example (TLK-3): it hears that somebody did it, and neither who that was nor that it was the same one twice. */
const SOMEBODY = 'somebody'
function withoutPeople<T>(told: T, people: ReadonlySet<string>): T {
  if (typeof told === 'string') {
    const inRole = personIn(told)
    return (people.has(told) ? SOMEBODY : inRole !== null && people.has(inRole) ? told.replace(inRole, SOMEBODY) : told) as T
  }
  if (Array.isArray(told)) return told.map((one: unknown) => withoutPeople(one, people)) as T
  return typeof told === 'object' && told !== null ? (Object.fromEntries(Object.entries(told).map(([name, one]) => [name, withoutPeople(one, people)])) as T) : told
}

/** `kept`: events of this run, or a part of them. */
export async function toldOf(runtime: Runtime, { area, runId }: { area: string; runId: string }, kept: readonly PageEvent[], caller: Caller): Promise<z.input<typeof Told>> {
  const seesValues = maySeeValues(caller, area)
  const isProgram = isProgramKey(caller)
  const ofPeople = (event: RunEvent | NewerEvent, actor: Actor) => (isProgram ? withoutPeople({ event, actor }, new Set(idsIn(event, actor).people)) : { event, actor })
  const others = (seesValues || isProgram) && kept.length > 0 ? await othersDataOf(runtime, area, runId, readerOf(caller, area)) : null
  const own = !seesValues && !isProgram && kept.length > 0 ? await ownDataOf(runtime, area, runId, readerOf(caller, area).person) : null
  // a program that does what one example needs hears no names of the people who work here
  const ids = kept.map(({ event, actor }) => (isProgram ? { people: [], keys: idsIn(event, actor).keys.filter((key) => key === caller.id) } : idsIn(event, actor)))
  const everybody = [...new Set(ids.flatMap(({ people }) => people))]
  const without = kept.filter(({ personalDataDeleted }) => personalDataDeleted).map(({ number }) => number)
  const left = without.length === 0 ? new Set<number>() : await runtime.store.inArea(area, (tx) => eventsThatLeft(tx, runId, without), 'runs.told')
  const names = await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: everybody, keys: [...new Set(ids.flatMap(({ keys }) => keys))] }), 'runs.told')
  for (const person of everybody) for (const key of keyOf(person)) if (names.keys[key] !== undefined) names.people[person] = names.keys[key]
  // the name of somebody outside the company is a value of the case
  if (seesValues) Object.assign(names.people, await namesOutside(runtime, area, everybody))
  return {
    events: kept.map(({ number, at, personalDataDeleted, leftOutBytes, isLost, ...said }) => {
      const { event, actor } = ofPeople(said.event, said.actor)
      // its values are for no page, whatever their size
      if (event.type === 'newer') return { number, at, actor, event: { type: event.type, v: event.v, wrote: event.wrote, fields: event.fields }, values: isLost ? 'lost' : 'shown' } as const
      const isPersonal = hasPersonal(event)
      const values = personalDataDeleted ? (left.has(number) ? 'left' : 'deleted') : !isPersonal ? 'shown' : isProgram ? (!isOfProgram(event) ? 'hidden' : others?.isIn(event, number) ? 'other_person' : 'shown') : !seesValues ? (own?.isIn(event, number) ? 'shown' : 'hidden') : others?.isIn(event, number) ? (others.isTalk ? 'conversation' : 'other_person') : 'shown'
      if (values === 'shown' && isLost) return { number, at, actor, event: { ...event }, values: 'lost' } as const
      if (values === 'shown' && leftOutBytes !== undefined) return { number, at, actor, event: { ...event }, values: 'too_large', bytes: leftOutBytes } as const
      return { number, at, actor, event: { ...(values === 'hidden' || values === 'other_person' || values === 'conversation' ? withoutPersonal(event) : event) }, values } as const
    }),
    ...names,
  }
}
