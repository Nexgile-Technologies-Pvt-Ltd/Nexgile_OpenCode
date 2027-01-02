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
import { useId, useState, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog, type SettingsDialogProps } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { deleteConfirmed } from './agents-model'
import type { AgentsClient } from './workspaces-store'

export interface DeleteWorkspaceDialogProps {
  workspace: Pick<Workspace, 'id' | 'name' | 'project'>
  orgId: string
  /** The workspace was deleted, or was already gone (`gone`). */
  onDeleted(answer: Workspace | null, gone: boolean): void
  onClose(): void
  client?: AgentsClient
  Frame?: ComponentType<SettingsDialogProps>
}

export function DeleteWorkspaceDialog({ workspace, orgId, onDeleted, onClose, client = platform, Frame = SettingsDialog }: DeleteWorkspaceDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)

  const ready = deleteConfirmed(typed, workspace.name) && !busy

  async function submit() {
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
    <Frame
      name="delete-workspace"
      title={t('cloud.workspace.delete.title')}
      description={
        <>
          {workspace.project && <p data-delete-workspace-project={workspace.project.key}>{t('cloud.workspace.delete.ofProject', { key: workspace.project.key, name: workspace.project.name })}</p>}
          <p>{t('cloud.workspace.delete.deletes')}</p>
          <p className="text-foreground/70">{t('cloud.workspace.delete.keeps')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={!ready} aria-disabled={!ready}>
            {busy ? t('cloud.workspace.delete.deleting') : t('cloud.workspace.delete.confirm')}
          </DangerButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-label-sm font-medium">
          {t('cloud.workspace.delete.typeName')} <span translate="no" className="break-all font-mono">{workspace.name}</span>
        </label>
        <input
          id={`${id}-name`}
          data-is-confirming=""
          value={typed}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={problem?.key === 'cloud.workspace.delete.mismatch' ? true : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => {
            setTyped(event.target.value)
            if (problem) setProblem(null)
          }}
          className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </div>
      {problem && <Notice id={`${id}-problem`}>{t(problem.key, problem.values)}</Notice>}
    </Frame>
  )
}

export default DeleteWorkspaceDialog
