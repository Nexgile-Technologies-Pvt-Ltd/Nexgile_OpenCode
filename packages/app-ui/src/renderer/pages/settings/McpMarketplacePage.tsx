/**
 * McpMarketplacePage (MCP-01, #166; MCP-02, #167): "Add MCP Servers".
 *
 * Marketplace tab: MCP servers from the official MCP Registry and Smithery,
 * merged with the curated registry and the user's and organization's
 * registries (#63): search, category filter, Verified badges, Load more,
 * Refresh catalog, and a message when a registry (or the network) is down.
 * Add opens the install dialog (Install to Global or This folder, runtime,
 * credentials). A row's name links to the server's page; its metadata line
 * gives category, transport and "Needs credentials"; a badge marks Installed
 * or Update available (no badge means available, as in the reference).
 *
 * Installed tab: only the servers installed from the marketplace, with Update
 * and Uninstall (removed from the file they were installed to).
 *
 * Part of the MCP Servers section (`parent: 'mcp'` in settings-registry): it has
 * no row in the settings navigator, MCP Servers stays selected while it shows
 * (Add MCP opens it, Back returns to the server list), and its route stays for
 * the links and the command that open it.
 */

import { normalizeSearchText, searchItems } from '@nexgile/shared/search'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import { ArrowLeft, ArrowUpCircle, BadgeCheck, ExternalLink, KeyRound, RefreshCw, Search, Server, WifiOff } from 'lucide-react'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { confirmDelete } from '@/lib/confirm-delete'
import { Input } from '@/components/ui/input'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import { MarketplaceLoadFailed } from './MarketplaceLoadFailed'
import { SettingsPage, SettingsSection, SettingsCard, SettingsSegmentedControl } from '@/components/settings'
import McpMarketplaceInstallDialog from '@/components/mcp/McpMarketplaceInstallDialog'
import { McpUpdateReviewDialog } from '@/components/mcp/McpUpdateReviewDialog'
import { activeSessionIdAtom } from '@/atoms/sessions'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { navigate, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { useRoleAllows } from '@/host'
import { EgressRefusedNotice, sourcesNotAllowed, useEgressCheck } from '@/components/sources/SourceSignIn'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type {
  CatalogListingEntry,
  McpCatalogEntry,
  McpInstallSummary,
  McpUpdateReview,
  McpInstalledItem,
  McpMarketplaceCategory,
  McpMarketplacePage,
  McpMarketplaceSourceStatus,
} from '@nexgile/shared/catalog/types'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'mcp-marketplace',
}

const CATEGORIES: McpMarketplaceCategory[] = ['development', 'productivity', 'data', 'web', 'monitoring', 'design', 'reference', 'community']

const CATEGORY_LABEL_KEYS: Record<McpMarketplaceCategory, string> = {
  development: 'mcpMarketplace.category.development',
  productivity: 'mcpMarketplace.category.productivity',
  data: 'mcpMarketplace.category.data',
  web: 'mcpMarketplace.category.web',
  monitoring: 'mcpMarketplace.category.monitoring',
  design: 'mcpMarketplace.category.design',
  reference: 'mcpMarketplace.category.reference',
  community: 'mcpMarketplace.category.community',
}

const RUNTIME_LABEL_KEYS: Record<NonNullable<McpCatalogEntry['runtime']>, string> = {
  node: 'mcpMarketplace.runtime.node',
  python: 'mcpMarketplace.runtime.python',
  docker: 'mcpMarketplace.runtime.docker',
  remote: 'mcpMarketplace.runtime.remote',
}

const SEARCH_DELAY_MS = 300

/** How the server is reached: `stdio` for a local process, else its remote transport */
function transportOf(entry: McpCatalogEntry): string {
  if (entry.mcp.command) return 'stdio'
  return entry.mcp.type === 'sse' ? 'sse' : 'http'
}

/** The server takes a key or token before it will connect */
function needsCredentials(entry: McpCatalogEntry): boolean {
  return (entry.inputs ?? []).some(i => i.isSecret || i.isRequired) || entry.mcp.authType === 'bearer'
}

