/**
 * An MCP server's details on the MCP Servers page (MCP-05, #170): the Coding Agent's expanded
 * server row. Tabs Tools (n), Resources (n), Instructions (when the server sends some) and
 * Logs (n), then the Network Timeout (15 s to 60 min).
 *
 * - Tools: each tool's name and description, its Parameters (required ones marked `*`),
 *   "Always allow" (an allow rule for the tool) and "Toggle inclusion in prompt" (a tool left
 *   out is never offered to the model and a call is refused).
 * - Resources: resource templates and resources, each with "name: description" and
 *   "Returns <MIME type>".
 * - Logs: the server's lines from the Output panel's MCP channel (stderr, connections,
 *   failures), newest first.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { formatRelative } from 'date-fns'
import { FileText, SquareFunction } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { getDateLocale } from '@nexgile/shared/i18n'
import { Switch } from '@/components/ui/switch'
import { useRoleAllows } from '@/host'
import { useKeptRead } from '@/hooks/useKeptRead'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SettingsMenuSelect } from '@/components/settings'
import { cn } from '@/lib/utils'
import {
  MCP_TIMEOUT_OPTIONS,
  type McpServerDetail,
  type McpServerLogEntry,
  type McpServerResource,
  type McpServerTool,
} from '@nexgile/shared/mcp-config/servers'
import { hostNow } from '@nexgile/ui/host-clock'

const TIMEOUT_LABEL_KEYS: Record<number, string> = {
  15: 'mcpServers.networkTimeout.options.15seconds',
  30: 'mcpServers.networkTimeout.options.30seconds',
  60: 'mcpServers.networkTimeout.options.1minute',
  300: 'mcpServers.networkTimeout.options.5minutes',
  600: 'mcpServers.networkTimeout.options.10minutes',
  900: 'mcpServers.networkTimeout.options.15minutes',
  1800: 'mcpServers.networkTimeout.options.30minutes',
  3600: 'mcpServers.networkTimeout.options.60minutes',
}

interface SchemaProperty {
  description?: string
}

function ToolRow({ tool, readOnly, onToggle, onAlwaysAllow }: {
  tool: McpServerTool
  readOnly: boolean
  onToggle: (enabled: boolean) => void
  onAlwaysAllow: (allow: boolean) => void
}) {
  const { t } = useTranslation()
  const on = tool.enabledForPrompt
  const properties = (tool.inputSchema?.properties ?? {}) as Record<string, SchemaProperty>
  const required = Array.isArray(tool.inputSchema?.required) ? tool.inputSchema!.required as string[] : []
  const params = Object.entries(properties)
  return (
    <div className="border-b border-border/50 py-2 last:border-b-0" data-testid="mcp-tool-row" data-tool={tool.name} data-enabled={on ? 'true' : 'false'}>
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <SquareFunction className={cn('size-3.5 shrink-0', on ? 'text-accent' : 'text-tertiary opacity-60')} aria-hidden />
          <span className={cn('truncate font-medium', on ? 'text-foreground' : 'text-tertiary opacity-60')} title={tool.name}>{tool.name}</span>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          {on && !readOnly && (
            <label className="flex items-center gap-1.5 text-caption text-secondary">
              <input
                type="checkbox"
                checked={tool.alwaysAllow}
                onChange={(e) => onAlwaysAllow(e.target.checked)}
                data-testid="mcp-tool-always-allow"
              />
              <span className="whitespace-nowrap">{t('mcpServers.tool.alwaysAllow')}</span>
            </label>
          )}
          <span title={t('mcpServers.tool.togglePromptInclusion')} className="flex items-center">
            <Switch
              checked={on}
              disabled={readOnly}
              onCheckedChange={onToggle}
              aria-label={`${t('mcpServers.tool.togglePromptInclusion')}: ${tool.name}`}
              data-testid="mcp-tool-prompt-toggle"
            />
          </span>
        </div>
      </div>
      {tool.description && (
        <p className={cn('mt-1 text-caption text-secondary wrap-anywhere', on ? 'opacity-80' : 'opacity-40')}>{tool.description}</p>
      )}
      {on && params.length > 0 && (
        <div className="mt-2 rounded border border-border/60 p-2 text-caption" data-testid="mcp-tool-parameters">
          <div className="mb-1 text-[0.6875rem] uppercase tracking-wide text-tertiary">{t('mcpServers.tool.parameters')}</div>
          {params.map(([name, schema]) => (
            <div key={name} className="mt-1 flex items-baseline">
              <code className="mr-2 text-foreground">
                {name}
                {required.includes(name) && <span className="text-destructive">*</span>}
              </code>
              <span className="wrap-anywhere text-secondary opacity-80">{schema?.description || t('mcpServers.tool.noDescription')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ResourceRow({ item }: { item: McpServerResource }) {
  const { t } = useTranslation()
  const uri = item.uri ?? item.uriTemplate ?? ''
  const text = item.name && item.description
    ? `${item.name}: ${item.description}`
    : item.description || item.name || t('mcpServers.tool.noDescription')
  return (
    <div className="py-1" data-testid="mcp-resource-row">
      <div className="mb-1 flex items-center gap-1.5">
        <FileText className="size-3.5 shrink-0 text-tertiary" aria-hidden />
        <span className="break-all font-medium">{uri}</span>
      </div>
      <div className="my-1 text-caption text-secondary opacity-80">{text}</div>
      <div className="text-caption">
        <span className="text-secondary opacity-80">{t('mcpServers.resource.returns')} </span>
        <code>{item.mimeType || t('mcpServers.resource.unknownType')}</code>
      </div>
    </div>
  )
}

function LogRow({ entry }: { entry: McpServerLogEntry }) {
  const { i18n } = useTranslation()
  const color = entry.level === 'error' ? 'border-destructive text-destructive'
    : entry.level === 'warn' ? 'border-info text-info'
    : 'border-success text-foreground'
  return (
    <div className={cn('border-l-2 bg-foreground/[0.03] p-2 text-label-sm', color.split(' ')[0])} data-testid="mcp-log-row" data-level={entry.level}>
      <div className={cn('mb-1 whitespace-pre-wrap break-words font-mono text-caption', color.split(' ')[1])}>{entry.message}</div>
      <div className="text-caption text-tertiary">
        {formatRelative(entry.timestamp, new Date(hostNow()), { locale: getDateLocale(i18n.resolvedLanguage ?? 'en') })}
      </div>
    </div>
  )
}

export function McpServerDetails({ workspaceId, slug, readOnlyText, refreshKey }: {
  workspaceId: string
  slug: string
  /** Why nothing here changes the settings (the declaring file belongs to another tool). */
  readOnlyText?: string
  /** Changes when the server's row changed, to read the details again. */
  refreshKey: string
}) {
  const { t } = useTranslation()
  const mayChange = useRoleAllows('mcpConfig:serverSetToolEnabled')
  const [detail, setDetail] = React.useState<McpServerDetail | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [tab, setTab] = React.useState('tools')

  // Kept: a read that got no answer because the connection dropped leaves the tools on the screen and is tried again
  const read = React.useCallback(async (workspace: string, isCurrent: () => boolean) => {
    const next = await window.electronAPI.getMcpServerDetail(workspace, slug)
    if (!isCurrent()) return
    setDetail(next)
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new `refreshKey` reads again
  }, [slug, refreshKey])
  const showFailure = React.useCallback((e: unknown, willRetry: boolean) => {
    if (!willRetry) setError(e instanceof Error ? e.message : String(e))
  }, [])
  const load = useKeptRead(workspaceId, read, showFailure)

  // New log lines show while the details are open (read once per burst of lines)
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = window.electronAPI.onOutputLogsAppended((entries) => {
      if (timer || !entries.some(entry => entry.channel === 'mcp' && entry.source === slug)) return
      timer = setTimeout(() => {
        timer = null
        void load()
      }, 300)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [load, slug])

  const act = async (action: () => Promise<{ ok: boolean; error?: string }>) => {
    try {
      const result = await action()
      if (!result.ok) toast.error(t('mcpServers.actionFailed', { name: slug }), { description: result.error })
    } catch (e) {
      toast.error(t('mcpServers.actionFailed', { name: slug }), { description: e instanceof Error ? e.message : String(e) })
    } finally {
      void load()
    }
  }

  // Switches answer at once; the saved state is read back after each change
  const patchTool = (name: string, patch: Partial<McpServerTool>) => {
    setDetail(current => current ? { ...current, tools: current.tools.map(tool => tool.name === name ? { ...tool, ...patch } : tool) } : current)
  }

  if (error) return <p className="px-1 py-2 text-caption text-destructive">{error}</p>
  if (!detail) {
    return (
      <div className="flex justify-center py-4"><Spinner className="text-sm text-tertiary" /></div>
    )
  }

  // A server's settings are the workspace's: only its owner changes them in the cloud (WEB-16, D11)
  const ownerOnly = !mayChange && !detail.settingsReadOnly
  const readOnly = detail.settingsReadOnly || ownerOnly
  const resources = detail.resources
  const timeoutValue = (MCP_TIMEOUT_OPTIONS as readonly number[]).includes(detail.timeoutSeconds) ? String(detail.timeoutSeconds) : '60'

  return (
    <div className="flex flex-col gap-3 rounded-md bg-foreground/[0.02] px-3 pb-3 text-label-sm" data-testid="mcp-server-details">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label={slug} className="mt-2">
          <TabsTrigger value="tools" data-testid="mcp-tab-tools">{t('mcpServers.tabs.tools')} ({detail.tools.length})</TabsTrigger>
          <TabsTrigger value="resources" data-testid="mcp-tab-resources">{t('mcpServers.tabs.resources')} ({resources?.length ?? 0})</TabsTrigger>
          {detail.instructions && <TabsTrigger value="instructions">{t('mcpServers.tabs.instructions')}</TabsTrigger>}
          <TabsTrigger value="logs" data-testid="mcp-tab-logs">{t('mcpServers.tabs.logs')} ({detail.logs.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="tools">
          {detail.tools.length > 0 ? (
            <div className="flex flex-col">
              {detail.tools.map(tool => (
                <ToolRow
                  key={tool.name}
                  tool={tool}
                  readOnly={readOnly}
                  onToggle={(enabled) => {
                    patchTool(tool.name, { enabledForPrompt: enabled })
                    void act(() => window.electronAPI.setMcpServerToolEnabled(workspaceId, slug, tool.name, enabled))
                  }}
                  onAlwaysAllow={(allow) => {
                    patchTool(tool.name, { alwaysAllow: allow })
                    void act(() => window.electronAPI.setMcpServerToolAlwaysAllow(workspaceId, slug, tool.name, allow))
                  }}
                />
              ))}
            </div>
          ) : (
            <p className="py-2 text-secondary">{t('mcpServers.emptyState.noTools')}</p>
          )}
        </TabsContent>
        <TabsContent value="resources">
          {resources === null ? (
            <p className="py-2 text-secondary">{t('mcpServers.emptyState.resourcesNotRunning')}</p>
          ) : resources.length > 0 ? (
            <div className="flex flex-col gap-2">
              {resources.map(item => <ResourceRow key={item.uri ?? item.uriTemplate} item={item} />)}
            </div>
          ) : (
            <p className="py-2 text-secondary">{t('mcpServers.emptyState.noResources')}</p>
          )}
        </TabsContent>
        {detail.instructions && (
          <TabsContent value="instructions">
            <p className="whitespace-pre-wrap break-words py-2 text-caption opacity-80">{detail.instructions}</p>
          </TabsContent>
        )}
        <TabsContent value="logs">
          {detail.logs.length > 0 ? (
            <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
              {detail.logs.map((entry, index) => <LogRow key={`${entry.timestamp}-${index}`} entry={entry} />)}
            </div>
          ) : (
            <p className="py-2 text-secondary">{t('mcpServers.emptyState.noLogs')}</p>
          )}
        </TabsContent>
      </Tabs>

      {readOnly ? (
        ownerOnly ? <p className="text-caption text-secondary">{t('cloud.sources.ownerOnly')}</p>
          : readOnlyText ? <p className="text-caption text-secondary">{readOnlyText}</p> : null
      ) : (
        <div className="flex flex-col gap-1.5" data-testid="mcp-network-timeout">
          <div className="flex items-center gap-3">
            <span className="shrink-0">{t('mcpServers.networkTimeout.label')}</span>
            <SettingsMenuSelect
              className="flex-1"
              aria-label={t('mcpServers.networkTimeout.label')}
              value={timeoutValue}
              options={MCP_TIMEOUT_OPTIONS.map(seconds => ({ value: String(seconds), label: t(TIMEOUT_LABEL_KEYS[seconds]!) }))}
              onValueChange={(value) => {
                setDetail(current => current ? { ...current, timeoutSeconds: Number(value) } : current)
                void act(() => window.electronAPI.setMcpServerTimeout(workspaceId, slug, Number(value)))
              }}
            />
          </div>
          <span className="text-caption text-secondary">{t('mcpServers.networkTimeout.description')}</span>
        </div>
      )}
    </div>
  )
}
