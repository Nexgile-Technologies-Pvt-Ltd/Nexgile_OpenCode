/**
 * PluginsSettingsPage (#62)
 *
 * Installed plugins: packages that bundle skills, sources (MCP and API), slash
 * commands and sub-agents, and activate by keyword.
 *
 * - Install a plugin from a folder (Claude Code plugin or Kiro power layout)
 * - Create a plugin with the agent (EditPopover → plugin_validate)
 * - Customize an installed plugin: on/off, activation keywords and mode,
 *   single skills/commands/agents on/off, edit with the agent, uninstall
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, ChevronRight, FolderOpen, Puzzle } from 'lucide-react'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { EditPopover, getEditConfig } from '@/components/ui/EditPopover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext, useActiveWorkspace } from '@/context/AppShellContext'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsToggle,
  SettingsMenuSelectRow,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { LoadedPlugin, PluginCustomizationPatch, PluginIssue } from '@nexgile/shared/plugins/types'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'plugins',
}

/** Installed plugins of a workspace, kept current through plugins:changed */
function usePlugins(workspaceId: string | null): { plugins: LoadedPlugin[]; isLoading: boolean; reload: () => void } {
  const [plugins, setPlugins] = React.useState<LoadedPlugin[]>([])
  const [isLoading, setIsLoading] = React.useState(true)

  const reload = React.useCallback(() => {
    if (!workspaceId) return
    window.electronAPI.listPlugins(workspaceId)
      .then(setPlugins)
      .catch((error) => console.error('Failed to load plugins:', error))
      .finally(() => setIsLoading(false))
  }, [workspaceId])

  React.useEffect(() => {
    setIsLoading(true)
    reload()
    if (!workspaceId) return
    return window.electronAPI.onPluginsChanged((changedWorkspaceId, next) => {
      if (changedWorkspaceId === workspaceId) setPlugins(next)
    })
  }, [workspaceId, reload])

  return { plugins, isLoading, reload }
}

function IssueList({ issues }: { issues: PluginIssue[] }) {
  const { t } = useTranslation()
  if (issues.length === 0) return null
  return (
    <ul className="space-y-1 text-label-sm" aria-label={t('settings.plugins.issues')}>
      {issues.map((issue, index) => (
        <li key={index} className={issue.severity === 'error' ? 'text-destructive' : 'text-secondary'}>
          {issue.file}: {issue.message}
        </li>
      ))}
    </ul>
  )
}

function InstallFromFolder({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [folder, setFolder] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [issues, setIssues] = React.useState<PluginIssue[]>([])

  const browse = async () => {
    const path = await window.electronAPI.openFolderDialog()
    if (path) setFolder(path)
  }

  const install = async () => {
    if (!folder.trim()) return
    setBusy(true)
    setIssues([])
    try {
      const result = await window.electronAPI.installPluginFromFolder(workspaceId, folder.trim())
      if (result.success) {
        toast.success(t('settings.plugins.installed', { name: result.plugin?.manifest.displayName ?? result.plugin?.name ?? '' }))
        setFolder('')
        setIssues(result.issues.filter(i => i.severity === 'error'))
      } else {
        toast.error(t('settings.plugins.installFailed'), { description: result.error })
        setIssues(result.issues)
      }
    } catch (error) {
      toast.error(t('settings.plugins.installFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn(settingsUI.cardPadding, 'space-y-2')}>
      <div className="flex items-center gap-2">
        <Input
          aria-label={t('settings.plugins.folderPath')}
          placeholder={t('settings.plugins.folderPlaceholder')}
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void install() }}
          className="flex-1"
        />
        <Button variant="secondary" onClick={() => void browse()}>
          <FolderOpen aria-hidden />
          {t('settings.plugins.browse')}
        </Button>
        <Button onClick={() => void install()} disabled={busy || !folder.trim()}>
          {busy ? <Spinner className="text-sm" /> : null}
          {t('settings.plugins.install')}
        </Button>
      </div>
      <IssueList issues={issues} />
    </div>
  )
}

/** Comma-separated keywords editor */
function KeywordsEditor({ plugin, onSave }: { plugin: LoadedPlugin; onSave: (keywords: string[] | null) => void }) {
  const { t } = useTranslation()
  const current = plugin.activation.keywords.join(', ')
  const [value, setValue] = React.useState(current)
  React.useEffect(() => setValue(current), [current])
  const dirty = value !== current
  const save = () => onSave(value.split(',').map(k => k.trim()).filter(Boolean))

  return (
    <div className={cn(settingsUI.row, 'flex items-center')}>
      <div className="flex-1 min-w-0">
        <div className={settingsUI.label}>{t('settings.plugins.keywords')}</div>
        <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap)}>{t('settings.plugins.keywordsDesc')}</p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Input
          aria-label={t('settings.plugins.keywordsFor', { name: plugin.name })}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && dirty) save() }}
          className="w-64"
        />
        <Button variant="secondary" size="sm" disabled={!dirty} onClick={save}>
          {t('common.save')}
        </Button>
        {plugin.install?.customization?.keywords !== undefined && (
          <Button variant="ghost" size="sm" onClick={() => onSave(null)}>
            {t('settings.plugins.reset')}
          </Button>
        )}
      </div>
    </div>
  )
}

