/** What the page about Git says and sends (STU-11), without React. */
import { STUDIO_GIT_DECISIONS, STUDIO_GIT_LIMITS, StudioGitBranch, studioGitFolderProblem, type Repository, type StudioGitConnection, type StudioGitDecide, type StudioGitProblem, type StudioGitProblemCode, type StudioGitTake } from '@nexgile/platform-client'
import { detailsOf, reasonOf } from '../../shell/errors'
import { repositoryChoices } from '../../shell/repository-choices'
import { slugFromName } from '../../shell/slug'
import { studioProblem, type StudioProblem } from '../studio-errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** The title and the explanation of each problem: `studio.git.problem.<name>` and `studio.git.problem.<name>Text`. */
export const PROBLEM_WORDS: Readonly<Record<StudioGitProblemCode, { title: string; text: string }>> = {
  both_have_package: { title: 'studio.git.problem.bothHave', text: 'studio.git.problem.bothHaveText' },
  both_changed: { title: 'studio.git.problem.bothChanged', text: 'studio.git.problem.bothChangedText' },
  history_rewritten: { title: 'studio.git.problem.rewritten', text: 'studio.git.problem.rewrittenText' },
  folder_gone: { title: 'studio.git.problem.folderGone', text: 'studio.git.problem.folderGoneText' },
  not_readable: { title: 'studio.git.problem.notReadable', text: 'studio.git.problem.notReadableText' },
  limit: { title: 'studio.git.problem.limit', text: 'studio.git.problem.limitText' },
  locked: { title: 'studio.git.problem.locked', text: 'studio.git.problem.lockedText' },
  protected_here: { title: 'studio.git.problem.protectedHere', text: 'studio.git.problem.protectedHereText' },
  secret: { title: 'studio.git.problem.secret', text: 'studio.git.problem.secretText' },
  repository_gone: { title: 'studio.git.problem.repositoryGone', text: 'studio.git.problem.repositoryGoneText' },
  branch_gone: { title: 'studio.git.problem.branchGone', text: 'studio.git.problem.branchGoneText' },
  no_access: { title: 'studio.git.problem.noAccess', text: 'studio.git.problem.noAccessText' },
  no_right: { title: 'studio.git.problem.noRight', text: 'studio.git.problem.noRightText' },
  branch_protected: { title: 'studio.git.problem.protected', text: 'studio.git.problem.protectedText' },
  refused: { title: 'studio.git.problem.refused', text: 'studio.git.problem.refusedText' },
  repository_too_large: { title: 'studio.git.problem.tooLarge', text: 'studio.git.problem.tooLargeText' },
  request_closed: { title: 'studio.git.problem.requestClosed', text: 'studio.git.problem.requestClosedText' },
  not_answering: { title: 'studio.git.problem.notAnswering', text: 'studio.git.problem.notAnsweringText' },
  rate_limited: { title: 'studio.git.problem.rateLimited', text: 'studio.git.problem.rateLimitedText' },
  main_first: { title: 'studio.git.problem.mainFirst', text: 'studio.git.problem.mainFirstText' },
}

/** What each choice of a decision is called, and what it does. */
export function takeWords(code: StudioGitProblemCode, take: StudioGitTake): { label: string; hint: string } {
  if (code === 'request_closed') return take === 'studio' ? { label: 'studio.git.decide.anotherRequest', hint: 'studio.git.decide.anotherRequestHint' } : { label: 'studio.git.decide.backToBranch', hint: 'studio.git.decide.gitHint' }
  if (code === 'branch_gone') return take === 'studio' ? { label: 'studio.git.decide.makeAgain', hint: 'studio.git.decide.makeAgainHint' } : { label: 'studio.git.decide.deleteHere', hint: 'studio.git.decide.deleteHereHint' }
  if (code === 'both_changed') return take === 'studio' ? { label: 'studio.git.decide.studio', hint: 'studio.git.decide.placeStudioHint' } : { label: 'studio.git.decide.git', hint: 'studio.git.decide.placeGitHint' }
  return take === 'studio' ? { label: 'studio.git.decide.studio', hint: 'studio.git.decide.studioHint' } : { label: 'studio.git.decide.git', hint: 'studio.git.decide.gitHint' }
}

/** What can be chosen. The main branch of a project goes only with the whole project, so it does not follow one that is deleted over there. */
export const takesOf = (code: StudioGitProblemCode, isMain: boolean): readonly StudioGitTake[] | null =>
  code === 'branch_gone' && isMain ? ['studio'] : STUDIO_GIT_DECISIONS[code] ?? null

