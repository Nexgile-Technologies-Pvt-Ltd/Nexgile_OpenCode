/**
 * SkillsMarketplacePage (SKL-01, #178): the Skills Marketplace.
 *
 * Official tab: the Anthropic and Vercel collections (read from GitHub).
 * Community tab: Smithery's skill registry and GitHub repositories tagged
 * `agent-skills`, with the notice that community skills are not reviewed.
 * Installed tab: the skills this workspace already has (global, workspace,
 * project and plugin skills).
 *
 * Search, Load more, Refresh, badges (Official, Verified, Installed, by author)
 * and the error states: some sources down (degraded), no network (offline),
 * GitHub's rate limit with its reset time. An optional GitHub token, kept in the
 * credential store, raises GitHub's limit.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import { ArrowLeft, BadgeCheck, CheckCircle2, ExternalLink, FolderGit2, RefreshCw, Search, ShieldCheck, Star, Users, WifiOff, Zap } from 'lucide-react'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import { SettingsPage, SettingsSection, SettingsCard, SettingsSegmentedControl } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { skillsAtom } from '@/atoms/skills'
import { navigate, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { LoadedSkill } from '../../../shared/types'
import { SCOPE_LABEL_KEYS, SkillDetailView } from './SkillDetailView'
import type {
  MarketplaceSkill,
  SkillDetailResult,
  SkillsCatalogSourceStatus,
  SkillsMarketplacePage as MarketplacePage,
  SkillsMarketplaceTab,
} from '@nexgile/shared/skills/marketplace/types'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'skills-marketplace',
}

const SEARCH_DELAY_MS = 300

/** Leave the Settings modal (this page opens in it) before going to the Skills view */
function leaveSettingsFor(route: Parameters<typeof navigate>[0]) {
  window.dispatchEvent(new CustomEvent('craft:close-settings'))
  navigate(route)
}

type Tab = SkillsMarketplaceTab | 'installed'

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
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

function Badge({ children, tone = 'neutral', testId }: { children: React.ReactNode; tone?: 'neutral' | 'accent' | 'success'; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={cn(
        'inline-flex items-center gap-1 rounded-sm px-1.5 py-px text-caption',
        tone === 'accent' && 'bg-accent/10 text-accent',
        tone === 'success' && 'bg-success/10 text-success',
        tone === 'neutral' && 'bg-fill-hover text-secondary',
      )}
    >
      {children}
    </span>
  )
}

