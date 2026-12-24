/**
 * Per-tool connector permissions (issue #13, CW-35).
 *
 * Lists each connected MCP source's tools with Always allow / Needs approval / Blocked
 * (or the permission mode's default). A choice is saved as an `mcp` rule in the
 * source's permissions.json, so it applies in every session of the workspace.
 */

import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { summariseServerError } from '@nexgile/shared/mcp-config/server-error'
import { Spinner } from '@nexgile/ui'
import {
  SettingsCard,
  SettingsCardDivider,
  SettingsMenuSelect,
  SettingsRow,
  SettingsSection,
} from '@/components/settings'
import type { LoadedSource, McpToolWithPermission } from '../../../shared/types'
import { useRoleAllows } from '@/host'

type ToolEffect = 'allow' | 'ask' | 'deny'
type ToolChoice = ToolEffect | 'default'

interface SourceTools {
  source: LoadedSource
  loading: boolean
  error?: string
  tools: McpToolWithPermission[]
}

/** Why a source's tools are not listed: a sentence, with the transport's own words under it. */
function ToolsError({ error }: { error: string | undefined }) {
  const { t } = useTranslation()
  const summary = summariseServerError(error)
  if (!summary) return <p className="px-4 py-3 text-label-sm text-tertiary">{t('mcpServers.serverError.unknown')}</p>
  const known = summary.key !== 'unknown'
  return (
    <div className="space-y-1 px-4 py-3 text-label-sm text-tertiary wrap-anywhere">
      {known && <p>{t(`mcpServers.serverError.${summary.key}`)}</p>}
      <p className={known ? 'text-caption' : undefined}>{summary.detail}</p>
    </div>
  )
}

function SourceToolsCard({
  workspaceId,
  entry,
  onChanged,
}: {
  workspaceId: string
  entry: SourceTools
  onChanged: (toolName: string, effect: ToolEffect | null) => void
}) {
  const { t } = useTranslation()
  const slug = entry.source.config.slug

  const options = [
    // Cowork's order: Always allow, Needs approval (the permission mode decides), Always ask, Blocked
    { value: 'allow', label: t('settings.permissions.toolAlwaysAllow'), description: t('settings.permissions.toolAlwaysAllowDesc') },
    { value: 'default', label: t('settings.permissions.toolDefault'), description: t('settings.permissions.toolDefaultDesc') },
    { value: 'ask', label: t('settings.permissions.toolNeedsApproval'), description: t('settings.permissions.toolNeedsApprovalDesc') },
    { value: 'deny', label: t('settings.permissions.toolBlocked'), description: t('settings.permissions.toolBlockedDesc') },
  ]

  // A tool's permission is set for every member: the workspace's owner only, in the cloud (WEB-16, D11)
  const mayChange = useRoleAllows('sources:setToolPermission')
  const handleChange = async (toolName: string, value: string) => {
    const effect = value === 'default' ? null : (value as ToolEffect)
    const result = await window.electronAPI.setSourceToolPermission(workspaceId, slug, toolName, effect)
    if (result.success) onChanged(toolName, effect)
    else toast.error(t('settings.permissions.toolSaveFailed'), { description: result.error })
  }

  return (
    <SettingsSection title={entry.source.config.name || slug} description={t('settings.permissions.connectorToolsSourceDesc', { slug })}>
      <div data-testid={`connector-tools-${slug}`}>
      <SettingsCard className="p-0">
        {entry.loading ? (
          <div className="flex items-center justify-center py-6"><Spinner className="text-tertiary" /></div>
        ) : entry.error ? (
          <ToolsError error={entry.error} />
        ) : entry.tools.length === 0 ? (
          <p className="px-4 py-3 text-label-sm text-tertiary">{t('settings.permissions.connectorToolsNone')}</p>
        ) : (
          entry.tools.map((tool, index) => {
            const choice: ToolChoice = tool.rule ?? 'default'
            const hint = tool.effectiveRule
              ? t('settings.permissions.toolDecidedByRule', { rule: tool.effectiveRule.description })
              : tool.description
            return (
              <React.Fragment key={tool.name}>
                {index > 0 && <SettingsCardDivider />}
                <SettingsRow
                  inCard
                  label={<span className="font-mono text-mono-ui">{tool.name}</span>}
                  description={hint ? <span className="line-clamp-2">{hint}</span> : undefined}
                >
                  <div data-testid={`tool-permission-${slug}-${tool.name}`} data-state={choice}>
                    <SettingsMenuSelect
                      value={choice}
                      disabled={!mayChange}
                      onValueChange={(value) => void handleChange(tool.name, value)}
                      options={options}
                      menuWidth={260}
                      aria-label={t('settings.permissions.toolPermissionFor', { tool: tool.name })}
                    />
                  </div>
                </SettingsRow>
              </React.Fragment>
            )
          })
        )}
      </SettingsCard>
      </div>
    </SettingsSection>
  )
}

export function ConnectorToolPermissions({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [entries, setEntries] = useState<SourceTools[] | null>(null)

  const load = useCallback(async () => {
    const sources = (await window.electronAPI.getSources(workspaceId)).filter(
      (source) => source.config.type === 'mcp' && source.config.enabled !== false,
    )
    setEntries(sources.map((source) => ({ source, loading: true, tools: [] })))
    await Promise.all(sources.map(async (source) => {
      const slug = source.config.slug
      let next: Partial<SourceTools>
      try {
        const result = await window.electronAPI.getMcpTools(workspaceId, slug)
        next = result.success ? { loading: false, tools: result.tools ?? [] } : { loading: false, error: result.error }
      } catch (error) {
        next = { loading: false, error: error instanceof Error ? error.message : String(error) }
      }
      setEntries((prev) => prev?.map((entry) => entry.source.config.slug === slug ? { ...entry, ...next } : entry) ?? prev)
    }))
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  const handleChanged = (slug: string, toolName: string, effect: ToolEffect | null) => {
    setEntries((prev) => prev?.map((entry) => entry.source.config.slug !== slug ? entry : {
      ...entry,
      tools: entry.tools.map((tool) => tool.name !== toolName ? tool : { ...tool, rule: effect ?? undefined }),
    }) ?? prev)
  }

  if (entries === null) return null

  return (
    <div data-testid="connector-tool-permissions" className="space-y-6">
      <SettingsSection title={t('settings.permissions.connectorTools')} description={t('settings.permissions.connectorToolsDesc')}>
        {entries.length === 0 && (
          <SettingsCard className="px-6 py-6 text-center">
            <p className="text-label-sm text-tertiary">{t('settings.permissions.connectorToolsNoSources')}</p>
          </SettingsCard>
        )}
      </SettingsSection>
      {entries.map((entry) => (
        <SourceToolsCard
          key={entry.source.config.slug}
          workspaceId={workspaceId}
          entry={entry}
          onChanged={(toolName, effect) => handleChanged(entry.source.config.slug, toolName, effect)}
        />
      ))}
    </div>
  )
}
