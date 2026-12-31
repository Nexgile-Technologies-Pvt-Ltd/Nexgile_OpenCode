/**
 * PermissionsSettingsPage
 *
 * Unified workspace permission defaults and rules, plus clearly scoped application settings.
 * Shows both default patterns (from ~/.nexgile-opencode/permissions/default.json)
 * and custom workspace additions (from workspace permissions.json).
 *
 * Default patterns can be edited by the user in ~/.nexgile-opencode/permissions/default.json.
 * Custom patterns can be edited via workspace permissions.json file.
 */

import * as React from 'react'
import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext, useActiveWorkspace } from '@/context/AppShellContext'
import { type PermissionsConfigFile, type PermissionPreset } from '@nexgile/shared/agent/modes'
import { toast } from 'sonner'
import { ConnectorToolPermissions } from './ConnectorToolPermissions'
import { McpEnvVariablesSettings } from './McpEnvVariablesSettings'
import { TrustedFoldersSettings } from './TrustedFoldersSettings'
import { SavedPermissionRules } from './SavedPermissionRules'
import { DelegationApprovalSettings } from './DelegationApprovalSettings'
import { AutoModeSettings } from './AutoModeSettings'
import {
  PermissionsDataTable,
  type PermissionRow,
} from '@/components/info'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsMenuSelectRow,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { EditPopover, EditButton, getEditConfig } from '@/components/ui/EditPopover'
import { getDocUrl } from '@nexgile/shared/docs/doc-links'
import { routes } from '@/lib/navigate'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { AgentIgnoreSettings } from './AgentIgnoreSettings'
import { WorkspacePermissionSettings } from './WorkspacePermissionSettings'
import { useHostCapabilities, useRulesOfHost } from '@/host'
import i18n from 'i18next'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'permissions',
}

const scopeTabClassName =
  'px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'

function PermissionScopeSummary({ scope, workspaceName }: { scope: 'workspace' | 'global'; workspaceName?: string }) {
  const { t } = useTranslation()
  const isWorkspace = scope === 'workspace'

  return (
    <div className="space-y-1.5" data-testid={`${scope}-permissions-summary`}>
      <h3 className="break-words text-title font-semibold text-foreground">
        {isWorkspace ? (workspaceName || t('settings.permissions.workspaceTab')) : t('settings.permissions.allWorkspaces')}
      </h3>
      <p className="text-label leading-relaxed text-secondary">
        {t(isWorkspace ? 'settings.permissions.workspaceSummary' : 'settings.permissions.globalSummary')}
      </p>
    </div>
  )
}

/**
 * Build default permissions data from ~/.nexgile-opencode/permissions/default.json.
 * These are the Explore mode patterns that can be customized by the user.
 * Patterns can include comments which are displayed in the table.
 *
 * Note: We only show allowed patterns here. Anything not on this list is implicitly denied.
 */
function buildDefaultPermissionsData(config: PermissionsConfigFile | null): PermissionRow[] {
  if (!config) return []

  const rows: PermissionRow[] = []

  // Helper to extract pattern and comment from string or object format
  const extractPatternInfo = (item: string | { pattern: string; comment?: string }): { pattern: string; comment: string | null } => {
    if (typeof item === 'string') {
      return { pattern: item, comment: null }
    }
    return { pattern: item.pattern, comment: item.comment || null }
  }

  // Note: We don't show blockedTools here - anything not on the allowed list is implicitly denied

  // Allowed bash patterns
  config.allowedBashPatterns?.forEach((item) => {
    const { pattern, comment } = extractPatternInfo(item)
    rows.push({ access: 'allowed', type: 'bash', pattern, comment })
  })

  // Allowed MCP patterns
  config.allowedMcpPatterns?.forEach((item) => {
    const { pattern, comment } = extractPatternInfo(item)
    rows.push({ access: 'allowed', type: 'mcp', pattern, comment })
  })

  // API endpoints
  config.allowedApiEndpoints?.forEach((item) => {
    const pattern = `${item.method} ${item.path}`
    rows.push({ access: 'allowed', type: 'api', pattern, comment: item.comment || null })
  })

  // Write paths
  config.allowedWritePaths?.forEach((item) => {
    const { pattern, comment } = extractPatternInfo(item)
    rows.push({ access: 'allowed', type: 'tool', pattern: i18n.t('settings.permissions.rule.writeTo', { pattern }), comment })
  })

  return rows
}

/**
 * Build custom permissions data from workspace permissions.json.
 * These are user-added patterns that extend the defaults.
 */
