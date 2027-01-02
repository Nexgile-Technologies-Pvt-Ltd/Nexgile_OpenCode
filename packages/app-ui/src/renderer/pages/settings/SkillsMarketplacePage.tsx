/**
 * SkillsMarketplacePage (SKL-01, #178): the Skills Marketplace.
 *
 * Official tab: the Anthropic and Vercel collections (read from GitHub).
 * Community tab: Smithery's skill registry and GitHub repositories tagged
 * `agent-skills`, with the notice that community skills are not reviewed.
 * Installed tab: the skills this workspace already has (global, workspace,
 * project and plugin skills), led by the ones installed from the marketplace with
 * Check for updates (SKL-03).
 *
 * Opening a skill shows its preview (SKL-02) with Install to Global or Project,
 * Update and Uninstall (SKL-03). The Community tab also takes a GitHub folder link
 * (Add from GitHub URL), which opens the same preview.
 *
 * Search, Load more, Refresh, badges (Official, Verified, Installed, by author)
 * and the error states: some sources down (degraded), no network (offline),
 * GitHub's rate limit with its reset time. An optional GitHub token, kept in the
 * credential store, raises GitHub's limit.
 */

import { normalizeSearchText, searchItems } from '@nexgile/shared/search'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import { ArrowLeft, BadgeCheck, CheckCircle2, ExternalLink, FolderGit2, Link2, PenLine, RefreshCw, Search, ShieldCheck, Star, Users, WifiOff, Zap } from 'lucide-react'
import { closeSettings } from '@/atoms/workbench'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import { MarketplaceLoadFailed } from './MarketplaceLoadFailed'
import { SettingsPage, SettingsSection, SettingsCard, SettingsSegmentedControl } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { skillsAtom } from '@/atoms/skills'
import { navigate, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { EgressRefusedNotice, sourcesNotAllowed, useEgressCheck } from '@/components/sources/SourceSignIn'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { LoadedSkill } from '../../../shared/types'
import { SCOPE_LABEL_KEYS, SkillDetailView, SkillsErrorNotice } from './SkillDetailView'
import { INSTALL_SCOPE_LABEL_KEYS, InstallBadges, SkillInstallActions, type SkillOp, type SkillOpOptions, type SkillOpStatus } from './SkillInstallActions'
import { SkillScanProgressLine, newScanRequestId } from './SkillScanCard'
import { SkillsPolicyBanner, useSkillsPolicy } from './SkillsPolicyBanner'
import { skillsSourceProblemText } from './skills-source-problem-text'
import { skillsUpdateCheckProblems } from './skills-update-check'
import { SOURCE_NAMES, type MarketplaceSkillInstallScope } from '@nexgile/shared/skills/marketplace/types'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import type {
  MarketplaceInstallScope,
  MarketplaceInstallState,
  MarketplaceSkill,
  SkillDetail,
  SkillDetailResult,
  SkillInstallRequest,
  SkillsMarketplaceError,
  SkillsCatalogSourceStatus,
  SkillsMarketplacePage as MarketplacePage,
  SkillsMarketplaceTab,
} from '@nexgile/shared/skills/marketplace/types'
import { unlessTypedOn } from '@/hooks/useTypedOn'
import { useRoleAllows } from '@/host'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'skills-marketplace',
}

const SEARCH_DELAY_MS = 300

