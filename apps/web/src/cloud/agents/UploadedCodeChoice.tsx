/**
 * **Uploaded code** on the New workspace page (RPO-17): code that is on no Git host, of the projects whose documents the
 * person may edit. It is chosen like a repository, also in an organisation without a Git host. A workspace checks out the
 * newest version; its threads read and change the copy and have nowhere to push it, which the section says.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceUpload } from '@nexgile/platform-client'
import { FileArchive } from 'lucide-react'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import type { RepositorySelection, WorkspaceRepository } from './new-workspace'
import type { AgentsClient } from './workspaces-store'

export interface UploadsState {
  /** Null while they are read, and after that failed. */
  items: readonly WorkspaceUpload[] | null
  problem: AgentsProblem | null
  retry(): void
}

/** The uploads the person may take into a workspace; nothing is asked for one who may make none. */
export function useWorkspaceUploads(client: AgentsClient, orgId: string, wanted: boolean): UploadsState {
  const [items, setItems] = useState<readonly WorkspaceUpload[] | null>(null)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!wanted) return
    let live = true
    setProblem(null)
    client.call('specs.codeUploads.list', { params: { orgId } }).then(
      (answer) => {
        if (live) setItems(answer.items)
      },
      (error) => {
        const found = agentsProblem(error)
        if (live && !found.silent) setProblem(found)
      },
    )
    return () => { live = false }
  }, [attempt, client, orgId, wanted])
  return { items, problem, retry: useCallback(() => setAttempt(n => n + 1), []) }
}

export const uploadAsRepository = (upload: WorkspaceUpload): WorkspaceRepository => ({ id: upload.repositoryId, fullName: upload.fullName })

export function UploadedCodeChoice({ uploads, selection, onToggle }: { uploads: UploadsState; selection: RepositorySelection; onToggle(repo: WorkspaceRepository): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { items, problem, retry } = uploads
  if (problem) {
    return (
      <div className="flex flex-col items-start gap-2" data-uploaded-code="failed">
        <Notice>{t('cloud.newWorkspace.uploads.failed')} {t(problem.key, problem.values)}</Notice>
        <SecondaryButton onClick={retry}>{t('cloud.common.retry')}</SecondaryButton>
      </div>
    )
  }
  if (!items || items.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-uploaded-code={items.length}>
      <h3 id={`${id}-title`} className="text-label-sm font-medium">{t('cloud.newWorkspace.uploads.title')}</h3>
      <p id={`${id}-hint`} className="text-label-sm text-muted-foreground">{t('cloud.newWorkspace.uploads.hint')}</p>
      <div role="group" aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} className="flex max-h-80 flex-col overflow-y-auto rounded-xl border border-border bg-background">
        {items.map((upload) => {
          const checked = selection.has(upload.repositoryId)
          const locked = selection.locked(upload.repositoryId)
          return (
            <label key={upload.repositoryId} className={`flex min-h-12 shrink-0 items-center gap-3 border-b border-border px-3 py-2.5 text-label-sm last:border-b-0 sm:px-4 ${checked ? 'cursor-pointer bg-accent-tint' : locked ? 'opacity-60' : 'cursor-pointer hover:bg-sunken'}`} data-uploaded-code-item={upload.fullName}>
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-accent-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                checked={checked}
                disabled={locked}
                onChange={() => onToggle(uploadAsRepository(upload))}
              />
              <FileArchive aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium [overflow-wrap:anywhere]" {...nameProps(upload.name, 200)} />
                <span className="text-muted-foreground [overflow-wrap:anywhere]">{t('cloud.newWorkspace.uploads.of', { place: upload.projectName, version: upload.versionName })}</span>
              </span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
