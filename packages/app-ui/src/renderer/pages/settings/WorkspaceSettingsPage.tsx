/**
 * WorkspaceSettingsPage
 *
 * Workspace-level settings for the active workspace.
 *
 * Settings:
 * - Identity (Name, Icon)
 * - Shortcut to the unified Permissions settings
 * - Advanced (Working directory, Local MCP servers)
 *
 * Note: AI settings (model, thinking, connection) have been moved to AiSettingsPage.
 */

import * as React from 'react'
import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button, buttonVariants } from '@/components/ui/button'
import { useAppShellContext, WORKSPACE_SETTINGS_CHANGED_EVENT } from '@/context/AppShellContext'
import { svgDataUrl } from '@/lib/svg-data-url'
import { cn } from '@/lib/utils'
import { navigate, routes } from '@/lib/navigate'
import { Spinner } from '@nexgile/ui'
import type { WorkspaceSettings, LoadedSource } from '../../../shared/types'
import { useDirectoryPicker } from '@/hooks/useDirectoryPicker'
import { useSettingsOfOthers } from '@/hooks/useSettingsOfOthers'
import { ServerDirectoryBrowser } from '@/components/ServerDirectoryBrowser'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { SourceAvatar } from '@/components/ui/source-avatar'
import { toast } from 'sonner'
import { formatAttachmentBytes, MAX_SENT_IMAGE_BYTES, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useRoleAllows } from '@/host'
import { WorkspaceLetter, WorkspaceNameRow } from './WorkspaceNameRow'

import {
  SettingsPage,
  SettingsPageState,
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsToggle,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'workspace',
}

// ============================================
// Main Component
// ============================================

/** The settings this page saves, by the words the person reads there. */
const SETTING_LABELS: Partial<Record<keyof WorkspaceSettings, string>> = {
  name: 'common.name',
  workingDirectory: 'settings.workspace.defaultWorkingDir',
  codingMode: 'settings.workspace.codingModeDefault',
  workflowsEnabled: 'settings.workspace.useWorkflows',
  localMcpEnabled: 'settings.workspace.localMcpServers',
  enabledSourceSlugs: 'settings.workspace.defaultSources',
}

