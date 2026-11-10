/**
 * McpMarketplacePage (MCP-01, #166): "Add MCP Servers".
 *
 * Browses MCP servers from the official MCP Registry and Smithery, merged with
 * the curated registry and the user's and organization's registries (#63):
 * search, category filter, Verified badges, Load more, Refresh catalog, and a
 * message when a registry (or the network) is down. Add makes the server a
 * workspace source, as the Directory does.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ArrowLeft, BadgeCheck, RefreshCw, Search, Server, WifiOff } from 'lucide-react'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import { SettingsPage, SettingsSection, SettingsCard } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { navigate, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type {
  CatalogListingEntry,
  McpCatalogEntry,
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

function MarketplaceRow({ item, workspaceId, onChanged }: { item: CatalogListingEntry; workspaceId: string; onChanged: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const entry = item.entry as McpCatalogEntry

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
    const result = await window.electronAPI.installCatalogEntry(workspaceId, item.registryId, entry.id, entry.sourceName ? { sourceName: entry.sourceName } : undefined)
    if (!result.success) {
      toast.error(t('settings.directory.addFailed', { name: entry.name }), { description: result.error })
      return
    }
    toast.success(t('settings.directory.connectorAdded', { name: entry.name }))
  })

  const remove = () => run(async () => {
    await window.electronAPI.deleteSource(workspaceId, item.installedAs!)
    toast.success(t('settings.directory.removed', { name: entry.name }))
  })

  return (
    <div className={cn(settingsUI.cardPadding, 'flex items-start gap-3')} role="group" aria-label={entry.name} data-testid="mcp-marketplace-entry" data-registry={item.registryId}>
      <EntryIcon entry={entry} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={settingsUI.label}>{entry.name}</span>
          {entry.verified && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-accent/10 px-1.5 py-px text-caption text-accent" data-testid="mcp-marketplace-verified">
              <BadgeCheck className="size-3" aria-hidden />
              {t('mcpMarketplace.verified')}
            </span>
          )}
          {entry.runtime && (
            <span className="rounded-sm bg-fill-hover px-1.5 py-px text-caption text-secondary">{t(RUNTIME_LABEL_KEYS[entry.runtime])}</span>
          )}
        </div>
        <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap, 'line-clamp-2')}>{entry.description}</p>
        <p className="mt-0.5 text-caption text-tertiary" data-testid="mcp-marketplace-source">
          {[
            entry.publisher,
            t('settings.directory.fromRegistry', { name: item.registryName }),
            entry.version ? t('mcpMarketplace.version', { version: entry.version }) : null,
          ].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {busy && <Spinner className="text-sm" />}
        {item.installed ? (
          <>
            <span className="text-label-sm text-secondary">{t('settings.directory.added')}</span>
            <Button variant="ghost" size="sm" disabled={busy} aria-label={t('settings.directory.removeNamed', { name: entry.name })} onClick={() => void remove()}>
              {t('settings.directory.remove')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="secondary" disabled={busy} aria-label={t('settings.directory.addNamed', { name: entry.name })} onClick={() => void add()}>
            {t('settings.directory.add')}
          </Button>
        )}
      </div>
    </div>
  )
}

function StatusBanner({ page, offline, onRetry, retrying }: { page: McpMarketplacePage | null; offline: boolean; onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation()
  const status = offline ? 'offline' : page?.status ?? 'ok'
  if (status === 'ok') return null
  const failed = (page?.sources ?? []).filter((s: McpMarketplaceSourceStatus) => s.state !== 'ok')
  const message = status === 'offline'
    ? t('mcpMarketplace.errors.offline')
    : status === 'unavailable'
      ? t('mcpMarketplace.errors.unavailable')
      : t('mcpMarketplace.errors.degraded', { registries: failed.map(s => s.name).join(', ') })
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
        {status === 'degraded' && failed.length > 0 && (
          <p className="mt-0.5 text-caption text-tertiary">
            {failed.map(s => s.fromCache ? t('mcpMarketplace.errors.cached', { name: s.name }) : `${s.name}: ${s.error ?? ''}`).join(' · ')}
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

export default function McpMarketplacePage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const online = useOnline()
  const [query, setQuery] = React.useState('')
  const [category, setCategory] = React.useState<McpMarketplaceCategory | null>(null)
  const debouncedQuery = useDebounced(query.trim(), SEARCH_DELAY_MS)
  const [page, setPage] = React.useState<McpMarketplacePage | null>(null)
  const [entries, setEntries] = React.useState<CatalogListingEntry[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadingMore, setLoadingMore] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const requestRef = React.useRef(0)

  const load = React.useCallback(async (options: { refresh?: boolean } = {}) => {
    if (!activeWorkspaceId) return
    const request = ++requestRef.current
    setLoading(true)
    try {
      const next = await window.electronAPI.searchMcpMarketplace(activeWorkspaceId, {
        query: debouncedQuery || undefined,
        category: category ?? undefined,
        refresh: options.refresh,
      })
      if (request !== requestRef.current) return
      setPage(next)
      setEntries(next.entries)
    } catch (error) {
      if (request !== requestRef.current) return
      toast.error(t('settings.directory.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [activeWorkspaceId, debouncedQuery, category, t])

  React.useEffect(() => {
    void load()
  }, [load])

  // Adding or removing a server elsewhere changes the Added state
  React.useEffect(() => {
    if (!activeWorkspaceId) return
    return window.electronAPI.onSourcesChanged((id) => {
      if (id !== activeWorkspaceId) return
      void window.electronAPI.searchMcpMarketplace(activeWorkspaceId, { query: debouncedQuery || undefined, category: category ?? undefined })
        .then(fresh => {
          const installed = new Map([...fresh.entries].map(e => [`${e.registryId}/${e.entry.id}`, e]))
          setEntries(current => current.map(e => {
            const next = installed.get(`${e.registryId}/${e.entry.id}`)
            return next ? { ...e, installed: next.installed, installedAs: next.installedAs } : e
          }))
        })
        .catch(() => {})
    })
  }, [activeWorkspaceId, debouncedQuery, category])

  const loadMore = async () => {
    if (!activeWorkspaceId || !page?.nextCursor) return
    const request = requestRef.current
    setLoadingMore(true)
    try {
      const next = await window.electronAPI.searchMcpMarketplace(activeWorkspaceId, {
        query: debouncedQuery || undefined,
        category: category ?? undefined,
        cursor: page.nextCursor,
      })
      if (request !== requestRef.current) return
      setPage(next)
      setEntries(current => {
        const seen = new Set(current.map(e => `${e.registryId}/${e.entry.id}`))
        return [...current, ...next.entries.filter(e => !seen.has(`${e.registryId}/${e.entry.id}`))]
      })
    } catch (error) {
      toast.error(t('settings.directory.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setLoadingMore(false)
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    await load({ refresh: true })
    setRefreshing(false)
  }

  const filtered = !!query.trim() || category !== null
  const clearFilters = () => {
    setQuery('')
    setCategory(null)
  }

  return (
    <SettingsPage
      title={t('mcpMarketplace.title')}
      description={t('mcpMarketplace.description')}
      actions={<HeaderMenu route={routes.view.settings('mcp-marketplace')} />}
    >
      <div className="-mt-3">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => navigate(routes.view.sourcesMcp())}>
          <ArrowLeft aria-hidden />
          {t('mcpMarketplace.back')}
        </Button>
      </div>
      {!activeWorkspaceId ? null : (
        <SettingsSection
          title={t('mcpMarketplace.browse')}
          description={t('mcpMarketplace.browseDesc')}
          action={(
            <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={refreshing}>
              {refreshing ? <Spinner className="text-sm" /> : <RefreshCw aria-hidden />}
              {t('mcpMarketplace.refresh')}
            </Button>
          )}
        >
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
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
          <StatusBanner page={page} offline={!online} onRetry={() => void refresh()} retrying={refreshing} />
          {loading && entries.length === 0 ? (
            <div className="flex items-center justify-center py-12">
              <Spinner className="text-lg text-tertiary" />
            </div>
          ) : entries.length === 0 ? (
            <SettingsCard>
              <div className="px-6 py-8 text-center text-label text-secondary" data-testid="mcp-marketplace-empty">
                {filtered ? t('mcpMarketplace.noMatches') : t('mcpMarketplace.empty')}
              </div>
            </SettingsCard>
          ) : (
            <SettingsCard className={cn(loading && 'opacity-60')}>
              {entries.map(item => (
                <MarketplaceRow
                  key={`${item.registryId}/${item.entry.id}`}
                  item={item}
                  workspaceId={activeWorkspaceId}
                  onChanged={() => {}}
                />
              ))}
            </SettingsCard>
          )}
          {page?.nextCursor && entries.length > 0 && (
            <div className="mt-3 flex justify-center">
              <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? <Spinner className="text-sm" /> : null}
                {t('mcpMarketplace.loadMore')}
              </Button>
            </div>
          )}
          <p className="mt-2 text-label-sm text-tertiary">{t('settings.directory.perTaskHint')}</p>
        </SettingsSection>
      )}
    </SettingsPage>
  )
}