function SkillRow({ skill, onOpen }: { skill: MarketplaceSkill; onOpen: () => void }) {
  const { t } = useTranslation()
  const installed = skill.installed ?? []
  return (
    <div
      className={cn(settingsUI.cardPadding, 'flex items-start gap-3 hover:bg-fill-hover')}
      role="group"
      aria-label={skill.displayName}
      data-testid="skills-marketplace-entry"
      data-source={skill.sourceId}
      data-tier={skill.tier}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary" aria-hidden>
        {skill.kind === 'collection' ? <FolderGit2 className="size-4" /> : <Zap className="size-4" />}
      </span>
      {/* Opening a skill shows its preview (SKL-02); nothing is installed from the list */}
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer text-left"
        aria-label={t('skillsMarketplace.openDetails', { name: skill.displayName })}
        data-testid="skills-marketplace-open"
        onClick={onOpen}
      >
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={settingsUI.label}>{skill.displayName}</span>
          {skill.tier === 'official' && (
            <Badge tone="accent" testId="skills-marketplace-official">
              <ShieldCheck className="size-3" aria-hidden />
              {t('skillsMarketplace.badge.official')}
            </Badge>
          )}
          {skill.verified && (
            <Badge tone="accent" testId="skills-marketplace-verified">
              <BadgeCheck className="size-3" aria-hidden />
              {t('skillsMarketplace.badge.verified')}
            </Badge>
          )}
          {skill.kind === 'collection' && <Badge testId="skills-marketplace-collection">{t('skillsMarketplace.badge.collection')}</Badge>}
          {installed.length > 0 && (
            <Badge tone="success" testId="skills-marketplace-installed">
              <CheckCircle2 className="size-3" aria-hidden />
              {t('skillsMarketplace.badge.installed', { scopes: installed.map(scope => t(SCOPE_LABEL_KEYS[scope])).join(', ') })}
            </Badge>
          )}
        </span>
        {skill.description && <span className={cn(settingsUI.description, settingsUI.labelDescriptionGap, 'line-clamp-2 block')}>{skill.description}</span>}
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-caption text-tertiary" data-testid="skills-marketplace-source">
          {[
            skill.author ? t('skillsMarketplace.byAuthor', { author: skill.author }) : null,
            // "by Anthropic · from Anthropic" says it once
            skill.author?.toLowerCase() === skill.sourceName.toLowerCase() ? null : t('skillsMarketplace.fromSource', { name: skill.sourceName }),
            skill.license ? t('skillsMarketplace.license', { license: skill.license }) : null,
          ].filter(Boolean).join(' · ')}
          {typeof skill.stars === 'number' && skill.stars > 0 && (
            <span className="inline-flex items-center gap-0.5" aria-label={t('skillsMarketplace.stars', { count: skill.stars })}>
              · <Star className="size-3" aria-hidden />{skill.stars.toLocaleString()}
            </span>
          )}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('skillsMarketplace.viewSourceNamed', { name: skill.displayName })}
          onClick={() => void window.electronAPI.openUrl(skill.location)}
        >
          <ExternalLink aria-hidden />
          {t('skillsMarketplace.viewSource')}
        </Button>
      </div>
    </div>
  )
}

function InstalledRow({ skill }: { skill: LoadedSkill }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className={cn(settingsUI.cardPadding, 'flex w-full items-start gap-3 text-left hover:bg-fill-hover')}
      aria-label={skill.metadata.name}
      data-testid="skills-marketplace-installed-entry"
      data-scope={skill.source}
      onClick={() => leaveSettingsFor(routes.view.skills(skill.slug))}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary" aria-hidden>
        <Zap className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={settingsUI.label}>{skill.metadata.name}</span>
          <Badge>{skill.source === 'plugin' && skill.pluginName ? t('skillsMarketplace.scope.pluginNamed', { name: skill.pluginName }) : t(SCOPE_LABEL_KEYS[skill.source])}</Badge>
        </span>
        {skill.metadata.description && <span className={cn(settingsUI.description, settingsUI.labelDescriptionGap, 'line-clamp-2 block')}>{skill.metadata.description}</span>}
        <span className="mt-0.5 block truncate font-mono text-caption text-tertiary" title={skill.path}>{skill.path}</span>
      </span>
    </button>
  )
}

