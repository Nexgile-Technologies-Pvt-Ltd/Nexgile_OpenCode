/**
 * SpecMenu — menu items for a spec (Specs list row menu and the spec page's header menu).
 * Rendered inside a DropdownMenu or ContextMenu via MenuComponents.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, FolderOpen, Trash2 } from 'lucide-react'
import { useMenuComponents } from '@/components/ui/menu-context'
import { getFileManagerName } from '@/lib/platform'
import { useHostCapabilities } from '@/host'

export interface SpecMenuProps {
  onOpenInEditor: () => void
  onShowInFolder: () => void
  onDelete: () => void
  /** Local workspaces only (a remote server's files are not on this computer) */
  canReveal?: boolean
}

export function SpecMenu({ onOpenInEditor, onShowInFolder, onDelete, canReveal = true }: SpecMenuProps) {
  const { t } = useTranslation()
  const { MenuItem, Separator } = useMenuComponents()
  // A desktop editor and file manager open the spec's file; a browser has neither (WEB-02)
  const { isMethodAvailable } = useHostCapabilities()
  const canOpenInEditor = isMethodAvailable('openSpecInEditor')
  const canShowInFolder = isMethodAvailable('openSpecInFinder')

  return (
    <>
      {canOpenInEditor && (
        <MenuItem onClick={onOpenInEditor} disabled={!canReveal}>
          <FileText className="h-3.5 w-3.5" />
          <span className="flex-1">{t('specs.openInEditor')}</span>
        </MenuItem>
      )}
      {canShowInFolder && (
        <MenuItem onClick={onShowInFolder} disabled={!canReveal}>
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="flex-1">{t('sessionMenu.showInFileManager', { fileManager: getFileManagerName() })}</span>
        </MenuItem>
      )}
      {(canOpenInEditor || canShowInFolder) && <Separator />}
      <MenuItem onClick={onDelete} variant="destructive">
        <Trash2 className="h-3.5 w-3.5" />
        <span className="flex-1">{t('specs.delete')}</span>
      </MenuItem>
    </>
  )
}
