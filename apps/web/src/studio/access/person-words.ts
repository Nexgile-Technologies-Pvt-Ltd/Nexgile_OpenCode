/** What one person sees and why, in words (FIN-3, docs/agents/project-members.md). Without React. */
import type { TFunction } from 'i18next'
import { STUDIO_PROJECT_RIGHTS, type StudioAnswersFor, type StudioPersonPlace, type StudioPersonProject, type StudioProjectRight, type StudioSightReason } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { studioAgentPath, studioOutsideAgentPath, studioProjectPath, studioSkillPath, studioTableLibraryPath } from '../paths'
import { UNIT_RIGHT } from '../units/unit-words'
import { RIGHT } from './access-words'

const rank = (right: StudioProjectRight): number => STUDIO_PROJECT_RIGHTS.indexOf(right)

/** The most that the project, a unit or a group says of them by name. Null: they see it as everybody does, or by their role. */
function givenOf({ why }: Pick<StudioPersonProject, 'why'>): StudioProjectRight | null {
  const given = why.flatMap((one) => (one.kind === 'unit' || one.kind === 'entry' ? [one.may] : []))
  return given.length === 0 ? null : given.reduce((most, one) => (rank(one) > rank(most) ? one : most))
}

/** What they really may do: the most that the project gives and their role in the organisation does not forbid. */
export const mayOf = ({ may, roleForbids }: Pick<StudioPersonProject, 'may' | 'roleForbids'>): StudioProjectRight => STUDIO_PROJECT_RIGHTS.slice(0, rank(may) + 1).findLast((right) => !roleForbids.includes(right)) ?? 'look'

/** What somebody gave them and their role does not allow. In a project for everybody nobody gave them more than they can use. */
export function forbiddenOf(project: Pick<StudioPersonProject, 'why' | 'roleForbids'>): StudioProjectRight[] {
  const given = givenOf(project)
  return given === null ? [] : project.roleForbids.filter((right) => rank(right) <= rank(given))
}

/** One reason, as a sentence. */
export function whyWords(t: TFunction, why: StudioSightReason): string {
  if (why.kind === 'role') return t('studio.person.why.role')
  if (why.kind === 'everyone') return t('studio.person.why.everyone')
  const right = t(RIGHT[why.may])
  const group = why.through?.name ?? ''
  if (why.kind === 'unit') {
    const values = { unit: why.unit.name, right, group }
    if (why.isBelow) return t(why.through ? 'studio.person.why.belowGroup' : 'studio.person.why.below', values)
    return t(why.through ? 'studio.person.why.unitGroup' : 'studio.person.why.unit', values)
  }
  const date = formatDate(why.at)
  if (why.how === 'made') return t('studio.person.why.made', { date })
  if (why.how === 'took') return t('studio.person.why.took', { date, right })
  const values = { right, group, date, name: why.by?.name ?? '' }
  if (why.through) return t(why.by?.name ? 'studio.person.why.groupBy' : 'studio.person.why.group', values)
  return t(why.by?.name ? 'studio.person.why.entryBy' : 'studio.person.why.entry', values)
}

export const placeWords = (t: TFunction, { may, through }: Pick<StudioPersonPlace, 'may' | 'through'>): string =>
  through ? t('studio.person.unit.through', { right: t(UNIT_RIGHT[may]), group: through.name }) : t(UNIT_RIGHT[may])

export const ANSWERS_FOR: Readonly<Record<StudioAnswersFor['kind'], string>> = {
  agent: 'studio.person.answers.agent', outside: 'studio.person.answers.outside', skill: 'studio.person.answers.skill', table: 'studio.person.answers.table', tests: 'studio.person.answers.tests',
}

/** Where somebody else is given the thing. */
export function answersPath(orgSlug: string, { kind, id, project }: StudioAnswersFor): string {
  if (kind === 'agent') return studioAgentPath(orgSlug, project!.id, id)
  if (kind === 'outside') return studioOutsideAgentPath(orgSlug, id)
  if (kind === 'table') return studioTableLibraryPath(orgSlug, id)
  return kind === 'skill' ? studioSkillPath(orgSlug, id) : studioProjectPath(orgSlug, project!.id, 'tests')
}
