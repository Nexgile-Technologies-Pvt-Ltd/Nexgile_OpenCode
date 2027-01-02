/** Who may do what in a project of Studio, in words and for the page (ORG-1, docs/agents/project-members.md). Without React. */
import type { TFunction } from 'i18next'
import { memberAllows, STUDIO_PROJECT_RIGHTS, studioRightAllows, type MemberStanding, type OrgRole, type StudioAccessEntry, type StudioAccessWho, type StudioProject, type StudioProjectRight } from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { writtenMeanwhile } from '../opened'

export const ACCESS_FLAG = 'studio.gaps.org'

/** Whether the person's role and their right on the project allow it, as the service asks. */
export const mayInProject = (person: MemberStanding, project: Pick<StudioProject, 'access' | 'may'>, action: string): boolean => memberAllows(person, action) && studioRightAllows(project, action)

/** In the list: "Change". */
export const RIGHT: Readonly<Record<StudioProjectRight, string>> = {
  look: 'studio.access.right.look', change: 'studio.access.right.change', release: 'studio.access.right.release', manage: 'studio.access.right.manage',
}
/** Before somebody has it: "May change". */
export const MAY: Readonly<Record<StudioProjectRight, string>> = {
  look: 'studio.access.may.look', change: 'studio.access.may.change', release: 'studio.access.may.release', manage: 'studio.access.may.manage',
}
/** What it is, in a sentence. */
export const MEANS: Readonly<Record<StudioProjectRight, string>> = {
  look: 'studio.access.means.look', change: 'studio.access.means.change', release: 'studio.access.means.release', manage: 'studio.access.means.manage',
}
export const RIGHTS = STUDIO_PROJECT_RIGHTS
export const ROLE: Readonly<Record<OrgRole, string>> = { owner: 'web.orgs.role.owner', admin: 'web.orgs.role.admin', editor: 'web.orgs.role.editor', viewer: 'web.orgs.role.viewer' }

/** An account can have no name. Its address says who it is. */
export const nameOfWho = (who: StudioAccessWho): string => who.name || (who.kind === 'person' ? who.email : '')

/** Beside the name: the address, or how many people a group has. */
export function aboutWho(t: TFunction, who: StudioAccessWho): string {
  if (who.kind === 'person') return who.name ? who.email : ''
  const values = { count: who.people, number: formatNumber(who.people) }
  return who.kind === 'group' ? t('studio.access.who.group', values) : t('studio.access.who.directory', values)
}

/** "12 Dec 2026, Eddie Editor" */
export function sinceWords(t: TFunction, { how, at, by }: Pick<StudioAccessEntry, 'how' | 'at' | 'by'>): string {
  const date = formatDate(at)
  if (how === 'made') return t('studio.access.since.made', { date })
  if (how === 'took') return t('studio.access.since.took', { date })
  return by?.name ? t('studio.access.since.added', { date, name: by.name }) : date
}

/** Why the service refused: by the reason, never by its English sentence. */
const REASONS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'studio.access.refused.meanwhile', entry_gone: 'studio.access.refused.meanwhile', already_there: 'studio.access.refused.alreadyThere', who_not_found: 'studio.access.refused.whoGone',
  name_taken: 'studio.access.refused.nameTaken', from_directory: 'studio.access.refused.fromDirectory',
}
const LIMITS: Readonly<Record<string, string>> = { studio_access_entries: 'studio.access.refused.entries', org_groups: 'studio.access.refused.groups', org_group_people: 'studio.access.refused.groupPeople' }

export interface AccessProblem extends StudioProblem {
  /** The service said no, and its sentence says why. Otherwise it is something that can happen everywhere. */
  isRefusal?: true
}

export function accessProblem(t: TFunction, error: unknown): AccessProblem {
  const reason = reasonOf(error) ?? ''
  const refused = (key: string, values?: StudioProblem['values']): AccessProblem => ({ key, ...(values && { values }), isRefusal: true })
  if (reason === 'last_manager') {
    const { projects, total } = detailsOf(error) as { projects?: ReadonlyArray<{ title: string }>; total?: number }
    if (!projects?.length) return refused('studio.access.refused.lastManager')
    const more = (total ?? projects.length) - projects.length
    const names = projects.map(({ title }) => `“${title}”`)
    return refused('studio.access.refused.lastManagerOf', { projects: formatList(more > 0 ? [...names, t('studio.access.refused.more', { count: more, number: formatNumber(more) })] : names) })
  }
  if (Object.keys(writtenMeanwhile(error) ?? {}).length > 0) return { ...studioProblem(error), isRefusal: true }
  const key = REASONS[reason]
  if (key) return refused(key)
  const limit = codeOf(error) === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  return limit ? refused(limit, { max: formatNumber(detailNumber(error, 'max') ?? 0) }) : studioProblem(error)
}
