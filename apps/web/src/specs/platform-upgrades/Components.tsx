/**
 * The components of a project on SAP or Salesforce (IMP-9), a page at a time with filters: on the page Platform upgrades those of the
 * newest inventory, on the page of an upgrade each with what the notes say of it.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PLATFORM_RISKS,
  PLATFORM_WAYS,
  PLATFORMS,
  SALESFORCE_WAY_NAMES,
  SAP_WAY_NAMES,
  SINCE_BEFORE,
  UPGRADE_LISTS,
  type NotedName,
  type Platform,
  type PlatformFinding,
  type PlatformObjectJson,
  type PlatformObjects,
  type PlatformObjectsQuery,
  type PlatformRisk,
  type PlatformUpgrade,
  type PlatformWay,
  type UpgradeList,
} from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useMoreAgain } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeFilePath } from '../paths'
import { API_STATE_KEYS, LIST_KEYS, LIST_TEXT_KEYS, LISTS, listOf, PLATFORM_KEYS, RISK_KEYS, SAY_KEYS, SINCE_KEYS, upgradesProblem, wayWords, type UpgradesProblem } from './model'
import { BADGE, LINK, RiskBadge, VerdictBadge } from './parts'

export interface Place {
  orgSlug: string
  projectKey: string
}

const FILES_SHOWN = 3

function CodeLink({ url, children }: { url: string | null; children: string }) {
  return url ? <a href={url} target="_blank" rel="noreferrer noopener" className={`${LINK} wrap-anywhere`}>{children}</a> : <span className="wrap-anywhere">{children}</span>
}

/** The notes at a passage; without one (they have a newer version than was compared) the file. */
const notesPath = (at: Place, { fileId, passage }: { fileId: string; passage: string | null }) => knowledgeFilePath(at.orgSlug, at.projectKey, fileId, { passage })

/** The names of the notes, those that go away first, each at its passage. */
function NotedNames({ names, goes, at }: { names: readonly NotedName[]; goes: boolean; at: Place }) {
  const { t } = useTranslation()
  if (names.length === 0) return null
  return (
    <p className="min-w-0 wrap-anywhere" data-noted={goes ? 'goes' : 'spoken'}>
      {t(goes ? 'specs.upgrades.component.goes' : 'specs.upgrades.component.spoken')}{' '}
      {names.map((n, i) => (
        <span key={`${n.fileId} ${n.passage} ${n.name}`}>
          {i > 0 && ', '}
          <ShellLink href={notesPath(at, n)} className={LINK}><code dir="ltr">{n.name}</code></ShellLink>
        </span>
      ))}
    </p>
  )
}

function Said({ said, at }: { said: NonNullable<PlatformFinding['said']>; at: Place }) {
  const { t } = useTranslation()
  const values = { verdict: t(SAY_KEYS[said.verdict]), date: formatDate(said.at), person: said.by?.name ?? t('specs.upgrades.component.somebody') }
  return (
    <div className="flex min-w-0 flex-col gap-1 border-s-2 border-border ps-2" data-said={said.agent ? 'agent' : 'person'}>
      <p className="font-medium">{said.agent ? t('specs.upgrades.component.saidAgent', values) : t('specs.upgrades.component.saidPerson', values)}</p>
      <p className="wrap-anywhere" dir="auto">{said.reason}</p>
      {said.from && <p><ShellLink href={notesPath(at, said.from)} className={LINK} data-said-from="">{t('specs.upgrades.component.passage')}</ShellLink></p>}
      {said.outdated && <p className="font-medium" data-said-outdated="">{t('specs.upgrades.component.outdated')}</p>}
    </div>
  )
}

