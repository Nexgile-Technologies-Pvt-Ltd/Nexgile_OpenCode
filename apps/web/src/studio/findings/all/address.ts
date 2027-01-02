/**
 * What the page of all agents shows, as it stands in its address (EVA-8). Without React.
 *
 *   ?find=refund&unit=<id>&project=<id>&owner=nobody&severity=high&kind=value&only=mine
 *
 * The page of EVA-7, a list of the findings themselves, stood here before with `?search=` and `?state=`: an address with one of these two still shows that list.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { STUDIO_FINDING_KINDS, STUDIO_FINDINGS_ONLY, STUDIO_SEVERITIES, StudioOwnerKey, type StudioAgentOfFindings, type StudioFindingKind, type StudioFindingsOnly, type StudioSeverity } from '@nexgile/platform-client'
import { isId, studioFindingsPath } from '../../paths'
import { askedPath as listPath, NOTHING_ASKED, type Asked as ListAsked } from '../address'

export interface Asked {
  find: string
  unit: string | null
  project: string | null
  owner: string | null
  severity: StudioSeverity | null
  kind: StudioFindingKind | null
  only: StudioFindingsOnly | null
}
export const EVERYTHING: Asked = { find: '', unit: null, project: null, owner: null, severity: null, kind: null, only: null }
const oneOf = <T extends string>(words: readonly T[], word: string | null): T | null => words.find((one) => one === word) ?? null
const idOf = (word: string | null): string | null => (word !== null && isId(word) ? word.toLowerCase() : null)
const ownerOf = (word: string | null): string | null => StudioOwnerKey.safeParse(word).data ?? null

export const isOfList = (query: string): boolean => {
  const params = new URLSearchParams(query)
  return params.has('state') || params.has('search')
}
/** What is no such word in the address is left out, and the rest holds. */
export function askedOf(query: string): Asked {
  const params = new URLSearchParams(query)
  return {
    find: startOf(params.get('find') ?? '', 200), unit: idOf(params.get('unit')), project: idOf(params.get('project')), owner: ownerOf(params.get('owner')),
    severity: oneOf(STUDIO_SEVERITIES, params.get('severity')), kind: oneOf(STUDIO_FINDING_KINDS, params.get('kind')), only: oneOf(STUDIO_FINDINGS_ONLY, params.get('only')),
  }
}
export const askedPath = (orgSlug: string, { find, ...asked }: Asked): string => studioFindingsPath(orgSlug, { find: find.trim() || undefined, ...asked })
export const isAsked = ({ find, ...asked }: Asked): boolean => find.trim() !== '' || Object.values(asked).some((one) => one !== null)
/** What the service is asked. */
export const queryOf = ({ find, unit, project, owner, severity, kind, only }: Asked) => ({
  ...(find.trim() && { q: find.trim() }), ...(unit && { unitId: unit }), ...(project && { projectId: project }), ...(owner && { owner }), ...(severity && { severity }), ...(kind && { kind }), ...(only && { only }),
})

/** The same question to the list of findings: a chip of the page is a filter there. */
export const findingsAsked = ({ unit, project, owner, severity, kind, only }: Asked): ListAsked => ({
  ...NOTHING_ASKED, unit, project, owner, kind, severity: only === 'critical' ? 'critical' : severity, state: only === 'back' ? 'back' : null, only: only === 'mine' || only === 'proposals' || only === 'late' ? only : null,
})
/** The findings of one agent, with what is asked for on the page. */
export const agentFindingsPath = (orgSlug: string, asked: Asked, { project, agent }: Pick<StudioAgentOfFindings, 'project' | 'agent'>): string =>
  listPath(orgSlug, { ...findingsAsked({ ...asked, unit: null, owner: null }), project: project.id, agent })
