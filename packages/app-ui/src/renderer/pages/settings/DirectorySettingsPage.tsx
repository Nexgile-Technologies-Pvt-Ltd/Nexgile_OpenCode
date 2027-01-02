/**
 * DirectorySettingsPage (#63)
 *
 * The catalog: discover plugins (CW-25), MCP servers (KR-120) and API
 * connectors (CW-34) from registries and add them to the workspace. Plugins
 * install from their Git repository or folder; connectors become workspace
 * sources that each session turns on or off for itself in the composer.
 *
 * Registries: the curated registry that ships with the app (works offline),
 * registries the user adds (URL or JSON file), and registries an organization
 * manages through managed-catalog.json.
 *
 * Marketplaces (#64): Git repositories in the Claude Code marketplace format
 * (owner/repo, a Git URL or a local folder). Curated ones are one switch
 * away; an organization can add, lock or forbid them. Their plugins show in
 * Browse with the marketplace as their source.
 */

import { searchItems } from '@nexgile/shared/search'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Globe, Puzzle, RefreshCw, Search, Server, Store } from 'lucide-react'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { useRoleAllows } from '@/host'
import { EgressRefusedNotice, hostOf, refusedHosts, useEgressCheck, type RefusedHost } from '@/components/sources/SourceSignIn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsToggle,
  SettingsSegmentedControl,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { navigate, routes } from '@/lib/navigate'
import { useDirectoryFilter, type DirectoryFilter } from '@/lib/directory-navigation'
import { useReviewedInstall } from '@/components/settings/SecurityScanReview'
import { confirmDelete } from '@/lib/confirm-delete'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type {
  CatalogEntryKind,
  CatalogInstallResult,
  CatalogListing,
  CatalogListingEntry,
  CatalogRegistryStatus,
  CatalogSettingsView,
  MarketplaceStatus,
  MarketplacesView,
} from '@nexgile/shared/catalog/types'
import type { PluginInstallResult } from '@nexgile/shared/plugins/types'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { registryStatusText } from './registry-status-text'
import { unlessTypedOn } from '@/hooks/useTypedOn'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'directory',
}

type KindFilter = DirectoryFilter

function matchesKind(kind: CatalogEntryKind, filter: KindFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'plugin') return kind === 'plugin'
  return kind === 'mcp' || kind === 'api'
}

/** Catalog registries of plugin marketplaces are `marketplace:{id}` (#64) */
const MARKETPLACE_REGISTRY_PREFIX = 'marketplace:'

function isMarketplaceRegistry(registryId: string): boolean {
  return registryId.startsWith(MARKETPLACE_REGISTRY_PREFIX)
}

function EntryIcon({ item }: { item: CatalogListingEntry }) {
  const icon = item.entry.icon
  if (icon && !/^https?:\/\//.test(icon)) {
    return <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-base" aria-hidden>{icon}</span>
  }
  const Icon = item.entry.kind === 'plugin' ? Puzzle : item.entry.kind === 'mcp' ? Server : Globe
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary" aria-hidden>
      <Icon className="size-4" />
    </span>
  )
}

