/**
 * AgentIgnoreSettings (E6-4)
 *
 * Settings for the agent ignore files, shown on the Permissions page:
 * - the ignore file names the agent honours in the project root
 *   (`agentIgnoreFiles`, default `.nexgileignore`), with add / remove;
 * - whether the global ignore file (`~/.nexgile-opencode/nexgileignore`) applies, and an
 *   editor for it (save, or open it in the default editor).
 */

import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  SettingsSection,
  SettingsCard,
  SettingsCardDivider,
  SettingsToggle,
  useSettingOff,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { usePlatform } from '@nexgile/ui'
import { hostShowsSavedFiles } from '@/host'
import type { AgentIgnoreSettingsView } from '../../../shared/types'
import { unlessTypedOn } from '@/hooks/useTypedOn'

export function AgentIgnoreSettings() {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  // The ignore file opens in an editor (not the in-app preview)
  const { onOpenFileExternal, onOpenFile } = usePlatform()
  const openIgnoreFile = onOpenFileExternal ?? onOpenFile
  const [view, setView] = useState<AgentIgnoreSettingsView | null>(null)
  const [newName, setNewName] = useState('')
  const [globalDraft, setGlobalDraft] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const applyView = useCallback((next: AgentIgnoreSettingsView, resetDraft: boolean) => {
    setView(next)
    if (resetDraft) setGlobalDraft(next.globalFileContent)
  }, [])

  useEffect(() => {
    let cancelled = false
    window.electronAPI?.getAgentIgnoreSettings?.()
      .then((next) => { if (!cancelled) applyView(next, true) })
      .catch((error) => console.error('Failed to load agent ignore settings:', error))
    return () => { cancelled = true }
  }, [applyView])

  const updateFiles = useCallback(async (files: string[]) => {
    try {
      applyView(await window.electronAPI.setAgentIgnoreSettings({ files }), false)
    } catch (error) {
      toast.error(t('settings.agentIgnore.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [applyView, t])

  const handleAdd = useCallback(async () => {
    const name = newName.trim()
    if (!view || !name) return
    if (view.files.includes(name)) {
      setNewName('')
      return
    }
    const before = view.files.length
    const files = [...view.files, name]
    try {
      const next = await window.electronAPI.setAgentIgnoreSettings({ files })
      applyView(next, false)
      if (next.files.length === before) {
        toast.error(t('settings.agentIgnore.invalidName'))
        return
      }
      setNewName(unlessTypedOn(newName, ''))
    } catch (error) {
      toast.error(t('settings.agentIgnore.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [applyView, newName, t, view])

  const handleRemove = useCallback((name: string) => {
    if (!view) return
    void updateFiles(view.files.filter((file) => file !== name))
  }, [updateFiles, view])

  const handleGlobalToggle = useCallback(async (globalFile: boolean) => {
    try {
      applyView(await window.electronAPI.setAgentIgnoreSettings({ globalFile }), false)
    } catch (error) {
      toast.error(t('settings.agentIgnore.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [applyView, t])

  const saveGlobalFile = useCallback(async (): Promise<AgentIgnoreSettingsView | null> => {
    setIsSaving(true)
    try {
      const next = await window.electronAPI.saveGlobalIgnoreFile(globalDraft)
      applyView(next, true)
      return next
    } catch (error) {
      toast.error(t('settings.agentIgnore.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
      return null
    } finally {
      setIsSaving(false)
    }
  }, [applyView, globalDraft, t])

  const handleSaveGlobal = useCallback(async () => {
    if (await saveGlobalFile()) toast.success(t('settings.agentIgnore.globalSaved'))
  }, [saveGlobalFile, t])

  const handleOpenGlobal = useCallback(async () => {
    if (!view) return
    // The file must exist before it can be opened in an editor
    const current = view.globalFileExists ? view : await saveGlobalFile()
    if (current) openIgnoreFile?.(current.globalFilePath)
  }, [saveGlobalFile, view, openIgnoreFile])

  if (!view) return null
  const globalDirty = globalDraft !== view.globalFileContent

  return (
    <SettingsSection
      title={t('settings.agentIgnore.title')}
      description={t('settings.agentIgnore.description')}
    >
      <SettingsCard className="p-0">
        <div className={settingsUI.cardPadding}>
          <div className={settingsUI.label}>{t('settings.agentIgnore.filesLabel')}</div>
          <p className={`${settingsUI.description} ${settingsUI.labelDescriptionGap}`}>
            {t('settings.agentIgnore.filesDescription')}
          </p>
          <ul className="mt-2 space-y-1" aria-label={t('settings.agentIgnore.filesListLabel')}>
            {view.files.length === 0 && (
              <li className={settingsUI.descriptionSmall}>{t('settings.agentIgnore.noFiles')}</li>
            )}
            {view.files.map((name) => (
              <li key={name} className="flex items-center justify-between gap-2 rounded-md px-2 py-0.5 hover:bg-fill-hover">
                <code className="text-label">{name}</code>
                {!isOff && (
                  <IconButton
                    size="sm"
                    aria-label={t('settings.agentIgnore.removeFile', { name })}
                    icon={<X className="size-3.5" />}
                    onClick={() => handleRemove(name)}
                  />
                )}
              </li>
            ))}
          </ul>
          {!isOff && (
            <form
              className="mt-2 flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void handleAdd()
              }}
            >
              <Input
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder=".gitignore"
                aria-label={t('settings.agentIgnore.newFileLabel')}
                className="h-control"
              />
              <Button type="submit" variant="secondary" disabled={!newName.trim()}>
                <Plus />
                {t('settings.agentIgnore.addFile')}
              </Button>
            </form>
          )}
        </div>
        <SettingsCardDivider />
        <SettingsToggle
          label={t('settings.agentIgnore.globalToggle')}
          description={t('settings.agentIgnore.globalToggleDescription', { path: view.globalFilePath })}
          checked={view.globalFile}
          onCheckedChange={(checked) => void handleGlobalToggle(checked)}
        />
        <SettingsCardDivider />
        <div className={settingsUI.cardPadding}>
          <div className={settingsUI.label}>{t('settings.agentIgnore.globalPatternsLabel')}</div>
          <p className={`${settingsUI.description} ${settingsUI.labelDescriptionGap}`}>
            {t('settings.agentIgnore.globalPatternsDescription')}
          </p>
          <Textarea
            value={globalDraft}
            readOnly={isOff}
            onChange={(event) => setGlobalDraft(event.target.value)}
            rows={5}
            spellCheck={false}
            placeholder={'secrets/\n*.key\n.env'}
            aria-label={t('settings.agentIgnore.globalPatternsLabel')}
            className="mt-2 font-mono text-label"
          />
          {!isOff && (
            <div className="mt-2 flex items-center justify-end gap-2">
              {/* In the browser the file is the workspace machine's own: it is edited here, no editor opens it */}
              {hostShowsSavedFiles() && (
                <Button type="button" variant="ghost" onClick={() => void handleOpenGlobal()}>
                  {t('settings.agentIgnore.openGlobal')}
                </Button>
              )}
              <Button type="button" variant="secondary" disabled={!globalDirty || isSaving} onClick={() => void handleSaveGlobal()}>
                {t('settings.agentIgnore.saveGlobal')}
              </Button>
            </div>
          )}
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}