/** `upgrade`: what the notes say of it is shown; `gone`: it is no longer there, so nothing is said of it. */
export function ComponentRow({ component: o, at, upgrade, onSay }: { component: PlatformObjectJson; at: Place; upgrade: { before: string | null } | null; onSay?: (component: PlatformObjectJson) => void }) {
  const { t } = useTranslation()
  const isGone = o.since === 'gone'
  const list = listOf(o.finding)
  const name = t('specs.upgrades.component.name', { type: o.type, name: o.name })
  const isOld = o.apiVersion !== null && (o.apiVersion.state === 'retired' || o.apiVersion.state === 'ending')
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-4 text-label-sm sm:px-5" data-component={o.name} data-component-list={upgrade && !isGone ? list : undefined}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2">
          <h3 className="min-w-0 text-label font-semibold wrap-anywhere" dir="ltr">{name}</h3>
          {upgrade && !isGone && <VerdictBadge list={list} />}
          {o.since && <span className={`${BADGE} border-border`} data-since={o.since}>{t(SINCE_KEYS[o.since], { name: upgrade?.before ?? '' })}</span>}
        </div>
        {onSay && !isGone && <SecondaryButton onClick={() => onSay(o)} aria-label={t('specs.upgrades.say.buttonOf', { name })} data-say="">{t('specs.upgrades.say.button')}</SecondaryButton>}
      </div>
      {o.finding && !isGone && (
        <>
          <NotedNames names={o.finding.names.filter((n) => n.goes)} goes at={at} />
          <NotedNames names={o.finding.names.filter((n) => !n.goes)} goes={false} at={at} />
          {o.finding.hiddenNames > 0 && <p data-hidden-names={o.finding.hiddenNames}>{t('specs.upgrades.component.hidden', { count: o.finding.hiddenNames, formatted: formatNumber(o.finding.hiddenNames) })}</p>}
          {o.finding.said && <Said said={o.finding.said} at={at} />}
        </>
      )}
      {o.calls.map((c) => (
        <p key={`${c.path} ${c.version}`} className="min-w-0 wrap-anywhere" data-api-call={c.state}>
          {t(API_STATE_KEYS[c.state], { version: c.version.toFixed(1), release: c.since ?? '' })} <CodeLink url={c.url}>{t('specs.upgrades.component.line', { path: c.path, line: c.line })}</CodeLink>
        </p>
      ))}
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-foreground/70">
        <span title={t(wayWords(o.platform, o.way).text)}>{t(wayWords(o.platform, o.way).name)}</span>
        <RiskBadge risk={o.risk} />
        {isOld && <span data-api-saved={o.apiVersion!.state}>{t('specs.upgrades.component.savedWith', { version: o.apiVersion!.version.toFixed(1) })}</span>}
      </div>
      {o.of !== null && <p className="text-foreground/70 wrap-anywhere">{t('specs.upgrades.component.of', { name: o.of })}</p>}
      <p className="min-w-0 text-foreground/70 wrap-anywhere">
        <span dir="auto">{o.repository}</span>:{' '}
        {o.files.slice(0, FILES_SHOWN).map((f, i) => (
          <span key={f.path}>{i > 0 && ', '}<CodeLink url={f.url}>{f.path}</CodeLink></span>
        ))}
        {o.fileCount > FILES_SHOWN && ` ${t('specs.upgrades.component.moreFiles', { count: o.fileCount - FILES_SHOWN, formatted: formatNumber(o.fileCount - FILES_SHOWN) })}`}
      </p>
    </li>
  )
}

export interface Filters {
  platform: Platform | ''
  way: PlatformWay | ''
  risk: PlatformRisk | ''
  api: 'calls' | 'saved' | ''
  query: string
  /** Of an upgrade. */
  list: UpgradeList | ''
  show: 'new' | 'changed' | 'gone' | 'outdated' | ''
}
export const NO_FILTERS: Filters = { platform: '', way: '', risk: '', api: '', query: '', list: '', show: '' }
/** What each filter can be, for one that comes from the address. */
export const FILTER_VALUES = { platform: PLATFORMS, way: PLATFORM_WAYS, risk: PLATFORM_RISKS, api: ['calls', 'saved'], list: UPGRADE_LISTS, show: [...SINCE_BEFORE, 'outdated'] } as const

/** What the platform is asked for. A component that is gone has no verdict, so the list does not count then. */
export function objectsQuery(f: Filters, upgradeId: string | null): PlatformObjectsQuery {
  const query = f.query.trim()
  return {
    ...(upgradeId ? { upgradeId } : {}),
    ...(f.platform ? { platform: f.platform } : {}),
    ...(f.way ? { way: f.way } : {}),
    ...(f.risk ? { risk: f.risk } : {}),
    ...(f.api ? { api: f.api } : {}),
    ...(query ? { query } : {}),
    ...(f.list && f.show !== 'gone' ? { list: f.list } : {}),
    ...(f.show === 'outdated' ? { outdated: 'true' as const } : f.show ? { since: f.show } : {}),
  }
}

function Choice({ id, name, label, value, all, options, onChange }: { id: string; name: string; label: string; value: string; all: string; options: ReadonlyArray<readonly [string, string]>; onChange(value: string): void }) {
  return (
    <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} className={SPECS_FIELD} value={value} onChange={(event) => onChange(event.target.value)} data-component-filter={name}>
        <option value="">{all}</option>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  )
}

