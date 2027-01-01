/**
 * PluginsSettingsPage (#62)
 *
 * Installed plugins: packages that bundle skills, sources (MCP and API), slash
 * commands and sub-agents, and activate by keyword.
 *
 * - Install a plugin from a GitHub URL or Git repository, an uploaded .zip /
 *   .plugin file, or a folder (Claude Code plugin or Kiro power layout) (#63)
 * - Check installed plugins for updates and update them (#63)
 * - Browse the directory (Settings › Directory) for plugins and connectors (#63)
 * - Create a plugin with the agent (EditPopover → plugin_validate)
 * - Every install is security scanned; findings are reviewed before the
 *   install completes, and the report stays on the plugin's details (#66).
 *   The same installers take a standalone skill (a folder with SKILL.md).
 * - Customize an installed plugin: on/off, activation keywords and mode,
 *   single skills/commands/agents on/off, edit with the agent, uninstall
 * - Sync skills and plugins with Claude Code continuously (#65)
 * - Plugins from a marketplace name it; after the marketplace is removed the
 *   plugin stays installed and is marked (#64)
 * - What the organisation allows, its list with Install, and why a plugin is off (CTL-14)
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, ChevronRight, FolderOpen, Puzzle, RefreshCw, ShieldAlert, Store, Upload } from 'lucide-react'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { EditPopover, getEditConfig } from '@/components/ui/EditPopover'
import { Button } from '@/components/ui/button'
import { useHostCapabilities } from '@/host'
import { Input } from '@/components/ui/input'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext, useActiveWorkspace } from '@/context/AppShellContext'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsToggle,
  useSettingOff,
  SettingsMenuSelectRow,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { LoadedPlugin, PluginCustomizationPatch, PluginInstallResult, PluginIssue } from '@nexgile/shared/plugins/types'
import { openDirectory } from '@/lib/directory-navigation'
import { ClaudeCodeSyncSection } from './ClaudeCodeSyncSection'
import { OrganizationPluginsSection, useOrganizationPlugins } from './OrganizationPluginsSection'
import { heldBackText } from './plugin-held-back'
import { ScanFindings, ScanSummary, SecurityReviewDialog, useOverrideAllowed, useReviewedInstall } from '@/components/settings/SecurityScanReview'
import { unlessTypedOn } from '@/hooks/useTypedOn'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'plugins',
}

/** Largest plugin file the app uploads (the server checks it again) */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024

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
  const feedback = useInstallFeedback()
  const reviewed = useReviewedInstall<PluginInstallResult>()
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
      const path = folder.trim()
      const result = await reviewed.install(acceptScan =>
        window.electronAPI.installPluginFromFolder(workspaceId, path, acceptScan ? { acceptScan } : undefined))
      setIssues(feedback(result))
      if (result?.success) setFolder(unlessTypedOn(folder, ''))
    } catch (error) {
      toast.error(t('settings.plugins.installFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn(settingsUI.cardPadding, 'space-y-2')}>
      <div className={settingsUI.label}>{t('settings.plugins.fromFolder')}</div>
      <div className="flex items-center gap-2">
        <Input
          aria-label={t('settings.plugins.folderPath')}
          placeholder={t('settings.plugins.folderPlaceholder')}
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          enterKeyHint="done"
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
      {reviewed.dialog}
    </div>
  )
}

/**
 * Show the outcome of an install in a toast and return the issues worth
 * listing. A null result is an install the user cancelled at the security review.
 */
function useInstallFeedback() {
  const { t } = useTranslation()
  return React.useCallback((result: PluginInstallResult | null): PluginIssue[] => {
    if (!result) {
      toast(t('settings.plugins.installCancelled'))
      return []
    }
    if (result.success && result.kind === 'skill') {
      toast.success(t('settings.plugins.installedSkill', { name: result.skill?.name ?? '' }))
      return []
    }
    if (result.success) {
      toast.success(t('settings.plugins.installed', { name: result.plugin?.manifest.displayName ?? result.plugin?.name ?? '' }))
      return result.issues.filter(i => i.severity === 'error')
    }
    toast.error(t('settings.plugins.installFailed'), { description: result.error })
    return result.issues
  }, [t])
}

/** Install from a GitHub URL, a clone URL or a local repository (KR-122) */
function InstallFromRepository({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const feedback = useInstallFeedback()
  const reviewed = useReviewedInstall<PluginInstallResult>()
  const [url, setUrl] = React.useState('')
  const [folder, setFolder] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [issues, setIssues] = React.useState<PluginIssue[]>([])

  const install = async () => {
    if (!url.trim()) return
    setBusy(true)
    setIssues([])
    try {
      const repository = url.trim()
      const path = folder.trim() || undefined
      const result = await reviewed.install(acceptScan =>
        window.electronAPI.installPluginFromGit(workspaceId, repository, path || acceptScan ? { path, acceptScan } : undefined))
      setIssues(feedback(result))
      if (result?.success) {
        setUrl(unlessTypedOn(url, ''))
        setFolder(unlessTypedOn(folder, ''))
      }
    } catch (error) {
      toast.error(t('settings.plugins.installFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn(settingsUI.cardPadding, 'space-y-2')}>
      <div className={settingsUI.label}>{t('settings.plugins.fromRepository')}</div>
      <div className="flex items-center gap-2">
        <Input
          aria-label={t('settings.plugins.repositoryUrl')}
          placeholder={t('settings.plugins.repositoryPlaceholder')}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter') void install() }}
          className="flex-1"
        />
        <Input
          aria-label={t('settings.plugins.repositoryFolder')}
          placeholder={t('settings.plugins.repositoryFolderPlaceholder')}
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter') void install() }}
          className="w-40"
        />
        <Button aria-label={t('settings.plugins.installFromRepository')} onClick={() => void install()} disabled={busy || !url.trim()}>
          {busy ? <Spinner className="text-sm" /> : null}
          {t('settings.plugins.install')}
        </Button>
      </div>
      <p className={settingsUI.descriptionSmall}>{t('settings.plugins.repositoryHint')}</p>
      <IssueList issues={issues} />
      {reviewed.dialog}
    </div>
  )
}

/** Read a picked file as base64 (without the data: prefix) */
function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result ?? '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'))
    reader.readAsDataURL(file)
  })
}

