/**
 * Deleting a workspace (WEB-04 step 2; WEB-07's Workspaces page reuses it). The person types the workspace's name,
 * sent as `confirmName`; Delete stays disabled until the text equals the name exactly, case and spaces included. The
 * dialog says what is deleted (the workspace's files, chats and unpushed work) and what stays (pushed branches and
 * pull requests on GitHub). A 400 `confirm_mismatch` shows `cloud.workspace.delete.mismatch`; a 404 means the
 * workspace is already gone.
 *
 * A native `<dialog>` opened with `showModal()`: the browser keeps the focus inside, Escape closes it and the page
 * behind is inert.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { deleteConfirmed } from './agents-model'
import type { AgentsClient } from './workspaces-store'

export interface DeleteWorkspaceDialogProps {
  workspace: Pick<Workspace, 'id' | 'name'>
  orgId: string
  /** The workspace was deleted, or was already gone (`gone`). */
  onDeleted(answer: Workspace | null, gone: boolean): void
  onClose(): void
  client?: AgentsClient
}

export function DeleteWorkspaceDialog({ workspace, orgId, onDeleted, onClose, client = platform }: DeleteWorkspaceDialogProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])

  const ready = deleteConfirmed(typed, workspace.name) && !busy

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('workspaces.delete', { params: { orgId, workspaceId: workspace.id }, body: { confirmName: typed } })
      onDeleted(answer.workspace, false)
    } catch (error) {
      const found = agentsProblem(error, { onWorkspace: true })
      if (found.gone) {
        onDeleted(null, true)
        return
      }
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-what`}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      className="w-full max-w-md rounded-lg border border-border bg-background p-0 text-foreground shadow-modal-small backdrop:bg-scrim"
    >
      <form noValidate onSubmit={event => void submit(event)} className="flex flex-col gap-4 p-5">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('cloud.workspace.delete.title')}</h2>
        <div id={`${id}-what`} className="flex flex-col gap-2 text-label-sm">
          <p>{t('cloud.workspace.delete.deletes')}</p>
          <p className="text-foreground/70">{t('cloud.workspace.delete.keeps')}</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="text-label-sm font-medium">
            {t('cloud.workspace.delete.typeName')} <span className="break-all font-mono">{workspace.name}</span>
          </label>
          <input
            id={`${id}-name`}
            value={typed}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={problem?.key === 'cloud.workspace.delete.mismatch' ? true : undefined}
            onChange={(event) => {
              setTyped(event.target.value)
              if (problem) setProblem(null)
            }}
            className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </div>
        {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
        <div className="flex justify-end gap-2">
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={!ready} aria-disabled={!ready}>
            {busy ? t('cloud.workspace.delete.deleting') : t('cloud.workspace.delete.confirm')}
          </DangerButton>
        </div>
      </form>
    </dialog>
  )
}

export default DeleteWorkspaceDialog