/** The server's own page (the row's name links to it) */
function pageUrl(entry: McpCatalogEntry): string | undefined {
  const url = entry.homepage ?? entry.repository
  return url && /^https?:\/\//.test(url) ? url : undefined
}

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

function EntryIcon({ entry }: { entry: McpCatalogEntry }) {
  if (entry.icon && !/^https?:\/\//.test(entry.icon)) {
    return <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-base" aria-hidden>{entry.icon}</span>
  }
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary" aria-hidden>
      <Server className="size-4" />
    </span>
  )
}

interface InstallTarget {
  registryId: string
  entryId: string
  sourceName?: string
}

function scopeLabel(t: (key: string) => string, install: McpInstallSummary): string {
  return t(install.scope === 'global' ? 'mcpMarketplace.install.scopeGlobal' : 'mcpMarketplace.install.scopeProject')
}

/** Update and Uninstall of marketplace installs, shared by both tabs */
function useInstallActions(workspaceId: string, onChanged: () => void) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  // Installing, updating and removing change every member's sessions: the workspace's owner only, in the cloud (WEB-16, D11)
  const mayChange = useRoleAllows('mcpConfig:marketplaceInstall')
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
  // An update that makes another server out of this one waits here until the person has seen it
  const [pendingReview, setPendingReview] = React.useState<{ name: string; review: McpUpdateReview; answer: (go: boolean) => void } | null>(null)
  const update = (installs: McpInstallSummary[]) => run(async () => {
    // What was seen for the global install holds for the folder's install of the same entry
    let accepted: string | undefined
    for (const install of installs) {
      let result = await window.electronAPI.updateMcpMarketplaceInstall(workspaceId, install.id, accepted)
      // The registry can change again while the dialog is open: then the new version is shown
      while (result.review) {
        const review = result.review
        const go = await new Promise<boolean>(answer => setPendingReview({ name: install.displayName, review, answer }))
        setPendingReview(null)
        if (!go) return
        accepted = review.after
        result = await window.electronAPI.updateMcpMarketplaceInstall(workspaceId, install.id, accepted)
      }
      if (!result.ok) {
        toast.error(t('mcpMarketplace.installed.updateFailed', { name: install.displayName }), { description: result.error })
        return
      }
      toast.success(t('mcpMarketplace.installed.updated', { name: install.displayName, version: result.install?.version ?? '' }))
    }
  })
  const uninstall = async (install: McpInstallSummary) => {
    if (await confirmDelete('server', install.displayName)) await run(() => uninstallNow(install))
  }
  const uninstallNow = async (install: McpInstallSummary) => {
    const result = await window.electronAPI.uninstallMcpMarketplaceInstall(workspaceId, install.id)
    if (!result.ok) {
      toast.error(t('mcpMarketplace.installed.uninstallFailed', { name: install.displayName }), { description: result.error })
      return
    }
    toast.success(t('mcpMarketplace.installed.uninstalled', { name: install.displayName }), { description: install.configPath })
  }
  const reviewDialog = pendingReview && (
    <McpUpdateReviewDialog
      name={pendingReview.name}
      review={pendingReview.review}
      onConfirm={() => pendingReview.answer(true)}
      onCancel={() => pendingReview.answer(false)}
    />
  )
  return { busy, run, update, uninstall, mayChange, reviewDialog }
}