/** Upload a .zip / .plugin file (CW-26) */
function UploadPluginFile({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const feedback = useInstallFeedback()
  const reviewed = useReviewedInstall<PluginInstallResult>()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [busy, setBusy] = React.useState(false)
  const [issues, setIssues] = React.useState<PluginIssue[]>([])

  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setIssues([])
    try {
      if (file.size > MAX_UPLOAD_BYTES) throw new Error(t('settings.plugins.uploadTooLarge', { size: MAX_UPLOAD_BYTES / 1024 / 1024 }))
      // Kept for "Install anyway", which sends the same file again with the reviewed scan
      const base64 = await readFileAsBase64(file)
      const result = await reviewed.install(acceptScan =>
        window.electronAPI.installPluginFromArchive(workspaceId, file.name, base64, acceptScan ? { acceptScan } : undefined))
      setIssues(feedback(result))
    } catch (error) {
      toast.error(t('settings.plugins.installFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className={cn(settingsUI.cardPadding, 'space-y-2')}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className={settingsUI.label}>{t('settings.plugins.fromFile')}</div>
          <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap)}>{t('settings.plugins.fromFileDesc')}</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".zip,.plugin"
          aria-label={t('settings.plugins.pluginFile')}
          className="hidden"
          onChange={(e) => void upload(e.target.files?.[0])}
        />
        <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={busy}>
          {busy ? <Spinner className="text-sm" /> : <Upload aria-hidden />}
          {t('settings.plugins.uploadFile')}
        </Button>
      </div>
      <IssueList issues={issues} />
      {reviewed.dialog}
    </div>
  )
}

/** Where an installed plugin came from, for its card */
function describeSource(plugin: LoadedPlugin, t: (key: string, options?: Record<string, unknown>) => string): string | null {
  const source = plugin.install?.source
  if (!source) return null
  switch (source.type) {
    case 'git': {
      const repo = source.url.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/i)
      const label = (repo ? `${repo[1]}/${repo[2]}` : source.url) + (source.path ? `/${source.path}` : '')
      return t('settings.plugins.sourceGit', { repo: label, commit: source.commit?.slice(0, 7) ?? '' })
    }
    case 'local': return t('settings.plugins.sourceLocal')
    case 'upload': return t('settings.plugins.sourceUpload', { file: source.fileName })
    case 'created': return t('settings.plugins.sourceCreated')
    case 'claude-code': return t('settings.plugins.sourceClaudeCode', { id: source.id })
    case 'organization': return t('settings.plugins.organization.source', { organization: source.organization })
    // Marketplace plugins are described by marketplaceNote
    default: return null
  }
}

