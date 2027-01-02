/**
 * The end of a model that an area works with (MDL-4). From one day to the next its vendor answers no more, and the agents with this role stand still.
 * Another model needs its tests first, so the operators read it 90 days before.
 */
import type { Clock } from '../contracts/index.ts'
import { dayOf, endOfDay } from '../ledger/index.ts'
import { endTroubles, getArea, settleTroubles, type Store } from '../store/index.ts'
import { type EndOfModel, stateOfEnd } from './end-of-life.ts'
import { endFor, type FactsOfArea } from './facts.ts'
import type { ModelChoice, ModelSettings } from './settings.ts'
import { everyModel } from './tests.ts'

export interface ModelsInUse {
  connections: ModelSettings['connections']
  choices: Readonly<Record<string, ModelChoice>>
  facts: FactsOfArea
}
export interface EndingModel extends EndOfModel {
  connection: string
  model: string
  state: 'soon' | 'over'
  /** All that can reach it. */
  roles: string[]
}

/** The models in use that end soon or have ended, the next one first. `today`: where the area is. */
export function endingModels({ connections, choices, facts }: ModelsInUse, today: string): EndingModel[] {
  const used = Object.entries(choices).flatMap(([role, choice]) => everyModel(choice).map((one) => ({ role, one })))
  return [...Map.groupBy(used, ({ one: { connection, model } }) => JSON.stringify([connection, model])).values()].flatMap((some): EndingModel[] => {
    const { connection: name, model, knownAs } = (some.find(({ one }) => one.knownAs !== undefined) ?? some[0]!).one
    const end = Object.hasOwn(connections, name) ? endFor(connections[name]!, { connection: name, model, ...(knownAs !== undefined && { knownAs }) }, facts) : null
    const state = stateOfEnd(end, today)
    if (!end || (state !== 'soon' && state !== 'over')) return []
    const { day, isFixed, instead } = end
    return [{ connection: name, model, day, isFixed, instead, state, roles: [...new Set(some.map(({ role }) => role))].sort() }]
  }).toSorted((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.model < b.model ? -1 : 1))
}

const MOST_ROLES = 10

function messageOf({ connection, model, day, state, instead, roles }: EndingModel): string {
  const named = roles.slice(0, MOST_ROLES).map((role) => `"${role}"`).join(', ')
  const more = roles.length > MOST_ROLES ? ` and ${roles.length - MOST_ROLES} more` : ''
  const other = instead === null ? '' : ` In its place: "${instead}".`
  return `The model "${model}" of the connection "${connection}" ${state === 'over' ? 'ended' : 'ends'} on ${day}. ${roles.length === 1 ? 'The role' : 'The roles'} ${named}${more} ${roles.length === 1 ? 'works' : 'work'} with it.${other} ${
    state === 'over' ? 'Its vendor does not have to answer any more: choose another model now.' : 'Choose another model before that day, and let the tests run with it.'}`
}

/** Looks at the models of an area, once an hour and after each change. Several programs may do it at the same moment: each thing is said once. */
export async function tellModelEnds({ store, clock }: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'> }, areaId: string, models: ModelsInUse): Promise<void> {
  const at = clock.now()
  await store.inArea(areaId, async (tx) => {
    const { timeZone } = (await getArea(tx))!
    const ending = endingModels(models, dayOf(at, timeZone))
    // the last moment of the day, so that whoever reads it as a day reads the right one
    const until = (day: string): string => new Date(endOfDay(day, timeZone).getTime() - 1).toISOString()
    await settleTroubles(tx, 'model.ends_soon', ending.map((one) => ({ about: { connection: one.connection, model: one.model, until: until(one.day) }, message: messageOf(one) })), at)
    // which model answers behind a name that no role has any more is nobody's question
    await endTroubles(tx, 'model.other_version', Object.values(models.choices).flatMap(everyModel).map(({ connection, model }) => ({ connection, model })))
  }, 'models.ends')
}