function EntryRow({ item, workspaceId, onChanged }: { item: CatalogListingEntry; workspaceId: string; onChanged: () => void }) {
  const { t } = useTranslation()
  const nameId = React.useId()
  const [busy, setBusy] = React.useState(false)
  // Plugin installs are security scanned: findings are reviewed before the install completes (#66)
  const reviewed = useReviewedInstall<CatalogInstallResult>()
  const reviewedUpdate = useReviewedInstall<PluginInstallResult>()
  const { entry } = item
  // Installing from the catalog changes every member's sessions: the workspace's owner only, in the cloud (WEB-16, D11)
  const mayInstall = useRoleAllows('catalog:install')
  const kindLabel = entry.kind === 'plugin'
    ? t('settings.directory.kindPlugin')
    : entry.kind === 'mcp' ? t('settings.directory.kindMcp') : t('settings.directory.kindApi')

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      toast.error(t('settings.directory.actionFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
      onChanged()
    }
  }

  const add = () => run(async () => {
    const result = await reviewed.install(acceptScan =>
      window.electronAPI.installCatalogEntry(workspaceId, item.registryId, entry.id, acceptScan ? { acceptScan } : undefined))
    if (!result) {
      toast(t('settings.plugins.installCancelled'))
      return
    }
    if (!result.success) {
      toast.error(t('settings.directory.addFailed', { name: entry.name }), {
        description: [result.error, ...(result.issues ?? []).filter(i => i.severity === 'error').map(i => `${i.file}: ${i.message}`)].filter(Boolean).join('\n'),
      })
      return
    }
    toast.success(entry.kind === 'plugin'
      ? t('settings.directory.pluginAdded', { name: entry.name })
      : t('settings.directory.connectorAdded', { name: entry.name }))
  })

  const update = () => run(async () => {
    const result = await reviewedUpdate.install(acceptScan =>
      window.electronAPI.updatePlugin(workspaceId, item.installedAs!, acceptScan ? { acceptScan } : undefined))
    if (!result) return
    if (result.success) toast.success(t('settings.plugins.updated', { name: entry.name }))
    else toast.error(t('settings.plugins.updateFailed'), { description: result.error })
  })

  const remove = async () => {
    if (await confirmDelete(entry.kind === 'plugin' ? 'plugin' : entry.kind === 'mcp' ? 'server' : 'source', entry.name)) await run(uninstall)
  }

  const uninstall = async () => {
    if (entry.kind === 'plugin') await window.electronAPI.uninstallPlugin(workspaceId, item.installedAs!)
    else await window.electronAPI.deleteSource(workspaceId, item.installedAs!)
    toast.success(t('settings.directory.removed', { name: entry.name }))
  }

  return (
    <div className={cn(settingsUI.cardPadding, 'flex items-start gap-3')} role="group" aria-labelledby={nameId}>
      <EntryIcon item={item} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span id={nameId} className={settingsUI.label} translate="no">{entry.name}</span>
          <span className="rounded-sm bg-fill-hover px-1.5 py-px text-caption text-secondary">{kindLabel}</span>
          {item.updateAvailable && (
            <span className="rounded-sm bg-accent/10 px-1.5 py-px text-caption text-accent">{t('settings.plugins.updateAvailable')}</span>
          )}
        </div>
        <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap)}>{builtIn(entry.description)}</p>
        <p className="mt-0.5 text-caption text-tertiary">
          {[
            entry.publisher,
            isMarketplaceRegistry(item.registryId)
              ? t('settings.directory.fromMarketplace', { name: builtIn(item.registryName) })
              : t('settings.directory.fromRegistry', { name: builtIn(item.registryName) }),
            entry.kind !== 'plugin' && 'setup' in entry ? builtIn(entry.setup) : null,
          ]
            .filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {busy && <Spinner className="text-sm" />}
        {item.installed ? (
          <>
            {item.updateAvailable && mayInstall && (
              <Button size="sm" disabled={busy} aria-label={t('settings.plugins.updateNamed', { name: entry.name })} onClick={() => void update()}>
                {t('settings.plugins.update')}
              </Button>
            )}
            <span className="text-label-sm text-secondary">
              {entry.kind === 'plugin' ? t('settings.directory.installed') : t('settings.directory.added')}
            </span>
            {mayInstall && (
              <Button variant="ghost" size="sm" disabled={busy} aria-label={t('settings.directory.removeNamed', { name: entry.name })} onClick={() => void remove()}>
                {t('settings.directory.remove')}
              </Button>
            )}
          </>
        ) : mayInstall ? (
          <Button size="sm" variant="secondary" disabled={busy} aria-label={t('settings.directory.addNamed', { name: entry.name })} onClick={() => void add()}>
            {t('settings.directory.add')}
          </Button>
        ) : null}
      </div>
      {reviewed.dialog}
      {reviewedUpdate.dialog}
    </div>
  )
}

