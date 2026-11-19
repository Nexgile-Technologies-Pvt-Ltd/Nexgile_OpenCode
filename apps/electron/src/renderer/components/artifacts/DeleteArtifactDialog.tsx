import * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

interface DeleteArtifactDialogProps {
  /** The artifact's name for the confirmation; null = closed */
  artifactName: string | null
  onConfirm: () => void
  onCancel: () => void
}

/** Deleting an artifact removes every version of it: confirm first (ART-16 #249). */
export function DeleteArtifactDialog({ artifactName, onConfirm, onCancel }: DeleteArtifactDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog open={artifactName !== null} onOpenChange={open => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('artifacts.viewer.deleteConfirmTitle')}</DialogTitle>
          <DialogDescription>
            {t('artifacts.viewer.deleteConfirmDescription', { name: artifactName ?? '' })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger-solid" onClick={onConfirm}>
            {t('artifacts.viewer.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
