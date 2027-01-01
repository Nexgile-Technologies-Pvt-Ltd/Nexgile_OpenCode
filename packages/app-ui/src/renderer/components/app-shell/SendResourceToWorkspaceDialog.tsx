/**
 * SendResourceToWorkspaceDialog — Copy a source, skill, or automation to another workspace.
 *
 * Uses the resources:export → resources:import RPC pipeline on the app's
 * embedded server (every workspace is local).
 *
 * Adapted from SendToWorkspaceDialog (session transfer).
 */

import * as React from 'react'
import { useState, useCallback } from 'react'
import { Send } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useWorkspaceIcons } from '@/hooks/useWorkspaceIcon'
import { WorkspaceTargetList } from './WorkspaceTargetList'
import type { Workspace, ExportResourcesOptions, ResourceImportMode } from '../../../shared/types'
import { useTranslation } from 'react-i18next'

export type SendResourceType = 'source' | 'skill' | 'automation'

export interface SendResourceToWorkspaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What kind of resource to send */
  resourceType: SendResourceType
  /** Slug(s) or ID(s) of resources to send */
  resourceIds: string[]
  /** Display label for the dialog description (e.g., "Slack source") */
  resourceLabel: string
  /** All workspaces */
  workspaces: Workspace[]
  /** Current workspace ID (excluded from picker) */
  activeWorkspaceId: string | null
  /** Called after successful transfer */
  onTransferComplete?: () => void
}

/** What it is, in the number of what is sent. */
const RESOURCE_TYPE_LABELS: Record<SendResourceType, string> = {
  source: 'sendResource.what.source',
  skill: 'sendResource.what.skill',
  automation: 'sendResource.what.automation',
}

export function SendResourceToWorkspaceDialog({
  open,
  onOpenChange,
  resourceType,
  resourceIds,
  resourceLabel,
  workspaces,
  activeWorkspaceId,
  onTransferComplete,
}: SendResourceToWorkspaceDialogProps) {
  const { t } = useTranslation()
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
  const workspaceIconMap = useWorkspaceIcons(workspaces)

  // All workspaces except current
  const targetWorkspaces = workspaces.filter(w => w.id !== activeWorkspaceId)

  const handleSend = useCallback(async () => {
    if (!selectedWorkspaceId || !activeWorkspaceId || resourceIds.length === 0) return

    const targetWorkspace = workspaces.find(w => w.id === selectedWorkspaceId)
    if (!targetWorkspace) return

    setIsSending(true)
    const targetName = targetWorkspace.name
    const label = t(RESOURCE_TYPE_LABELS[resourceType], { count: resourceIds.length })
    const mode: ResourceImportMode = 'skip'

    const toastId = toast.loading(t('sendResource.sendingTo', { resourceLabel, targetName }))

    try {
      // 1. Export the selected resource(s) from current workspace
      const exportOptions: ExportResourcesOptions = {}
      if (resourceType === 'source') exportOptions.sources = resourceIds
      else if (resourceType === 'skill') exportOptions.skills = resourceIds
      else if (resourceType === 'automation') exportOptions.automations = resourceIds

      const { bundle, warnings: exportWarnings } = await window.electronAPI.exportResources(
        activeWorkspaceId,
        exportOptions,
      )

      // 2. Import into target workspace
      const importResult: any = await window.electronAPI.importResources(
        selectedWorkspaceId,
        bundle,
        mode,
      )

      // 3. Report result
      const bucket = importResult[`${resourceType}s`] ?? importResult[resourceType + 's']
      const imported = bucket?.imported?.length ?? 0
      const skipped = bucket?.skipped?.length ?? 0

      if (imported > 0 && skipped === 0) {
        toast.success(t('sendResource.sentTo', { resourceLabel, targetName }), { id: toastId })
      } else if (imported > 0 && skipped > 0) {
        toast.success(t('sendResource.sentAlreadyExisted', { imported, label, skipped }), { id: toastId })
      } else if (skipped > 0) {
        toast.info(t('sendResource.alreadyThere', { resourceLabel, targetName }), { id: toastId })
      } else {
        toast.warning(t('sendResource.nothingWasSentTo', { targetName }), { id: toastId })
      }

      if (exportWarnings.length > 0) {
        console.warn('[SendResource] Export warnings:', exportWarnings)
      }

      onOpenChange(false)
      setSelectedWorkspaceId(null)
      onTransferComplete?.()
    } catch (error: any) {
      const isUnsupported = error?.code === 'CHANNEL_NOT_FOUND' ||
        (error?.message ?? '').includes('No handler for')
      const message = isUnsupported
        ? t('sendResource.olderServer', { targetName })
        : error instanceof Error ? error.message : t('common.unknownError')
      toast.error(t('sendResource.failedToSend', { label }), { id: toastId, description: message })
    } finally {
      setIsSending(false)
    }
  }, [selectedWorkspaceId, activeWorkspaceId, resourceIds, resourceType, resourceLabel, workspaces, onOpenChange, onTransferComplete])

  return (
    <Dialog open={open} onOpenChange={(isOpen) => {
      if (!isSending) {
        onOpenChange(isOpen)
        if (!isOpen) setSelectedWorkspaceId(null)
      }
    }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="size-4 text-tertiary" />
            {t('sendResource.sendToWorkspace')}
          </DialogTitle>
          <DialogDescription>
            {t('sendResource.description', { resourceLabel })}
          </DialogDescription>
        </DialogHeader>

        {/* Workspace list */}
        <WorkspaceTargetList
          workspaces={targetWorkspaces}
          selectedId={selectedWorkspaceId}
          onSelect={setSelectedWorkspaceId}
          disabled={isSending}
          iconById={workspaceIconMap}
          emptyLabel={t('sendResource.noOtherWorkspacesAvailable')}
        />

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isSending}
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            onClick={handleSend}
            disabled={!selectedWorkspaceId || isSending}
          >
            {t(isSending ? 'sendResource.sending' : 'sendResource.send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