function RegistryRow({ registry, onChanged }: { registry: CatalogRegistryStatus; onChanged: (view: CatalogSettingsView) => void }) {
  const { t } = useTranslation()
  // Registries are settings of the workspace's runner: its owner's to change, in the cloud (WEB-16, D11)
  const mayChange = useRoleAllows('catalog:setRegistryEnabled')
  const run = async (action: () => Promise<CatalogSettingsView>) => {
    try {
      onChanged(await action())
    } catch (error) {
      toast.error(t('settings.directory.actionFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }
  const origin = registry.builtin
    ? t('settings.directory.builtinRegistry')
    : registry.url ?? ''
  // In the cloud the workspace's network rules may refuse the registry's host: the line then says who can allow it
  const host = registry.error ? hostOf(registry.url) : null
  const status = registryStatusText(registry, t, useEgressCheck(host ? [host] : []))

  return (
    <div className="flex items-center">
      <div className="min-w-0 flex-1">
        <SettingsToggle
          label={builtIn(registry.name)}
          description={origin}
          note={[status, registry.managed ? t('settings.directory.managedByOrg') : null].filter(Boolean).join(' · ')}
          checked={registry.enabled}
          disabled={registry.managed || !mayChange}
          onCheckedChange={(enabled) => void run(() => window.electronAPI.setCatalogRegistryEnabled(registry.id, enabled))}
        />
      </div>
      {registry.kind === 'live' && registry.enabled && (
        <Button
          variant="ghost"
          size="sm"
          className="mr-4"
          onClick={() => navigate(routes.view.settings('mcp-marketplace'))}
        >
          {t('mcpMarketplace.browseButton')}
        </Button>
      )}
      {!registry.builtin && !registry.managed && registry.kind !== 'live' && mayChange && (
        <Button
          variant="ghost"
          size="sm"
          className="mr-4"
          aria-label={t('settings.directory.removeRegistryNamed', { name: registry.name })}
          onClick={() => void run(() => window.electronAPI.removeCatalogRegistry(registry.id))}
        >
          {t('settings.directory.remove')}
        </Button>
      )}
    </div>
  )
}

function AddRegistry({ onAdded }: { onAdded: (view: CatalogSettingsView) => void }) {
  const { t } = useTranslation()
  const [name, setName] = React.useState('')
  const [url, setUrl] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  // A cloud workspace reaches only its allow-list's hosts (WEB-16): say which to ask an admin for; saving goes on
  const [refused, setRefused] = React.useState<RefusedHost[]>([])
  const mayAdd = useRoleAllows('catalog:addRegistry')

  const add = async () => {
    if (!url.trim()) return
    setBusy(true)
    try {
      setRefused(await refusedHosts([hostOf(url.trim())]))
      onAdded(await window.electronAPI.addCatalogRegistry(name.trim(), url.trim()))
      setName(unlessTypedOn(name, ''))
      setUrl(unlessTypedOn(url, ''))
    } catch (error) {
      toast.error(t('settings.directory.addRegistryFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  if (!mayAdd) return null
  return (
    <div className={cn(settingsUI.cardPadding, 'space-y-2')}>
      <div className={settingsUI.label}>{t('settings.directory.addRegistry')}</div>
      <p className={settingsUI.description}>{t('settings.directory.addRegistryDesc')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={t('settings.directory.registryName')}
          placeholder={t('settings.directory.registryNamePlaceholder')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-44"
        />
        <Input
          aria-label={t('settings.directory.registryUrl')}
          placeholder={t('settings.directory.registryUrlPlaceholder')}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter') void add() }}
          className="min-w-[min(12rem,100%)] flex-1"
        />
        <Button onClick={() => void add()} disabled={busy || !url.trim()}>
          {busy ? <Spinner className="text-sm" /> : null}
          {t('settings.directory.addRegistryButton')}
        </Button>
      </div>
      <EgressRefusedNotice refused={refused} className="flex flex-col gap-1 text-label-sm text-info" />
    </div>
  )
}

function shortCommit(commit?: string): string {
  return commit ? commit.slice(0, 7) : ''
}

function MarketplaceRow({ marketplace, onChanged }: { marketplace: MarketplaceStatus; onChanged: (view: MarketplacesView) => void }) {
  const { t } = useTranslation()
  // Marketplaces are settings of the workspace's runner: its owner's to change, in the cloud (WEB-16, D11)
  const mayChange = useRoleAllows('marketplaces:setEnabled')
  const [busy, setBusy] = React.useState<'toggle' | 'refresh' | 'remove' | null>(null)
  const run = async (kind: 'toggle' | 'refresh' | 'remove', action: () => Promise<MarketplacesView>, success?: string) => {
    setBusy(kind)
    try {
      const view = await action()
      onChanged(view)
      const after = view.marketplaces.find(m => m.id === marketplace.id)
      if (kind === 'refresh' && after?.error) {
        toast.error(t('settings.directory.marketplaceRefreshFailed', { name: marketplace.name }), { description: after.error })
      } else if (success) {
        toast.success(success)
      }
    } catch (error) {
      toast.error(t('settings.directory.actionFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(null)
    }
  }

  const origin = marketplace.origin === 'managed'
    ? t('settings.directory.managedByOrg')
    : marketplace.origin === 'curated' ? t('settings.directory.curatedMarketplace') : null
  const state = marketplace.blocked === 'policy'
    ? t('settings.directory.marketplaceBlocked')
    : marketplace.blocked === 'custom'
      ? t('settings.directory.marketplaceCustomBlocked')
      : !marketplace.enabled
        ? null
        : marketplace.cloned
          ? [
              t('settings.directory.marketplacePlugins', { count: marketplace.pluginCount }),
              marketplace.commit ? t('settings.directory.marketplaceCommit', { commit: shortCommit(marketplace.commit) }) : null,
            ].filter(Boolean).join(' · ')
          : t('settings.directory.marketplaceNotDownloaded')
  const description = [marketplace.label, builtIn(marketplace.description)].filter(Boolean).join(' — ')

  return (
    <div role="group" aria-label={t('settings.directory.marketplaceNamed', { name: marketplace.name })}>
      <div className="flex items-center">
        <div className="min-w-0 flex-1">
          <SettingsToggle
            label={marketplace.name}
            description={description}
            note={[state, origin].filter(Boolean).join(' · ') || undefined}
            checked={marketplace.enabled && !marketplace.blocked}
            disabled={marketplace.locked || !!marketplace.blocked || busy !== null || !mayChange}
            onCheckedChange={(enabled) => void run('toggle', () => window.electronAPI.setMarketplaceEnabled(marketplace.id, enabled))}
          />
        </div>
        <div className="mr-4 flex shrink-0 items-center gap-1">
          {busy && <Spinner className="text-sm" />}
          {marketplace.enabled && !marketplace.blocked && mayChange && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              aria-label={t('settings.directory.refreshMarketplaceNamed', { name: marketplace.name })}
              onClick={() => void run('refresh', () => window.electronAPI.refreshMarketplaces(marketplace.id),
                t('settings.directory.marketplaceRefreshed', { name: marketplace.name }))}
            >
              {t('settings.directory.refresh')}
            </Button>
          )}
          {marketplace.origin === 'user' && mayChange && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              aria-label={t('settings.directory.removeMarketplaceNamed', { name: marketplace.name })}
              onClick={() => void run('remove', () => window.electronAPI.removeMarketplace(marketplace.id),
                t('settings.directory.marketplaceRemoved', { name: marketplace.name }))}
            >
              {t('settings.directory.remove')}
            </Button>
          )}
        </div>
      </div>
      {(marketplace.error || marketplace.warnings?.length) && marketplace.enabled && !marketplace.blocked ? (
        <div className={cn(settingsUI.cardPadding, 'space-y-0.5 pt-0 text-caption')}>
          {marketplace.error && <p className="text-destructive" role="status">{marketplace.error}</p>}
          {marketplace.warnings?.length ? (
            <p className="text-tertiary">
              {t('settings.directory.marketplaceSkipped', { count: marketplace.warnings.length, reasons: marketplace.warnings.slice(0, 3).join('; ') })}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function AddMarketplace({ onAdded }: { onAdded: (view: MarketplacesView) => void }) {
  const { t } = useTranslation()
  const [input, setInput] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  // A cloud workspace reaches only its allow-list's hosts (WEB-16): say which to ask an admin for; adding goes on
  const [refused, setRefused] = React.useState<RefusedHost[]>([])
  const mayAdd = useRoleAllows('marketplaces:add')

  const add = async () => {
    if (!input.trim()) return
    setBusy(true)
    setError(null)
    try {
      setRefused(await refusedHosts([hostOf(input.trim())]))
      const view = await window.electronAPI.addMarketplace(input.trim())
      onAdded(view)
      const added = view.marketplaces.find(m => m.id === view.changedId)
      toast.success(t('settings.directory.marketplaceAdded', { name: added?.name ?? input.trim() }))
      setInput(unlessTypedOn(input, ''))
    } catch (e) {
      // Errors from the main process arrive as "Error invoking remote method …: Error: message"
      const message = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      setError(message)
    } finally {
      setBusy(false)
    }
  }

  if (!mayAdd) return null
  return (
    <div className={cn(settingsUI.cardPadding, 'space-y-2')}>
      <div className={settingsUI.label}>{t('settings.directory.addMarketplace')}</div>
      <p className={settingsUI.description}>{t('settings.directory.addMarketplaceDesc')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={t('settings.directory.marketplaceSource')}
          placeholder={t('settings.directory.marketplaceSourcePlaceholder')}
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(null) }}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter') void add() }}
          className="min-w-[min(12rem,100%)] flex-1"
        />
        <Button onClick={() => void add()} disabled={busy || !input.trim()}>
          {busy ? <Spinner className="text-sm" /> : <Store aria-hidden />}
          {t('settings.directory.addMarketplaceButton')}
        </Button>
      </div>
      {error && (
        <p className="text-label-sm text-destructive" role="alert">
          {t('settings.directory.addMarketplaceFailed', { error })}
        </p>
      )}
      <EgressRefusedNotice refused={refused} className="flex flex-col gap-1 text-label-sm text-info" />
    </div>
  )
}

export default function DirectorySettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const [listing, setListing] = React.useState<CatalogListing | null>(null)
  const [settingsView, setSettingsView] = React.useState<CatalogSettingsView | null>(null)
  const [marketplaces, setMarketplaces] = React.useState<MarketplacesView | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [refreshing, setRefreshing] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [filter, setFilter] = useDirectoryFilter()

  const load = React.useCallback(async (refresh = false) => {
    if (!activeWorkspaceId) return
    try {
      const [nextListing, nextSettings] = await Promise.all([
        window.electronAPI.listCatalog(activeWorkspaceId, { refresh }),
        window.electronAPI.getCatalogSettings(),
      ])
      setListing(nextListing)
      setSettingsView(nextSettings)
      // After the catalog: loading it downloads marketplaces that were just turned on
      setMarketplaces(await window.electronAPI.listMarketplaces())
    } catch (error) {
      toast.error(t('settings.directory.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setLoading(false)
    }
  }, [activeWorkspaceId, t])

  React.useEffect(() => {
    setLoading(true)
    void load()
    if (!activeWorkspaceId) return
    // Installs and removals elsewhere (Plugins page, Sources) change the badges
    const offPlugins = window.electronAPI.onPluginsChanged((id) => { if (id === activeWorkspaceId) void load() })
    const offSources = window.electronAPI.onSourcesChanged((id) => { if (id === activeWorkspaceId) void load() })
    return () => {
      offPlugins()
      offSources()
    }
  }, [activeWorkspaceId, load])

  const refresh = async () => {
    setRefreshing(true)
    await load(true)
    setRefreshing(false)
  }

  const onSettingsChanged = (view: CatalogSettingsView) => {
    setSettingsView(view)
    void load(true)
  }

  const onMarketplacesChanged = (view: MarketplacesView) => {
    setMarketplaces(view)
    void load()
  }

  const visible = searchItems((listing?.entries ?? []).filter(item => matchesKind(item.entry.kind, filter)), query, ({ entry }) => [entry.name, entry.id, entry.description, entry.publisher, ...(entry.tags ?? [])])

  return (
    <SettingsPage
      title={t('settings.directory.title')}
      description={t('settings.directory.description')}
      actions={<HeaderMenu route={routes.view.settings('directory')} />}
    >
      {!activeWorkspaceId ? null : (
        <>
          <SettingsSection
            title={t('settings.directory.browse')}
            description={t('settings.directory.browseDesc')}
            action={(
              <div className="flex items-center gap-2">
                {/* NAM-04: MCP servers are found in the MCP Marketplace; the Directory is for plugins */}
                <Button variant="ghost" size="sm" onClick={() => navigate(routes.view.settings('mcp-marketplace'))}>
                  <Store aria-hidden />
                  {t('mcpMarketplace.browseButton')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={refreshing}>
                  {refreshing ? <Spinner className="text-sm" /> : <RefreshCw aria-hidden />}
                  {t('settings.directory.refresh')}
                </Button>
              </div>
            )}
          >
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[min(12rem,100%)] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" aria-hidden />
                <Input
                  aria-label={t('settings.directory.search')}
                  placeholder={t('settings.directory.searchPlaceholder')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-8"
                />
              </div>
              <SettingsSegmentedControl
                aria-label={t('settings.directory.filter')}
                value={filter}
                onValueChange={setFilter}
                options={[
                  { value: 'all', label: t('settings.directory.filterAll') },
                  { value: 'plugin', label: t('settings.directory.filterPlugins') },
                  { value: 'connector', label: t('settings.directory.filterConnectors') },
                ]}
              />
            </div>
            {loading ? (
              <div className="flex items-center justify-center py-12">
                <Spinner className="text-lg text-tertiary" />
              </div>
            ) : visible.length === 0 ? (
              <SettingsCard>
                <div className="px-6 py-8 text-center text-label text-secondary">{t('settings.directory.noResults')}</div>
              </SettingsCard>
            ) : (
              <SettingsCard>
                {visible.map(item => (
                  <EntryRow
                    key={`${item.registryId}/${item.entry.id}`}
                    item={item}
                    workspaceId={activeWorkspaceId}
                    onChanged={() => void load()}
                  />
                ))}
              </SettingsCard>
            )}
            {filter !== 'plugin' && (
              <p className="mt-2 text-label-sm text-tertiary">{t('settings.directory.perTaskHint')}</p>
            )}
          </SettingsSection>

          <SettingsSection
            title={t('settings.directory.registries')}
            description={settingsView?.managed
              ? t('settings.directory.registriesManaged', { path: settingsView.managed.path ?? '' })
              : t('settings.directory.registriesDesc')}
          >
            <SettingsCard>
              {(listing?.registries ?? []).filter(registry => registry.kind !== 'marketplace').map(registry => (
                <RegistryRow key={registry.id} registry={registry} onChanged={onSettingsChanged} />
              ))}
              {settingsView?.allowCustomRegistries !== false && <AddRegistry onAdded={onSettingsChanged} />}
            </SettingsCard>
          </SettingsSection>

          <SettingsSection
            title={t('settings.directory.marketplaces')}
            description={marketplaces?.managedPath
              ? t('settings.directory.marketplacesManaged', { path: marketplaces.managedPath })
              : t('settings.directory.marketplacesDesc')}
          >
            <SettingsCard>
              {(marketplaces?.marketplaces ?? []).map(marketplace => (
                <MarketplaceRow key={marketplace.id} marketplace={marketplace} onChanged={onMarketplacesChanged} />
              ))}
              {marketplaces?.allowCustom === false ? (
                <div className={cn(settingsUI.cardPadding, 'text-label-sm text-secondary')}>{t('settings.directory.marketplacesCustomOff')}</div>
              ) : (
                <AddMarketplace onAdded={onMarketplacesChanged} />
              )}
            </SettingsCard>
          </SettingsSection>
        </>
      )}
    </SettingsPage>
  )
}
