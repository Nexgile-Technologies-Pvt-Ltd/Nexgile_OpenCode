/**
 * What the rules of the organisation keep from every agent cannot be chosen for a role (MDL-4). They stop its calls anyway, and this says it to the person who
 * chooses. A model that the role had before the rules came does not hold up a change of something else.
 */
import type { SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { type NotAllowed, whereNotAllowed } from '@nexgile/agent-runtime/organization-rules'
import { type ConnectionSettings, everyModel, labelsInWords, type ModelChoice } from '@nexgile/agent-runtime/models'

type OneModel = Pick<ModelChoice, 'connection' | 'model' | 'knownAs'>
/** Why the organisation does not allow a model: the labels that its connection lacks, who could get a text there and where it could go, or which of its names. Null: it does. */
export type ModelRules = (areaId: string, one: OneModel, connection: ConnectionSettings) => (NotAllowed & { name: 'model' | 'knownAs' | null }) | null
/** The same for a whole connection, before there is a model of it: who could get a text there, and where it could go. */
export type PlaceRules = (areaId: string, name: string, connection: ConnectionSettings) => Pick<NotAllowed, 'makers' | 'places'> | null

/** Nobody adds a connection to a maker or into a country that the organisation has forbidden, so nobody leaves a key for one either (BLD-1). One from before the rules stays, and gets no text. */
export function placeNotAllowed(areaId: string, name: string, connection: ConnectionSettings, rules: PlaceRules): SettingProblem[] {
  const why = rules(areaId, name, connection)
  const where = why && whereNotAllowed(why)
  if (!where) return []
  return [{ path: ['address', 'location', 'region'].filter((field) => field in connection).slice(0, 1), message: `leads to ${where}, and the rules of the organisation do not allow that` }]
}
/** The same model as before, also by the name that says what a deployment is. */
const signOf = ({ connection, model, knownAs }: OneModel): string => JSON.stringify([connection, model, knownAs ?? null])

const withPaths = ({ next = [], levels, ...first }: ModelChoice): Array<{ path: Array<string | number>; one: OneModel }> => [
  { path: [], one: first }, ...next.map((one, index) => ({ path: ['next', index], one })), ...(['easy', 'hard', 'decides'] as const).flatMap((level) => (levels?.[level] ? [{ path: ['levels', level], one: levels[level] }] : [])),
]

export function notAllowedNow(areaId: string, chosen: ModelChoice | undefined, before: ModelChoice | undefined, connections: Readonly<Record<string, ConnectionSettings>>, rules: ModelRules): SettingProblem[] {
  if (!chosen) return []
  const had = new Set((before ? everyModel(before) : []).map(signOf))
  return withPaths(chosen).flatMap(({ path, one }) => {
    const connection = Object.hasOwn(connections, one.connection) ? connections[one.connection] : undefined
    const why = connection && !had.has(signOf(one)) ? rules(areaId, one, connection) : null
    if (!why) return []
    if (why.name !== null) return [{ path: [...path, why.name], message: 'is not allowed by the rules of the organisation' }]
    const [where, field] = [whereNotAllowed(why), [...path, 'connection']]
    return [...(where === null ? [] : [{ path: field, message: `can send a text to ${where}, and the rules of the organisation do not allow that` }]), ...(why.labels.length === 0 ? [] : [{ path: field, message: `does not have ${labelsInWords(why.labels)}, which the rules of the organisation ask for` }])]
  })
}
