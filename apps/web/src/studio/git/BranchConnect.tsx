/**
 * The place in Git of a branch that is not the main one (BLD-8). The main one says which repository and which folder it is, so here it is only
 * chosen whether the branch is written there, and how.
 */
import { useCallback, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioBranchOfProject, StudioGitConnect, StudioGitConnection } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { usePress, type ProblemOf } from '../meanwhile'
import { studioProjectPath } from '../paths'
import type { StudioProblem } from '../studio-errors'
import { connectProblem } from './model'
import { ModeChoice } from './ModeChoice'

export interface BranchConnectProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  branch: Pick<StudioBranchOfProject, 'main' | 'name'>
  /** Null: it is not written there now. */
  connection: Pick<StudioGitConnection, 'mode'> | null
  mayManage: boolean
  onConnect(body: StudioGitConnect): Promise<void>
  onCancel?(): void
}

const connectWords: ProblemOf = (_, error) => connectProblem(error)

export function BranchConnect({ client, orgId, orgSlug, branch, connection, mayManage, onConnect, onCancel }: BranchConnectProps) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.git.get', { params: { orgId, projectId: branch.main } }, { signal }), [client, orgId, branch.main])
  const { value, error, again } = useRead(read)
  const [picked, setMode] = useState(connection?.mode ?? null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StudioProblem | null>(null)
  const press = usePress(connectWords)
  if (!value) return error === null ? <Reading text={t('studio.git.reading')} /> : <Problem error={error} onRetry={again} />
  const main = value.connection
  if (!main) {
    return (
      <p className="text-label" data-main-decides="">
        {t('studio.git.branch.mainFirst')} <ShellLink href={studioProjectPath(orgSlug, branch.main, 'git')} className={LINK} data-to-main="">{t('studio.branches.gone.toMain')}</ShellLink>
      </p>
    )
  }
  const { repository, folder } = main
  const mode = picked ?? main.mode
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const now = press()
    setBusy(true)
    setProblem(null)
    try {
      await onConnect({ repositoryId: repository.id, folder, mode, history: false })
    } catch (caught) {
      setProblem(connectProblem(caught))
      setBusy(false)
      now.failed(caught)
    }
  }
  return (
    <>
      {!connection && <p className="text-label wrap-anywhere" data-git-not-connected="">{t('studio.git.branch.notThere', { name: branch.name, repository: repository.fullName })}</p>}
      {mayManage && (
        <form noValidate onSubmit={(event) => void submit(event)} className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-4" aria-label={t(connection ? 'studio.git.form.changeTitle' : 'studio.git.branch.title')} data-connect-branch="">
          <ModeChoice mode={mode} disabled={busy} onChoose={setMode} />
          {problem && !problem.silent && <div data-git-refused={problem.key}><RequestError problem={problem} /></div>}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-git-connect="">{busy ? t('studio.git.form.saving') : connection ? t('studio.git.form.save') : t('studio.git.branch.write')}</PrimaryButton>
            {onCancel && <SecondaryButton onClick={onCancel} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>}
          </div>
        </form>
      )}
    </>
  )
}
