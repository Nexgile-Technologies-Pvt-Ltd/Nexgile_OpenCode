/**
 * Programmes (SGN-4, docs/specs/programmes.md) as the pages hold them: several projects that build one thing. A
 * programme is a project of its own kind, so its documents, members and settings are a project's pages. The server
 * decides who may take a project in or out, and answers a project without a role by its name alone.
 */
import { PROGRAMME_LIMITS, type FlagKey, type ProgrammeListItem, type ProgrammeProject, type SpecProjectListItem } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, invalidFields } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { specsCache, type SpecsClient } from '../hooks/useSpecsProject'
import { ListStore } from '../list-store'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const PROGRAMMES_FLAG = 'specs.programmes' satisfies FlagKey
/** Past this many projects the dialog that adds some has a filter. */
export const FILTER_FROM = 8

export function programmeProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'limit_reached') {
    const limit = detailString(error, 'limit')
    const count = detailNumber(error, 'max') ?? 0
    if (limit === 'programmes_per_org') return { key: 'specs.programmes.errors.tooMany', values: { count: count || PROGRAMME_LIMITS.perOrg } }
    if (limit === 'projects_per_programme') return { key: 'specs.programmes.errors.tooManyProjects', values: { count: count || PROGRAMME_LIMITS.projects } }
  }
  if (codeOf(error) === 'validation_failed' && invalidFields(error).includes('projectId')) return { key: 'specs.programmes.errors.notYours' }
  return specsProblem(error)
}

/** The programmes the person can open; one answer holds them all. */
export function programmesStore(orgId: string, client: SpecsClient = platform): ListStore<ProgrammeListItem> {
  return specsCache.get(`programmes:${orgId}`, () => new ListStore<ProgrammeListItem>(async () => ({ ...(await client.call('specs.programmes.list', { params: { orgId } })), nextCursor: null }), 1))
}

/** The projects somebody can still take in: those they can open that are not in the programme. */
export function projectsToAdd(all: readonly SpecProjectListItem[], inside: readonly Pick<ProgrammeProject, 'id'>[], filter: string): SpecProjectListItem[] {
  const taken = new Set(inside.map(p => p.id))
  const words = filter.trim().toLowerCase()
  return all.filter(p => !taken.has(p.id) && `${p.key} ${p.name}`.toLowerCase().includes(words)).sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
}
