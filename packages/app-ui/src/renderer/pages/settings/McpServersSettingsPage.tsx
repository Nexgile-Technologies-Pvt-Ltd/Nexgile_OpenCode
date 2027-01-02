/**
 * McpServersSettingsPage (MCP-04, #169): "MCP Servers".
 *
 * The Coding Agent's McpView on a settings page: Enable MCP Servers (off leaves every MCP tool
 * out of both backends), the Installed MCP Servers panel (count, Refresh, Add MCP, empty state
 * with Open Folder MCP Config), one row per server (status, tool and prompt counts, Start /
 * Retry, switch, Delete with a confirmation dialog) and Edit Global MCP / Edit Folder MCP /
 * Refresh MCP Servers. A server that ran opens its Tools, Resources and Logs tabs and Network
 * Timeout (MCP-05, components/mcp/McpServerDetails.tsx); a failed one says why in plain words,
 * with Show details and Authenticate (MCP-06, components/mcp/McpServerError.tsx). Under the switch:
 * Call MCP tools as code, Load tools when needed and Enable MCP Server Creation (MCP-09). Servers come from the workspace's MCP sources (see
 * server-core/sources/mcp-servers.ts); Add MCP opens the MCP Marketplace inside this section
 * (MCP Servers stays selected in the settings navigator; the marketplace has no row of its own).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import { AlertTriangle, ChevronDown, ChevronRight, Lock, Pencil, Play, Plus, RefreshCw, RotateCw, Server, Trash2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger, Spinner } from '@nexgile/ui'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppShellContext } from '@/context/AppShellContext'
import { SettingsPage, SettingsSection, SettingsCard, SettingsToggle, SettingsMenuSelectRow } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { activeSessionIdAtom } from '@/atoms/sessions'
import { openFileFromSettings } from '@/atoms/workbench'
import { requestProjectMcpReview } from '@/atoms/project-mcp'
import { McpServerDetails } from '@/components/mcp/McpServerDetails'
import { SkillMcpServersSection } from '@/components/mcp/SkillMcpServers'
import { McpServerAuthButton, McpServerErrorPanel, serverErrorSentenceKey, useMcpServerAuth } from '@/components/mcp/McpServerError'
import { useRoleAllows, useSharedWorkspace } from '@/host'
import { summariseServerError } from '@nexgile/shared/mcp-config/server-error'
import { navigate, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { countEnabledMcpTools, isOverMcpToolsThreshold, MAX_MCP_TOOLS_THRESHOLD } from '@nexgile/shared/mcp-config/servers'
import type { McpServerRow, McpServerStatus, McpServersView } from '@nexgile/shared/mcp-config/servers'
import type { McpToolSearchMode, McpToolSettings } from '@nexgile/shared/mcp-config/tool-settings'

/** The Load tools when needed values (the shared module reads config.json, so not imported here). */
const TOOL_SEARCH_MODES: readonly McpToolSearchMode[] = ['auto', 'on', 'off']
const isToolSearchMode = (value: string): value is McpToolSearchMode => (TOOL_SEARCH_MODES as readonly string[]).includes(value)

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'mcp',
}

const STATUS_LABEL_KEYS: Record<McpServerStatus, string> = {
  connected: 'mcpServers.serverRow.statusConnected',
  connecting: 'mcpServers.serverRow.statusConnecting',
  disconnected: 'mcpServers.serverRow.statusDisconnected',
  cached: 'mcpServers.serverRow.statusCached',
  'not-started': 'mcpServers.serverRow.statusNotStarted',
  disabled: 'mcpServers.serverRow.disabled',
  'pending-approval': 'mcpServers.serverRow.pendingApproval',
  'mcp-off': 'mcpServers.serverRow.mcpOff',
}

/** The status dot: colour reinforces the status text, never replaces it. */
function statusDotClass(status: McpServerStatus): string {
  switch (status) {
    case 'connected': return 'bg-success'
    case 'cached': return 'bg-info'
    case 'connecting':
    case 'pending-approval': return 'bg-info'
    case 'disconnected': return 'bg-destructive'
    default: return 'bg-foreground/30'
  }
}