/** The body of a decision. Of `files`, only those that say something else than `take` are named. */
export const decisionOf = ({ commit, version }: Pick<StudioGitProblem, 'commit' | 'version'>, take: StudioGitTake, files: ReadonlyMap<string, StudioGitTake> = new Map()): StudioGitDecide => ({
  commit, version, take, files: [...files].filter(([, of]) => of !== take).map(([path, of]) => ({ path, take: of })),
})

/** The files that both changed, with their places, in the order of the answer. */
export function filesInConflict({ conflicts = [] }: Pick<StudioGitProblem, 'conflicts'>): [string, NonNullable<StudioGitProblem['conflicts']>][] {
  const files = new Map<string, NonNullable<StudioGitProblem['conflicts']>>()
  for (const conflict of conflicts) files.set(conflict.file, [...(files.get(conflict.file) ?? []), conflict])
  return [...files]
}

// --- The form ---------------------------------------------------------------------------------------------------------------------------

/** A folder of its own for a project: `agents/refund-a-customer`. */
export const folderFor = (title: string): string => `agents/${slugFromName(title) || 'project'}`

/** `./agents/refunds/` is the folder `agents/refunds`. */
export const cleanFolder = (typed: string): string => typed.trim().replace(/^(?:\.?\/)+|\/+$/g, '').replace(/^\.$/, '')

export function folderFault(typed: string): Words | null {
  const problem = studioGitFolderProblem(cleanFolder(typed))
  return problem === null ? null : problem === 'too_long' ? { key: 'studio.git.form.tooLong', values: { max: STUDIO_GIT_LIMITS.folder } } : { key: 'studio.git.form.folderProblem' }
}

export function branchFault(typed: string): Words | null {
  const name = typed.trim()
  if (name === '' || StudioGitBranch.safeParse(name).success) return null
  return name.length > STUDIO_GIT_LIMITS.branch ? { key: 'studio.git.form.tooLong', values: { max: STUDIO_GIT_LIMITS.branch } } : { key: 'studio.git.form.branchProblem' }
}

export interface Choice {
  id: string
  name: string
  defaultBranch: string | null
  /** Why it cannot be chosen. */
  refused: 'plain' | 'archived' | null
  /** The connection could only read it when it was last asked. */
  readOnly: boolean
}

/** The repositories to choose from. Those that cannot be used stay in the list and say why, and the one in use is always there. */
export function choicesOf(repositories: readonly Repository[], connection: StudioGitConnection | null): Choice[] {
  const now = connection?.repository
  const choices = repositoryChoices(repositories, new Set()).map(({ id, name, defaultBranch, provider, archived, canPush }): Choice => ({
    id, name, defaultBranch, refused: provider === 'generic' ? 'plain' : archived ? 'archived' : null, readOnly: !canPush,
  }))
  return !now || choices.some(({ id }) => id === now.id) ? choices : [{ id: now.id, name: now.fullName, defaultBranch: null, refused: null, readOnly: false }, ...choices]
}

/** What a refused connection says. */
export function connectProblem(error: unknown): StudioProblem {
  switch (reasonOf(error)) {
    case 'repository_removed':
      return { key: 'studio.git.errors.repositoryRemoved' }
    case 'provider_not_supported':
      return { key: 'studio.git.errors.hostNotSupported' }
    case 'main_decides':
      return { key: 'studio.git.errors.mainDecides' }
    case 'no_branch':
      return { key: 'studio.git.errors.noBranch' }
    case 'folder_taken': {
      const { project, folder } = detailsOf(error) as { project?: { title?: string } | null; folder?: string | null }
      // a project that is shut to the person: neither its name nor its folder is said
      if (!project) return { key: 'studio.git.errors.folderTakenShut' }
      return folder ? { key: 'studio.git.errors.folderTaken', values: { project: project.title ?? '', folder } } : { key: 'studio.git.errors.repositoryTaken', values: { project: project.title ?? '' } }
    }
    default:
      return studioProblem(error)
  }
}

/** What a refused decision says. */
export function decideProblem(error: unknown): StudioProblem {
  const reason = reasonOf(error)
  if (reason === 'something_changed') return { key: 'studio.git.errors.somethingChanged' }
  if (reason === 'nothing_to_take') return { key: 'studio.git.errors.nothingToTake' }
  return studioProblem(error)
}