function buildCustomPermissionsData(config: PermissionsConfigFile, fallbackLabels: { blockedTool: string; bashPattern: string; mcpPattern: string; apiEndpoint: string; writePath: string; rule: string }): PermissionRow[] {
  const rows: PermissionRow[] = []

  // Additional blocked tools
  config.blockedTools?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? fallbackLabels.blockedTool : (item.comment || fallbackLabels.blockedTool)
    rows.push({ access: 'blocked', type: 'tool', pattern, comment })
  })

  // Additional bash patterns
  config.allowedBashPatterns?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? fallbackLabels.bashPattern : (item.comment || fallbackLabels.bashPattern)
    rows.push({ access: 'allowed', type: 'bash', pattern, comment })
  })

  // Additional MCP patterns
  config.allowedMcpPatterns?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? fallbackLabels.mcpPattern : (item.comment || fallbackLabels.mcpPattern)
    rows.push({ access: 'allowed', type: 'mcp', pattern, comment })
  })

  // API endpoints
  config.allowedApiEndpoints?.forEach((item) => {
    const pattern = `${item.method} ${item.path}`
    rows.push({ access: 'allowed', type: 'api', pattern, comment: item.comment || fallbackLabels.apiEndpoint })
  })

  // Write paths are shown as allowed paths
  config.allowedWritePaths?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? fallbackLabels.writePath : (item.comment || fallbackLabels.writePath)
    // Show as a special "tool" type since it's about Write/Edit operations
    rows.push({ access: 'allowed', type: 'tool', pattern: i18n.t('settings.permissions.rule.writeTo', { pattern }), comment })
  })

  // Permission rules (issue #13) have their own section with Remove buttons: SavedPermissionRules

  return rows
}

