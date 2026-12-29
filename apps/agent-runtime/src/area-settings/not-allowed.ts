/**
 * What the rules of the organisation keep from every agent cannot be chosen for a role (MDL-4). They stop its calls anyway, and this says it to the person who
 * chooses. A model that the role had before the rules came does not hold up a change of something else.
 */
import type { SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { type ConnectionSettings, everyModel, labelsInWords, type ModelChoice } from '@nexgile/agent-runtime/models'

/** Why the organisation does not allow a model: the labels that its connection lacks, or none when it is the name. Null: it does. */
export type ModelRules = (areaId: string, one: Pick<ModelChoice, 'connection' | 'model'>, connection: ConnectionSettings) => { labels: string[] } | null
type OneModel = Pick<ModelChoice, 'connection' | 'model'>

const withPaths = ({ next = [], levels, ...first }: ModelChoice): Array<{ path: Array<string | number>; one: OneModel }> => [
  { path: [], one: first }, ...next.map((one, index) => ({ path: ['next', index], one })), ...(['easy', 'hard', 'decides'] as const).flatMap((level) => (levels?.[level] ? [{ path: ['levels', level], one: levels[level] }] : [])),
]

export function notAllowedNow(areaId: string, chosen: ModelChoice | undefined, before: ModelChoice | undefined, connections: Readonly<Record<string, ConnectionSettings>>, rules: ModelRules): SettingProblem[] {
  if (!chosen) return []
  const had = new Set((before ? everyModel(before) : []).map(({ connection, model }) => JSON.stringify([connection, model])))
  return withPaths(chosen).flatMap(({ path, one }) => {
    const connection = Object.hasOwn(connections, one.connection) ? connections[one.connection] : undefined
    const why = connection && !had.has(JSON.stringify([one.connection, one.model])) ? rules(areaId, one, connection) : null
    if (!why) return []
    return why.labels.length === 0
      ? [{ path: [...path, 'model'], message: 'is not allowed by the rules of the organisation' }]
      : [{ path: [...path, 'connection'], message: `has not ${labelsInWords(why.labels)}, which the rules of the organisation ask for` }]
  })
}