function PluginCard({ plugin, workspaceId }: { plugin: LoadedPlugin; workspaceId: string }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)
  const [confirmUninstall, setConfirmUninstall] = React.useState(false)
  const title = plugin.manifest.displayName ?? plugin.name
  const customization = plugin.install?.customization

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action()
    } catch (error) {
      toast.error(t('settings.plugins.actionFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const customize = (patch: PluginCustomizationPatch) =>
    run(() => window.electronAPI.updatePluginCustomization(workspaceId, plugin.name, patch))

  const toggleIn = (list: string[] | undefined, item: string, enabled: boolean): string[] | null => {
    const next = new Set(list ?? [])
    if (enabled) next.delete(item)
    else next.add(item)
    return next.size > 0 ? Array.from(next) : null
  }

  const editConfig = getEditConfig('edit-plugin', plugin.path)
  const errorCount = plugin.issues.filter(i => i.severity === 'error').length
  const parts = [
    t('settings.plugins.countSkills', { count: plugin.skills.length }),
    t('settings.plugins.countCommands', { count: plugin.commands.length }),
    t('settings.plugins.countAgents', { count: plugin.agents.length }),
    t('settings.plugins.countSources', { count: plugin.sources.length }),
  ].join(' · ')

  return (
    <SettingsCard>
      <SettingsToggle
        label={title}
        description={[plugin.manifest.description, plugin.manifest.version ? `v${plugin.manifest.version}` : null].filter(Boolean).join(' — ') || undefined}
        note={[parts, plugin.customized ? t('settings.plugins.customized') : null, errorCount > 0 ? t('settings.plugins.problems', { count: errorCount }) : null].filter(Boolean).join(' · ')}
        checked={plugin.enabled}
        onCheckedChange={(enabled) => void run(() => window.electronAPI.setPluginEnabled(workspaceId, plugin.name, enabled))}
      />
      <div className={cn(settingsUI.cardPadding, 'flex items-center gap-2')}>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          aria-label={t('settings.plugins.detailsFor', { name: plugin.name })}
          onClick={() => setExpanded(v => !v)}
        >
          {expanded ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
          {t('settings.plugins.details')}
        </Button>
        <div className="flex-1" />
        <EditPopover
          trigger={<Button variant="secondary" size="sm">{t('settings.plugins.customizeWithAgent')}</Button>}
          context={editConfig.context}
          example={editConfig.example}
          displayLabel={editConfig.displayLabel}
          overridePlaceholder={editConfig.overridePlaceholder}
        />
        <Button variant="ghost" size="sm" onClick={() => void run(() => window.electronAPI.openPluginFolder(workspaceId, plugin.name))}>
          {t('settings.plugins.showFolder')}
        </Button>
        {confirmUninstall ? (
          <>
            <Button
              variant="danger-solid"
              size="sm"
              onClick={() => void run(async () => {
                await window.electronAPI.uninstallPlugin(workspaceId, plugin.name)
                toast.success(t('settings.plugins.uninstalled', { name: title }))
              })}
            >
              {t('settings.plugins.confirmUninstall')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmUninstall(false)}>
              {t('common.cancel')}
            </Button>
          </>
        ) : (
          <Button variant="danger" size="sm" onClick={() => setConfirmUninstall(true)}>
            {t('settings.plugins.uninstall')}
          </Button>
        )}
      </div>

      {expanded && (
        <SettingsMenuSelectRow
          label={t('settings.plugins.activation')}
          description={t('settings.plugins.activationDesc')}
          value={plugin.activation.mode}
          onValueChange={(mode) => void customize({ activation: mode as 'keyword' | 'always' | 'manual' })}
          options={[
            { value: 'keyword', label: t('settings.plugins.modeKeyword'), description: t('settings.plugins.modeKeywordDesc') },
            { value: 'always', label: t('settings.plugins.modeAlways'), description: t('settings.plugins.modeAlwaysDesc') },
            { value: 'manual', label: t('settings.plugins.modeManual'), description: t('settings.plugins.modeManualDesc') },
          ]}
        />
      )}
      {expanded && <KeywordsEditor plugin={plugin} onSave={(keywords) => void customize({ keywords })} />}

      {expanded && plugin.skills.map(skill => (
        <SettingsToggle
          key={`skill:${skill.slug}`}
          label={skill.invocationName}
          description={`${t('settings.plugins.skill')} — ${skill.description}`}
          checked={skill.enabled}
          onCheckedChange={(enabled) => void customize({ disabledSkills: toggleIn(customization?.disabledSkills, skill.slug, enabled) })}
        />
      ))}
      {expanded && plugin.commands.map(command => (
        <SettingsToggle
          key={`command:${command.name}`}
          label={command.invocationName}
          description={[t('settings.plugins.command'), command.description].filter(Boolean).join(' — ')}
          checked={command.enabled}
          onCheckedChange={(enabled) => void customize({ disabledCommands: toggleIn(customization?.disabledCommands, command.name, enabled) })}
        />
      ))}
      {expanded && plugin.agents.map(agent => (
        <SettingsToggle
          key={`agent:${agent.name}`}
          label={agent.invocationName}
          description={`${t('settings.plugins.agent')} — ${agent.description}`}
          checked={agent.enabled}
          onCheckedChange={(enabled) => void customize({ disabledAgents: toggleIn(customization?.disabledAgents, agent.name, enabled) })}
        />
      ))}
      {expanded && plugin.sources.length > 0 && (
        <div className={cn(settingsUI.cardPadding, 'space-y-1')}>
          <div className={settingsUI.label}>{t('settings.plugins.sources')}</div>
          <ul className="space-y-0.5 text-label-sm text-secondary">
            {plugin.sources.map(source => (
              <li key={source.key}>
                {source.name} ({source.type.toUpperCase()}) — {source.installed && source.workspaceSlug
                  ? t('settings.plugins.sourceInstalled', { slug: source.workspaceSlug })
                  : t('settings.plugins.sourceMissing')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {expanded && plugin.issues.length > 0 && (
        <div className={settingsUI.cardPadding}>
          <IssueList issues={plugin.issues} />
        </div>
      )}
      {expanded && (
        <div className={cn(settingsUI.cardPadding, settingsUI.descriptionSmall)}>
          {plugin.path}
        </div>
      )}
    </SettingsCard>
  )
}

export default function PluginsSettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const activeWorkspace = useActiveWorkspace()
  const { plugins, isLoading } = usePlugins(activeWorkspaceId)
  const rootPath = activeWorkspace?.rootPath || ''
  const createConfig = getEditConfig('add-plugin', rootPath)

  return (
    <SettingsPage
      title={t('settings.plugins.title')}
      description={t('settings.plugins.description')}
      actions={<HeaderMenu route={routes.view.settings('plugins')} />}
    >
      {!activeWorkspaceId ? null : (
        <>
          <SettingsSection
            title={t('settings.plugins.add')}
            description={t('settings.plugins.addDesc')}
            action={rootPath ? (
              <EditPopover
                trigger={<Button variant="secondary" size="sm">{t('settings.plugins.createWithAgent')}</Button>}
                context={createConfig.context}
                example={createConfig.example}
                displayLabel={createConfig.displayLabel}
                overridePlaceholder={createConfig.overridePlaceholder}
              />
            ) : undefined}
          >
            <SettingsCard>
              <InstallFromFolder workspaceId={activeWorkspaceId} />
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title={t('settings.plugins.installedTitle')}>
            {isLoading ? (
              <div className="flex items-center justify-center py-12">
                <Spinner className="text-lg text-tertiary" />
              </div>
            ) : plugins.length === 0 ? (
              <SettingsCard>
                <div className="px-6 py-8 text-center">
                  <Puzzle className="mx-auto mb-2 size-6 text-tertiary" aria-hidden />
                  <p className="text-label text-secondary">{t('settings.plugins.empty')}</p>
                  <p className="mt-1 text-label-sm text-tertiary">{t('settings.plugins.emptyDesc')}</p>
                </div>
              </SettingsCard>
            ) : (
              <div className="space-y-3">
                {plugins.map(plugin => (
                  <PluginCard key={plugin.name} plugin={plugin} workspaceId={activeWorkspaceId} />
                ))}
              </div>
            )}
          </SettingsSection>
        </>
      )}
    </SettingsPage>
  )
}