/** Leave the Settings modal (this page opens in it) before going to the Skills view */
function leaveSettingsFor(route: Parameters<typeof navigate>[0]) {
  closeSettings()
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
          {skill.updateAvailable && <Badge tone="accent" testId="skills-marketplace-update-available">{t('skillsMarketplace.badge.updateAvailable')}</Badge>}
          {skill.notAllowed && <Badge testId="skills-marketplace-not-allowed">{t('skillsMarketplace.notAllowed')}</Badge>}
          {skill.modifiedLocally && (
            <Badge testId="skills-marketplace-modified">
              <PenLine className="size-3" aria-hidden />
              {t('skillsMarketplace.badge.modifiedLocally')}
            </Badge>
          )}
        </span>
        {skill.description && <span className={cn(settingsUI.description, settingsUI.labelDescriptionGap, 'line-clamp-2 block')}>{builtIn(skill.description)}</span>}
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-caption text-tertiary" data-testid="skills-marketplace-source">
          {[
            skill.author ? t('skillsMarketplace.byAuthor', { author: skill.author }) : null,
            // "by Anthropic · from Anthropic" says it once
            skill.author?.toLowerCase() === skill.sourceName.toLowerCase() ? null : t('skillsMarketplace.fromSource', { name: skill.sourceName }),
            skill.license ? t('skillsMarketplace.license', { license: skill.license }) : null,
          ].filter(Boolean).join(' · ')}
          {typeof skill.stars === 'number' && skill.stars > 0 && (
            <span role="img" className="inline-flex items-center gap-0.5" aria-label={t('skillsMarketplace.stars', { count: skill.stars })}>
              · <Star className="size-3" aria-hidden />{skill.stars.toLocaleString(shownLocale())}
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

function InstalledRow({ skill }: { skill: LoadedSkill & { source: MarketplaceSkillInstallScope } }) {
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
        {skill.metadata.description && <span className={cn(settingsUI.description, settingsUI.labelDescriptionGap, 'line-clamp-2 block')}>{builtIn(skill.metadata.description)}</span>}
        <span className="mt-0.5 block truncate font-mono text-caption text-tertiary" title={skill.path}>{skill.path}</span>
      </span>
    </button>
  )
}

/** The catalog entry an installed marketplace skill came from (its key is resolved by the host) */
function skillFromInstall(state: MarketplaceInstallState): MarketplaceSkill {
  const official = state.sourceId === 'anthropic' || state.sourceId === 'vercel'
  return {
    key: state.key,
    id: state.key,
    sourceId: state.sourceId,
    sourceName: SOURCE_NAMES[state.sourceId] ?? state.sourceId,
    tier: official ? 'official' : 'community',
    kind: 'skill',
    name: state.name,
    displayName: state.displayName || state.name,
    description: '',
    location: state.location,
    locationKey: state.installKey,
  }
}

/** A skill installed from the marketplace: scope, Update available, Modified locally; opens its preview */
function MarketplaceInstallRow({ state, onOpen }: { state: MarketplaceInstallState; onOpen: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className={cn(settingsUI.cardPadding, 'flex w-full items-start gap-3 text-left hover:bg-fill-hover')}
      aria-label={t('skillsMarketplace.openDetails', { name: state.displayName || state.name })}
      data-testid="skills-marketplace-install-row"
      data-scope={state.scope}
      onClick={onOpen}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary" aria-hidden>
        <Zap className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={settingsUI.label}>{state.displayName || state.name}</span>
          <InstallBadges states={[state]} />
        </span>
        <span className="mt-0.5 block text-caption text-tertiary">{t('skillsMarketplace.fromSource', { name: SOURCE_NAMES[state.sourceId] ?? state.sourceId })}</span>
        <span className="mt-0.5 block truncate font-mono text-caption text-tertiary" title={state.skillPath}>{state.skillPath}</span>
      </span>
    </button>
  )
}

/** Add from GitHub URL (SKL-03): a GitHub folder link opens the same preview as a catalog skill */
function AddFromUrl({ onResolved }: { onResolved: (skill: MarketplaceSkill) => void }) {
  const { t } = useTranslation()
  const inputId = React.useId()
  const [url, setUrl] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<SkillsMarketplaceError | null>(null)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!url.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await window.electronAPI.resolveSkillGithubUrl(url.trim())
      if (result.ok) {
        setUrl(unlessTypedOn(url, ''))
        onResolved(result.skill)
      } else {
        setError(result.error)
      }
    } catch (err) {
      setError({ code: 'network', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="mb-3 flex flex-col gap-1.5" onSubmit={(event) => void submit(event)} data-testid="skills-marketplace-add-url">
      <label htmlFor={inputId} className="flex items-center gap-1.5 text-label-sm font-medium">
        <Link2 className="size-3.5" aria-hidden />
        {t('skillsMarketplace.addFromUrl.label')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={inputId}
          value={url}
          onChange={(e) => { setUrl(e.target.value); setError(null) }}
          placeholder={t('skillsMarketplace.addFromUrl.placeholder')}
          className="min-w-[min(16rem,100%)] flex-1"
          spellCheck={false}
          autoComplete="off"
        />
        <Button type="submit" size="sm" variant="secondary" disabled={busy || !url.trim()}>
          {busy ? <Spinner className="text-sm" /> : null}
          {busy ? t('skillsMarketplace.addFromUrl.adding') : t('skillsMarketplace.addFromUrl.add')}
        </Button>
      </div>
      <p className="m-0 text-caption text-tertiary">{t('skillsMarketplace.addFromUrl.hint')}</p>
      {error && (
        <SkillsErrorNotice
          error={error}
          headline={error.code === 'unsupported' ? t('skillsMarketplace.errors.linkRefused') : undefined}
          onDismiss={() => setError(null)}
        />
      )}
    </form>
  )
}

function formatResetTime(resetAt: number): string {
  return new Date(resetAt).toLocaleTimeString(shownLocale(), { hour: 'numeric', minute: '2-digit' })
}

function StatusBanner({ page, offline, onRetry, retrying }: { page: MarketplacePage | null; offline: boolean; onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation()
  const sources = page?.sources ?? []
  const limited = sources.filter((s: SkillsCatalogSourceStatus) => s.state === 'rate_limited')
  const status = offline ? 'offline' : page?.status ?? 'ok'
  const failed = sources.filter(s => s.state !== 'ok' && s.state !== 'rate_limited')
  // In the cloud a source may be out of reach by the workspace's network rules: then trying again helps nobody
  const refused = useEgressCheck(failed.flatMap(s => s.host ?? []))
  if (status === 'ok' && limited.length === 0) return null
  const notAllowed = sourcesNotAllowed(failed, refused)
  const resetAt = limited.map(s => s.resetAt ?? 0).reduce((a, b) => Math.max(a, b), 0)
  return (
    <div className="mb-3 flex flex-col gap-2">
      {limited.length > 0 && (
        <div
          role="status"
          data-testid="skills-marketplace-rate-limit"
          className="flex items-start gap-3 rounded-[8px] border border-info/40 bg-info/5 px-3 py-2.5 text-label-sm text-secondary"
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
              {!offline && notAllowed.length > 0
                ? t('cloud.sources.registryRefused', { names: notAllowed.map(s => s.name).join(', ') })
                : status === 'offline'
                ? t('skillsMarketplace.errors.offline')
                : status === 'unavailable'
                  ? t('skillsMarketplace.errors.unavailable')
                  : t('skillsMarketplace.errors.degraded', { sources: failed.map(s => s.name).join(', ') })}
            </p>
            <EgressRefusedNotice refused={refused} className="mt-0.5 flex flex-col gap-0.5" />
            {failed.length > 0 && (
              <p className="mt-0.5 text-caption text-tertiary">
                {failed.filter(s => s.fromCache || !notAllowed.includes(s)).map(s => skillsSourceProblemText(s, t, notAllowed.includes(s))).join(' · ')}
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
      if (token !== null) setValue(unlessTypedOn(token, ''))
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
          <span className="min-w-0 flex-[1_1_8rem] text-label-sm text-secondary">
            {hasToken ? t('skillsMarketplace.github.tokenSaved') : t('skillsMarketplace.github.noToken')}
          </span>
          <Input
            type="password"
            aria-label={t('skillsMarketplace.github.tokenLabel')}
            placeholder={t('skillsMarketplace.github.tokenPlaceholder')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-64"
            {...KEY_FIELD}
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

export default function SkillsMarketplacePage({ onBack }: { onBack?: () => void }) {
  const { t } = useTranslation()
  const { activeWorkspaceId, activeSessionWorkingDirectory } = useAppShellContext()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const sessionMeta = useAtomValue(sessionMetaMapAtom)
  // The session's folder: what a Project install targets
  const workingDirectory = activeSessionWorkingDirectory ?? (sessionId ? sessionMeta.get(sessionId)?.workingDirectory : undefined)
  const allSkills = useAtomValue(skillsAtom)
  // Built-in and organisation skills (SKL-06) are not installed: Settings → Skills lists them
  const installedSkills = React.useMemo(
    () => allSkills.filter((skill): skill is LoadedSkill & { source: MarketplaceSkillInstallScope } => skill.source !== 'builtin' && skill.source !== 'org'),
    [allSkills],
  )
  const online = useOnline()
  const [tab, setTab] = React.useState<Tab>('official')
  const [query, setQuery] = React.useState('')
  const normalizedQuery = normalizeSearchText(query)
  const debouncedQuery = useDebounced(normalizedQuery, SEARCH_DELAY_MS)
  const searchPending = normalizedQuery !== debouncedQuery
  const [page, setPage] = React.useState<MarketplacePage | null>(null)
  const [skills, setSkills] = React.useState<MarketplaceSkill[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadFailed, setLoadFailed] = React.useState(false)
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
  // The preview request in flight: its downloads' and scan's progress line and Cancel (SKL-04)
  const [detailScanId, setDetailScanId] = React.useState<string | undefined>()
  const policy = useSkillsPolicy(activeWorkspaceId, workingDirectory)
  const mayInstall = useRoleAllows('skills:marketplaceInstall')

  const loadDetail = React.useCallback(async (skill: MarketplaceSkill) => {
    const request = ++detailRequestRef.current
    const scanId = newScanRequestId()
    setDetailScanId(scanId)
    setDetailLoading(true)
    setDetail(undefined)
    try {
      const result = await window.electronAPI.getSkillsMarketplaceDetail(skill.key, workingDirectory, scanId)
      if (request === detailRequestRef.current) setDetail(result)
    } catch (error) {
      if (request === detailRequestRef.current) {
        setDetail({ ok: false, key: skill.key, error: { code: 'network', message: error instanceof Error ? error.message : String(error) } })
      }
    } finally {
      if (request === detailRequestRef.current) {
        setDetailLoading(false)
        setDetailScanId(undefined)
      }
    }
  }, [workingDirectory])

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

  // Marketplace installs (SKL-03): read from their markers; Check for updates asks GitHub
  const [installs, setInstalls] = React.useState<MarketplaceInstallState[]>([])
  const [checkingUpdates, setCheckingUpdates] = React.useState(false)
  const [opStatus, setOpStatus] = React.useState<Record<string, SkillOpStatus>>({})

  const loadInstalls = React.useCallback(async (checkRemote = false): Promise<MarketplaceInstallState[] | undefined> => {
    if (!activeWorkspaceId) return undefined
    try {
      const next = await window.electronAPI.getMarketplaceSkillInstalls(activeWorkspaceId, { ...(workingDirectory ? { workingDirectory } : {}), checkRemote })
      // A local reread, or a check that could not ask, keeps what the last check found while the install is unchanged
      setInstalls(current => next.map(state => {
        if (state.updateAvailable !== undefined) return state
        const before = current.find(c => c.installKey === state.installKey && c.scope === state.scope && c.treeSha === state.treeSha)
        return before?.updateAvailable !== undefined ? { ...state, updateAvailable: before.updateAvailable } : state
      }))
      return next
    } catch (error) {
      if (checkRemote) toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
      return undefined
    }
  }, [activeWorkspaceId, workingDirectory, t])

  // Reread on opening a preview or the Installed tab: files may have been edited since
  const openSkillKey = openSkill?.key
  React.useEffect(() => { void loadInstalls() }, [loadInstalls, tab, openSkillKey])

  const checkForUpdates = async () => {
    setCheckingUpdates(true)
    const checked = await loadInstalls(true)
    setCheckingUpdates(false)
    if (!checked) return
    const updates = checked.filter(state => state.updateAvailable).length
    // Also one that says nothing about it: a workspace with an older version of the app gives no reason
    const failed = checked.filter(state => state.updateAvailable === undefined)
    if (updates > 0) toast.success(t('skillsMarketplace.installed.updatesAvailable', { count: updates }))
    else if (failed.length === 0) toast.success(t('skillsMarketplace.installed.allUpToDate'))
    if (failed.length > 0) {
      toast.error(t('skillsMarketplace.installed.checkFailed', { count: failed.length }), { description: skillsUpdateCheckProblems(failed, t) || undefined })
    }
  }

  const load = React.useCallback(async (options: { refresh?: boolean } = {}) => {
    if (!activeWorkspaceId || !catalogTab) return
    const request = ++requestRef.current
    setLoading(true)
    setLoadFailed(false)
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
      setLoadFailed(true)
      toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [activeWorkspaceId, catalogTab, debouncedQuery, workingDirectory, t])

  // A changed skills policy asks the tab again: a catalog it turned on or off (SKL-04)
  const policyStamp = policy ? JSON.stringify([policy.failedClosed, policy.catalogs, policy.installFromUrl, policy.allowedSources, policy.forbiddenSkills]) : ''
  React.useEffect(() => {
    const pendingRequests = requestRef
    setSkills([])
    setPage(null)
    setLoadingMore(false)
    void load()
    return () => { pendingRequests.current++ }
  }, [load, policyStamp])

  const loadMore = async () => {
    if (!activeWorkspaceId || !catalogTab || !page?.nextCursor || loading || loadingMore || searchPending) return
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
      if (request !== requestRef.current) return
      toast.error(t('skillsMarketplace.loadFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      if (request === requestRef.current) setLoadingMore(false)
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    await load({ refresh: true })
    setRefreshing(false)
  }

  const runOp = async (op: SkillOp, skillKey: string, request: SkillInstallRequest) => {
    if (!activeWorkspaceId) return
    const requestId = op === 'uninstall' ? undefined : newScanRequestId()
    setOpStatus(current => ({ ...current, [skillKey]: { state: 'running', op, ...(requestId ? { requestId } : {}) } }))
    const fail = (error: SkillsMarketplaceError, scan?: Pick<Extract<SkillOpStatus, { state: 'failed' }>, 'scan' | 'scanPolicy' | 'treeSha'>) =>
      setOpStatus(current => ({ ...current, [skillKey]: { state: 'failed', op, scope: request.scope, error, ...scan } }))
    try {
      const body: SkillInstallRequest = { ...request, ...(workingDirectory ? { workingDirectory } : {}), ...(requestId ? { requestId } : {}) }
      const result = op === 'install'
        ? await window.electronAPI.installMarketplaceSkill(activeWorkspaceId, body)
        : op === 'update'
          ? await window.electronAPI.updateMarketplaceSkill(activeWorkspaceId, body)
          : await window.electronAPI.uninstallMarketplaceSkill(activeWorkspaceId, body)
      if (!result.ok) return fail(result.error, { scan: result.scan, scanPolicy: result.scanPolicy, treeSha: result.treeSha })
      setOpStatus(current => {
        const { [skillKey]: _done, ...rest } = current
        return rest
      })
      const scope = t(INSTALL_SCOPE_LABEL_KEYS[result.scope])
      toast.success(t(`skillsMarketplace.toast.${op}`, { name: result.name, scope }))
      await loadInstalls()
      if (catalogTab) void load()
    } catch (error) {
      fail({ code: op === 'install' ? 'installation' : 'network', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const filteredInstalled = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = [...installedSkills].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name, shownLocale()))
    return searchItems(list, q, s => [s.metadata.name || s.slug, s.slug, s.metadata.description])
  }, [installedSkills, query])

  const openSkillInstalls = React.useMemo(() => {
    if (!openSkill) return []
    const installKey = detail?.ok ? detail.detail.installKey : undefined
    return installs.filter(state => state.key === openSkill.key || (installKey !== undefined && state.installKey === installKey))
  }, [installs, openSkill, detail])

  const filteredMarketplaceInstalls = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = [...installs].sort((a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name, shownLocale()) || a.scope.localeCompare(b.scope, shownLocale()))
    return searchItems(list, q, s => [s.displayName || s.name, s.name])
  }, [installs, query])

  const installActions = (loaded?: SkillDetail) => openSkill && (!mayInstall ? (
    <p className="text-label-sm text-secondary" data-testid="skills-marketplace-owner-only">{t('cloud.sources.ownerOnly')}</p>
  ) : (
    <SkillInstallActions
      key={loaded?.installKey ?? 'not-loaded'}
      detail={loaded}
      name={loaded ? loaded.skill.displayName || loaded.skill.name : openSkill.displayName || openSkill.name}
      installed={openSkillInstalls}
      hasProject={!!workingDirectory}
      status={opStatus[openSkill.key]}
      onInstall={(scope: MarketplaceInstallScope, options?: SkillOpOptions) => void runOp('install', openSkill.key, { key: openSkill.key, scope, ...options })}
      onUpdate={(state, force, options?: SkillOpOptions) => void runOp('update', openSkill.key, { installKey: state.installKey, scope: state.scope, ...(force ? { force } : {}), ...options })}
      onUninstall={(state, force) => void runOp('uninstall', openSkill.key, { installKey: state.installKey, scope: state.scope, ...(force ? { force } : {}) })}
      onDismissError={() => setOpStatus(current => {
        const { [openSkill.key]: _dismissed, ...rest } = current
        return rest
      })}
    />
  ))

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
      {policy && <div className="-mt-2 mb-3"><SkillsPolicyBanner policy={policy} /></div>}
      {openSkill && detailLoading && <div className="mb-2"><SkillScanProgressLine requestId={detailScanId} /></div>}
      {openSkill ? (
        <SkillDetailView
          skill={openSkill}
          detail={detail}
          loading={detailLoading}
          onBack={closeDetail}
          onRetry={() => void loadDetail(openSkill)}
          badges={openSkillInstalls.length > 0 ? <InstallBadges states={openSkillInstalls} detail={detail?.ok ? detail.detail : undefined} /> : undefined}
          actions={installActions}
          // Its repository can be gone, or GitHub not answer: what is installed can still be taken out
          failedActions={openSkillInstalls.length > 0 ? installActions() : undefined}
        />
      ) : (<>
      <div className="-mt-3 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack ?? (() => leaveSettingsFor(routes.view.skills()))}>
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
        {tab === 'community' && mayInstall && !(policy?.failedClosed !== undefined || policy?.installFromUrl === false) && <AddFromUrl onResolved={openDetail} />}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[min(12rem,100%)] flex-1">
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

        {tab === 'installed' && (
          <div className="mb-4" data-testid="skills-marketplace-installs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="m-0 text-label font-medium">{t('skillsMarketplace.installed.marketplaceTitle')}</h3>
                <p className={cn(settingsUI.description, 'm-0')}>{t('skillsMarketplace.installed.marketplaceDescription')}</p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void checkForUpdates()} disabled={checkingUpdates || installs.length === 0}>
                {checkingUpdates ? <Spinner className="text-sm" /> : <RefreshCw aria-hidden />}
                {checkingUpdates ? t('skillsMarketplace.installed.checking') : t('skillsMarketplace.installed.checkUpdates')}
              </Button>
            </div>
            <SettingsCard>
              {filteredMarketplaceInstalls.length === 0 ? (
                <div className="px-6 py-6 text-center text-label text-secondary" data-testid="skills-marketplace-installs-empty">
                  {query.trim() && installs.length > 0 ? t('skillsMarketplace.noMatches') : t('skillsMarketplace.installed.noMarketplace')}
                </div>
              ) : filteredMarketplaceInstalls.map(state => (
                <MarketplaceInstallRow key={`${state.scope}/${state.installKey}`} state={state} onOpen={() => openDetail(skillFromInstall(state))} />
              ))}
            </SettingsCard>
            <h3 className="mb-2 mt-4 text-label font-medium">{t('skillsMarketplace.installed.allTitle')}</h3>
          </div>
        )}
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
            {page?.turnedOff ? (
              <SettingsCard>
                <div className="flex flex-col gap-1 px-6 py-6 text-center" data-testid="skills-marketplace-turned-off">
                  <p className="m-0 text-label font-medium">{t('skillsMarketplace.turnedOff')}</p>
                  <p className="m-0 text-label-sm text-secondary">
                    {policy?.failedClosed ? t('settings.skills.policy.failedClosed', { reason: policy.failedClosed }) : t('skillsMarketplace.turnedOffHint')}
                  </p>
                </div>
              </SettingsCard>
            ) : (<>
            <StatusBanner page={searchPending ? null : page} offline={!online} onRetry={() => void refresh()} retrying={refreshing} />
            {searchPending || (loading && skills.length === 0) ? (
              <div className="flex items-center justify-center py-12">
                <Spinner className="text-lg text-tertiary" />
              </div>
            ) : loadFailed && skills.length === 0 ? (
              <SettingsCard>
                <MarketplaceLoadFailed message={t('skillsMarketplace.loadFailed')} onRetry={() => void refresh()} retrying={refreshing} />
              </SettingsCard>
            ) : skills.length === 0 && !page?.nextCursor ? (
              <SettingsCard>
                <div className="px-6 py-8 text-center text-label text-secondary" data-testid="skills-marketplace-empty">
                  {debouncedQuery ? t('skillsMarketplace.noMatches') : t('skillsMarketplace.empty')}
                </div>
              </SettingsCard>
            ) : skills.length > 0 ? (
              <SettingsCard className={cn(loading && 'opacity-60')}>
                {searchItems(skills, debouncedQuery, skill => [skill.displayName || skill.name, skill.name, skill.description, skill.author]).map(skill => <SkillRow key={skill.key} skill={skill} onOpen={() => openDetail(skill)} />)}
              </SettingsCard>
            ) : null}
            {page?.nextCursor && !searchPending && (
              <div className="mt-3 flex justify-center">
                <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loading || loadingMore}>
                  {loadingMore ? <Spinner className="text-sm" /> : null}
                  {t('skillsMarketplace.loadMore')}
                </Button>
              </div>
            )}
            </>)}
          </>
        )}
      </SettingsSection>

      {tab !== 'installed' && mayInstall && <GithubTokenSection hasToken={hasToken} onChanged={(next) => { setHasToken(next); void load({ refresh: true }) }} />}
      </>)}
    </SettingsPage>
  )
}
