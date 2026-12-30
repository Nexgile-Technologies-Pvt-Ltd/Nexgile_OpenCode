/** The words for the branches of a project, without React (BLD-8, docs/agents/branches.md). */
import type { TFunction } from 'i18next'
import { studioBranchNameProblem, studioBranchesMeet, STUDIO_BRANCH_LIMITS as L, type StudioBranch, type StudioBranchConflict, type StudioBranchNameProblem } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../format'
import { detailsOf, reasonOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { whoWords } from '../who'

/** "Eddie Editor, 5 minutes ago". What came with a push from outside, or was made without a person, says so. */
export const lastChangeWords = (t: TFunction, { by, at, madeBy }: StudioBranch['lastChange']): string =>
  t('studio.branches.lastChange', { name: whoWords(t, by, t(madeBy === 'git' ? 'studio.branches.byGit' : 'studio.releases.somebody')), when: formatRelative(at) })

/** "4 ahead, 1 behind". Null for the main one, which is what the others are compared with. */
export function againstWords(t: TFunction, { isMain, ahead, behind }: Pick<StudioBranch, 'isMain' | 'ahead' | 'behind'>): string | null {
  if (isMain) return null
  const [more, less] = [t('studio.branches.ahead', { number: formatNumber(ahead) }), t('studio.branches.behind', { number: formatNumber(behind) })]
  return ahead > 0 && behind > 0 ? t('studio.branches.aheadBehind', { ahead: more, behind: less }) : ahead > 0 ? more : behind > 0 ? less : t('studio.branches.same')
}

const NAME_PROBLEMS: Readonly<Record<StudioBranchNameProblem, string>> = {
  empty: 'studio.branches.name.empty', too_long: 'studio.branches.name.tooLong', space: 'studio.branches.name.space', sign: 'studio.branches.name.sign', slash: 'studio.branches.name.slash',
  dot: 'studio.branches.name.dot', dash: 'studio.branches.name.dash', lock: 'studio.branches.name.lock', reserved: 'studio.branches.name.reserved', like_a_commit: 'studio.branches.name.commit',
}

/** What is wrong with a name, for the field: by itself, or because of a branch that is there already. */
export function nameFault(typed: string, others: readonly Pick<StudioBranch, 'name'>[]): StudioProblem | null {
  const problem = studioBranchNameProblem(typed.trim())
  if (problem) return { key: NAME_PROBLEMS[problem], values: { max: L.name } }
  const other = others.find(({ name }) => studioBranchesMeet(name, typed.trim()))
  return other ? meets(other.name, typed.trim()) : null
}
const meets = (name: string, wanted: string): StudioProblem => {
  const isSame = name.normalize('NFC').toLowerCase() === wanted.normalize('NFC').toLowerCase()
  return { key: isSame ? 'studio.branches.name.taken' : 'studio.branches.name.meets', values: { name } }
}

/** What a refused change of a branch says. */
export function branchProblem(error: unknown): StudioProblem {
  switch (reasonOf(error)) {
    case 'name_taken': return { key: 'studio.branches.name.taken', values: { name: (detailsOf(error) as unknown as StudioBranchConflict).branch.name } }
    case 'name_meets': return { key: 'studio.branches.name.meets', values: { name: (detailsOf(error) as unknown as StudioBranchConflict).branch.name } }
    case 'changed_meanwhile': return { key: 'studio.branches.errors.changed' }
    case 'newer_version': return { key: 'studio.branches.errors.newer' }
    case 'has_releases': return { key: 'studio.branches.errors.hasReleases' }
    default: return studioProblem(error)
  }
}