function originBadge(t: (key: string, options?: Record<string, unknown>) => string, row: McpServerRow): string {
  switch (row.origin) {
    case 'user': return t('mcpServers.origin.global')
    // A server kept in this workspace's own sources folder is a workspace server too (MCP-12)
    case 'source':
    case 'workspace': return t('mcpServers.origin.workspace')
    case 'project': return row.originTool && row.readOnly ? row.originTool : t('mcpServers.origin.folder')
    case 'plugin': return t('mcpServers.origin.plugin', { plugin: row.originDetail ?? '' })
    case 'claude-code': return t('mcpServers.origin.claudeCode')
    default: return t('mcpServers.origin.workspace')
  }
}

function readOnlyText(t: (key: string, options?: Record<string, unknown>) => string, row: McpServerRow): string | undefined {
  if (!row.readOnly) return undefined
  if (row.origin === 'plugin') return t('mcpServers.serverRow.pluginReadOnly', { plugin: row.originDetail ?? '' })
  if (row.origin === 'claude-code') return t('mcpServers.serverRow.claudeCodeReadOnly')
  return t('mcpServers.serverRow.readOnly', { file: row.originDetail ?? '', tool: row.originTool ?? '' })
}

function IconTip({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function ServerRow({ row, workspaceId, onChanged }: { row: McpServerRow; workspaceId: string; onChanged: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const lockText = readOnlyText(t, row)
  const offline = row.status === 'disabled' || row.status === 'mcp-off'
  // Tools, Resources and Logs (MCP-05): for a server that ran (running, cached or failed)
  const expandable = row.enabled && (row.status === 'connected' || row.status === 'cached' || row.status === 'disconnected')
  const [expanded, setExpanded] = React.useState(false)
  const open = expandable && expanded
  // In a cloud workspace (WEB-16, D11): editors start and retry servers; only the owner switches, reviews or deletes
  const mayStart = useRoleAllows('mcpConfig:serverStart')
  const mayToggle = useRoleAllows('mcpConfig:serverSetEnabled')
  const mayDelete = useRoleAllows('mcpConfig:serverDelete')
  const mayReview = useRoleAllows('mcpConfig:projectDecide')

  const run = async (action: () => Promise<{ ok: boolean; error?: string }>, failureKey: string) => {
    setBusy(true)
    try {
      const result = await action()
      if (!result.ok) {
        // A server that failed to start says why in plain words (MCP-06); the row keeps the raw text
        const summary = failureKey === 'mcpServers.startFailed' ? summariseServerError(result.error) : undefined
        toast.error(t(failureKey, { name: row.name }), { description: summary ? t(serverErrorSentenceKey(row, summary)) : result.error })
      }
    } catch (error) {
      toast.error(t(failureKey, { name: row.name }), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
      onChanged()
    }
  }

  const start = () => run(() => window.electronAPI.startMcpServer(workspaceId, row.slug), 'mcpServers.startFailed')
  // Authenticate (MCP-06): once signed in, the server starts again with the new credential
  const auth = useMcpServerAuth(row, workspaceId, start)
  const toggle = (enabled: boolean) => {
    // A folder's server waiting for review: switching it on opens the review (nothing starts before Approve)
    if (enabled && row.status === 'pending-approval' && row.projectRoot) {
      requestProjectMcpReview(row.projectRoot)
      return
    }
    void run(() => window.electronAPI.setMcpServerEnabled(workspaceId, row.slug, enabled), 'mcpServers.actionFailed')
  }
  const remove = () => {
    setConfirmDelete(false)
    void run(async () => {
      const result = await window.electronAPI.deleteMcpServer(workspaceId, row.slug)
      if (result.ok) toast.success(t('mcpServers.deleted', { name: row.name }))
      return result
    }, 'mcpServers.actionFailed')
  }

  return (
    <div
      className={cn(settingsUI.cardPadding, 'flex flex-col gap-2')}
      role="group"
      aria-label={row.name}
      data-testid="mcp-server-row"
      data-slug={row.slug}
      data-status={row.status}
    >
      <div className="flex items-center gap-3">
        <div className={cn('flex min-w-0 flex-1 items-center gap-2.5', offline && 'opacity-60')}>
          {expandable ? (
            <button
              type="button"
              className="-ml-1 grid size-5 shrink-0 place-items-center rounded text-tertiary hover:text-foreground"
              aria-expanded={open}
              aria-label={t(open ? 'mcpServers.serverRow.hideDetails' : 'mcpServers.serverRow.showDetails', { name: row.name })}
              onClick={() => setExpanded(!expanded)}
              data-testid="mcp-server-expand"
            >
              {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
            </button>
          ) : (
            <span className="-ml-1 size-5 shrink-0" aria-hidden />
          )}
          <span className={cn('size-2 shrink-0 rounded-full', statusDotClass(row.status))} aria-hidden />
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className={cn(settingsUI.label, 'line-clamp-2 min-w-0 wrap-anywhere')} title={row.name}>{row.name}</span>
              <McpServerAuthButton row={row} auth={auth} />
              <span
                className="shrink-0 truncate rounded border border-border/60 px-1.5 py-px text-caption uppercase tracking-wide text-tertiary"
                title={row.originDetail}
                data-testid="mcp-server-origin"
              >
                {originBadge(t, row)}
              </span>
            </div>
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-caption text-tertiary" data-testid="mcp-server-summary">
              <span data-testid="mcp-server-status">{t(STATUS_LABEL_KEYS[row.status])}</span>
              {row.isOwnSignIn && (
                <>
                  <span aria-hidden>·</span>
                  <span data-testid="mcp-server-own-sign-in">{t('mcpServers.serverRow.ownSignIn')}</span>
                </>
              )}
              {!offline && row.toolCount > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <span data-testid="mcp-server-tool-count">{t('mcpServers.serverRow.toolCount', { count: row.toolCount })}</span>
                </>
              )}
              {!offline && row.promptCount > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <span data-testid="mcp-server-prompt-count">{t('mcpServers.serverRow.promptCount', { count: row.promptCount })}</span>
                </>
              )}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {busy && <Spinner className="text-sm" />}
          {row.status === 'not-started' && mayStart && !row.isOwnSignIn && (
            <IconTip label={t('mcpServers.serverRow.startHint')}>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void start()}>
                <Play aria-hidden />
                {t('mcpServers.serverRow.start')}
              </Button>
            </IconTip>
          )}
          {row.status === 'disconnected' && mayStart && !row.isOwnSignIn && (
            <IconTip label={t('mcpServers.serverRow.retryHint')}>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void start()}>
                <RotateCw aria-hidden />
                {t('mcpServers.serverRow.retry')}
              </Button>
            </IconTip>
          )}
          {row.status === 'pending-approval' && row.projectRoot && mayReview && (
            <Button variant="secondary" size="sm" onClick={() => requestProjectMcpReview(row.projectRoot!)}>
              {t('mcpServers.serverRow.review')}
            </Button>
          )}
          {row.deletable && mayDelete ? (
            <IconTip label={t('mcpServers.serverRow.delete')}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('mcpServers.serverRow.deleteNamed', { name: row.name })}
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 aria-hidden />
              </Button>
            </IconTip>
          ) : lockText ? (
            <IconTip label={lockText}>
              <span role="img" aria-label={lockText} data-testid="mcp-server-read-only" className="grid size-8 place-items-center text-tertiary">
                <Lock className="size-3.5" aria-hidden />
              </span>
            </IconTip>
          ) : null}
          <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden />
          <IconTip label={t('mcpServers.serverRow.toggle')}>
            <span className="flex items-center">
              <Switch
                checked={row.enabled && row.status !== 'pending-approval'}
                disabled={busy || row.status === 'mcp-off' || !mayToggle}
                onCheckedChange={toggle}
                aria-label={t('mcpServers.serverRow.toggleNamed', { name: row.name })}
              />
            </span>
          </IconTip>
        </div>
      </div>
      <McpServerErrorPanel row={row} auth={auth} />
      {open && (
        <McpServerDetails
          workspaceId={workspaceId}
          slug={row.slug}
          readOnlyText={lockText}
          refreshKey={`${row.status}:${row.toolCount}:${row.cachedAt ?? 0}`}
        />
      )}
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('mcpServers.deleteDialog.title')}</DialogTitle>
            <DialogDescription>{t('mcpServers.deleteDialog.description', { serverName: row.name })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>{t('mcpServers.deleteDialog.cancel')}</Button>
            <Button variant="danger-solid" onClick={remove}>{t('mcpServers.deleteDialog.delete')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default function McpServersSettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  // Edit Folder MCP and project servers follow the session in view, else the workspace's default folder
  const sessionId = useAtomValue(activeSessionIdAtom)
  const [view, setView] = React.useState<McpServersView | null>(null)
  const [refreshing, setRefreshing] = React.useState(false)
  const [togglingAll, setTogglingAll] = React.useState(false)
  // The workspace's MCP settings are its owner's to change in the cloud (WEB-16, D11); editors may reconnect
  const mayConfigure = useRoleAllows('mcpConfig:serversSetToolSettings')
  const maySwitchAll = useRoleAllows('mcpConfig:serversSetEnabled')
  const mayRefresh = useRoleAllows('mcpConfig:serversRefresh')
  const mayAdd = useRoleAllows('mcpConfig:install')
  const mayOpenFile = useRoleAllows('mcpConfig:openFile')
  const sharedWorkspace = useSharedWorkspace()

  const load = React.useCallback(async () => {
    if (!activeWorkspaceId) return
    try {
      setView(await window.electronAPI.listMcpServers(activeWorkspaceId, sessionId ?? undefined))
    } catch (error) {
      toast.error(t('mcpServers.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [activeWorkspaceId, sessionId, t])

  React.useEffect(() => {
    void load()
  }, [load])

  React.useEffect(() => {
    if (!activeWorkspaceId) return
    const offServers = window.electronAPI.onMcpServersChanged((id) => {
      if (id === activeWorkspaceId) void load()
    })
    const offSources = window.electronAPI.onSourcesChanged((id) => {
      if (id === activeWorkspaceId) void load()
    })
    const offProject = window.electronAPI.onProjectMcpChanged((id) => {
      if (id === activeWorkspaceId) void load()
    })
    return () => {
      offServers()
      offSources()
      offProject()
    }
  }, [activeWorkspaceId, load])

  const setEnabled = async (enabled: boolean) => {
    if (!activeWorkspaceId) return
    setTogglingAll(true)
    setView(current => current ? { ...current, enabled } : current)
    try {
      await window.electronAPI.setMcpServersEnabled(activeWorkspaceId, enabled)
    } catch (error) {
      toast.error(t('mcpServers.actionFailed', { name: t('mcpServers.enableToggle.title') }), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setTogglingAll(false)
      void load()
    }
  }

  // Load tools when needed, Call MCP tools as code, Enable MCP Server Creation (MCP-09)
  const setToolSettings = async (patch: Partial<McpToolSettings>, name: string) => {
    if (!activeWorkspaceId) return
    setView(current => current ? { ...current, toolSettings: { ...current.toolSettings, ...patch } } : current)
    try {
      const toolSettings = await window.electronAPI.setMcpToolSettings(activeWorkspaceId, patch)
      setView(current => current ? { ...current, toolSettings } : current)
    } catch (error) {
      toast.error(t('mcpServers.actionFailed', { name }), { description: error instanceof Error ? error.message : String(error) })
      void load()
    }
  }

  const refresh = async () => {
    if (!activeWorkspaceId || refreshing) return
    setRefreshing(true)
    try {
      await window.electronAPI.refreshMcpServers(activeWorkspaceId, sessionId ?? undefined)
    } catch (error) {
      toast.error(t('mcpServers.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setRefreshing(false)
      void load()
    }
  }

  const openConfig = (scope: 'user' | 'project') => {
    if (!activeWorkspaceId) return
    window.electronAPI.openMcpConfigFile(activeWorkspaceId, scope, scope === 'project' ? sessionId ?? undefined : undefined)
      .then((path) => openFileFromSettings(path))
      .catch((error) => toast.error(t('mcpInstall.openFailed'), { description: error instanceof Error ? error.message : String(error) }))
  }

  const addMcp = () => navigate(routes.view.settings('mcp-marketplace'))
  const servers = view?.servers ?? []
  const mcpEnabled = view?.enabled ?? true
  // Too many tools enabled (the Coding Agent's useTooManyTools): not while a script or tool
  // search keeps the tools out of each request
  const toolCount = countEnabledMcpTools(servers)
  const tooMany = !!view && isOverMcpToolsThreshold(toolCount, view.toolSettings)

  const configButton = (icon: React.ReactNode, label: string, onClick: () => void, testId: string) => (
    <Button variant="secondary" className="h-auto min-h-10 justify-start gap-2 py-1 text-start whitespace-normal" onClick={onClick} data-testid={testId}>
      {icon}
      <span className="min-w-0">{label}</span>
    </Button>
  )

  return (
    <SettingsPage
      title={t('mcpServers.title')}
      description={t('mcpServers.description')}
      actions={<HeaderMenu route={routes.view.settings('mcp')} />}
    >
      {!activeWorkspaceId || !view ? (
        <div className="flex items-center justify-center py-12">
          <Spinner className="text-lg text-tertiary" />
        </div>
      ) : (
        <>
          <SettingsSection title={t('mcpServers.enableToggle.section')}>
            <SettingsCard>
              <SettingsToggle
                label={t('mcpServers.enableToggle.title')}
                description={t('mcpServers.enableToggle.description')}
                checked={mcpEnabled}
                disabled={togglingAll || !maySwitchAll}
                onCheckedChange={(checked) => void setEnabled(checked)}
              />
              {/* Shown whether MCP is on or off, as in the Coding Agent: a setting that is not on
                  screen cannot be found (MCP-09) */}
              <div data-testid="mcp-tool-scripting">
                <SettingsToggle
                  label={t('mcpServers.toolScripting.title')}
                  description={t('mcpServers.toolScripting.description')}
                  checked={view.toolSettings.toolScripting}
                  disabled={!mayConfigure}
                  onCheckedChange={(checked) => void setToolSettings({ toolScripting: checked }, t('mcpServers.toolScripting.title'))}
                />
              </div>
              <div data-testid="mcp-tool-search">
                <SettingsMenuSelectRow
                  label={t('mcpServers.toolSearch.title')}
                  description={t('mcpServers.toolSearch.description')}
                  value={view.toolSettings.toolSearch}
                  disabled={!mayConfigure}
                  onValueChange={(value) => {
                    if (isToolSearchMode(value)) void setToolSettings({ toolSearch: value }, t('mcpServers.toolSearch.title'))
                  }}
                  options={[
                    { value: 'auto', label: t('mcpServers.toolSearch.auto') },
                    { value: 'on', label: t('mcpServers.toolSearch.on') },
                    { value: 'off', label: t('mcpServers.toolSearch.off') },
                  ]}
                />
              </div>
              <div data-testid="mcp-server-creation">
                <SettingsToggle
                  label={t('mcpServers.serverCreation.title')}
                  description={t('mcpServers.serverCreation.description')}
                  note={t('mcpServers.serverCreation.hint')}
                  checked={view.toolSettings.serverCreation}
                  disabled={!mayConfigure}
                  onCheckedChange={(checked) => void setToolSettings({ serverCreation: checked }, t('mcpServers.serverCreation.title'))}
                />
              </div>
            </SettingsCard>
          </SettingsSection>

          {/* The panel and its actions stay when MCP is off: browsing and reading config is not running anything */}
          <SettingsSection
            title={servers.length > 0 ? t('mcpServers.installedPanel.titleCount', { count: servers.length }) : t('mcpServers.installedPanel.title')}
            action={(
              <div className="flex items-center gap-1.5">
                {mayRefresh && (
                  <IconTip label={t('mcpServers.installedPanel.refresh')}>
                    <Button
                      variant="secondary"
                      size="icon"
                      aria-label={t('mcpServers.installedPanel.refresh')}
                      aria-busy={refreshing}
                      disabled={refreshing}
                      onClick={() => void refresh()}
                    >
                      <RefreshCw className={cn(refreshing && 'animate-spin')} aria-hidden />
                    </Button>
                  </IconTip>
                )}
                {mayAdd && (
                  <Button size="sm" variant="primary" onClick={addMcp}>
                    <Plus aria-hidden />
                    {t('mcpServers.installedPanel.add')}
                  </Button>
                )}
              </div>
            )}
          >
            {!!view.fileErrors?.length && (
              <div className="mb-3 flex flex-col gap-1 rounded-md border border-info/40 bg-info/5 px-4 py-3" role="status" data-testid="mcp-file-errors">
                <span className="flex items-center gap-1.5 text-label font-medium text-info">
                  <AlertTriangle className="size-3.5" aria-hidden />
                  {t('mcpServers.fileErrors.title')}
                </span>
                {view.fileErrors.map(error => <span key={error} className="text-caption text-secondary [overflow-wrap:anywhere]">{error}</span>)}
              </div>
            )}
            {servers.length === 0 ? (
              <SettingsCard>
                <div className="flex flex-col items-center gap-2 px-6 py-8 text-center" data-testid="mcp-servers-empty">
                  <Server className="size-6 text-tertiary" aria-hidden />
                  <p className="text-label font-medium text-foreground">{t('mcpServers.installedPanel.empty')}</p>
                  {mayAdd && <p className="max-w-xs text-caption text-secondary">{t('mcpServers.installedPanel.emptyHint')}</p>}
                  <div className="mt-1 flex flex-wrap justify-center gap-2">
                    {mayAdd && (
                      <Button size="sm" variant="primary" onClick={addMcp}>
                        <Plus aria-hidden />
                        {t('mcpServers.installedPanel.add')}
                      </Button>
                    )}
                    {mayOpenFile && (
                      <Button size="sm" variant="secondary" onClick={() => openConfig('project')}>
                        {t('mcpServers.installedPanel.openFolderConfig')}
                      </Button>
                    )}
                  </div>
                </div>
              </SettingsCard>
            ) : !mcpEnabled ? (
              <SettingsCard>
                <p className="px-6 py-4 text-label text-secondary" data-testid="mcp-servers-off">{t('mcpServers.off')}</p>
              </SettingsCard>
            ) : (
              <>
                {tooMany && (
                  <div className="mb-3 flex flex-col gap-1 rounded-md border border-info/40 bg-info/5 px-4 py-3" role="status" data-testid="mcp-too-many-tools">
                    <span className="flex items-center gap-1.5 text-label font-medium text-info">
                      <AlertTriangle className="size-3.5" aria-hidden />
                      {t('mcpServers.tooManyTools.title')}
                    </span>
                    <span className="text-caption text-secondary">
                      {t('mcpServers.tooManyTools.message', {
                        tools: t('mcpServers.tooManyTools.toolsPart', { count: toolCount.enabledToolCount }),
                        servers: t('mcpServers.tooManyTools.serversPart', { count: toolCount.enabledServerCount }),
                        threshold: MAX_MCP_TOOLS_THRESHOLD,
                      })}
                    </span>
                  </div>
                )}
                <SettingsCard>
                  {servers.map(row => (
                    <ServerRow key={row.slug} row={row} workspaceId={activeWorkspaceId} onChanged={() => void load()} />
                  ))}
                </SettingsCard>
              </>
            )}
          </SettingsSection>

          {mcpEnabled && <SkillMcpServersSection workspaceId={activeWorkspaceId} />}

          {(mayOpenFile || (mcpEnabled && mayRefresh)) && (
          <SettingsSection title={t('mcpServers.configSection')}>
            <div className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-2">
              {/* A cloud workspace's runner keeps its own settings files to itself: only the folder's file opens there */}
              {!sharedWorkspace && mayOpenFile && configButton(<Pencil aria-hidden />, t('mcpServers.editGlobalMCP'), () => openConfig('user'), 'mcp-edit-global')}
              {mayOpenFile && configButton(<Pencil aria-hidden />, t('mcpServers.editFolderMCP'), () => openConfig('project'), 'mcp-edit-project')}
              {mcpEnabled && mayRefresh && configButton(<RefreshCw aria-hidden />, t('mcpServers.refreshMCP'), () => void refresh(), 'mcp-refresh-all')}
            </div>
          </SettingsSection>
          )}
        </>
      )}
    </SettingsPage>
  )
}
