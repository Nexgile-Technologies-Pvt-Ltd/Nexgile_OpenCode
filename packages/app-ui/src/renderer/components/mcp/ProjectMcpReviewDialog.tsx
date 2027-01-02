/**
 * "Review MCP servers" (MCP-03): what a project folder's MCP files declare, file by file, and
 * Approve / Keep disabled. Nothing the files declare starts before Approve.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Globe, Terminal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useRegisterModal } from '@/context/ModalContext'
import { useHostCapabilities, useRoleAllows } from '@/host'
import { useMcpApprovedEnvVars } from '@/hooks/useMcpApprovedEnvVars'
import { isEnvVarApproved } from '@nexgile/shared/config/mcp-env-expansion'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import type { ProjectMcpReview } from '../../../shared/types'

interface ProjectMcpReviewDialogProps {
  workspaceId: string
  review: ProjectMcpReview
  onDecided: (review: ProjectMcpReview) => void
  onClose: () => void
}

export default function ProjectMcpReviewDialog({ workspaceId, review, onDecided, onClose }: ProjectMcpReviewDialogProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  useRegisterModal(true, onClose)
  // Approving a folder's servers changes every member's sessions: the workspace's owner only, in the cloud (WEB-16, D11)
  const mayDecide = useRoleAllows('mcpConfig:projectDecide')
  const { settings: approvedVariables, approve } = useMcpApprovedEnvVars()
  const mayApproveVariables = useRoleAllows('settings:setMcpApprovedEnvVars')
  // In the cloud a local server is started with the workspace's secrets (RUN-04)
  const inCloud = useHostCapabilities().kind === 'web'

  const decide = async (decision: 'approve' | 'disable') => {
    setBusy(true)
    setError(null)
    try {
      const next = await window.electronAPI.decideProjectMcp(workspaceId, review.projectRoot, decision)
      toast.success(t(decision === 'approve' ? 'mcpProject.approvedToast' : 'mcpProject.disabledToast', { count: next.servers.length }))
      onDecided(next)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const statusKey = review.status === 'approved' ? 'mcpProject.statusApproved'
    : review.status === 'disabled' ? 'mcpProject.statusDisabled'
    : 'mcpProject.statusPending'

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[560px]" data-testid="project-mcp-review-dialog">
        <DialogHeader>
          <DialogTitle>{t('mcpProject.reviewTitle')}</DialogTitle>
          <DialogDescription>
            {t('mcpProject.reviewDesc', { count: review.servers.length })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-3">
          <div className="min-w-0">
            <p className="text-label-sm text-muted-foreground">{t('mcpProject.folder')}</p>
            <p className="truncate font-mono text-label text-foreground" title={review.projectRoot} data-testid="project-mcp-folder">{review.projectRoot}</p>
            <p className="mt-1 text-label-sm text-muted-foreground" data-testid="project-mcp-status">{t(statusKey)}</p>
          </div>

          <ul className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto" aria-label={t('mcpProject.serversLabel')}>
            {review.servers.map((server) => (
              <li key={`${server.file}:${server.name}`} className="rounded-lg border border-subtle px-3 py-2.5" data-testid="project-mcp-server">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="truncate text-label font-medium text-foreground">{server.name}</span>
                  <span className="shrink-0 text-label-sm text-muted-foreground">
                    {t('mcpProject.declaredBy', { file: server.file, tool: server.tool })}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-label-sm text-muted-foreground">
                  {server.kind === 'local' ? <Terminal className="size-3.5" aria-hidden /> : <Globe className="size-3.5" aria-hidden />}
                  {server.kind === 'local' ? t('mcpInstall.localRuns') : t('mcpInstall.remoteConnects')}
                </div>
                <code className="mt-1 block break-all font-mono text-mono-ui text-foreground" data-testid="project-mcp-target">
                  {writtenOut((server.kind === 'local' ? [server.command, ...(server.args ?? [])].join(' ') : server.url) ?? '')}
                </code>
                {server.kind === 'local' && !!server.envNames?.length && (
                  <p className="mt-1 text-label-sm text-muted-foreground">{t('mcpInstall.env', { names: server.envNames.join(', ') })}</p>
                )}
                {server.kind === 'remote' && !!server.headerNames?.length && (
                  <p className="mt-1 text-label-sm text-muted-foreground">{t('mcpInstall.headers', { names: server.headerNames.join(', ') })}</p>
                )}
                {approvedVariables && server.variables?.map((name) => (
                  isEnvVarApproved(name, approvedVariables.variables) ? (
                    <p key={name} className="mt-1 text-label-sm text-muted-foreground" data-testid="project-mcp-variable">{t('mcpProject.variableApproved', { name })}</p>
                  ) : (
                    <div key={name} className="mt-1 flex flex-wrap items-center gap-2" data-testid="project-mcp-variable">
                      <p className="text-label-sm text-info">{t('mcpProject.variableNotApproved', { name })}</p>
                      {mayApproveVariables && (
                        <Button variant="secondary" size="sm" onClick={() => { void approve(name) }}>{t('sourceInfo.approveEnvVar', { name })}</Button>
                      )}
                    </div>
                  )
                ))}
                {!!server.alwaysAllow?.length && (
                  <p className="mt-1 text-label-sm text-muted-foreground">{t('mcpProject.alwaysAllow', { tools: server.alwaysAllow.join(', ') })}</p>
                )}
                {server.readOnly && (
                  <p className="mt-1 text-label-sm text-muted-foreground">{t('mcpProject.readOnly')}</p>
                )}
                {server.disabled && (
                  <p className="mt-1 text-label-sm text-muted-foreground">{t('mcpProject.disabledInFile')}</p>
                )}
              </li>
            ))}
          </ul>

          {review.errors.length > 0 && (
            <ul className="flex flex-col gap-1 text-label-sm text-info">
              {review.errors.map((e) => <li key={e} className="[overflow-wrap:anywhere]">{e}</li>)}
            </ul>
          )}

          <p className="text-label-sm text-muted-foreground">
            {t('mcpProject.trustWarning')}
            {inCloud && review.servers.some((server) => server.kind === 'local') && <> {t('mcpProject.secretsWarning')}</>}
          </p>
        </div>

        {error && <p role="alert" className="text-label text-destructive">{error}</p>}

        {!mayDecide && <p className="text-label text-secondary" data-testid="mcp-project-owner-only">{t('cloud.sources.ownerOnly')}</p>}

        <DialogFooter>
          <Button variant="ghost" onClick={() => { void decide('disable') }} disabled={busy || !mayDecide}>
            {t('mcpProject.keepDisabled')}
          </Button>
          <Button variant="primary" onClick={() => { void decide('approve') }} disabled={busy || !mayDecide}>
            {t('mcpProject.approve')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
