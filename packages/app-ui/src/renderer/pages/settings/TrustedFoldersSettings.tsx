/**
 * Trusted folders (issue #15; KR-130, CW-41).
 *
 * Project skills, context files, agents, steering and hooks load only from a
 * trusted folder, and shell commands run there without the extra "untrusted
 * folder" prompt. Trusted folders are also connected to every session: the agent
 * may read and write in them without asking about the folder.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SettingsCard, SettingsRow, SettingsSection, useSettingOff } from '@/components/settings'
import { useHostCapabilities } from '@/host'

interface TrustedFolder {
  path: string
  addedAt: string
}

export function TrustedFoldersSettings() {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const [folders, setFolders] = useState<TrustedFolder[] | null>(null)
  const inCloud = useHostCapabilities().kind === 'web'

  const load = useCallback(async () => {
    setFolders(await window.electronAPI.listTrustedFolders())
  }, [])

  useEffect(() => {
    void load()
    return window.electronAPI.onTrustChanged?.(() => void load())
  }, [load])

  /** The list after a change, or why it was refused: in the cloud a folder that is no connected repository throws. */
  const save = async (change: () => ReturnType<typeof window.electronAPI.addTrustedFolder>) => {
    try {
      const result = await change()
      if (!result.success || !result.folders) throw new Error(result.error ?? '')
      setFolders(result.folders)
    } catch (err) {
      toast.error(t('settings.permissions.trustedFoldersSaveFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleAdd = async () => {
    const path = await window.electronAPI.openFolderDialog()
    if (!path) return
    await save(() => window.electronAPI.addTrustedFolder(path))
  }

  const handleRemove = async (path: string) => {
    await save(() => window.electronAPI.removeTrustedFolder(path))
  }

  if (folders === null) return null

  return (
    <SettingsSection
      title={t('settings.permissions.trustedFolders')}
      description={t(inCloud ? 'settings.permissions.trustedFoldersDescCloud' : 'settings.permissions.trustedFoldersDesc')}
      action={!isOff && (
        <Button variant="secondary" size="sm" onClick={() => void handleAdd()} data-testid="trusted-folders-add">
          <FolderPlus className="size-3.5" />
          {t('settings.permissions.trustedFoldersAdd')}
        </Button>
      )}
    >
      <div data-testid="trusted-folders">
        <SettingsCard className="p-0" divided={false}>
          {folders.length === 0 ? (
            <p className="px-4 py-3 text-label-sm text-tertiary">{t('settings.permissions.trustedFoldersNone')}</p>
          ) : (
            // Six 3.5rem rows fit in the viewport; longer lists scroll inside the card.
            <ul aria-label={t('settings.permissions.trustedFolders')} tabIndex={0} className="max-h-[21rem] overflow-y-auto overscroll-contain -outline-offset-2">
              {folders.map(folder => (
                <li key={folder.path} className="h-14 border-b border-separator last:border-b-0">
                  <SettingsRow inCard className="h-full min-h-0" label={<span className="block truncate font-mono text-mono-ui" title={folder.path}>{folder.path}</span>}>
                    {!isOff && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleRemove(folder.path)}
                        aria-label={t('settings.permissions.trustedFoldersRemove', { path: folder.path })}
                      >
                        <X className="size-3.5" />
                      </Button>
                    )}
                  </SettingsRow>
                </li>
              ))}
            </ul>
          )}
        </SettingsCard>
      </div>
    </SettingsSection>
  )
}
