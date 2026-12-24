/** Pieces the repository dialogs share (SPC-13 step 6). */
import { useTranslation } from 'react-i18next'
import type { SpecRepoStatus } from '@nexgile/platform-client'
import { importsFrom, type RepoProblem } from './model'

/** A repository connected to the project, as the dialogs offer it. */
export interface RepoChoice {
  id: string
  fullName: string
  defaultBranch: string | null
  removed: boolean
  specsRoot?: string
  /** RUN-19: a GitLab repository's export opens a merge request. */
  provider: SpecRepoStatus['provider'] | undefined
}

/** True when Specs reads and writes this repository now: it is still in its connection, on a host Specs works with. */
export const isSynced = (r: RepoChoice): boolean => !r.removed && importsFrom(r.provider)

/** The repositories of a dialog's list. One that cannot be chosen says why in its name, because a greyed line alone says nothing. */
export function RepositoryOptions({ repositories }: { repositories: readonly RepoChoice[] }) {
  const { t } = useTranslation()
  const nameOf = (r: RepoChoice): string => {
    if (r.removed) return t('specs.repo.repositoryRemoved', { name: r.fullName })
    return isSynced(r) ? r.fullName : t('specs.repo.repositoryNotSynced', { name: r.fullName })
  }
  return repositories.map((r) => <option key={r.id} value={r.id} disabled={!isSynced(r)}>{nameOf(r)}</option>)
}

/** At most this many paths of a refusal are listed; the rest are counted. */
export const PATHS_SHOWN = 20

/** A refusal's sentence and the files it names (`repository_changed`, `unresolved_conflicts`). */
export function ProblemWithPaths({ problem, name }: { problem: RepoProblem; name: string }) {
  const { t } = useTranslation()
  const paths = problem.paths ?? []
  return (
    <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-repo-problem={name} data-problem-key={problem.key}>
      <p>{t(problem.key, problem.values)}</p>
      {paths.length > 0 && (
        <ul className="list-disc pl-5 font-mono" data-problem-paths="">
          {paths.slice(0, PATHS_SHOWN).map((p) => <li key={p} className="break-all">{p}</li>)}
          {paths.length > PATHS_SHOWN && <li className="list-none font-sans text-foreground/70">{t('specs.repo.morePaths', { count: paths.length - PATHS_SHOWN })}</li>}
        </ul>
      )}
    </div>
  )
}
