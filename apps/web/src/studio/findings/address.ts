/**
 * What the list of findings shows, as it stands in its address (EVA-7, EVA-8). Without React.
 *
 *   ?search=currency&state=all&severity=high&kind=value&project=<id>&agent=refunds&unit=<id>&owner=nobody&only=mine
 */
import { startOf } from '@nexgile/agent-spec/cut'
import {
  STUDIO_FINDING_KINDS, STUDIO_FINDING_STATES, STUDIO_SEVERITIES, StudioOwnerKey, type StudioFindingKind, type StudioFindingState, type StudioSeverity,
} from '@nexgile/platform-client'
import { isId, studioAllFindingsPath } from '../paths'

export const LIST_ONLY = ['mine', 'proposals', 'late'] as const
export type ListOnly = (typeof LIST_ONLY)[number]
export interface Asked {
  search: string
  /** Null: those that wait for somebody. */
  state: StudioFindingState | 'all' | null
  severity: StudioSeverity | null
  kind: StudioFindingKind | null
  project: string | null
  /** Of the project. */
  agent: string | null
  unit: string | null
  owner: string | null
  only: ListOnly | null
}
export const NOTHING_ASKED: Asked = { search: '', state: null, severity: null, kind: null, project: null, agent: null, unit: null, owner: null, only: null }
const oneOf = <T extends string>(words: readonly T[], word: string | null): T | null => words.find((one) => one === word) ?? null
const idOf = (word: string | null): string | null => (word !== null && isId(word) ? word.toLowerCase() : null)

export function askedOf(query: string): Asked {
  const params = new URLSearchParams(query)
  const project = idOf(params.get('project'))
  const agent = params.get('agent')
  return {
    search: startOf(params.get('search') ?? '', 200), state: oneOf([...STUDIO_FINDING_STATES, 'all' as const], params.get('state')), severity: oneOf(STUDIO_SEVERITIES, params.get('severity')),
    kind: oneOf(STUDIO_FINDING_KINDS, params.get('kind')), project, agent: project !== null && agent ? agent.slice(0, 100) : null, unit: idOf(params.get('unit')), owner: StudioOwnerKey.safeParse(params.get('owner')).data ?? null,
    only: oneOf(LIST_ONLY, params.get('only')),
  }
}
export const askedPath = (orgSlug: string, { search, ...asked }: Asked): string => studioAllFindingsPath(orgSlug, { search: search || undefined, ...asked })
export const isAsked = ({ search, ...asked }: Asked): boolean => search !== '' || Object.values(asked).some((one) => one !== null)
/** What the service is asked. */
export const queryOf = ({ search, state, severity, kind, project, agent, unit, owner, only }: Asked) => ({
  ...(search.trim() && { q: search.trim() }), ...(state !== null && { state: state === 'all' ? STUDIO_FINDING_STATES.join(',') : state }), ...(severity && { severity }), ...(kind && { kind }), ...(project && { projectId: project }),
  ...(agent && { agent }), ...(unit && { unitId: unit }), ...(owner && { owner }), ...(only === 'mine' && { mine: 'yes' as const }), ...(only === 'proposals' && { proposal: 'yes' as const }), ...(only === 'late' && { late: 'yes' as const }),
})
