/**
 * Programmes (SGN-4, docs/specs/programmes.md) as the pages hold them: several projects that build one thing. A
 * programme is a project of its own kind, so its documents, members and settings are a project's pages. The server
 * decides who may take a project in or out, and answers a project without a role by its name alone.
 */
import {
  PROGRAMME_LIMITS,
  PROGRAMME_RELEASE_LIMITS,
  PROGRAMME_STOPS,
  WORK_ITEM_STATUSES,
  type FlagKey,
  type ProgrammeListItem,
  type ProgrammeProject,
  type ProgrammeReadiness,
  type ProgrammeReleaseProject,
  type ProgrammeStop,
  type SpecProjectListItem,
  type WorkItemStatus,
} from '@nexgile/platform-client'
import { codeOf, detailNumber, detailsOf, detailString, detailStrings, invalidFields } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { specsCache, type SpecsClient } from '../hooks/useSpecsProject'
import { ListStore } from '../list-store'
import { openPointsPath, projectPath, projectRequestsPath, releasePath, testsPath, workItemsPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { holdsWords } from '../../shell/find-words'
import { compareNames } from '../by-name'

export const PROGRAMMES_FLAG = 'specs.programmes' satisfies FlagKey
/** Past this many projects the dialog that adds some has a filter. */
export const FILTER_FROM = 8

/** SGN-4.2: the refusals that a release or a weekly page of a programme adds. */
const CODE_KEYS: Readonly<Record<string, string>> = {
  programme_not_ready: 'specs.programmes.errors.notReady',
  release_frozen: 'specs.releases.errors.frozen',
  version_conflict: 'specs.programmes.errors.changed',
  week_sent: 'specs.programmes.errors.weekSent',
  week_sentence_unproven: 'specs.programmes.errors.weekUnproven',
}

export function programmeProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'release_name_taken') return { key: 'specs.programmes.errors.nameTaken', field: 'name' }
  if (code && Object.hasOwn(CODE_KEYS, code)) return { key: CODE_KEYS[code]! }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit')
    const count = detailNumber(error, 'max') ?? 0
    if (limit === 'programmes_per_org') return { key: 'specs.programmes.errors.tooMany', values: { count: count || PROGRAMME_LIMITS.perOrg } }
    if (limit === 'projects_per_programme') return { key: 'specs.programmes.errors.tooManyProjects', values: { count: count || PROGRAMME_LIMITS.projects } }
    if (limit === 'programme_releases_per_programme') return { key: 'specs.programmes.errors.tooManyReleases', values: { count: count || PROGRAMME_RELEASE_LIMITS.perProgramme } }
  }
  if (code === 'validation_failed' && invalidFields(error).includes('projectId')) return { key: 'specs.programmes.errors.notYours' }
  return specsProblem(error)
}

/** The programmes the person can open; one answer holds them all. */
export function programmesStore(orgId: string, client: SpecsClient = platform): ListStore<ProgrammeListItem> {
  return specsCache.get(`programmes:${orgId}`, () => new ListStore<ProgrammeListItem>(async () => ({ ...(await client.call('specs.programmes.list', { params: { orgId } })), nextCursor: null }), 1))
}

/** The projects somebody can still take in: those they can open that are not in the programme. */
export function projectsToAdd(all: readonly SpecProjectListItem[], inside: readonly Pick<ProgrammeProject, 'id'>[], filter: string): SpecProjectListItem[] {
  const taken = new Set(inside.map(p => p.id))
  return all.filter(p => !taken.has(p.id) && holdsWords(filter, p.key, p.name)).sort((a, b) => compareNames(a.name, b.name) || a.key.localeCompare(b.key))
}

// ---- a release of a programme (SGN-4.2) ----

const READINESS_KEYS: Readonly<Record<ProgrammeReadiness, string>> = {
  none: 'specs.programmes.readiness.none',
  named: 'specs.programmes.readiness.named',
  ready: 'specs.programmes.readiness.ready',
  frozen: 'specs.programmes.readiness.frozen',
}

