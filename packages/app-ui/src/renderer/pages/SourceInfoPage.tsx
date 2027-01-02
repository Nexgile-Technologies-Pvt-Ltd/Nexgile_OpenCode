/**
 * SourceInfoPage
 *
 * Displays source details including connection info, authentication status,
 * documentation (guide.md), and metadata. View-only.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { hostNow } from '@nexgile/ui/host-clock'
import { EachMinute } from '@nexgile/ui/each-minute'
import { sourceAddressLabelKey } from '@/lib/source-address'
import { useEffect, useState, useMemo, useCallback } from 'react'
import { AlertCircle } from 'lucide-react'
import { EditPopover, EditButton, getEditConfig } from '@/components/ui/EditPopover'
import { SourceAvatar } from '@/components/ui/source-avatar'
import { deriveConnectionStatus, isSameSource, statusAfterToolsRequest, withWhoseSignIn } from '@/components/ui/source-connection-status'
import { SourceMenu } from '@/components/app-shell/SourceMenu'
import { confirmDelete } from '@/lib/confirm-delete'
import { routes, navigate } from '@/lib/navigate'
import { useNavigation } from '@/contexts/NavigationContext'
import { useAtomValue } from 'jotai'
import { sourcesAtom } from '@/atoms/sources'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { findMcpEnvReferences } from '@nexgile/shared/config/mcp-env-expansion'
import { useMcpApprovedEnvVars } from '@/hooks/useMcpApprovedEnvVars'
import {
  Info_Page,
  Info_Section,
  Info_Table,
  Info_Alert,
  Info_Markdown,
  Info_HeaderMenu,
  Info_StatePill,
  Info_TechnicalDetails,
  PermissionsDataTable,
  ToolsDataTable,
  type PermissionRow,
  type StatePillTone,
  type ToolRow,
} from '@/components/info'
import type { LoadedSource, McpToolWithPermission } from '../../shared/types'
import { buildToolsData } from '@/components/info/tool-rows'
import type { PermissionsConfigFile } from '@nexgile/shared/agent/modes'
import { summariseServerError } from '@nexgile/shared/mcp-config/server-error'
import { mcpSourceIdentity } from '@nexgile/shared/sources/managed-mcp'
import { useMcpServerAllowed } from '@/hooks/useManagedSettings'
import { projectMcpReviewsAtom, requestProjectMcpReview, reviewForProjectRoot } from '@/atoms/project-mcp'
import { EgressRefusedAlert, SourceSignInPanel, sourceHosts, useEgressCheck } from '@/components/sources/SourceSignIn'
import { sourceSignInsOfHost, useRoleAllows } from '@/host'

interface SourceInfoPageProps {
  sourceSlug: string
  workspaceId: string
  /** Optional callback when source is deleted */
  onDelete?: () => void
}

/**
 * Format timestamp to relative time
 */
function formatRelativeTime(timestamp: number | undefined, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (!timestamp) return t('common.never')

  const now = hostNow()
  const diff = now - timestamp
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(diff / 3600000)
  const days = Math.floor(diff / 86400000)

  if (minutes < 1) return t('common.justNow')
  if (minutes < 60) return t('time.minutesAgo', { count: minutes })
  if (hours < 24) return t('time.hoursAgo', { count: hours })
  return t('time.daysAgo', { count: days })
}

/**
 * Get source URL for display
 */
function getSourceUrl(source: LoadedSource): string | null {
  const { type, mcp, api, local } = source.config

  if (type === 'mcp' && mcp?.url) return mcp.url
  if (type === 'api' && api?.baseUrl) return api.baseUrl
  if (type === 'local' && local?.path) return local.path

  return null
}

/**
 * Convert permissions config to PermissionRow[] for API/local sources
 */