export default function WorkspaceSettingsPage() {
  const { t } = useTranslation()

  // Get active workspace from context
  const appShellContext = useAppShellContext()
  const activeWorkspaceId = appShellContext.activeWorkspaceId
  const onRefreshWorkspaces = appShellContext.onRefreshWorkspaces

  // Workspace settings state
  const [wsName, setWsName] = useState('')
  const [wsIconUrl, setWsIconUrl] = useState<string | null>(null)
  const [isUploadingIcon, setIsUploadingIcon] = useState(false)
  const [workingDirectory, setWorkingDirectory] = useState('')
  const [localMcpEnabled, setLocalMcpEnabled] = useState(true)
  const [codingModeDefault, setCodingModeDefault] = useState(false)
  const [workflowsEnabled, setWorkflowsEnabled] = useState(true)
  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(true)

  // Default sources state
  const [availableSources, setAvailableSources] = useState<LoadedSource[]>([])
  const [enabledSourceSlugs, setEnabledSourceSlugs] = useState<string[]>([])
  const mayChange = useRoleAllows(RPC_CHANNELS.workspace.SETTINGS_UPDATE)

  const show = useCallback((settings: WorkspaceSettings) => {
    setWsName(settings.name || '')
    setWorkingDirectory(settings.workingDirectory || '')
    setLocalMcpEnabled(settings.localMcpEnabled ?? true)
    setCodingModeDefault(settings.codingMode === true)
    setWorkflowsEnabled(settings.workflowsEnabled ?? true)
  }, [])
  useSettingsOfOthers(activeWorkspaceId, () => {
    if (!activeWorkspaceId) return
    void window.electronAPI.getWorkspaceSettings(activeWorkspaceId).then(settings => {
      if (!settings) return
      show(settings)
      // Saved as a whole: without what somebody else switched on meanwhile it would be switched off again
      setEnabledSourceSlugs(settings.enabledSourceSlugs ?? [])
    }, () => {})
  })

  // Load workspace settings when active workspace changes
  useEffect(() => {
    const loadWorkspaceSettings = async () => {
      if (!window.electronAPI || !activeWorkspaceId) {
        setIsLoadingWorkspace(false)
        return
      }

      setIsLoadingWorkspace(true)
      try {
        const settings = await window.electronAPI.getWorkspaceSettings(activeWorkspaceId)
        if (settings) {
          show(settings)
          // Load default source slugs
          const savedSlugs = settings.enabledSourceSlugs ?? []

          // Load available sources and auto-heal stale slugs
          const sources = await window.electronAPI.getSources(activeWorkspaceId)
          setAvailableSources(sources)
          const validSlugs = new Set(sources.map(s => s.config.slug))
          const healedSlugs = savedSlugs.filter(s => validSlugs.has(s))
          setEnabledSourceSlugs(healedSlugs)

          // Persist cleaned list if stale slugs were removed. Only the workspace's owner may: anybody else only looks
          if (healedSlugs.length !== savedSlugs.length && mayChange) {
            void window.electronAPI.updateWorkspaceSetting(activeWorkspaceId, 'enabledSourceSlugs', healedSlugs).catch(() => {})
          }
        }

        // Try to load workspace icon (check common extensions)
        const ICON_EXTENSIONS = ['png', 'jpg', 'jpeg', 'svg', 'webp', 'gif']
        let iconFound = false
        for (const ext of ICON_EXTENSIONS) {
          try {
            const iconData = await window.electronAPI.readWorkspaceImage(activeWorkspaceId, `./icon.${ext}`)
            // IPC returns null for missing files - continue to next extension
            if (!iconData) {
              continue
            }
            // For SVG, wrap in data URL
            if (ext === 'svg' && !iconData.startsWith('data:')) {
              setWsIconUrl(svgDataUrl(iconData))
            } else {
              setWsIconUrl(iconData)
            }
            iconFound = true
            break
          } catch {
            // Icon not found with this extension, try next
          }
        }
        if (!iconFound) {
          setWsIconUrl(null)
        }
      } catch (error) {
        console.error('Failed to load workspace settings:', error)
      } finally {
        setIsLoadingWorkspace(false)
      }
    }

    loadWorkspaceSettings()
  }, [activeWorkspaceId, mayChange, show])

  // Subscribe to live source changes (additions/removals)
  useEffect(() => {
    if (!window.electronAPI) return
    const cleanup = window.electronAPI.onSourcesChanged((workspaceId: string, sources: LoadedSource[]) => {
      if (workspaceId !== activeWorkspaceId) return
      setAvailableSources(sources)
      // Auto-heal: remove slugs for sources that no longer exist
      const validSlugs = new Set(sources.map(s => s.config.slug))
      setEnabledSourceSlugs(prev => {
        const healed = prev.filter(s => validSlugs.has(s))
        if (healed.length !== prev.length && activeWorkspaceId && mayChange) {
          void window.electronAPI.updateWorkspaceSetting(activeWorkspaceId, 'enabledSourceSlugs', healed).catch(() => {})
        }
        return healed
      })
    })
    return cleanup
  }, [activeWorkspaceId, mayChange, show])

  // Save workspace setting
  const updateWorkspaceSetting = useCallback(
    async <K extends keyof WorkspaceSettings>(key: K, value: WorkspaceSettings[K]) => {
      if (!window.electronAPI || !activeWorkspaceId) return false

      try {
        await window.electronAPI.updateWorkspaceSetting(activeWorkspaceId, key, value)
        return true
      } catch (error) {
        const message = error instanceof Error ? error.message : t('common.unknownError')
        console.error(`Failed to save ${String(key)}:`, error)
        const label = SETTING_LABELS[key]
        toast.error(t("settings.workspace.failedToSave", { setting: label ? t(label) : String(key) }), {
          description: message,
        })
        return false
      }
    },
    [activeWorkspaceId, t]
  )

  // Workspace icon upload handler
  const handleIconUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !activeWorkspaceId || !window.electronAPI) return

    // Validate file type
    const validTypes = ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp', 'image/gif']
    if (!validTypes.includes(file.type)) {
      toast.error(t('settings.workspace.iconNotAPicture'))
      e.target.value = ''
      return
    }
    if (file.size > MAX_SENT_IMAGE_BYTES) {
      toast.error(t('settings.workspace.iconTooLarge', { size: formatAttachmentBytes(file.size), limit: formatAttachmentBytes(MAX_SENT_IMAGE_BYTES) }))
      e.target.value = ''
      return
    }

    setIsUploadingIcon(true)
    try {
      // Read file as base64
      const buffer = await file.arrayBuffer()
      const base64 = btoa(
        new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
      )

      // Determine extension from mime type
      const extMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/svg+xml': 'svg',
        'image/webp': 'webp',
        'image/gif': 'gif',
      }
      const ext = extMap[file.type] || 'png'

      // Upload to workspace
      await window.electronAPI.writeWorkspaceImage(activeWorkspaceId, `./icon.${ext}`, base64, file.type)

      // Reload the icon locally for settings display
      const iconData = await window.electronAPI.readWorkspaceImage(activeWorkspaceId, `./icon.${ext}`)
      if (iconData) {
        if (ext === 'svg' && !iconData.startsWith('data:')) {
          setWsIconUrl(svgDataUrl(iconData))
        } else {
          setWsIconUrl(iconData)
        }
      }

      // Refresh workspaces to update sidebar icon
      onRefreshWorkspaces?.()
    } catch (error) {
      console.error('Failed to upload icon:', error)
      toast.error(t('settings.workspace.iconNotSaved'), { description: error instanceof Error ? error.message : undefined })
    } finally {
      setIsUploadingIcon(false)
      // Reset the input so the same file can be selected again
      e.target.value = ''
    }
  }, [activeWorkspaceId, onRefreshWorkspaces, t])

  // Workspace settings handlers
  const handleWorkingDirectorySelected = useCallback(async (selectedPath: string) => {
    const saved = await updateWorkspaceSetting('workingDirectory', selectedPath)
    if (saved) {
      setWorkingDirectory(selectedPath)
    }
  }, [updateWorkspaceSetting])

  const {
    pickDirectory: handleChangeWorkingDirectory,
    showServerBrowser: showWdBrowser,
    serverBrowserMode: wdBrowserMode,
    cancelServerBrowser: cancelWdBrowser,
    confirmServerBrowser: confirmWdBrowser,
  } = useDirectoryPicker(handleWorkingDirectorySelected)

  const handleClearWorkingDirectory = useCallback(async () => {
    if (!window.electronAPI) return

    const saved = await updateWorkspaceSetting('workingDirectory', undefined)
    if (saved) {
      setWorkingDirectory('')
    }
  }, [updateWorkspaceSetting])

  const handleCodingModeDefaultChange = useCallback(
    async (enabled: boolean) => {
      setCodingModeDefault(enabled)
      if (!await updateWorkspaceSetting('codingMode', enabled)) setCodingModeDefault(!enabled)
    },
    [updateWorkspaceSetting]
  )

  // "Use workflows": AppShell reloads the setting (sidebar entry, /workflow-run in the composer)
  const handleWorkflowsEnabledChange = useCallback(
    async (enabled: boolean) => {
      setWorkflowsEnabled(enabled)
      if (await updateWorkspaceSetting('workflowsEnabled', enabled)) {
        window.dispatchEvent(new CustomEvent(WORKSPACE_SETTINGS_CHANGED_EVENT, { detail: { workspaceId: activeWorkspaceId } }))
      } else {
        setWorkflowsEnabled(!enabled)
      }
    },
    [updateWorkspaceSetting, activeWorkspaceId]
  )

  const handleLocalMcpEnabledChange = useCallback(
    async (enabled: boolean) => {
      setLocalMcpEnabled(enabled)
      if (!await updateWorkspaceSetting('localMcpEnabled', enabled)) setLocalMcpEnabled(!enabled)
    },
    [updateWorkspaceSetting]
  )

  const handleSourceToggle = useCallback(
    async (slug: string, checked: boolean) => {
      const newSlugs = checked
        ? [...enabledSourceSlugs, slug]
        : enabledSourceSlugs.filter(s => s !== slug)
      setEnabledSourceSlugs(newSlugs)
      // Only this switch goes back: another one may have been saved meanwhile
      if (!await updateWorkspaceSetting('enabledSourceSlugs', newSlugs)) {
        setEnabledSourceSlugs(prev => checked ? prev.filter(s => s !== slug) : prev.includes(slug) ? prev : [...prev, slug])
      }
    },
    [enabledSourceSlugs, updateWorkspaceSetting]
  )

  const headerActions = <HeaderMenu route={routes.view.settings('workspace')} helpFeature="workspaces" />

  // Show empty state if no workspace is active
  if (!activeWorkspaceId) {
    return (
      <SettingsPageState actions={headerActions}>
        <p>{t("settings.workspace.noWorkspaceSelected")}</p>
      </SettingsPageState>
    )
  }

  // Show loading state
  if (isLoadingWorkspace) {
    return (
      <SettingsPageState actions={headerActions}>
        <Spinner className="text-tertiary" />
      </SettingsPageState>
    )
  }

  return (
    <SettingsPage
      title={t("settings.workspace.workspaceSettings")}
      description={t("settings.workspace.description")}
      actions={headerActions}
    >
      {/* Workspace Info */}
      <SettingsSection title={t("settings.workspace.workspaceInfo")}>
        <SettingsCard>
          <WorkspaceNameRow
            name={wsName}
            onRename={async (name) => {
              if (!await updateWorkspaceSetting('name', name)) return
              setWsName(name)
              onRefreshWorkspaces?.()
            }}
          />
          <SettingsRow
            label={t("settings.workspace.icon")}
            action={mayChange && (
              <label className="cursor-pointer rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif"
                  onChange={handleIconUpload}
                  className="sr-only"
                  disabled={isUploadingIcon}
                />
                <span className={buttonVariants({ variant: 'secondary', size: 'md' })}>
                  {isUploadingIcon ? t("common.uploading") : t("common.change")}
                </span>
              </label>
            )}
          >
            <div
              className={cn(
                'size-6 rounded-full overflow-hidden bg-fill-hover flex items-center justify-center',
                'ring-1 ring-border'
              )}
            >
              {isUploadingIcon ? (
                <Spinner className="text-caption text-tertiary" />
              ) : wsIconUrl ? (
                <img src={wsIconUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-caption text-secondary">
                  <WorkspaceLetter name={wsName} />
                </span>
              )}
            </div>
          </SettingsRow>
          <SettingsRow
            label={t('settings.permissions.title')}
            description={t('settings.workspace.permissionsLinkDesc')}
            action={
              <Button variant="secondary" size="md" onClick={() => navigate(routes.view.settings('permissions'))}>
                {t('settings.workspace.managePermissions')}
              </Button>
            }
          />
        </SettingsCard>
      </SettingsSection>

      {/* Default Sources */}
      <SettingsSection
        title={t("settings.workspace.defaultSources")}
        description={t("settings.workspace.defaultSourcesDesc")}
      >
        {availableSources.length > 0 ? (
          <SettingsCard>
            {availableSources.map((source) => (
              <SettingsToggle
                key={source.config.slug}
                label={
                  <span className="inline-flex max-w-full items-center gap-2">
                    <SourceAvatar source={source} size="xs" />
                    <span className="min-w-0">{source.config.name}</span>
                  </span>
                }
                description={source.config.tagline}
                checked={enabledSourceSlugs.includes(source.config.slug)}
                onCheckedChange={(checked) => handleSourceToggle(source.config.slug, checked)}
              />
            ))}
          </SettingsCard>
        ) : (
          <p className="text-label text-tertiary">{t("settings.workspace.noSourcesConfigured")}</p>
        )}
      </SettingsSection>

      {/* Advanced */}
      <SettingsSection title={t("settings.workspace.advanced")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.workspace.defaultWorkingDir")}
            description={workingDirectory || t("settings.workspace.defaultWorkingDirDesc")}
            action={mayChange && (
              <div className="flex items-center gap-2">
                {workingDirectory && (
                  <Button variant="ghost" size="md" onClick={handleClearWorkingDirectory}>
                    {t("common.clear")}
                  </Button>
                )}
                <Button variant="secondary" size="md" onClick={handleChangeWorkingDirectory}>
                  {t("common.change")}
                </Button>
              </div>
            )}
          />
          <SettingsToggle
            label={t("settings.workspace.codingModeDefault")}
            description={t("settings.workspace.codingModeDefaultDesc")}
            checked={codingModeDefault}
            onCheckedChange={handleCodingModeDefaultChange}
          />
          <SettingsToggle
            label={t("settings.workspace.useWorkflows")}
            description={t("settings.workspace.useWorkflowsDesc")}
            checked={workflowsEnabled}
            onCheckedChange={handleWorkflowsEnabledChange}
          />
          <SettingsToggle
            label={t("settings.workspace.localMcpServers")}
            description={t("settings.workspace.localMcpServersDesc")}
            checked={localMcpEnabled}
            onCheckedChange={handleLocalMcpEnabledChange}
          />
        </SettingsCard>
      </SettingsSection>

      <ServerDirectoryBrowser
        open={showWdBrowser}
        mode={wdBrowserMode}
        onSelect={confirmWdBrowser}
        onCancel={cancelWdBrowser}
        initialPath={workingDirectory || undefined}
      />
    </SettingsPage>
  )
}