/** How a project's part in a release stands, in words; the server's CSV says the same (`programmes/export.ts`). */
export const partKeyOf = (p: Pick<ProgrammeReleaseProject, 'archived' | 'leftOut' | 'readiness'>): string =>
  p.leftOut ? 'specs.programmes.release.leftOut' : p.archived && p.readiness !== 'frozen' ? 'specs.programmes.state.archived' : READINESS_KEYS[p.readiness]

const STOP_KEYS: Readonly<Record<ProgrammeStop, string>> = {
  no_release: 'specs.programmes.stop.noRelease',
  not_ready: 'specs.programmes.stop.notReady',
  archived: 'specs.programmes.stop.archived',
  blocked: 'specs.programmes.stop.blocked',
  empty: 'specs.programmes.stop.empty',
  limit: 'specs.programmes.stop.limit',
  changing: 'specs.programmes.stop.changing',
}

/** A project that stops a freeze, and why. */
export interface StoppingProject {
  id: string
  name: string
  key: string
}

/** The projects of a planned release that would stop its freeze now, as far as the page knows. */
export function stopping(projects: readonly ProgrammeReleaseProject[]): StoppingProject[] {
  return projects.flatMap(p => {
    if (p.leftOut || p.id === null) return []
    const reason: ProgrammeStop | null = p.archived ? 'archived' : p.readiness === 'none' ? 'no_release' : p.readiness === 'named' ? 'not_ready' : null
    return reason ? [{ id: p.id, name: p.name, key: STOP_KEYS[reason] }] : []
  })
}

/** The projects that a refused freeze names (409 `programme_not_ready`). */
export function stoppedBy(error: unknown): StoppingProject[] {
  const { projects } = detailsOf(error)
  if (codeOf(error) !== 'programme_not_ready' || !Array.isArray(projects)) return []
  return projects.flatMap((p: { id?: unknown; name?: unknown; reason?: unknown } | null) => {
    const reason = PROGRAMME_STOPS.find(r => r === p?.reason)
    return reason && typeof p?.name === 'string' ? [{ id: String(p.id), name: p.name, key: STOP_KEYS[reason] }] : []
  })
}

/** The lists a project's numbers were counted from; null where the reader cannot open one. */
export interface NumberLinks {
  phases: string | null
  openPoints: string | null
  items(state: WorkItemStatus): string | null
  tests: string | null
  lateRequests: string | null
}
/** For a sum too: the lines above it lead to the lists. */
export const NO_LINKS: NumberLinks = { phases: null, openPoints: null, items: () => null, tests: null, lateRequests: null }

/**
 * Of a planned release: the project's own lists, as they are now. Of a frozen one: the pages of the project's release,
 * which hold what was counted; its open points and late requests are named one by one (`listed`).
 */
export function numberLinks(orgSlug: string, p: Pick<ProgrammeReleaseProject, 'key' | 'release'>, frozen: boolean): NumberLinks {
  const { key } = p
  if (key === null) return NO_LINKS
  if (!frozen) {
    return {
      phases: projectPath(orgSlug, key),
      openPoints: openPointsPath(orgSlug, key),
      items: state => `${workItemsPath(orgSlug, key)}?status=${state}`,
      tests: testsPath(orgSlug, key, '?result=fail'),
      lateRequests: projectRequestsPath(orgSlug, key, '?show=late'),
    }
  }
  const release = p.release?.id
  if (!release) return NO_LINKS
  const items = releasePath(orgSlug, key, release, 'items')
  return { phases: releasePath(orgSlug, key, release, 'approvals'), openPoints: null, items: () => items, tests: releasePath(orgSlug, key, release, 'tests'), lateRequests: null }
}

/** The states that have work items, in their order. */
export const statesWithItems = (items: Readonly<Record<WorkItemStatus, number>>): WorkItemStatus[] => WORK_ITEM_STATUSES.filter(s => items[s] > 0)

/** The sentences without a number or a link that a refused page names. */
export const unprovenIn = (error: unknown): string[] => (codeOf(error) === 'week_sentence_unproven' ? detailStrings(error, 'sentences') : [])