export default function PermissionsSettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const activeWorkspace = useActiveWorkspace()
  // Trusted folders are the desktop's until the cloud runner offers them (WEB-02, RUN-05)
  const canTrustFolders = useHostCapabilities().isMethodAvailable('listTrustedFolders')
  // CTL-6: what sets of rules and the organisation say to this workspace
  const Rules = useRulesOfHost()?.List
  const [permissionScope, setPermissionScope] = useState<'workspace' | 'global'>('workspace')
  const scopeDescriptionId = React.useId()

  // Loading and data state
  const [isLoading, setIsLoading] = useState(true)
  const [defaultConfig, setDefaultConfig] = useState<PermissionsConfigFile | null>(null)
  const [defaultPermissionsPath, setDefaultPermissionsPath] = useState<string | null>(null)
  const [customConfig, setCustomConfig] = useState<PermissionsConfigFile | null>(null)

  // Build default permissions data from ~/.nexgile-opencode/permissions/default.json
  const defaultPermissionsData = useMemo(() => buildDefaultPermissionsData(defaultConfig), [defaultConfig])

  // Fallback labels for custom permissions (translated)
  const permissionFallbackLabels = useMemo(() => ({
    blockedTool: t("settings.permissions.customBlockedTool"),
    bashPattern: t("settings.permissions.customBashPattern"),
    mcpPattern: t("settings.permissions.customMcpPattern"),
    apiEndpoint: t("settings.permissions.customApiEndpoint"),
    writePath: t("settings.permissions.allowedWritePath"),
    rule: t("settings.permissions.customRule"),
  }), [t])

  // Workspace preset (issue #13): '' = none
  const presetValue: PermissionPreset | '' = customConfig?.preset ?? ''
  const presetOptions = useMemo(() => [
    { value: '', label: t('settings.permissions.presetNone'), description: t('settings.permissions.presetNoneDesc') },
    { value: 'strict', label: t('settings.permissions.presetStrict'), description: t('settings.permissions.presetStrictDesc') },
    { value: 'balanced', label: t('settings.permissions.presetBalanced'), description: t('settings.permissions.presetBalancedDesc') },
    { value: 'trusted', label: t('settings.permissions.presetTrusted'), description: t('settings.permissions.presetTrustedDesc') },
  ], [t])
  const handlePresetChange = async (value: string) => {
    if (!activeWorkspaceId) return
    const preset = value === '' ? null : (value as PermissionPreset)
    const result = await window.electronAPI.setPermissionPreset(activeWorkspaceId, preset)
    if (!result.success) {
      toast.error(t('settings.permissions.presetSaveFailed'), { description: result.error })
      return
    }
    setCustomConfig(await window.electronAPI.getWorkspacePermissionsConfig(activeWorkspaceId))
  }

  // Build custom permissions data from workspace permissions.json
  const customPermissionsData = useMemo(() => {
    if (!customConfig) return []
    return buildCustomPermissionsData(customConfig, permissionFallbackLabels)
  }, [customConfig, permissionFallbackLabels])

  // Load both default and workspace permissions configs
  useEffect(() => {
    let cancelled = false
    const loadPermissions = async () => {
      if (!window.electronAPI) {
        setIsLoading(false)
        return
      }

      setIsLoading(true)
      try {
        // Load default permissions (app-level) - returns both config and path
        const [{ config: defaults, path: defaultsPath }, workspace] = await Promise.all([
          window.electronAPI.getDefaultPermissionsConfig(),
          activeWorkspaceId ? window.electronAPI.getWorkspacePermissionsConfig(activeWorkspaceId) : Promise.resolve(null),
        ])
        if (cancelled) return
        setDefaultConfig(defaults)
        setDefaultPermissionsPath(defaultsPath)
        setCustomConfig(workspace)
      } catch (error) {
        console.error('Failed to load permissions:', error)
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    loadPermissions()
    return () => { cancelled = true }
  }, [activeWorkspaceId])

  // Re-read the workspace permissions.json when it changes on disk ("Always Deny"
  // on a prompt, a hand edit, Remove in Saved rules)
  useEffect(() => {
    if (!activeWorkspaceId || !window.electronAPI?.onWorkspacePermissionsChanged) return
    let cancelled = false
    const unsubscribe = window.electronAPI.onWorkspacePermissionsChanged(async (workspaceId) => {
      if (workspaceId !== activeWorkspaceId) return
      const config = await window.electronAPI.getWorkspacePermissionsConfig(activeWorkspaceId)
      if (!cancelled) setCustomConfig(config)
    })
    return () => { cancelled = true; unsubscribe() }
  }, [activeWorkspaceId])

  // Listen for default permissions changes (file watcher)
  useEffect(() => {
    if (!window.electronAPI?.onDefaultPermissionsChanged) return

    const unsubscribe = window.electronAPI.onDefaultPermissionsChanged(async () => {
      // Reload default permissions when the file changes
      const { config: defaults } = await window.electronAPI.getDefaultPermissionsConfig()
      setDefaultConfig(defaults)
    })

    return unsubscribe
  }, [])

  return (
    <SettingsPage
      title={t("settings.permissions.title")}
      description={t("settings.permissions.description")}
      actions={<HeaderMenu route={routes.view.settings('permissions')} helpFeature="permissions" />}
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Spinner className="text-lg text-tertiary" />
        </div>
      ) : (
        <>
          <Tabs
            value={activeWorkspaceId ? permissionScope : 'global'}
            onValueChange={value => setPermissionScope(value as 'workspace' | 'global')}
          >
            <TabsList aria-label={t('settings.permissions.scopeSelector')} className="max-w-full">
              <TabsTrigger value="workspace" disabled={!activeWorkspaceId} aria-label={t('settings.permissions.workspaceTab')} aria-describedby={`${scopeDescriptionId}-workspace`} className={scopeTabClassName}>
                {t('settings.permissions.workspaceTabShort')}
                <span id={`${scopeDescriptionId}-workspace`} className="sr-only">{t('settings.permissions.workspaceTabHint')}</span>
              </TabsTrigger>
              <TabsTrigger value="global" aria-label={t('settings.permissions.globalTab')} aria-describedby={`${scopeDescriptionId}-global`} className={scopeTabClassName}>
                {t('settings.permissions.globalTabShort')}
                <span id={`${scopeDescriptionId}-global`} className="sr-only">{t('settings.permissions.globalTabHint')}</span>
              </TabsTrigger>
            </TabsList>
            {activeWorkspaceId && (
              <TabsContent value="workspace" forceMount className="mt-6 data-[state=inactive]:hidden">
                <div role="region" aria-label={t('settings.permissions.workspaceScope', { name: activeWorkspace?.name ?? '' })} data-testid="workspace-permissions-scope">
                  <div className="space-y-6">
                    <PermissionScopeSummary scope="workspace" workspaceName={activeWorkspace?.name} />
                    {Rules && (
                      <SettingsSection title={t('settings.permissions.rulesHere')} description={t('settings.permissions.rulesHereDesc')}>
                        <SettingsCard divided={false} className="p-4"><Rules /></SettingsCard>
                      </SettingsSection>
                    )}
                    <WorkspacePermissionSettings key={activeWorkspaceId} workspaceId={activeWorkspaceId} />
                    {/* Preset (issue #13) */}
                    {activeWorkspaceId && (
                      <SettingsSection title={t('settings.permissions.preset')} description={t('settings.permissions.presetDesc')}>
                        <SettingsCard>
                          <div data-testid="permission-preset" data-state={presetValue || 'none'}>
                            <SettingsMenuSelectRow
                              inCard
                              label={t('settings.permissions.presetLabel')}
                              value={presetValue}
                              onValueChange={(value) => void handlePresetChange(value)}
                              options={presetOptions}
                              menuWidth={320}
                            />
                          </div>
                        </SettingsCard>
                      </SettingsSection>
                    )}

                    {/* Saved rules, e.g. from "Always Deny" on a prompt (issue #13) */}
                    {activeWorkspaceId && (
                      <SavedPermissionRules
                        workspaceId={activeWorkspaceId}
                        rules={customConfig?.rules ?? []}
                        onChanged={async () => setCustomConfig(await window.electronAPI.getWorkspacePermissionsConfig(activeWorkspaceId))}
                      />
                    )}

                    {/* Per-tool connector permissions (issue #13) */}
                    {activeWorkspaceId && <ConnectorToolPermissions workspaceId={activeWorkspaceId} />}
                    {/* Custom Permissions Section */}
                    <SettingsSection
                      title={t("settings.permissions.workspaceCustomizations")}
                      description={t("settings.permissions.workspaceCustomizationsDesc")}
                      action={
                        (() => {
                          // Get centralized edit config - all strings defined in EditPopover.tsx
                          const { context, example, displayLabel } = getEditConfig('workspace-permissions', activeWorkspace?.rootPath || '')
                          return (
                            <EditPopover
                              trigger={<EditButton />}
                              example={example}
                              context={context}
                              displayLabel={displayLabel}
                              secondaryAction={activeWorkspace ? {
                                label: t("common.editFile"),
                                filePath: `${activeWorkspace.rootPath}/permissions.json`,
                              } : undefined}
                            />
                          )
                        })()
                      }
                    >
                      <SettingsCard className="p-0">
                        {customPermissionsData.length > 0 ? (
                          <PermissionsDataTable
                            data={customPermissionsData}
                            searchable
                            maxHeight={350}
                            fullscreen
                            fullscreenTitle={t("settings.permissions.workspaceCustomizations")}
                          />
                        ) : (
                          <div className="px-6 py-8 text-center">
                            <p className="text-label text-secondary">{t("settings.permissions.noCustomPermissions")}</p>
                            <p className="mt-1 text-label-sm text-tertiary">
                              {t("settings.permissions.noCustomPermissionsDesc")}
                            </p>
                          </div>
                        )}
                      </SettingsCard>
                    </SettingsSection>
                  </div>
                </div>
              </TabsContent>
            )}
            <TabsContent value="global" forceMount className="mt-6 data-[state=inactive]:hidden">
              <div role="region" aria-label={t('settings.permissions.applicationScope')} data-testid="application-permissions-scope">
                <div className="space-y-6">
                  <PermissionScopeSummary scope="global" />
                  {/* Always allow mode switch / sub-tasks (the Coding Agent's auto-approve settings) */}
                  <AutoModeSettings />
                  <DelegationApprovalSettings />

                  {/* Trusted folders (issue #15) */}
                  {canTrustFolders && <TrustedFoldersSettings />}

                  {/* Agent ignore files (.nexgileignore, global nexgileignore) */}
                  <AgentIgnoreSettings />

                  {/* Approved variables for ${VAR} in MCP source config (issue #17); app-wide */}
                  <McpEnvVariablesSettings />

                  {/* Default Permissions Section */}
                  <SettingsSection
                    title={t("settings.permissions.defaultPermissions")}
                    description={t("settings.permissions.defaultPermissionsDesc")}
                    action={
                      // EditPopover for AI-assisted default permissions editing
                      defaultPermissionsPath ? (
                        <EditPopover
                          trigger={<EditButton />}
                          {...getEditConfig('default-permissions', defaultPermissionsPath)}
                          secondaryAction={{
                            label: t("common.editFile"),
                            filePath: defaultPermissionsPath,
                          }}
                        />
                      ) : null
                    }
                  >
                    <SettingsCard className="p-0">
                      {defaultPermissionsData.length > 0 ? (
                        <PermissionsDataTable
                          data={defaultPermissionsData}
                          searchable
                          maxHeight={350}
                          fullscreen
                          fullscreenTitle={t("settings.permissions.defaultPermissions")}
                        />
                      ) : (
                        <div className="px-6 py-8 text-center">
                          <p className="text-label text-secondary">{t("settings.permissions.noDefaultPermissions")}</p>
                          <p className="mt-1 text-label-sm text-tertiary">
                            {t("settings.permissions.noDefaultPermissionsDesc")}
                          </p>
                        </div>
                      )}
                    </SettingsCard>
                  </SettingsSection>

                </div>
              </div>
            </TabsContent>
          </Tabs>
          {/* About Section */}
          <SettingsSection title={t("settings.permissions.aboutPermissions")}>
            <SettingsCard className="px-3.5 py-3">
              <div className={settingsUI.prose}>
                <p>
                  {t("settings.permissions.aboutText1")}
                </p>
                <p>
                  {t("settings.permissions.aboutText2")}
                </p>
                <p>
                  <button
                    type="button"
                    onClick={() => window.electronAPI?.openUrl(getDocUrl('permissions'))}
                    className={settingsUI.link}
                  >
                    {t("common.learnMore")}
                  </button>
                </p>
              </div>
            </SettingsCard>
          </SettingsSection>

        </>
      )}
    </SettingsPage>
  )
}
