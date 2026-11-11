/**
 * Trusted folders (issue #15; KR-130, CW-41).
 *
 * Project skills, context files, agents, steering and hooks load only from a
 * trusted folder, and shell commands run there without the extra "untrusted
 * folder" prompt. Trusted folders are also connected to every session: the agent
 * may read and write in them without asking about the folder.
 */

import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SettingsCard, SettingsCardDivider, SettingsRow, SettingsSection } from '@/components/settings'

interface TrustedFolder {
  path: string
  addedAt: string
}

export function TrustedFoldersSettings() {
  const { t } = useTranslation()
  const [folders, setFolders] = useState<TrustedFolder[] | null>(null)

  const load = useCallback(async () => {
    setFolders(await window.electronAPI.listTrustedFolders())
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const handleAdd = async () => {
    const path = await window.electronAPI.openFolderDialog()
    if (!path) return
    const result = await window.electronAPI.addTrustedFolder(path)
    if (result.success && result.folders) setFolders(result.folders)
    else toast.error(t('settings.permissions.trustedFoldersSaveFailed'), { description: result.error })
  }

  const handleRemove = async (path: string) => {
    const result = await window.electronAPI.removeTrustedFolder(path)
    if (result.success && result.folders) setFolders(result.folders)
    else toast.error(t('settings.permissions.trustedFoldersSaveFailed'), { description: result.error })
  }

  if (folders === null) return null

  return (
    <SettingsSection
      title={t('settings.permissions.trustedFolders')}
      description={t('settings.permissions.trustedFoldersDesc')}
      action={
        <Button variant="secondary" size="sm" onClick={() => void handleAdd()} data-testid="trusted-folders-add">
          <FolderPlus className="size-3.5" />
          {t('settings.permissions.trustedFoldersAdd')}
        </Button>
      }
    >
      <div data-testid="trusted-folders">
        <SettingsCard className="p-0">
          {folders.length === 0 ? (
            <p className="px-4 py-3 text-label-sm text-tertiary">{t('settings.permissions.trustedFoldersNone')}</p>
          ) : (
            folders.map((folder, index) => (
              <React.Fragment key={folder.path}>
                {index > 0 && <SettingsCardDivider />}
                <SettingsRow inCard label={<span className="font-mono text-mono-ui break-all">{folder.path}</span>}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleRemove(folder.path)}
                    aria-label={t('settings.permissions.trustedFoldersRemove', { path: folder.path })}
                  >
                    <X className="size-3.5" />
                  </Button>
                </SettingsRow>
              </React.Fragment>
            ))
          )}
        </SettingsCard>
      </div>
    </SettingsSection>
  )
}