function buildApiPermissionsData(config: PermissionsConfigFile): PermissionRow[] {
  const rows: PermissionRow[] = []

  // Blocked Tools
  config.blockedTools?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? null : item.comment
    rows.push({ access: 'blocked', type: 'tool', pattern, comment })
  })

  // Allowed Bash Patterns
  config.allowedBashPatterns?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? null : item.comment
    rows.push({ access: 'allowed', type: 'bash', pattern, comment })
  })

  // Allowed API Endpoints
  config.allowedApiEndpoints?.forEach((item) => {
    const pattern = `${item.method} ${item.path}`
    const comment = typeof item === 'object' && 'comment' in item ? item.comment : null
    rows.push({ access: 'allowed', type: 'api', pattern, comment })
  })

  return rows
}

/**
 * Convert permissions config to PermissionRow[] for MCP sources
 */
function buildMcpPermissionsData(config: PermissionsConfigFile): PermissionRow[] {
  const rows: PermissionRow[] = []

  // Blocked Tools
  config.blockedTools?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? null : item.comment
    rows.push({ access: 'blocked', type: 'mcp', pattern, comment })
  })

  // Allowed MCP Patterns
  config.allowedMcpPatterns?.forEach((item) => {
    const pattern = typeof item === 'string' ? item : item.pattern
    const comment = typeof item === 'string' ? null : item.comment
    rows.push({ access: 'allowed', type: 'mcp', pattern, comment })
  })

  return rows
}

/**
 * Hero state pill: the source's connection status (same derivation as the list and the avatar dot)
 * as a tone + the list's plain-language label. Unknown stored statuses read as failed.
 */
function getStatePill(source: LoadedSource, localMcpEnabled: boolean, serverFailed: boolean, t: (key: string) => string): { tone: StatePillTone; label: string } {
  const status = statusAfterToolsRequest(deriveConnectionStatus(source, localMcpEnabled), serverFailed)
  switch (status) {
    case 'connected': return { tone: 'ok', label: t('sourcesList.statusConnected') }
    case 'needs_auth': return { tone: 'warn', label: t('sourcesList.statusAuthRequired') }
    case 'untested': return { tone: 'off', label: t('sourcesList.statusNotTested') }
    case 'local_disabled': return { tone: 'off', label: t('sourcesList.statusDisabled') }
    case 'own_sign_in': return { tone: 'ok', label: t('sourcesList.statusOwnSignIn') }
    default: return { tone: 'bad', label: t('sourcesList.statusDisconnected') }
  }
}

const SOURCE_TYPE_LABEL_KEYS: Record<string, string> = {
  mcp: 'sourcesList.typeMcp',
  api: 'sourcesList.typeApi',
  local: 'sourcesList.typeLocal',
}

/**
 * Get contextual description for Connection section based on source type
 */
function getConnectionDescription(source: LoadedSource, t: (key: string) => string): string {
  const { type, mcp } = source.config

  if (type === 'mcp') {
    if (mcp?.transport === 'stdio') {
      return t('sourceInfo.localCommand')
    }
    return t('sourceInfo.serverUrl')
  }
  if (type === 'api') {
    return t('sourceInfo.baseUrl')
  }
  if (type === 'local') {
    return t('sourceInfo.filesystemPath')
  }
  return t('sourceInfo.connectionDetails')
}

/**
 * Get contextual description for Permissions section based on source type
 */
function getPermissionsDescription(source: LoadedSource, t: (key: string) => string): string {
  const { type } = source.config

  if (type === 'mcp') {
    return t('sourceInfo.toolPatternsAllowed')
  }
  if (type === 'api') {
    return t('sourceInfo.apiEndpointsAllowed')
  }
  return t('sourceInfo.accessRules')
}