function MarketplaceRow({ item, workspaceId, onInstall, onShowInstalled, onChanged }: {
  item: CatalogListingEntry
  workspaceId: string
  onInstall: (target: InstallTarget) => void
  onShowInstalled: () => void
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const entry = item.entry as McpCatalogEntry
  const { busy, run, update, uninstall, mayChange, reviewDialog } = useInstallActions(workspaceId, onChanged)
  const installs = item.mcpInstalls ?? []
  const outdated = installs.filter(i => i.updateAvailable)
  const state = installs.length === 0 && !item.installedAs ? 'available' : outdated.length > 0 ? 'update' : 'installed'

  // A server added as a workspace source before the install flow (Directory Add)
  const removeSource = () => run(async () => {
    await window.electronAPI.deleteSource(workspaceId, item.installedAs!)
    toast.success(t('settings.directory.removed', { name: entry.name }))
  })

  return (
    <div
      className={cn(settingsUI.cardPadding, 'flex items-start gap-3')}
      role="group"
      aria-label={entry.name}
      data-testid="mcp-marketplace-entry"
      data-registry={item.registryId}
      data-state={state}
    >
      <EntryIcon entry={entry} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {pageUrl(entry) ? (
            <button
              type="button"
              className={cn(settingsUI.label, 'inline-flex items-center gap-1 text-accent hover:underline')}
              title={t('mcpMarketplace.openPage', { name: entry.name })}
              data-testid="mcp-marketplace-page-link"
              onClick={() => void window.electronAPI.openUrl(pageUrl(entry)!)}
            >
              {entry.name}
              <ExternalLink className="size-3" aria-hidden />
            </button>
          ) : (
            <span className={settingsUI.label}>{entry.name}</span>
          )}
          {entry.verified && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-accent/10 px-1.5 py-px text-caption text-accent" data-testid="mcp-marketplace-verified">
              <BadgeCheck className="size-3" aria-hidden />
              {t('mcpMarketplace.verified')}
            </span>
          )}
          {entry.runtime && (
            <span className="rounded-sm bg-fill-hover px-1.5 py-px text-caption text-secondary">{t(RUNTIME_LABEL_KEYS[entry.runtime])}</span>
          )}
          {state === 'update' && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-info/10 px-1.5 py-px text-caption text-info" data-testid="mcp-marketplace-update-available">
              <ArrowUpCircle className="size-3" aria-hidden />
              {t('mcpMarketplace.state.updateAvailable')}
            </span>
          )}
        </div>
        <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap, 'line-clamp-2')}>{builtIn(entry.description)}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-caption text-tertiary" data-testid="mcp-marketplace-meta">
          {entry.categories?.[0] && <span>{t(CATEGORY_LABEL_KEYS[entry.categories[0]])}</span>}
          {entry.categories?.[0] && <span aria-hidden>·</span>}
          <span>{transportOf(entry)}</span>
          {needsCredentials(entry) && (
            <>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1 text-info" data-testid="mcp-marketplace-needs-credentials">
                <KeyRound className="size-3" aria-hidden />
                {t('mcpMarketplace.needsCredentials')}
              </span>
            </>
          )}
        </p>
        <p className="mt-0.5 text-caption text-tertiary" data-testid="mcp-marketplace-source">
          {[
            entry.publisher,
            t('settings.directory.fromRegistry', { name: builtIn(item.registryName) }),
            entry.version ? t('mcpMarketplace.version', { version: entry.version }) : null,
          ].filter(Boolean).join(' · ')}
        </p>
        {installs.length > 0 && (
          <p className="mt-0.5 text-caption text-secondary" data-testid="mcp-marketplace-installed-in">
            {installs.map(i => [scopeLabel(t, i), i.version ? t('mcpMarketplace.version', { version: i.version }) : null].filter(Boolean).join(' ')).join(' · ')}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {busy && <Spinner className="text-sm" />}
        {!mayChange ? (
          state !== 'available' && <span className="text-label-sm text-secondary">{t(installs.length === 0 ? 'settings.directory.added' : 'mcpMarketplace.state.installed')}</span>
        ) : state === 'available' ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => onInstall({ registryId: item.registryId, entryId: entry.id, ...(entry.sourceName ? { sourceName: entry.sourceName } : {}) })}
          >
            {/* Named by what it shows, "Add Neon Postgres", so a voice command for "Add" reaches it */}
            {t('mcpMarketplace.install.action')}<span className="sr-only"> {entry.name}</span>
          </Button>
        ) : installs.length === 0 ? (
          <>
            <span className="text-label-sm text-secondary">{t('settings.directory.added')}</span>
            <Button variant="ghost" size="sm" disabled={busy} aria-label={t('settings.directory.removeNamed', { name: entry.name })} onClick={() => void removeSource()}>
              {t('settings.directory.remove')}
            </Button>
          </>
        ) : (
          <>
            <span className="text-label-sm text-secondary">{t('mcpMarketplace.state.installed')}</span>
            {outdated.length > 0 && (
              <Button size="sm" variant="secondary" disabled={busy} aria-label={t('mcpMarketplace.installed.updateNamed', { name: entry.name })} onClick={() => void update(outdated)}>
                {t('mcpMarketplace.installed.update')}
              </Button>
            )}
            {installs.length === 1 ? (
              <Button variant="ghost" size="sm" disabled={busy} aria-label={t('mcpMarketplace.installed.uninstallNamed', { name: entry.name })} onClick={() => void uninstall(installs[0]!)}>
                {t('mcpMarketplace.installed.uninstall')}
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={onShowInstalled}>
                {t('mcpMarketplace.installed.manage')}
              </Button>
            )}
          </>
        )}
      </div>
      {reviewDialog}
    </div>
  )
}