/** `platforms`: those that the inventory has; `upgrade`: its lists with their numbers, and what is new since the one before. */
export function ComponentFilters({ filters, platforms, upgrade, onFilters }: { filters: Filters; platforms: readonly Platform[]; upgrade: Pick<PlatformUpgrade, 'before' | 'counts' | 'outdated'> | null; onFilters(next: Filters): void }) {
  const { t } = useTranslation()
  const id = useId()
  const set = (part: Partial<Filters>) => onFilters({ ...filters, ...part })
  const platform = filters.platform || (platforms.length === 1 ? platforms[0]! : null)
  const ways = platform === 'sap' ? SAP_WAY_NAMES : SALESFORCE_WAY_NAMES
  const before = upgrade?.before ?? null
  const shows = [
    ...(before ? ([['new', before.new], ['changed', before.changed], ['gone', before.gone]] as const).map(([s, n]) => [s, t('specs.upgrades.filter.counted', { name: t(SINCE_KEYS[s], { name: before.name }), n: formatNumber(n) })] as const) : []),
    ...(upgrade && upgrade.outdated > 0 ? [['outdated', t('specs.upgrades.filter.counted', { name: t('specs.upgrades.filter.outdated'), n: formatNumber(upgrade.outdated) })] as const] : []),
  ]
  const counts = upgrade?.counts
  const numbers = counts && { touched: counts.touched, maybe: counts.maybe, not_named: counts.notNamed, nothing_to_do: counts.nothingToDo }
  return (
    <div className="flex min-w-0 flex-col gap-3" data-component-filters="">
      {numbers && filters.show !== 'gone' && (
        <div role="group" aria-label={t('specs.upgrades.filter.lists')} className="flex min-w-0 flex-wrap gap-2">
          {(['', ...LISTS] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={filters.list === l}
              onClick={() => set({ list: l })}
              className={`inline-flex min-h-8 items-center rounded-md border px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${filters.list === l ? 'border-accent bg-accent-tint font-medium' : 'border-[color:var(--border-control)]'}`}
              data-upgrade-list={l || 'all'}
            >
              {l === '' ? t('specs.upgrades.filter.allComponents') : t('specs.upgrades.filter.counted', { name: t(LIST_KEYS[l]), n: formatNumber(numbers[l]) })}
            </button>
          ))}
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-[2] basis-56 flex-col gap-1">
          <label htmlFor={`${id}-query`} className="text-label-sm font-medium">{t('specs.upgrades.filter.search')}</label>
          <input id={`${id}-query`} type="search" autoComplete="off" className={SPECS_FIELD} value={filters.query} maxLength={100} onChange={(event) => set({ query: event.target.value })} data-component-search="" />
        </div>
        {shows.length > 0 && <Choice id={`${id}-show`} name="show" label={t('specs.upgrades.filter.show')} value={filters.show} all={t('specs.upgrades.filter.everything')} options={shows} onChange={(v) => set({ show: v as Filters['show'] })} />}
        {platforms.length > 1 && <Choice id={`${id}-platform`} name="platform" label={t('specs.upgrades.filter.platform')} value={filters.platform} all={t('specs.upgrades.filter.all')} options={PLATFORMS.map((p) => [p, t(PLATFORM_KEYS[p])] as const)} onChange={(v) => set({ platform: v as Platform | '', way: '', api: '' })} />}
        {platform && <Choice id={`${id}-way`} name="way" label={t('specs.upgrades.filter.way')} value={filters.way} all={t('specs.upgrades.filter.all')} options={ways.map((w) => [w, t(wayWords(platform, w).name)] as const)} onChange={(v) => set({ way: v as PlatformWay | '' })} />}
        <Choice id={`${id}-risk`} name="risk" label={t('specs.upgrades.filter.risk')} value={filters.risk} all={t('specs.upgrades.filter.all')} options={PLATFORM_RISKS.map((r) => [r, t(RISK_KEYS[r])] as const)} onChange={(v) => set({ risk: v as PlatformRisk | '' })} />
        {platform !== 'sap' && <Choice id={`${id}-api`} name="api" label={t('specs.upgrades.filter.api')} value={filters.api} all={t('specs.upgrades.filter.all')} options={[['calls', t('specs.upgrades.filter.apiCalls')], ['saved', t('specs.upgrades.filter.apiSaved')]]} onChange={(v) => set({ api: v as Filters['api'] })} />}
      </div>
    </div>
  )
}

const SEARCH_PAUSE_MS = 250

interface ListState {
  status: 'loading' | 'ready' | 'error'
  /** What the items are the answer to. */
  of: string
  items: PlatformObjectJson[]
  total: number
  next: string | null
  problem: UpgradesProblem | null
}

/** The components that match, with the next page on demand. `round`: another value has the page read again. */
export function Components({ client, params, at, upgrade, platforms, filters, round, onFilters, onSay, children }: {
  client: SpecsClient
  params: { orgId: string; projectId: string }
  at: Place
  upgrade: PlatformUpgrade | null
  platforms: readonly Platform[]
  filters: Filters
  round: number | string
  onFilters(next: Filters): void
  onSay?: (component: PlatformObjectJson) => void
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const { orgId, projectId } = params
  const [state, setState] = useState<ListState>({ status: 'loading', of: '', items: [], total: 0, next: null, problem: null })
  const [again, setAgain] = useState(0)
  const [isMore, setMore] = useState(false)
  const reads = useRef(0)
  const query = JSON.stringify(objectsQuery(filters, upgrade?.id ?? null))
  const read = useCallback((q: string, cursor?: string): Promise<PlatformObjects> => client.call('specs.platform.objects', { params: { orgId, projectId }, query: { ...(JSON.parse(q) as PlatformObjectsQuery), ...(cursor ? { cursor } : {}) } }), [client, orgId, projectId])

  const typed = useRef(filters.query)
  useEffect(() => {
    const mine = ++reads.current
    const isTyping = typed.current !== filters.query
    typed.current = filters.query
    setMore(false)
    setState((now) => ({ ...now, status: 'loading', problem: null }))
    const timer = setTimeout(
      () => {
        read(query).then(
          (page) => mine === reads.current && setState({ status: 'ready', of: query, items: page.items, total: page.total, next: page.nextCursor, problem: null }),
          (error: unknown) => mine === reads.current && setState({ status: 'error', of: query, items: [], total: 0, next: null, problem: upgradesProblem(error) }),
        )
      },
      isTyping ? SEARCH_PAUSE_MS : 0,
    )
    return () => clearTimeout(timer)
    // `filters.query` is part of `query`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, query, round, again])
  useEffect(() => () => void (reads.current += 1), [])

  async function more() {
    if (!state.next || isMore) return
    const mine = reads.current
    setMore(true)
    try {
      const page = await read(state.of, state.next)
      if (mine === reads.current) setState((now) => ({ ...now, items: [...now.items, ...page.items.filter((o) => !now.items.some((x) => x.id === o.id))], total: page.total, next: page.nextCursor }))
    } catch (error) {
      if (mine === reads.current) setState((now) => ({ ...now, problem: upgradesProblem(error) }))
    } finally {
      if (mine === reads.current) setMore(false)
    }
  }

  const { items, total } = state
  useMoreAgain('components', state.status === 'ready' ? items.length : null, state.next && !isMore && state.problem === null ? () => void more() : null)
  const text = upgrade && filters.list && filters.show !== 'gone' ? t(LIST_TEXT_KEYS[filters.list]) : null
  return (
    <div className="flex min-w-0 flex-col gap-3" data-components={state.status}>
      <ComponentFilters filters={filters} platforms={platforms} upgrade={upgrade} onFilters={onFilters} />
      {text && <p className="max-w-3xl text-label-sm" data-list-text={filters.list}>{text}</p>}
      {children}
      {state.status === 'loading' && items.length === 0 && <SkeletonRows rows={4} label={t('specs.upgrades.components.loading')} />}
      {state.problem && <SpecsProblemNotice problem={state.problem} onRetry={() => (state.status === 'error' ? setAgain((n) => n + 1) : void more())} />}
      <p role="status" className="text-label-sm text-foreground/70 empty:hidden" data-components-total={state.status === 'ready' ? total : undefined}>
        {state.status === 'ready' && (total === 0 ? t('specs.upgrades.components.none') : t('specs.upgrades.components.total', { count: total, formatted: formatNumber(total) }))}
      </p>
      {items.length > 0 && (
        <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border`} aria-label={t('specs.upgrades.components.title')} aria-busy={state.status === 'loading'}>
          {items.map((o) => <ComponentRow key={o.id} component={o} at={at} upgrade={upgrade && { before: upgrade.before?.name ?? null }} onSay={onSay} />)}
        </ul>
      )}
      {state.next && state.status === 'ready' && <SecondaryButton className="self-start" disabled={isMore} onClick={() => void more()} data-components-more="">{t(isMore ? 'specs.upgrades.components.loadingMore' : 'specs.upgrades.components.more')}</SecondaryButton>}
    </div>
  )
}