export default function SourceInfoPage({ sourceSlug, workspaceId, onDelete }: SourceInfoPageProps) {
  const { t } = useTranslation()
  const { leaveDeleted } = useNavigation()
  const [loaded, setSource] = useState<LoadedSource | null>(null)
  // The host knows first whose sign-in is used there (CTL-7): the workspace hears of another choice a little later
  const [whoseSignIn, setWhoseSignIn] = useState<'all' | 'own' | 'both' | null>(null)
  const source = useMemo(() => withWhoseSignIn(loaded, whoseSignIn), [loaded, whoseSignIn])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [permissionsConfig, setPermissionsConfig] = useState<PermissionsConfigFile | null>(null)
  const [mcpTools, setMcpTools] = useState<McpToolWithPermission[] | null>(null)
  const [mcpToolsLoading, setMcpToolsLoading] = useState(false)
  const [mcpToolsError, setMcpToolsError] = useState<string | null>(null)
  // The server was asked for its tools and did not give them (not: this role may not ask, or no connection to the host)
  const [mcpServerFailed, setMcpServerFailed] = useState(false)
  const [localMcpEnabled, setLocalMcpEnabled] = useState(true)
  // Approved list for ${VAR} expansion in MCP config (issue #17)
  const { settings: approvedEnv, approve: approveEnvVar } = useMcpApprovedEnvVars()
  const [toolsReloadKey, setToolsReloadKey] = useState(0)


  // Load source data
  useEffect(() => {
    let isMounted = true
    setLoading(true)
    setError(null)

    const loadSource = async () => {
      try {
        const sources = await window.electronAPI.getSources(workspaceId)

        if (!isMounted) return

        const found = sources.find((s) => s.config.slug === sourceSlug)
        if (found) {
          setSource(found)

          const config = await window.electronAPI.getSourcePermissionsConfig(workspaceId, sourceSlug)
          if (isMounted) {
            setPermissionsConfig(config)
          }
        } else {
          setError(t('sourceInfo.notFound'))
        }
      } catch (err) {
        if (!isMounted) return
        setError(err instanceof Error ? err.message : t('sourceInfo.failedToLoad'))
      } finally {
        if (isMounted) setLoading(false)
      }
    }

    loadSource()

    return () => {
      isMounted = false
    }
  }, [workspaceId, sourceSlug])

  // Follow changes made outside this page (an mcp.json edit, another window): show the new
  // config, or "not found" once the source is removed. The first value is the one loaded above.
  const workspaceSources = useAtomValue(sourcesAtom)
  const seenSourcesRef = React.useRef(workspaceSources)
  useEffect(() => {
    if (seenSourcesRef.current === workspaceSources) return
    seenSourcesRef.current = workspaceSources
    const latest = workspaceSources.find((s) => s.config.slug === sourceSlug)
    if (!latest) {
      setSource(null)
      setError(t('sourceInfo.notFound'))
      return
    }
    setError(null)
    setSource((current) => (current && isSameSource(current, latest) ? current : latest))
  }, [workspaceSources, sourceSlug, t])

  // A server a project folder declares (MCP-03): nothing connects to it before approval
  const projectMcpReviews = useAtomValue(projectMcpReviewsAtom)
  const projectMcp = source?.config.projectMcp
  const projectStatus = projectMcp ? reviewForProjectRoot(projectMcpReviews, projectMcp.projectRoot)?.status : undefined
  const projectMcpBlocked = !!projectMcp && projectStatus !== 'approved'

  // Load MCP tools when source is loaded and is MCP type
  useEffect(() => {
    setMcpServerFailed(false)
    if (!source || source.config.type !== 'mcp') {
      setMcpTools(null)
      setMcpToolsError(null)
      return
    }
    if (projectMcpBlocked) {
      setMcpTools(null)
      setMcpToolsError(t('mcpProject.toolsAfterApproval'))
      setMcpToolsLoading(false)
      return
    }

    let isMounted = true
    setMcpToolsLoading(true)
    setMcpToolsError(null)

    const loadTools = async () => {
      try {
        const result = await window.electronAPI.getMcpTools(workspaceId, sourceSlug)
        if (!isMounted) return

        if (result.success && result.tools) {
          setMcpTools(result.tools)
        } else {
          setMcpToolsError(result.error || t('sourceInfo.failedToLoadTools'))
          setMcpServerFailed(true)
        }
      } catch (err) {
        if (!isMounted) return
        setMcpToolsError(err instanceof Error ? err.message : t('sourceInfo.failedToLoadTools'))
      } finally {
        if (isMounted) setMcpToolsLoading(false)
      }
    }

    loadTools()

    return () => {
      isMounted = false
    }
  }, [source, workspaceId, sourceSlug, toolsReloadKey, projectMcpBlocked, t])

  // ${VAR} references in this source's MCP config that are not approved, so do not expand
  const unapprovedEnvRefs = useMemo(() => {
    if (!source?.config.mcp || !approvedEnv) return []
    return findMcpEnvReferences(source.config.mcp, approvedEnv.variables).filter((ref) => !ref.approved)
  }, [source, approvedEnv])
  const unapprovedEnvVars = useMemo(() => [...new Set(unapprovedEnvRefs.map((ref) => ref.variable))], [unapprovedEnvRefs])

  const handleApproveEnvVar = useCallback(async (variable: string) => {
    if (await approveEnvVar(variable)) setToolsReloadKey((key) => key + 1)
  }, [approveEnvVar])

  // Load workspace settings (for localMcpEnabled)
  useEffect(() => {
    if (!workspaceId) return
    window.electronAPI.getWorkspaceSettings(workspaceId).then((settings) => {
      if (settings) {
        setLocalMcpEnabled(settings.localMcpEnabled ?? true)
      }
    }).catch((err) => {
      console.error('[SourceInfoPage] Failed to load workspace settings:', err)
    })
  }, [workspaceId])

  // Listen for source folder changes
  useEffect(() => {
    if (!window.electronAPI?.onSourcesChanged) return

    const cleanup = window.electronAPI.onSourcesChanged((changedWorkspaceId, sources) => {
      if (changedWorkspaceId !== workspaceId) return
      const updated = sources.find((s) => s.config.slug === sourceSlug)

      if (updated) {
        setSource(updated)

        const loadPermissionsConfig = async () => {
          try {
            const config = await window.electronAPI.getSourcePermissionsConfig(workspaceId, sourceSlug)
            setPermissionsConfig(config)
          } catch (err) {
            console.error('[SourceInfoPage] Failed to reload permissions config:', err)
          }
        }
        loadPermissionsConfig()
      }
    })

    return cleanup
  }, [sourceSlug, workspaceId])

  // Compute source URL
  const sourceUrl = useMemo(() => source ? getSourceUrl(source) : null, [source])
  const localCommand = source?.config.type === 'mcp' && source.config.mcp?.transport === 'stdio'
    ? [source.config.mcp.command, ...(source.config.mcp.args ?? [])].filter(Boolean).join(' ')
    : ''

  // Build data for PermissionsDataTable
  const apiPermissionsData = useMemo(() => {
    if (!permissionsConfig || source?.config.type === 'mcp') return []
    return buildApiPermissionsData(permissionsConfig)
  }, [permissionsConfig, source])

  const mcpPermissionsData = useMemo(() => {
    if (!permissionsConfig || source?.config.type !== 'mcp') return []
    return buildMcpPermissionsData(permissionsConfig)
  }, [permissionsConfig, source])

  // Build data for ToolsDataTable
  const toolsData = useMemo(() => {
    if (!mcpTools) return []
    return buildToolsData(mcpTools, source?.config.mcpSettings?.disabledTools)
  }, [mcpTools, source])

  // Handle opening URL (website or folder)
  const handleOpenUrl = useCallback(async () => {
    if (!source || !sourceUrl) return
    if (window.electronAPI) {
      if (sourceUrl.startsWith('http://') || sourceUrl.startsWith('https://')) {
        await window.electronAPI.openUrl(sourceUrl)
      } else {
        await window.electronAPI.showInFolder(sourceUrl)
      }
    }
  }, [source, sourceUrl])

  // Handle opening source folder
  const handleOpenSourceFolder = useCallback(async () => {
    if (!source) return
    if (window.electronAPI) {
      await window.electronAPI.showInFolder(source.folderPath)
    }
  }, [source])

  // Handle deleting source (goes on to the next one of the list, preserving current filter)
  const handleDelete = useCallback(async () => {
    if (!source || !await confirmDelete(source.config.type === 'mcp' ? 'server' : 'source', source.config.name)) return
    try {
      await window.electronAPI.deleteSource(workspaceId, sourceSlug)
      toast.success(t(source.config.type === 'mcp' ? 'sourceInfo.deletedServer' : 'sourceInfo.deletedSource', { name: source.config.name }))
      leaveDeleted('source', sourceSlug)
      onDelete?.()
    } catch (err) {
      toast.error(t(source.config.type === 'mcp' ? 'sourceInfo.failedToDeleteServer' : 'sourceInfo.failedToDelete'), {
        description: err instanceof Error ? err.message : undefined,
      })
    }
  }, [source, workspaceId, sourceSlug, onDelete, leaveDeleted])

  // Handle opening in new window
  const handleOpenInNewWindow = useCallback(() => {
    window.electronAPI.openUrl(`nexgilecode://sources/source/${sourceSlug}?window=focused`)
  }, [sourceSlug])

  // "Test now": the agent's own test of the source, whose outcome is stored in it (and reaches every open page)
  const [testing, setTesting] = useState(false)
  const handleTest = useCallback(async () => {
    if (!source) return
    const { name } = source.config
    setTesting(true)
    try {
      const { status, error: reason } = await window.electronAPI.testSource(workspaceId, sourceSlug)
      if (status === 'connected') toast.success(t('sourceInfo.testConnected', { name }))
      else if (status === 'needs_auth') toast.message(t('sourceInfo.testNeedsSignIn', { name }))
      else toast.error(t('sourceInfo.connectionErrorTitle', { name }), { description: reason })
      setToolsReloadKey(key => key + 1)
    } catch (err) {
      toast.error(t('sourceInfo.connectionErrorTitle', { name }), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setTesting(false)
    }
  }, [source, workspaceId, sourceSlug, t])

  // Get source name for header
  const sourceName = source?.config.name || sourceSlug

  // Whose sign-in is used there, drawn by the host that has one for each person (CTL-7)
  const reloadTools = useCallback(() => setToolsReloadKey((key) => key + 1), [])
  const OwnSignIns = sourceSignInsOfHost()?.OfSource

  const isMcpServerAllowed = useMcpServerAllowed()
  // Managed settings (#79): an MCP server outside the organization's allow-list never connects.
  const blockedByOrganization = !!source && source.config.type === 'mcp' && !isMcpServerAllowed(mcpSourceIdentity(source))
  // A cloud workspace reaches only the hosts on its network allow-list (WEB-16): none of this on desktop, nor where the platform asks for each person (CTL-7)
  // The same plain sentence as in Settings → MCP Servers, above the transport's own words
  const mcpErrorKey = source?.config.type === 'mcp' ? summariseServerError(source.config.connectionError)?.key : undefined
  const refusedHosts = useEgressCheck(source && source.ownSignIn?.mode !== 'own' ? sourceHosts(source.config) : [])
  // Approving a variable changes every member's sessions: the workspace's owner only, in the cloud (D11)
  const mayApproveEnvVars = useRoleAllows('settings:setMcpApprovedEnvVars')
  const mayTest = useRoleAllows('sources:test') && !blockedByOrganization && !projectMcpBlocked
  const statePill = source
    ? (blockedByOrganization ? { tone: 'bad' as StatePillTone, label: t('sourcesList.statusBlockedByOrganization') }
      : refusedHosts.length > 0 ? { tone: 'bad' as StatePillTone, label: t('cloud.sources.notReachable') }
      : projectMcpBlocked ? { tone: 'warn' as StatePillTone, label: t(projectStatus === 'disabled' ? 'mcpProject.statusDisabledShort' : 'mcpProject.waitingForApproval') }
      : getStatePill(source, localMcpEnabled, mcpServerFailed, t))
    : null
  const typeLabelKey = source ? SOURCE_TYPE_LABEL_KEYS[source.config.type] : undefined
  const tagline = projectMcp ? t('mcpProject.declaredBy', { file: projectMcp.file, tool: projectMcp.tool }) : source?.config.tagline

  return (
    <Info_Page
      loading={loading}
      error={error ?? undefined}
      empty={!source && !loading && !error ? t('sourceInfo.notFound') : undefined}
    >
      {/* The name lives in the hero; the header carries the actions menu (same items as before) */}
      <Info_Page.Header
        actions={
          <Info_HeaderMenu>
            <SourceMenu
              sourceSlug={sourceSlug}
              sourceName={sourceName}
              isMcpServer={source?.config.type === 'mcp'}
              onOpenInNewWindow={handleOpenInNewWindow}
              onShowInFinder={handleOpenSourceFolder}
              onDelete={projectMcp ? undefined : handleDelete}
            />
          </Info_HeaderMenu>
        }
      />

      {source && (
        <Info_Page.Content>
          {/* Hero: mark, name, state pill, type and tagline */}
          <Info_Page.Hero
            avatar={<SourceAvatar source={source} fluid />}
            title={source.config.name}
            meta={statePill && <Info_StatePill tone={statePill.tone}>{statePill.label}</Info_StatePill>}
            // Type and tagline share one text run (mockup "MCP server · …") so a wrap never strands the dot
            tagline={[typeLabelKey ? t(typeLabelKey) : null, tagline].filter(Boolean).join(' · ') || null}
          />

          {projectMcp && (
            <Info_Alert variant={projectStatus === 'pending' ? 'info' : 'warning'} icon={<AlertCircle />} data-testid="source-project-mcp-alert">
              <Info_Alert.Title>
                {projectStatus === 'pending' ? t('mcpProject.waitingForApproval')
                  : projectStatus === 'disabled' ? t('mcpProject.statusDisabled')
                  : t('mcpProject.statusApproved')}
              </Info_Alert.Title>
              <Info_Alert.Description>
                {t(projectMcp.readOnly ? 'mcpProject.sourceReadOnlyDesc' : 'mcpProject.sourceDesc', { file: projectMcp.file, tool: projectMcp.tool, folder: projectMcp.projectRoot })}
              </Info_Alert.Description>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => requestProjectMcpReview(projectMcp.projectRoot)}>
                  {t('mcpProject.review')}
                </Button>
              </div>
            </Info_Alert>
          )}

          {blockedByOrganization && (
            <Info_Alert variant="error" icon={<AlertCircle />} data-testid="source-blocked-alert">
              <Info_Alert.Title>{t('sourceInfo.blockedByOrganizationTitle')}</Info_Alert.Title>
              <Info_Alert.Description>{t('sourceInfo.blockedByOrganizationDesc')}</Info_Alert.Description>
            </Info_Alert>
          )}

          <EgressRefusedAlert refused={refusedHosts} />

          {/* Connection error: plain banner, raw text under Technical details */}
          {source.config.connectionError && (
            <Info_Alert variant="error" icon={<AlertCircle />}>
              <Info_Alert.Title>{t('sourceInfo.connectionErrorTitle', { name: source.config.name })}</Info_Alert.Title>
              {mcpErrorKey && mcpErrorKey !== 'unknown' && (
                <Info_Alert.Description>{t(`mcpServers.serverError.${mcpErrorKey}`)}</Info_Alert.Description>
              )}
              <Info_TechnicalDetails className="mt-1.5">{source.config.connectionError.trim()}</Info_TechnicalDetails>
            </Info_Alert>
          )}

          {/* ${VAR} references that are not approved, so were not expanded (issue #17) */}
          {unapprovedEnvRefs.length > 0 && (
            <Info_Alert variant="info" icon={<AlertCircle />} data-testid="mcp-env-warning">
              <Info_Alert.Title>{t('sourceInfo.envVarsNotExpandedTitle')}</Info_Alert.Title>
              <Info_Alert.Description>
                {t('sourceInfo.envVarsNotExpandedDesc', {
                  refs: unapprovedEnvRefs.map((ref) => `\${${ref.variable}} (${ref.field})`).join(', '),
                })}
              </Info_Alert.Description>
              <div className="mt-2 flex flex-wrap gap-2">
                {mayApproveEnvVars && unapprovedEnvVars.map((variable) => (
                  <Button key={variable} variant="secondary" size="sm" onClick={() => void handleApproveEnvVar(variable)}>
                    {t('sourceInfo.approveEnvVar', { name: variable })}
                  </Button>
                ))}
                <Button variant="ghost" size="sm" onClick={() => navigate(routes.view.settings('permissions'))}>
                  {t('sourceInfo.openEnvVarSettings')}
                </Button>
              </div>
            </Info_Alert>
          )}

          {/* Disabled Warning */}
          {source.config.mcp?.transport === 'stdio' && !localMcpEnabled && (
            <Info_Alert variant="warning" icon={<AlertCircle />}>
              <Info_Alert.Title>{t('sourceInfo.sourceDisabled')}</Info_Alert.Title>
              <Info_Alert.Description>
                {t('sourceInfo.localMcpDisabled')}
              </Info_Alert.Description>
            </Info_Alert>
          )}

          {/* Sign in from the browser (the cloud's editors and owner) */}
          {OwnSignIns && <OwnSignIns slug={sourceSlug} name={sourceName} onChanged={reloadTools} onWhose={setWhoseSignIn} />}
          <SourceSignInPanel source={source} />

          {/* Connection */}
          <Info_Section
            title={t('sourceInfo.connection')}
            description={getConnectionDescription(source, t)}
            actions={
              // EditPopover for AI-assisted config.json editing with "Edit File" as secondary action
              <EditPopover
                trigger={<EditButton />}
                {...getEditConfig('source-config', source.folderPath)}
                secondaryAction={{
                  label: t('common.editFile'),
                  filePath: `${source.folderPath}/config.json`,
                }}
              />
            }
          >
            <Info_Table>
              <Info_Table.Row label={t('common.type')} value={typeLabelKey ? t(typeLabelKey) : source.config.type} />
              {sourceUrl && (
                <Info_Table.Row label={t(sourceAddressLabelKey(source.config.type))}>
                  <button
                    onClick={handleOpenUrl}
                    className="-my-1 block w-full rounded-xs py-1 text-left font-mono text-mono-ui text-foreground [overflow-wrap:anywhere] hover:underline"
                  >
                    {sourceUrl}
                  </button>
                </Info_Table.Row>
              )}
              {localCommand && (
                <Info_Table.Row label={t('sourceInfo.command')}>
                  <code className="block font-mono text-mono-ui text-foreground [overflow-wrap:anywhere]" data-testid="source-command">{localCommand}</code>
                </Info_Table.Row>
              )}
              <Info_Table.Row label={t('sourceInfo.lastTested')}>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <EachMinute>{() => formatRelativeTime(source.config.lastTestedAt, t)}</EachMinute>
                  {mayTest && (
                    <Button variant="secondary" size="sm" disabled={testing} onClick={() => { void handleTest() }}>
                      {testing ? t('sourceInfo.testing') : t('sourceInfo.testNow')}
                    </Button>
                  )}
                </span>
              </Info_Table.Row>
            </Info_Table>
          </Info_Section>

          {/* Permissions - for API and local sources */}
          {source.config.type !== 'mcp' && permissionsConfig && apiPermissionsData.length > 0 && (
            <Info_Section
              title={t('sourceInfo.permissions')}
              description={getPermissionsDescription(source, t)}
              actions={
                // EditPopover for AI-assisted permissions.json editing
                <EditPopover
                  trigger={<EditButton />}
                  {...getEditConfig('source-permissions', source.folderPath)}
                  secondaryAction={{
                    label: t('common.editFile'),
                    filePath: `${source.folderPath}/permissions.json`,
                  }}
                />
              }
            >
              <PermissionsDataTable data={apiPermissionsData} fullscreen fullscreenTitle="Permissions" />
            </Info_Section>
          )}

          {/* Tools - for MCP sources */}
          {source.config.type === 'mcp' && (
            <Info_Section
              title={t('sourceInfo.tools')}
              count={mcpTools && !mcpToolsLoading && !mcpToolsError ? toolsData.length : undefined}
              description={t('sourceInfo.toolsDesc')}
              actions={
                // EditPopover for AI-assisted tool permissions editing
                <EditPopover
                  trigger={<EditButton />}
                  {...getEditConfig('source-tool-permissions', source.folderPath)}
                  secondaryAction={{
                    label: t('common.editFile'),
                    filePath: `${source.folderPath}/permissions.json`,
                  }}
                />
              }
            >
              {projectMcpBlocked ? (
                <p className="px-3.5 py-3 text-label text-secondary" data-testid="source-project-mcp-tools">{t('mcpProject.toolsAfterApproval')}</p>
              ) : mcpToolsError && mcpToolsError !== 'Source requires authentication' ? (
                // Plain message; the raw transport error stays under Technical details (never shown twice)
                <div className="px-3.5 py-3">
                  <p className="text-label text-secondary">{t('sourceInfo.failedToLoadTools')}</p>
                  {mcpToolsError.trim() !== t('sourceInfo.failedToLoadTools') && (
                    <Info_TechnicalDetails className="mt-1">{mcpToolsError.trim()}</Info_TechnicalDetails>
                  )}
                </div>
              ) : (
                <ToolsDataTable
                  data={toolsData}
                  loading={mcpToolsLoading}
                  error={mcpToolsError ?? undefined}
                />
              )}
            </Info_Section>
          )}

          {/* Permissions - for MCP sources */}
          {source.config.type === 'mcp' && permissionsConfig && mcpPermissionsData.length > 0 && (
            <Info_Section
              title={t('sourceInfo.permissions')}
              description={getPermissionsDescription(source, t)}
              actions={
                // EditPopover for AI-assisted permissions.json editing
                <EditPopover
                  trigger={<EditButton />}
                  {...getEditConfig('source-permissions', source.folderPath)}
                  secondaryAction={{
                    label: t('common.editFile'),
                    filePath: `${source.folderPath}/permissions.json`,
                  }}
                />
              }
            >
              <PermissionsDataTable data={mcpPermissionsData} hideTypeColumn fullscreen fullscreenTitle="Permissions" />
            </Info_Section>
          )}

          {/* Documentation */}
          {source.guide?.raw && (
            <Info_Section
              title={t('sourceInfo.documentation')}
              description={t('sourceInfo.documentationDesc')}
              actions={
                // EditPopover for AI-assisted guide.md editing with "Edit File" as secondary action
                <EditPopover
                  trigger={<EditButton />}
                  {...getEditConfig('source-guide', source.folderPath)}
                  secondaryAction={{
                    label: t('common.editFile'),
                    filePath: `${source.folderPath}/guide.md`,
                  }}
                />
              }
            >
              <Info_Markdown maxHeight={540} fullscreen>
                {source.guide.raw}
              </Info_Markdown>
            </Info_Section>
          )}
        </Info_Page.Content>
      )}
    </Info_Page>
  )
}