/** Marketplace ids with their names, or null while loading (#64) */
type MarketplaceNames = Map<string, string> | null

/** The marketplace a plugin came from: its own folder in the marketplace, or a catalog entry of it */
function pluginMarketplace(plugin: LoadedPlugin): { id: string; name: string } | null {
  const source = plugin.install?.source
  if (source?.type === 'marketplace') return { id: source.marketplace, name: source.marketplaceName ?? source.marketplace }
  const registryId = plugin.install?.catalog?.registryId
  if (registryId?.startsWith('marketplace:')) {
    const id = registryId.slice('marketplace:'.length)
    return { id, name: id }
  }
  return null
}

/** "From marketplace X", or a mark that the marketplace was removed (the plugin stays installed) */
function marketplaceNote(
  plugin: LoadedPlugin,
  marketplaces: MarketplaceNames,
  t: (key: string, options?: Record<string, unknown>) => string,
): { text: string; removed: boolean } | null {
  const origin = pluginMarketplace(plugin)
  if (!origin) return null
  if (marketplaces && !marketplaces.has(origin.id)) {
    return { text: t('settings.plugins.marketplaceRemoved', { name: origin.name }), removed: true }
  }
  return { text: t('settings.plugins.sourceMarketplace', { name: marketplaces?.get(origin.id) ?? origin.name }), removed: false }
}

/** Comma-separated keywords editor */
function KeywordsEditor({ plugin, onSave }: { plugin: LoadedPlugin; onSave: (keywords: string[] | null) => void }) {
  const { t } = useTranslation()
  const isOff = useSettingOff()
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
          readOnly={isOff}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter' && dirty) save() }}
          className="w-64"
        />
        {!isOff && (
          <Button variant="secondary" size="sm" disabled={!dirty} onClick={save}>
            {t('common.save')}
          </Button>
        )}
        {!isOff && plugin.install?.customization?.keywords !== undefined && (
          <Button variant="ghost" size="sm" onClick={() => onSave(null)}>
            {t('settings.plugins.reset')}
          </Button>
        )}
      </div>
    </div>
  )
}

