/** Why something about incidents was refused, in words. */
import { codeOf, detailNumber, detailString, invalidPaths, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../../shell/errors'
import { agentsProblem } from '../agents/agents-errors'

export interface IncidentProblem {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
  /** The switch was turned off meanwhile. */
  isOff?: boolean
  /** What stands on the page is old. */
  isOld?: boolean
  /** The field of the form that it is about. */
  field?: IncidentField
}
export type IncidentField = 'name' | 'projectIds' | 'repositoryIds' | 'workspaceId' | 'sources' | 'readCommands' | 'secrets' | 'address' | 'roomId' | 'budgetUsd' | 'perDay' | 'timeZone' | 'words' | 'note'

const REASONS: Readonly<Record<string, IncidentProblem>> = {
  changed: { key: 'web.incidents.problem.changed', isOld: true }, name_taken: { key: 'web.incidents.problem.nameTaken', field: 'name' }, looks: { key: 'web.incidents.problem.looks', isOld: true },
  asks: { key: 'web.incidents.problem.asks', isOld: true }, agent_gone: { key: 'web.incidents.why.agentGone', isOld: true }, no_thread: { key: 'web.incidents.problem.noThread', isOld: true },
  draft_changed: { key: 'web.incidents.problem.draftChanged', isOld: true }, no_draft: { key: 'web.incidents.problem.changed', isOld: true }, repair_there: { key: 'web.incidents.problem.repairThere', isOld: true },
  no_repair: { key: 'web.incidents.problem.noRepair', isOld: true }, tells_nobody: { key: 'web.incidents.setUp.nobody', isOld: true },
}
const FIELDS: ReadonlyArray<readonly [start: string, field: IncidentField]> = [
  ['name', 'name'], ['projectIds', 'projectIds'], ['repositoryIds', 'repositoryIds'], ['workspaceId', 'workspaceId'], ['sources', 'sources'], ['readCommands', 'readCommands'], ['secrets', 'secrets'], ['tell.roomId', 'roomId'], ['tell', 'address'],
  ['budgetUsd', 'budgetUsd'], ['perDay', 'perDay'], ['timeZone', 'timeZone'], ['severities', 'words'], ['services', 'words'], ['environments', 'words'], ['note', 'note'],
]
export const FIELD_KEYS: Readonly<Record<IncidentField, string>> = {
  name: 'web.incidents.form.wrong.name', projectIds: 'web.incidents.form.wrong.projects', repositoryIds: 'web.incidents.form.wrong.repositories', workspaceId: 'web.incidents.form.wrong.workspace', sources: 'web.incidents.form.wrong.sources',
  readCommands: 'web.incidents.form.wrong.commands', secrets: 'web.incidents.form.wrong.secrets', address: 'web.incidents.form.wrong.address', roomId: 'web.incidents.form.wrong.channel', budgetUsd: 'web.incidents.form.wrong.budget',
  perDay: 'web.incidents.form.wrong.perDay', timeZone: 'web.incidents.form.wrong.timeZone', words: 'web.incidents.form.wrong.words', note: 'web.incidents.form.wrong.note',
}

export function incidentProblem(error: unknown): IncidentProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason]!
  if (code === 'feature_disabled') return (detailString(error, 'flag') ?? 'cloud.incident_agent') === 'cloud.incident_agent' ? { key: 'web.flags.disabled', isOff: true } : { key: 'web.incidents.why.switchedOff', isOld: true }
  if (code === 'quota_exceeded' || status === 402 || code === 'capacity_full') {
    const { key, values } = agentsProblem(error)
    return { key, ...(values && { values }) }
  }
  if (code === 'limit_reached') {
    const isAgents = detailString(error, 'limit') === 'incident_agents'
    return isAgents ? { key: 'web.incidents.problem.tooManyAgents', values: { max: detailNumber(error, 'max') ?? 0 } } : { key: 'web.incidents.why.tooMany' }
  }
  if (code === 'validation_failed' || status === 400) {
    const path = invalidPaths(error)[0]?.replace(/^body\./, '') ?? ''
    const field = FIELDS.find(([start]) => path === start || path.startsWith(`${start}.`))?.[1]
    return field ? { key: FIELD_KEYS[field], field } : { key: 'web.incidents.problem.invalid' }
  }
  if (code === 'payload_too_large' || status === 413) return { key: 'web.incidents.problem.invalid' }
  if (code === 'forbidden' || status === 403) return { key: 'web.incidents.problem.notAllowed', isOld: true }
  if (code === 'not_found' || status === 404) return { key: 'web.incidents.problem.gone', isOld: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout' || code === 'unavailable') return { key: 'cloud.common.offline' }
  if (status === 409) return { key: 'web.incidents.problem.changed', isOld: true }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