function formatResetTime(resetAt: number): string {
  return new Date(resetAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function StatusBanner({ page, offline, onRetry, retrying }: { page: MarketplacePage | null; offline: boolean; onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation()
  const sources = page?.sources ?? []
  const limited = sources.filter((s: SkillsCatalogSourceStatus) => s.state === 'rate_limited')
  const status = offline ? 'offline' : page?.status ?? 'ok'
  if (status === 'ok' && limited.length === 0) return null
  const failed = sources.filter(s => s.state !== 'ok' && s.state !== 'rate_limited')
  const resetAt = limited.map(s => s.resetAt ?? 0).reduce((a, b) => Math.max(a, b), 0)
  return (
    <div className="mb-3 flex flex-col gap-2">
      {limited.length > 0 && (
        <div
          role="status"
          data-testid="skills-marketplace-rate-limit"
          className="flex items-start gap-3 rounded-[8px] border border-warning/40 bg-warning/5 px-3 py-2.5 text-label-sm text-secondary"
        >
          <div className="min-w-0 flex-1">
            <p className="text-foreground">
              {resetAt > 0
                ? t('skillsMarketplace.errors.rateLimited', { time: formatResetTime(resetAt) })
                : t('skillsMarketplace.errors.rateLimitedNoTime')}
            </p>
            <p className="mt-0.5 text-caption text-tertiary">
              {[
                t('skillsMarketplace.errors.rateLimitedSources', { sources: limited.map(s => s.name).join(', ') }),
                limited.some(s => s.fromCache) ? t('skillsMarketplace.errors.showingSaved') : null,
                page?.githubToken ? null : t('skillsMarketplace.errors.rateLimitedTokenHint'),
              ].filter(Boolean).join(' ')}
            </p>
          </div>
        </div>
      )}
      {status !== 'ok' && (failed.length > 0 || status === 'offline') && (
        <div
          role="status"
          data-testid="skills-marketplace-status"
          data-status={status}
          className="flex items-start gap-3 rounded-[8px] border border-border/60 bg-fill-hover px-3 py-2.5 text-label-sm text-secondary"
        >
          {status === 'offline' ? <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden /> : null}
          <div className="min-w-0 flex-1">
            <p className="text-foreground">
              {status === 'offline'
                ? t('skillsMarketplace.errors.offline')
                : status === 'unavailable'
                  ? t('skillsMarketplace.errors.unavailable')
                  : t('skillsMarketplace.errors.degraded', { sources: failed.map(s => s.name).join(', ') })}
            </p>
            {failed.length > 0 && (
              <p className="mt-0.5 text-caption text-tertiary">
                {failed.map(s => s.fromCache ? t('skillsMarketplace.errors.cached', { name: s.name }) : `${s.name}: ${s.error ?? ''}`).join(' · ')}
              </p>
            )}
          </div>
          {status !== 'degraded' && (
            <Button size="sm" variant="secondary" onClick={onRetry} disabled={retrying}>
              {retrying ? <Spinner className="text-sm" /> : null}
              {t('skillsMarketplace.retry')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function GithubTokenSection({ hasToken, onChanged }: { hasToken: boolean; onChanged: (hasToken: boolean) => void }) {
  const { t } = useTranslation()
  const [value, setValue] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const save = async (token: string | null) => {
    setBusy(true)
    try {
      const result = await window.electronAPI.setSkillsMarketplaceGithubToken(token)
      setValue('')
      onChanged(result.githubToken)
      toast.success(result.githubToken ? t('skillsMarketplace.github.saved') : t('skillsMarketplace.github.removed'))
    } catch (error) {
      toast.error(t('skillsMarketplace.github.failed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsSection title={t('skillsMarketplace.github.title')} description={t('skillsMarketplace.github.description')}>
      <SettingsCard>
        <div className={cn(settingsUI.cardPadding, 'flex flex-wrap items-center gap-2')} data-testid="skills-marketplace-github-token">
          <span className="min-w-0 flex-1 text-label-sm text-secondary">
            {hasToken ? t('skillsMarketplace.github.tokenSaved') : t('skillsMarketplace.github.noToken')}
          </span>
          <Input
            type="password"
            aria-label={t('skillsMarketplace.github.tokenLabel')}
            placeholder={t('skillsMarketplace.github.tokenPlaceholder')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-64"
            autoComplete="off"
          />
          <Button size="sm" variant="secondary" disabled={busy || !value.trim()} onClick={() => void save(value)}>
            {t('skillsMarketplace.github.save')}
          </Button>
          {hasToken && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(null)}>
              {t('skillsMarketplace.github.remove')}
            </Button>
          )}
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

export default function SkillsMarketplacePage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const sessionMeta = useAtomValue(sessionMetaMapAtom)
  const workingDirectory = sessionId ? sessionMeta.get(sessionId)?.workingDirectory : undefined
  const installedSkills = useAtomValue(skillsAtom)
  const online = useOnline()
  const [tab, setTab] = React.useState<Tab>('official')
  const [query, setQuery] = React.useState('')
  const debouncedQuery = useDebounced(query.trim(), SEARCH_DELAY_MS)
  const [page, setPage] = React.useState<MarketplacePage | null>(null)
  const [skills, setSkills] = React.useState<MarketplaceSkill[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadingMore, setLoadingMore] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const [hasToken, setHasToken] = React.useState(false)
  const requestRef = React.useRef(0)
  const catalogTab: SkillsMarketplaceTab | null = tab === 'installed' ? null : tab
  // The skill being previewed (SKL-02): the list stays loaded behind it
  const [openSkill, setOpenSkill] = React.useState<MarketplaceSkill | null>(null)
  const [detail, setDetail] = React.useState<SkillDetailResult | undefined>()
  const [detailLoading, setDetailLoading] = React.useState(false)
  const detailRequestRef = React.useRef(0)

  const loadDetail = React.useCallback(async (skill: MarketplaceSkill) => {
    const request = ++detailRequestRef.current
    setDetailLoading(true)
    setDetail(undefined)
    try {
      const result = await window.electronAPI.getSkillsMarketplaceDetail(skill.key)
      if (request === detailRequestRef.current) setDetail(result)
    } catch (error) {
      if (request === detailRequestRef.current) {
        setDetail({ ok: false, key: skill.key, error: { code: 'network', message: error instanceof Error ? error.message : String(error) } })
      }
    } finally {
      if (request === detailRequestRef.current) setDetailLoading(false)
    }
  }, [])

  const openDetail = (skill: MarketplaceSkill) => {
    setOpenSkill(skill)
    void loadDetail(skill)
  }

  const closeDetail = () => {
    detailRequestRef.current++
    setOpenSkill(null)
    setDetail(undefined)
    setDetailLoading(false)
  }

  const load = React.useCallback(async (options: { refresh?: boolean } = {}) => {
    if (!activeWorkspaceId || !catalogTab) return
    const request = ++requestRef.current
    setLoading(true)
    try {
      const next = await window.electronAPI.searchSkillsMarketplace(activeWorkspaceId, {
        tab: catalogTab,
        query: debouncedQuery || undefined,
        refresh: options.refresh,
        ...(workingDirectory ? { workingDirectory } : {}),
      })
      if (request !== requestRef.current) return
      setPage(next)
      setSkills(next.skills)
      setHasToken(next.githubToken)
    } catch (error) {
      if (request !== requestRef.current) return
      toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [activeWorkspaceId, catalogTab, debouncedQuery, workingDirectory, t])

  React.useEffect(() => {
    setSkills([])
    setPage(null)
    void load()
  }, [load])

  const loadMore = async () => {
    if (!activeWorkspaceId || !catalogTab || !page?.nextCursor) return
    const request = requestRef.current
    setLoadingMore(true)
    try {
      const next = await window.electronAPI.searchSkillsMarketplace(activeWorkspaceId, {
        tab: catalogTab,
        query: debouncedQuery || undefined,
        cursor: page.nextCursor,
        ...(workingDirectory ? { workingDirectory } : {}),
      })
      if (request !== requestRef.current) return
      setPage(next)
      setSkills(current => {
        const seen = new Set(current.map(s => s.key))
        return [...current, ...next.skills.filter(s => !seen.has(s.key))]
      })
    } catch (error) {
      toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setLoadingMore(false)
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    await load({ refresh: true })
    setRefreshing(false)
  }

  const filteredInstalled = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? installedSkills.filter(s => `${s.metadata.name} ${s.metadata.description ?? ''}`.toLowerCase().includes(q))
      : installedSkills
    return [...list].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name))
  }, [installedSkills, query])

  const refreshButton = tab === 'installed' ? undefined : (
    <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={refreshing}>
      {refreshing ? <Spinner className="text-sm" /> : <RefreshCw aria-hidden />}
      {t('skillsMarketplace.refresh')}
    </Button>
  )

  return (
    <SettingsPage
      title={t('skillsMarketplace.title')}
      description={t('skillsMarketplace.description')}
      actions={<HeaderMenu route={routes.view.settings('skills-marketplace')} />}
    >
      {openSkill ? (
        <SkillDetailView
          skill={openSkill}
          detail={detail}
          loading={detailLoading}
          onBack={closeDetail}
          onRetry={() => void loadDetail(openSkill)}
        />
      ) : (<>
      <div className="-mt-3 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => leaveSettingsFor(routes.view.skills())}>
          <ArrowLeft aria-hidden />
          {t('skillsMarketplace.back')}
        </Button>
        <SettingsSegmentedControl<Tab>
          value={tab}
          onValueChange={setTab}
          aria-label={t('skillsMarketplace.tabs.label')}
          options={[
            { value: 'official', label: t('skillsMarketplace.tabs.official') },
            { value: 'community', label: t('skillsMarketplace.tabs.community') },
            { value: 'installed', label: installedSkills.length ? t('skillsMarketplace.tabs.installedCount', { count: installedSkills.length }) : t('skillsMarketplace.tabs.installed') },
          ]}
        />
      </div>

      <SettingsSection
        title={t(tab === 'official' ? 'skillsMarketplace.official.title' : tab === 'community' ? 'skillsMarketplace.community.title' : 'skillsMarketplace.installed.title')}
        description={t(tab === 'official' ? 'skillsMarketplace.official.description' : tab === 'community' ? 'skillsMarketplace.community.description' : 'skillsMarketplace.installed.description')}
        action={refreshButton}
      >
        {tab === 'community' && (
          <div
            className="mb-3 flex items-center gap-2 rounded-[8px] border border-border/60 bg-fill-hover px-3 py-2 text-label-sm text-secondary"
            data-testid="skills-marketplace-community-notice"
          >
            <Users className="size-4 shrink-0" aria-hidden />
            {t('skillsMarketplace.community.notReviewed')}
          </div>
        )}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" aria-hidden />
            <Input
              aria-label={t('skillsMarketplace.search')}
              placeholder={t('skillsMarketplace.searchPlaceholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8"
            />
          </div>
          {query && (
            <Button variant="ghost" size="sm" onClick={() => setQuery('')}>
              {t('skillsMarketplace.clearSearch')}
            </Button>
          )}
        </div>

        {tab === 'installed' ? (
          filteredInstalled.length === 0 ? (
            <SettingsCard>
              <div className="px-6 py-8 text-center text-label text-secondary" data-testid="skills-marketplace-installed-empty">
                {query.trim() ? t('skillsMarketplace.noMatches') : t('skillsMarketplace.installed.empty')}
              </div>
            </SettingsCard>
          ) : (
            <SettingsCard>
              {filteredInstalled.map(skill => <InstalledRow key={`${skill.source}/${skill.pluginName ?? ''}/${skill.slug}`} skill={skill} />)}
            </SettingsCard>
          )
        ) : (
          <>
            <StatusBanner page={page} offline={!online} onRetry={() => void refresh()} retrying={refreshing} />
            {loading && skills.length === 0 ? (
              <div className="flex items-center justify-center py-12">
                <Spinner className="text-lg text-tertiary" />
              </div>
            ) : skills.length === 0 ? (
              <SettingsCard>
                <div className="px-6 py-8 text-center text-label text-secondary" data-testid="skills-marketplace-empty">
                  {debouncedQuery ? t('skillsMarketplace.noMatches') : t('skillsMarketplace.empty')}
                </div>
              </SettingsCard>
            ) : (
              <SettingsCard className={cn(loading && 'opacity-60')}>
                {skills.map(skill => <SkillRow key={skill.key} skill={skill} onOpen={() => openDetail(skill)} />)}
              </SettingsCard>
            )}
            {page?.nextCursor && skills.length > 0 && (
              <div className="mt-3 flex justify-center">
                <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loadingMore}>
                  {loadingMore ? <Spinner className="text-sm" /> : null}
                  {t('skillsMarketplace.loadMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </SettingsSection>

      {tab !== 'installed' && <GithubTokenSection hasToken={hasToken} onChanged={(next) => { setHasToken(next); void load({ refresh: true }) }} />}
      </>)}
    </SettingsPage>
  )
}