function PluginCard({ plugin, workspaceId, marketplaces }: { plugin: LoadedPlugin; workspaceId: string; marketplaces: MarketplaceNames }) {
  // The plugin's folder opens in this computer's file manager (WEB-02 hides it in a browser)
  const { heldBack, listed } = plugin
  // The organisation's copy is nobody's here to open or change
  const canShowFolder = useHostCapabilities().isMethodAvailable('openPluginFolder') && !listed
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const fromMarketplace = marketplaceNote(plugin, marketplaces, t)
  const [expanded, setExpanded] = React.useState(false)
  const [confirmUninstall, setConfirmUninstall] = React.useState(false)
  const title = plugin.manifest.displayName ?? plugin.name
  const canCustomize = !heldBack && !listed?.isGiven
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
  const updateAvailable = plugin.install?.update?.status === 'available'
  const [updating, setUpdating] = React.useState(false)
  const reviewedUpdate = useReviewedInstall<PluginInstallResult>()
  const update = async () => {
    setUpdating(true)
    try {
      const result = await reviewedUpdate.install(acceptScan =>
        window.electronAPI.updatePlugin(workspaceId, plugin.name, acceptScan ? { acceptScan } : undefined))
      if (!result) return
      if (result.success) toast.success(t('settings.plugins.updated', { name: title }))
      else toast.error(t('settings.plugins.updateFailed'), { description: result.error })
    } catch (error) {
      toast.error(t('settings.plugins.updateFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setUpdating(false)
    }
  }
  // A plugin the agent created with scan findings stays off until the user reviews them (#66)
  const scan = plugin.install?.scan
  const reviewPending = plugin.install?.review === 'pending'
  const [reviewOpen, setReviewOpen] = React.useState(false)
  const [approving, setApproving] = React.useState(false)
  // Critical findings cannot be accepted when the organization's policy forbids it
  const overrideAllowed = useOverrideAllowed(reviewOpen && scan?.verdict === 'blocked')
  const approvalBlocked = scan?.verdict === 'blocked' && overrideAllowed === false
  const approve = async () => {
    if (!scan) return
    setApproving(true)
    try {
      await window.electronAPI.approvePluginReview(workspaceId, plugin.name, scan.contentHash)
      toast.success(t('settings.plugins.turnedOn', { name: title }))
      setReviewOpen(false)
    } catch (error) {
      toast.error(t('settings.plugins.actionFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setApproving(false)
    }
  }
  const setEnabled = (enabled: boolean) => {
    if (enabled && reviewPending) setReviewOpen(true)
    else void run(() => window.electronAPI.setPluginEnabled(workspaceId, plugin.name, enabled))
  }

  const parts = [
    t('settings.plugins.countSkills', { count: plugin.skills.length }),
    t('settings.plugins.countCommands', { count: plugin.commands.length }),
    t('settings.plugins.countAgents', { count: plugin.agents.length }),
    t('settings.plugins.countSources', { count: plugin.sources.length }),
    ...(plugin.hookCount ? [t('settings.plugins.countHooks', { count: plugin.hookCount })] : []),
  ].join(' · ')

  return (
    <SettingsCard>
      <SettingsToggle
        label={title}
        description={[plugin.manifest.description, plugin.manifest.version ? `v${plugin.manifest.version}` : null].filter(Boolean).join(' — ') || undefined}
        note={[
          parts,
          describeSource(plugin, t),
          fromMarketplace && !fromMarketplace.removed ? fromMarketplace.text : null,
          updateAvailable ? t('settings.plugins.updateAvailable') : null,
          plugin.customized ? t('settings.plugins.customized') : null,
          errorCount > 0 ? t('settings.plugins.problems', { count: errorCount }) : null,
          plugin.install?.scanAccepted ? t('settings.plugins.scanAcceptedShort') : null,
        ].filter(Boolean).join(' · ')}
        checked={plugin.enabled}
        disabled={!!heldBack || listed?.isGiven}
        onCheckedChange={setEnabled}
      />
      {(heldBack || listed?.isGiven) && (
        <div className={cn(settingsUI.cardPadding, 'flex items-center gap-2 bg-fill-hover')}>
          {heldBack ? <ShieldAlert className="size-4 shrink-0 text-secondary" aria-hidden /> : <Puzzle className="size-4 shrink-0 text-secondary" aria-hidden />}
          <p className="min-w-0 flex-1 text-label-sm text-secondary">{heldBack ? heldBackText(heldBack, t) : t('settings.plugins.organization.given', { organization: listed!.organization })}</p>
        </div>
      )}
      {fromMarketplace?.removed && (
        <div className={cn(settingsUI.cardPadding, 'flex items-center gap-2 bg-fill-hover')} role="status">
          <Store className="size-4 shrink-0 text-secondary" aria-hidden />
          <p className="min-w-0 flex-1 text-label-sm text-secondary">{fromMarketplace.text}</p>
        </div>
      )}
      {reviewPending && scan && !heldBack && (
        <div className={cn(settingsUI.cardPadding, 'flex items-center gap-2 bg-destructive-tint')} role="alert">
          <ShieldAlert className="size-4 shrink-0 text-destructive" aria-hidden />
          <p className="min-w-0 flex-1 text-label-sm">{t('settings.plugins.reviewPending')}</p>
          {!isOff && (
            <Button size="sm" aria-label={t('settings.plugins.reviewFor', { name: plugin.name })} onClick={() => setReviewOpen(true)}>
              {t('settings.plugins.reviewAndTurnOn')}
            </Button>
          )}
        </div>
      )}
      <SecurityReviewDialog
        open={reviewOpen}
        report={scan ?? null}
        mode="approve"
        blockedByPolicy={approvalBlocked}
        busy={approving || (scan?.verdict === 'blocked' && overrideAllowed === null)}
        onConfirm={() => void approve()}
        onCancel={() => setReviewOpen(false)}
      />
      {reviewedUpdate.dialog}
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
        {updateAvailable && !isOff && (
          <Button size="sm" disabled={updating} aria-label={t('settings.plugins.updateNamed', { name: plugin.name })} onClick={() => void update()}>
            {updating ? <Spinner className="text-sm" /> : null}
            {t('settings.plugins.update')}
          </Button>
        )}
        {!listed && !heldBack && !isOff && (
          <EditPopover
            trigger={<Button variant="secondary" size="sm">{t('settings.plugins.customizeWithAgent')}</Button>}
            context={editConfig.context}
            example={editConfig.example}
            displayLabel={editConfig.displayLabel}
            overridePlaceholder={editConfig.overridePlaceholder}
          />
        )}
        {canShowFolder && (
          <Button variant="ghost" size="sm" onClick={() => void run(() => window.electronAPI.openPluginFolder(workspaceId, plugin.name))}>
            {t('settings.plugins.showFolder')}
          </Button>
        )}
        {listed?.isGiven || isOff ? null : confirmUninstall ? (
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

      {expanded && canCustomize && (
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
      {expanded && canCustomize && <KeywordsEditor plugin={plugin} onSave={(keywords) => void customize({ keywords })} />}

      {expanded && plugin.skills.map(skill => (
        <SettingsToggle
          key={`skill:${skill.slug}`}
          label={skill.invocationName}
          description={`${t('settings.plugins.skill')} — ${skill.description}`}
          checked={skill.enabled}
          disabled={!canCustomize}
          onCheckedChange={(enabled) => void customize({ disabledSkills: toggleIn(customization?.disabledSkills, skill.slug, enabled) })}
        />
      ))}
      {expanded && plugin.commands.map(command => (
        <SettingsToggle
          key={`command:${command.name}`}
          label={command.invocationName}
          description={[t('settings.plugins.command'), command.description].filter(Boolean).join(' — ')}
          checked={command.enabled}
          disabled={!canCustomize}
          onCheckedChange={(enabled) => void customize({ disabledCommands: toggleIn(customization?.disabledCommands, command.name, enabled) })}
        />
      ))}
      {expanded && plugin.agents.map(agent => (
        <SettingsToggle
          key={`agent:${agent.name}`}
          label={agent.invocationName}
          description={`${t('settings.plugins.agent')} — ${agent.description}`}
          checked={agent.enabled}
          disabled={!canCustomize}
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
        <div className={cn(settingsUI.cardPadding, 'space-y-2')} role="region" aria-label={t('settings.plugins.securityScanFor', { name: plugin.name })}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div className={settingsUI.label}>{t('settings.plugins.securityScan')}</div>
            {scan ? <ScanSummary report={scan} className="text-label-sm" /> : (
              <span className="text-label-sm text-tertiary">{t('settings.plugins.notScanned')}</span>
            )}
          </div>
          {scan && (
            <p className={settingsUI.descriptionSmall}>
              {[
                t('settings.plugins.scannedOn', { date: new Date(scan.scannedAt).toLocaleString(shownLocale()) }),
                t('settings.plugins.scanFiles', { count: scan.fileCount }),
                plugin.install?.scanAccepted ? t('settings.plugins.scanAccepted') : null,
              ].filter(Boolean).join(' · ')}
            </p>
          )}
          {scan && <ScanFindings report={scan} />}
        </div>
      )}
      {expanded && plugin.path && (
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
  const ofOrganization = useOrganizationPlugins(activeWorkspaceId, plugins)
  // Where only the list counts, nothing else can be added here
  const mayAdd = !useSettingOff() && (!ofOrganization || ofOrganization.which === 'all')
  const rootPath = activeWorkspace?.rootPath || ''
  const createConfig = getEditConfig('add-plugin', rootPath)
  const [checking, setChecking] = React.useState(false)
  const [marketplaces, setMarketplaces] = React.useState<MarketplaceNames>(null)

  // Marketplace names for the plugin cards, and which marketplaces were removed (#64)
  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.listMarketplaces()
      .then(view => { if (!cancelled) setMarketplaces(new Map(view.marketplaces.map(m => [m.id, m.name]))) })
      .catch(() => { /* Cards then show the name saved at install */ })
    return () => { cancelled = true }
  }, [plugins])

  const checkUpdates = async () => {
    if (!activeWorkspaceId) return
    setChecking(true)
    try {
      const results = await window.electronAPI.checkPluginUpdates(activeWorkspaceId)
      const available = results.filter(r => r.status === 'available').length
      const failed = results.filter(r => r.status === 'error')
      if (available > 0) toast.success(t('settings.plugins.updatesAvailable', { count: available }))
      else if (failed.length === 0) toast.success(t('settings.plugins.allUpToDate'))
      if (failed.length > 0) {
        toast.error(t('settings.plugins.updateCheckFailed', { count: failed.length }), {
          description: failed.map(f => `${f.name}: ${f.error ?? ''}`).join('\n'),
        })
      }
    } catch (error) {
      toast.error(t('settings.plugins.updateCheckFailed', { count: 1 }), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setChecking(false)
    }
  }

  return (
    <SettingsPage
      title={t('settings.plugins.title')}
      description={t('settings.plugins.description')}
      actions={<HeaderMenu route={routes.view.settings('plugins')} />}
    >
      {!activeWorkspaceId ? null : (
        <>
          {ofOrganization && <OrganizationPluginsSection workspaceId={activeWorkspaceId} listed={ofOrganization} plugins={plugins} />}
          {mayAdd && <SettingsSection
            title={t('settings.plugins.add')}
            description={t('settings.plugins.addDesc')}
            action={(
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => openDirectory('plugin')}>
                  <Store aria-hidden />
                  {t('settings.plugins.browseDirectory')}
                </Button>
                {rootPath ? (
                  <EditPopover
                    trigger={<Button variant="secondary" size="sm">{t('settings.plugins.createWithAgent')}</Button>}
                    context={createConfig.context}
                    example={createConfig.example}
                    displayLabel={createConfig.displayLabel}
                    overridePlaceholder={createConfig.overridePlaceholder}
                  />
                ) : null}
              </div>
            )}
          >
            <SettingsCard>
              <InstallFromRepository workspaceId={activeWorkspaceId} />
              <UploadPluginFile workspaceId={activeWorkspaceId} />
              <InstallFromFolder workspaceId={activeWorkspaceId} />
            </SettingsCard>
          </SettingsSection>}

          <SettingsSection
            title={t('settings.plugins.installedTitle')}
            action={plugins.length > 0 ? (
              <Button variant="secondary" size="sm" onClick={() => void checkUpdates()} disabled={checking}>
                {checking ? <Spinner className="text-sm" /> : <RefreshCw aria-hidden />}
                {t('settings.plugins.checkUpdates')}
              </Button>
            ) : undefined}
          >
            {isLoading ? (
              <div className="flex items-center justify-center py-12">
                <Spinner className="text-lg text-tertiary" />
              </div>
            ) : plugins.length === 0 ? (
              <SettingsCard>
                <div className="px-6 py-8 text-center">
                  <Puzzle className="mx-auto mb-2 size-6 text-tertiary" aria-hidden />
                  <p className="text-label text-secondary">{t('settings.plugins.empty')}</p>
                  <p className="mt-1 text-label-sm text-tertiary">{mayAdd ? t('settings.plugins.emptyDesc') : ofOrganization?.plugins.length ? t('settings.plugins.organization.emptyDesc') : null}</p>
                </div>
              </SettingsCard>
            ) : (
              <div className="space-y-3">
                {plugins.map(plugin => (
                  <PluginCard key={plugin.name} plugin={plugin} workspaceId={activeWorkspaceId} marketplaces={marketplaces} />
                ))}
              </div>
            )}
          </SettingsSection>

          <ClaudeCodeSyncSection workspaceId={activeWorkspaceId} />
        </>
      )}
    </SettingsPage>
  )
}