function InstalledRow({ item, workspaceId, onChanged }: { item: McpInstalledItem; workspaceId: string; onChanged: () => void }) {
  const { t } = useTranslation()
  const { install } = item
  const { busy, update, uninstall, mayChange, reviewDialog } = useInstallActions(workspaceId, onChanged)
  return (
    <div
      className={cn(settingsUI.cardPadding, 'flex items-start gap-3')}
      role="group"
      aria-label={install.displayName}
      data-testid="mcp-installed-entry"
      data-scope={install.scope}
      data-state={install.updateAvailable ? 'update' : 'installed'}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary" aria-hidden>
        <Server className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={settingsUI.label}>{install.displayName}</span>
          <span className="rounded-sm bg-fill-hover px-1.5 py-px text-caption text-secondary">{scopeLabel(t, install)}</span>
          {install.runtime && (
            <span className="rounded-sm bg-fill-hover px-1.5 py-px text-caption text-secondary">{t(RUNTIME_LABEL_KEYS[install.runtime])}</span>
          )}
          {install.updateAvailable && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-info/10 px-1.5 py-px text-caption text-info" data-testid="mcp-marketplace-update-available">
              <ArrowUpCircle className="size-3" aria-hidden />
              {t('mcpMarketplace.installed.updateTo', { version: install.latestVersion ?? '' })}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-caption text-tertiary" data-testid="mcp-installed-details">
          {[
            t('settings.directory.fromRegistry', { name: builtIn(item.registryName) }),
            install.version ? t('mcpMarketplace.version', { version: install.version }) : null,
          ].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-0.5 truncate font-mono text-caption text-tertiary" title={install.configPath} data-testid="mcp-installed-path">{install.configPath}</p>
        {item.error && <p className="mt-0.5 text-caption text-info">{t('mcpMarketplace.installed.checkFailed', { error: item.error })}</p>}
        {item.notInCatalog && <p className="mt-0.5 text-caption text-info" data-testid="mcp-installed-not-in-catalog">{t('mcpMarketplace.install.notFound')}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {busy && <Spinner className="text-sm" />}
        {install.updateAvailable && mayChange && (
          <Button size="sm" variant="secondary" disabled={busy} aria-label={t('mcpMarketplace.installed.updateNamed', { name: install.displayName })} onClick={() => void update([install])}>
            {t('mcpMarketplace.installed.update')}
          </Button>
        )}
        {mayChange && (
          <Button variant="ghost" size="sm" disabled={busy} aria-label={t('mcpMarketplace.installed.uninstallNamed', { name: install.displayName })} onClick={() => void uninstall(install)}>
            {t('mcpMarketplace.installed.uninstall')}
          </Button>
        )}
      </div>
      {reviewDialog}
    </div>
  )
}

function StatusBanner({ page, offline, onRetry, retrying, hasEntries }: { page: McpMarketplacePage | null; offline: boolean; onRetry: () => void; retrying: boolean; hasEntries: boolean }) {
  const { t } = useTranslation()
  const status = offline ? 'offline' : page?.status ?? 'ok'
  const failed = (page?.sources ?? []).filter((s: McpMarketplaceSourceStatus) => s.state !== 'ok')
  // In the cloud a registry may be out of reach by the workspace's network rules: then trying again helps nobody
  const refused = useEgressCheck(failed.flatMap(s => s.host ?? []))
  if (status === 'ok') return null
  const notAllowed = sourcesNotAllowed(failed, refused)
  // A registry failing while results show means the list is short, not that the store is offline.
  // An empty list says the MCP Registry could not be reached only when it is one that failed: with it
  // answering and only another registry (Smithery) down, the search simply found nothing there.
  const registryFailed = failed.some((s: McpMarketplaceSourceStatus) => s.id === 'mcp-registry')
  const message = !offline && notAllowed.length > 0
    ? t('cloud.sources.registryRefused', { names: notAllowed.map(s => s.name).join(', ') })
    : status === 'offline'
    ? t('mcpMarketplace.errors.offline')
    : status === 'unavailable' || (!hasEntries && registryFailed)
      ? t('mcpMarketplace.errors.unavailable')
      : t('mcpMarketplace.errors.degraded')
  return (
    <div
      role="status"
      data-testid="mcp-marketplace-status"
      data-status={status}
      className="mb-3 flex items-start gap-3 rounded-[8px] border border-border/60 bg-fill-hover px-3 py-2.5 text-label-sm text-secondary"
    >
      {status === 'offline' ? <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden /> : null}
      <div className="min-w-0 flex-1">
        <p className="text-foreground">{message}</p>
        <EgressRefusedNotice refused={refused} className="mt-0.5 flex flex-col gap-0.5" />
        {status === 'degraded' && failed.length > 0 && (
          <p className="mt-0.5 text-caption text-tertiary">
            {failed.filter(s => s.fromCache || !notAllowed.includes(s)).map(s => s.fromCache ? t('mcpMarketplace.errors.cached', { name: s.name }) : `${s.name}: ${s.error ?? ''}`).join(' · ')}
          </p>
        )}
      </div>
      {status !== 'degraded' && (
        <Button size="sm" variant="secondary" onClick={onRetry} disabled={retrying}>
          {retrying ? <Spinner className="text-sm" /> : null}
          {t('mcpMarketplace.retry')}
        </Button>
      )}
    </div>
  )
}

function useOnline(): boolean {
  const [online, setOnline] = React.useState(() => typeof navigator === 'undefined' ? true : navigator.onLine)
  React.useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

type Tab = 'marketplace' | 'installed'

export default function McpMarketplacePage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  // "This project" is the folder of the session in view, else the workspace's default folder
  const sessionId = useAtomValue(activeSessionIdAtom)
  const online = useOnline()
  const [tab, setTab] = React.useState<Tab>('marketplace')
  const [query, setQuery] = React.useState('')
  const [category, setCategory] = React.useState<McpMarketplaceCategory | null>(null)
  const normalizedQuery = normalizeSearchText(query)
  const debouncedQuery = useDebounced(normalizedQuery, SEARCH_DELAY_MS)
  const searchPending = normalizedQuery !== debouncedQuery
  const [page, setPage] = React.useState<McpMarketplacePage | null>(null)
  const [entries, setEntries] = React.useState<CatalogListingEntry[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadFailed, setLoadFailed] = React.useState(false)
  const [loadingMore, setLoadingMore] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const [installed, setInstalled] = React.useState<McpInstalledItem[] | null>(null)
  const [installTarget, setInstallTarget] = React.useState<InstallTarget | null>(null)
  const requestRef = React.useRef(0)

  const searchQuery = React.useCallback((extra: { cursor?: string; refresh?: boolean } = {}) => ({
    query: debouncedQuery || undefined,
    category: category ?? undefined,
    ...(sessionId ? { sessionId } : {}),
    ...extra,
  }), [debouncedQuery, category, sessionId])

  const load = React.useCallback(async (options: { refresh?: boolean } = {}) => {
    if (!activeWorkspaceId) return
    const request = ++requestRef.current
    setLoading(true)
    setLoadFailed(false)
    try {
      const next = await window.electronAPI.searchMcpMarketplace(activeWorkspaceId, searchQuery({ refresh: options.refresh }))
      if (request !== requestRef.current) return
      setPage(next)
      setEntries(next.entries)
    } catch (error) {
      if (request !== requestRef.current) return
      setLoadFailed(true)
      toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [activeWorkspaceId, searchQuery, t])

  React.useEffect(() => {
    const pendingRequests = requestRef
    setEntries([])
    setPage(null)
    setLoadingMore(false)
    void load()
    return () => { pendingRequests.current++ }
  }, [load])

  const loadInstalled = React.useCallback(async () => {
    if (!activeWorkspaceId) return
    try {
      setInstalled(await window.electronAPI.listMcpMarketplaceInstalled(activeWorkspaceId, sessionId ? { sessionId } : undefined))
    } catch (error) {
      toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
      setInstalled([])
    }
  }, [activeWorkspaceId, sessionId, t])

  React.useEffect(() => {
    void loadInstalled()
  }, [loadInstalled])

  // Installing, updating or removing a server (here or elsewhere) changes the rows' state
  const refreshStates = React.useCallback(() => {
    if (!activeWorkspaceId) return
    void loadInstalled()
    void window.electronAPI.searchMcpMarketplace(activeWorkspaceId, searchQuery())
      .then(fresh => {
        const byKey = new Map([...fresh.entries].map(e => [`${e.registryId}/${e.entry.id}`, e]))
        setEntries(current => current.map(e => {
          const next = byKey.get(`${e.registryId}/${e.entry.id}`)
          if (!next) return e
          return { ...e, installed: next.installed, installedAs: next.installedAs, mcpInstalls: next.mcpInstalls, updateAvailable: next.updateAvailable }
        }))
      })
      .catch(() => {})
  }, [activeWorkspaceId, searchQuery, loadInstalled])

  React.useEffect(() => {
    if (!activeWorkspaceId) return
    return window.electronAPI.onSourcesChanged((id) => {
      if (id === activeWorkspaceId) refreshStates()
    })
  }, [activeWorkspaceId, refreshStates])

  const loadMore = async () => {
    if (!activeWorkspaceId || !page?.nextCursor || loading || loadingMore || searchPending) return
    const request = requestRef.current
    setLoadingMore(true)
    try {
      const next = await window.electronAPI.searchMcpMarketplace(activeWorkspaceId, searchQuery({ cursor: page.nextCursor }))
      if (request !== requestRef.current) return
      setPage(next)
      setEntries(current => {
        const seen = new Set(current.map(e => `${e.registryId}/${e.entry.id}`))
        return [...current, ...next.entries.filter(e => !seen.has(`${e.registryId}/${e.entry.id}`))]
      })
    } catch (error) {
      if (request !== requestRef.current) return
      toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      if (request === requestRef.current) setLoadingMore(false)
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    await Promise.all([load({ refresh: true }), loadInstalled()])
    setRefreshing(false)
  }

  const filtered = !!query.trim() || category !== null
  const clearFilters = () => {
    setQuery('')
    setCategory(null)
  }

  const refreshButton = (
    <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={refreshing}>
      {refreshing ? <Spinner className="text-sm" /> : <RefreshCw aria-hidden />}
      {t('mcpMarketplace.refresh')}
    </Button>
  )

  return (
    <SettingsPage
      title={t('mcpMarketplace.title')}
      description={t('mcpMarketplace.description')}
      actions={<HeaderMenu route={routes.view.settings('mcp-marketplace')} />}
    >
      <div className="-mt-3 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(routes.view.settings('mcp'))}>
          <ArrowLeft aria-hidden />
          {t('mcpMarketplace.back')}
        </Button>
        <SettingsSegmentedControl<Tab>
          value={tab}
          onValueChange={setTab}
          aria-label={t('mcpMarketplace.tabs.label')}
          options={[
            { value: 'marketplace', label: t('mcpMarketplace.tabs.marketplace') },
            { value: 'installed', label: installed?.length ? t('mcpMarketplace.tabs.installedCount', { count: installed.length }) : t('mcpMarketplace.tabs.installed') },
          ]}
        />
      </div>
      {!activeWorkspaceId ? null : tab === 'installed' ? (
        <SettingsSection
          title={t('mcpMarketplace.installed.title')}
          description={t('mcpMarketplace.installed.description')}
          action={refreshButton}
        >
          {installed === null ? (
            <div className="flex items-center justify-center py-12">
              <Spinner className="text-lg text-tertiary" />
            </div>
          ) : installed.length === 0 ? (
            <SettingsCard>
              <div className="px-6 py-8 text-center text-label text-secondary" data-testid="mcp-installed-empty">
                {t('mcpMarketplace.installed.empty')}
              </div>
            </SettingsCard>
          ) : (
            <SettingsCard>
              {installed.map(item => (
                <InstalledRow key={item.install.id} item={item} workspaceId={activeWorkspaceId} onChanged={refreshStates} />
              ))}
            </SettingsCard>
          )}
        </SettingsSection>
      ) : (
        <SettingsSection
          title={t('mcpMarketplace.browse')}
          description={t('mcpMarketplace.browseDesc')}
          action={refreshButton}
        >
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[min(12rem,100%)] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" aria-hidden />
              <Input
                aria-label={t('mcpMarketplace.search')}
                placeholder={t('mcpMarketplace.searchPlaceholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-8"
              />
            </div>
            {filtered && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {t('mcpMarketplace.clearFilters')}
              </Button>
            )}
          </div>
          <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label={t('mcpMarketplace.categories')}>
            <button
              type="button"
              aria-pressed={category === null}
              onClick={() => setCategory(null)}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-label-sm transition-colors',
                category === null
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border/60 text-secondary hover:bg-fill-hover',
              )}
            >
              {t('mcpMarketplace.allCategories')}
            </button>
            {CATEGORIES.map(id => (
              <button
                key={id}
                type="button"
                aria-pressed={category === id}
                onClick={() => setCategory(current => current === id ? null : id)}
                className={cn(
                  'rounded-full border px-2.5 py-0.5 text-label-sm transition-colors',
                  category === id
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-border/60 text-secondary hover:bg-fill-hover',
                )}
              >
                {t(CATEGORY_LABEL_KEYS[id])}
              </button>
            ))}
          </div>
          <StatusBanner page={searchPending ? null : page} offline={!online} onRetry={() => void refresh()} retrying={refreshing} hasEntries={entries.length > 0} />
          {searchPending || (loading && entries.length === 0) ? (
            <div role="status" className="flex items-center justify-center gap-2 py-12 text-label text-tertiary">
              <Spinner className="text-lg" />
              {t('mcpMarketplace.loading')}
            </div>
          ) : loadFailed && entries.length === 0 ? (
            <SettingsCard>
              <MarketplaceLoadFailed message={t('skillsMarketplace.loadFailed')} onRetry={() => void refresh()} retrying={refreshing} />
            </SettingsCard>
          ) : entries.length === 0 && !page?.nextCursor ? (
            <SettingsCard>
              <div className="px-6 py-8 text-center text-label text-secondary" data-testid="mcp-marketplace-empty">
                {filtered ? t('mcpMarketplace.noMatches') : t('mcpMarketplace.empty')}
              </div>
            </SettingsCard>
          ) : entries.length > 0 ? (
            <SettingsCard className={cn(loading && 'opacity-60')}>
              {searchItems(entries, debouncedQuery, ({ entry }) => [entry.name, entry.id, entry.description, entry.publisher, entry.kind === 'mcp' ? entry.sourceName : undefined, ...(entry.tags ?? [])]).map(item => (
                <MarketplaceRow
                  key={`${item.registryId}/${item.entry.id}`}
                  item={item}
                  workspaceId={activeWorkspaceId}
                  onInstall={setInstallTarget}
                  onShowInstalled={() => setTab('installed')}
                  onChanged={refreshStates}
                />
              ))}
            </SettingsCard>
          ) : null}
          {page?.nextCursor && !searchPending && (
            <div className="mt-3 flex justify-center">
              <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loading || loadingMore}>
                {loadingMore ? <Spinner className="text-sm" /> : null}
                {loadingMore ? t('mcpMarketplace.loadingMore') : t('mcpMarketplace.loadMore')}
              </Button>
            </div>
          )}
          <p className="mt-2 text-label-sm text-tertiary">{t('mcpMarketplace.perTaskHint')}</p>
        </SettingsSection>
      )}
      {installTarget && activeWorkspaceId && (
        <McpMarketplaceInstallDialog
          workspaceId={activeWorkspaceId}
          sessionId={sessionId}
          registryId={installTarget.registryId}
          entryId={installTarget.entryId}
          sourceName={installTarget.sourceName}
          onClose={() => setInstallTarget(null)}
          onInstalled={() => refreshStates()}
        />
      )}
    </SettingsPage>
  )
}
