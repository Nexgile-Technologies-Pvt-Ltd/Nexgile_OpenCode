/** What the page "Groups" (CTL-15) decides without a screen: which group is shown, what names one, and the words of a refusal. */
import { isRight, type RightId, type StudioGroup } from '@nexgile/platform-client'
import { settingsProblem, type SettingsProblem } from '../settings/settings-errors'
import { codeOf, detailsOf, reasonOf } from '../shell/errors'

/** The group in the address of the page. */
export const GROUP_QUERY = 'group'

export interface GroupProblem extends SettingsProblem {
  /** It is about the name. */
  isName?: boolean
  /** The rights of the group's roles that whoever adds somebody does not have themselves. */
  lacked?: RightId[]
  /** The projects that nobody would manage any more, and how many more there are. */
  projects?: { names: string[]; more: number }
  /** What somebody else wrote meanwhile into what the person changes. */
  now?: { name?: string; description?: string }
}

export function groupProblem(error: unknown): GroupProblem {
  const reason = reasonOf(error)
  if (reason === 'name_taken') return { key: 'web.groups.problem.nameTaken', isName: true }
  if (reason === 'changed_meanwhile') {
    const now = (detailsOf(error).now ?? {}) as { name?: unknown; description?: unknown }
    const texts = { ...(typeof now.name === 'string' && { name: now.name }), ...(typeof now.description === 'string' && { description: now.description }) }
    return { key: 'web.groups.problem.changedMeanwhile', now: texts }
  }
  if (reason === 'from_directory') return { key: 'web.groups.problem.fromDirectory', gone: true }
  if (reason === 'who_not_found') return { key: 'web.groups.problem.personGone', gone: true }
  if (reason === 'entry_gone') return { key: 'web.groups.problem.notInside', gone: true }
  if (reason === 'right_missing') {
    const { rights } = detailsOf(error)
    return { key: 'web.groups.problem.rightMissing', lacked: Array.isArray(rights) ? rights.filter(isRight) : [] }
  }
  if (reason === 'last_manager') {
    const { projects, total } = detailsOf(error) as { projects?: unknown; total?: unknown }
    const names = Array.isArray(projects) ? projects.flatMap((one: { title?: unknown }) => (typeof one?.title === 'string' ? [one.title] : [])) : []
    return { key: 'web.groups.problem.lastManager', projects: { names, more: Math.max(0, (typeof total === 'number' ? total : names.length) - names.length) } }
  }
  if (codeOf(error) === 'limit_reached') {
    const { limit, max } = detailsOf(error) as { limit?: unknown; max?: unknown }
    return { key: limit === 'org_group_people' ? 'web.groups.problem.tooManyPeople' : 'web.groups.problem.tooManyGroups', values: { max: typeof max === 'number' ? max : 0 } }
  }
  if (codeOf(error) === 'feature_disabled') return { key: 'web.groups.switchedOff' }
  const problem = settingsProblem(error)
  if (problem.fields?.includes('name')) return { key: 'web.groups.problem.name', isName: true }
  return problem.gone ? { ...problem, key: 'web.groups.problem.gone' } : problem
}

export type GroupUse = 'budgets' | 'roles' | 'ruleSets' | 'chats' | 'projects' | 'units'
/** Where each of them is looked after, under Settings. A chat is shared by whoever started it, and the rest is Studio's. */
export const USE_PAGES: Readonly<Record<GroupUse, string | null>> = { budgets: 'usage', roles: 'roles', ruleSets: 'rule-sets', chats: null, projects: null, units: null }

/** What names a group, with how often, without what does not. */
export const usesOf = (group: Pick<StudioGroup, GroupUse>): Array<{ use: GroupUse; count: number }> =>
  (Object.keys(USE_PAGES) as GroupUse[]).flatMap(use => (group[use] > 0 ? [{ use, count: group[use] }] : []))
