/**
 * A project's feedback inbox, `/o/:orgSlug/specs/:projectKey/feedback` (SAG-05 step 6): every item from the public
 * form, the API, MCP and members, newest first, with its key, title, source, status, theme and age.
 *
 * - Filters: status, theme (or no theme), source, when it came in and a search of title and text (a key, `FB-12`, finds that item);
 *   they live in the address, so a copied link shows the same list.
 * - People who may triage tick items and set their status or theme at once (one change per item, each with the version
 *   they saw: an item changed meanwhile is left as it is and counted), and run **Suggest themes** (its panel:
 *   `ThemeProposalsPanel.tsx`).
 * - **New feedback** for every member (source Member), unless the project's system was switched off.
 *
 * Titles are plain text. The inbox reads the list again after a change of its own, a decision on a proposal, and
 * when a new item was sent from here.
 */
import { useMoreAgain } from '../../shell/kept-place'
import { ListSearch } from '../components/ListSearch'
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FEEDBACK_LIMITS, FEEDBACK_SOURCES, type FeedbackStatus, type FeedbackSummary, type SpecProjectDetail, type Theme } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { canCancel } from '../agent/model'
import { addToChat, addToChatShown } from '../agent/chat/add-to-chat'
import { useAppliedFeedback } from '../agent/chat/applied'
import { refOfItem } from '../agent/chat/references'
import { AtFoot, ChosenBar, CLEAR_OF_FOOT, LetGoButton, SaidAtFoot } from '../components/AtFoot'
import { notRead } from '../components/choices'
import type { SpecsProblem } from '../specs-errors'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEventsOf } from '../design-docs/links-store'
import { MessageSquareText } from 'lucide-react'
import { ProjectEmpty } from '../components/ProjectEmpty'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { WithProject } from '../pages/WithProject'
import { feedbackItemPath, themePath } from '../paths'
import { comesWords } from './alarm-model'
import { ALL_FEEDBACK, asksForList, FEEDBACK_DAYS, feedbackProblem, filtersOfSearch, hasFilters, isFeedbackEvent, listQueryOf, mayTriage, NO_FILTERS, searchOfFilters, SETTABLE_STATUSES, SOURCE_KEYS, STATUS_KEYS, type FeedbackProblem, type InboxFilters } from './model'
import { KindBadge } from './FromApplication'
import { changeItem } from './lookups'
import { NewFeedbackForm } from './NewFeedbackForm'
import { FeedbackNav, FeedbackProblemNotice, LabelledSelect, StatusBadge } from './parts'
import { createSuggestStore, type SuggestStore } from './suggest-store'
import { ThemeOptions } from './ThemeOptions'
import { ThemeProposalsPanel } from './ThemeProposalsPanel'
import { pathOfList, searchOfList } from './walk'
import { rowsToLastRead, useStandAtLastRead } from '../components/walk/last-read'
import { readAsLong } from '../tests/model'
import { isUnread, type ListNow, useAgain, whileRead } from '../tests/use-again'
import { serverNow } from '../../server-clock'
import { useNow } from '../../shell/use-now'

export const INBOX_PAGE_SIZE = 50
const SEARCH_SETTLE_MS = 300

export interface InboxList extends ListNow {
  items: readonly FeedbackSummary[]
  next: string | null
  problem: FeedbackProblem | null
}

export interface BulkChange {
  status?: FeedbackStatus
  /** A theme's id, or null to take the theme off. */
  themeId?: string | null
}

export interface BulkResult {
  changed: number
  conflicts: number
  failed: number
}

export interface FeedbackInboxViewProps {
  orgSlug: string
  projectKey: string
  filters: InboxFilters
  themes: readonly Theme[]
  /** Says that the themes could not be read, with Retry. */
  themesUnread?: ReactNode
  list: InboxList
  /** Everybody who sees the project, unless its system was switched off (RPL-9). */
  canSend: boolean
  canTriage: boolean
  selected: ReadonlySet<string>
  now: number
  /** The list can be filtered by when an item came in, as the number on the home does (SHL-2). */
  bulkBusy?: boolean
  bulkResult?: BulkResult | null
  /** The newest item sent from this page (its key and link). */
  sent?: { key: string } | null
  /** Suggest themes is on its way or running. */
  suggestBusy?: boolean
  newFeedback?: ReactNode
  proposals?: ReactNode
  onFilters(next: InboxFilters): void
  onMore(): void
  onRetry(): void
  onToggle(id: string, on: boolean): void
  onToggleAll(on: boolean): void
  onBulk(change: BulkChange): void
  /** What the last change of several came to was read, or the next one begins. */
  onResultRead(): void
  onNewFeedback(): void
  onSuggest(): void
  /** AGT-4.3: Add to chat on a row: the item goes into Ask the agent's question box (shown when given). */
  onAddToChat?(item: FeedbackSummary, from: Element): void
}

function Filters({ filters, themes, onFilters }: Pick<FeedbackInboxViewProps, 'filters' | 'themes' | 'onFilters'>) {
  const { t } = useTranslation()
  const id = useId()
  // an address may hold a number of days that is not offered: it stays the chosen one
  const days = filters.days === null || (FEEDBACK_DAYS as readonly number[]).includes(filters.days) ? FEEDBACK_DAYS : [...FEEDBACK_DAYS, filters.days].sort((a, b) => a - b)
  return (
    <div className="spec-list-filters" role="search" aria-label={t('specs.feedback.filters.label')} data-feedback-filters="">
      <div className="flex min-w-[min(12rem,100%)] flex-1 flex-col gap-1">
        <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{t('specs.feedback.filters.search')}</label>
        <ListSearch
          id={`${id}-q`}
          value={filters.query}
          maxLength={200}
          placeholder={t('specs.feedback.filters.searchHint')}
          onChange={(event) => onFilters({ ...filters, query: event.target.value })}
          data-feedback-search=""
        />
      </div>
      <LabelledSelect id={`${id}-status`} label={t('specs.feedback.field.status')} value={filters.status ?? ''} onChange={(event) => onFilters({ ...filters, status: (event.target.value || null) as FeedbackStatus | null })} data-filter="status">
        <option value="">{t('specs.feedback.filters.any')}</option>
        {Object.entries(STATUS_KEYS).map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
      </LabelledSelect>
      <LabelledSelect id={`${id}-theme`} label={t('specs.feedback.field.theme')} value={filters.theme ?? ''} onChange={(event) => onFilters({ ...filters, theme: event.target.value || null })} data-filter="theme">
        <option value="">{t('specs.feedback.filters.any')}</option>
        <option value="none">{t('specs.feedback.filters.noTheme')}</option>
        <ThemeOptions themes={themes} />
      </LabelledSelect>
      <LabelledSelect id={`${id}-source`} label={t('specs.feedback.field.source')} value={filters.source ?? ''} onChange={(event) => onFilters({ ...filters, source: (event.target.value || null) as InboxFilters['source'] })} data-filter="source">
        <option value="">{t('specs.feedback.filters.any')}</option>
        {FEEDBACK_SOURCES.map((source) => <option key={source} value={source}>{t(SOURCE_KEYS[source])}</option>)}
      </LabelledSelect>
      <LabelledSelect id={`${id}-days`} label={t('specs.feedback.filters.received')} value={filters.days ?? ''} onChange={(event) => onFilters({ ...filters, days: Number(event.target.value) || null })} data-filter="days">
        <option value="">{t('specs.feedback.filters.anyTime')}</option>
        {days.map((n) => <option key={n} value={n}>{t('specs.feedback.filters.lastDays', { count: n })}</option>)}
      </LabelledSelect>
      {hasFilters(filters) && <SecondaryButton onClick={() => onFilters(NO_FILTERS)} data-feedback-clear="">{t('specs.feedback.filters.clear')}</SecondaryButton>}
    </div>
  )
}

function BulkBar({ count, themes, busy, onBulk, onClear }: { count: number; themes: readonly Theme[]; busy: boolean; onBulk(change: BulkChange): void; onClear(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [status, setStatus] = useState('')
  const [theme, setTheme] = useState('')
  const change: BulkChange = { ...(status ? { status: status as FeedbackStatus } : {}), ...(theme ? { themeId: theme === 'none' ? null : theme } : {}) }
  return (
    <ChosenBar
      label={t('specs.feedback.bulk.label')}
      title={<p className="text-label-sm font-medium" aria-live="polite">{t('specs.feedback.bulk.selected', { count })}</p>}
      className="flex flex-wrap items-end gap-3" data-feedback-bulk=""
    >
      <LabelledSelect id={`${id}-status`} label={t('specs.feedback.bulk.setStatus')} value={status} onChange={(event) => setStatus(event.target.value)} disabled={busy} data-bulk-status="">
        <option value="">{t('specs.feedback.bulk.keep')}</option>
        {SETTABLE_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
      </LabelledSelect>
      <LabelledSelect id={`${id}-theme`} label={t('specs.feedback.bulk.setTheme')} value={theme} onChange={(event) => setTheme(event.target.value)} disabled={busy} data-bulk-theme="">
        <option value="">{t('specs.feedback.bulk.keep')}</option>
        <option value="none">{t('specs.feedback.filters.noTheme')}</option>
        <ThemeOptions themes={themes.filter((th) => th.status !== 'archived')} />
      </LabelledSelect>
      <PrimaryButton onClick={() => onBulk(change)} disabled={busy || Object.keys(change).length === 0} data-feedback-bulk-apply="">
        {busy ? t('specs.feedback.bulk.applying') : t('specs.feedback.bulk.apply')}
      </PrimaryButton>
      <LetGoButton onClear={onClear} disabled={busy} backTo="[data-feedback-tick-all]" />
    </ChosenBar>
  )
}

export function FeedbackInboxView(props: FeedbackInboxViewProps) {
  const { t, i18n } = useTranslation()
  const { orgSlug, projectKey, filters, themes, list, canSend, canTriage, selected, now } = props
  // EAS-3: a message knows which list it was opened from, and goes on to the next one in it
  const inList = searchOfList({ of: 'list', filters })
  const allTicked = list.items.length > 0 && list.items.every((i) => selected.has(i.id))
  return (
    <div className="spec-list-panel" data-feedback-inbox="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FeedbackNav orgSlug={orgSlug} projectKey={projectKey} current="inbox" />
        <div className="flex flex-wrap gap-2">
          {canSend && <SecondaryButton onClick={props.onNewFeedback} data-new-feedback-open="">{t('specs.feedback.new.open')}</SecondaryButton>}
          {canTriage && (
            <PrimaryButton onClick={props.onSuggest} disabled={props.suggestBusy} data-suggest-themes="">
              {t('specs.feedback.suggest.start')}
            </PrimaryButton>
          )}
        </div>
      </div>
      {props.sent && (
        <Notice tone="info">
          {t('specs.feedback.new.sent', { key: props.sent.key })}{' '}
          <ShellLink href={feedbackItemPath(orgSlug, projectKey, props.sent.key)} className="underline underline-offset-2" data-feedback-sent-open="">{t('specs.feedback.new.addFiles')}</ShellLink>
        </Notice>
      )}
      {props.newFeedback}
      {props.proposals}
      <Filters filters={filters} themes={themes} onFilters={props.onFilters} />
      {props.themesUnread}
      <AtFoot>
        <SaidAtFoot takesFocus onDismiss={props.onResultRead} data-feedback-bulk-result="">
          {props.bulkResult && [
            t('specs.feedback.bulk.done', { count: props.bulkResult.changed }),
            props.bulkResult.conflicts > 0 && t('specs.feedback.bulk.conflicts', { count: props.bulkResult.conflicts }),
            props.bulkResult.failed > 0 && t('specs.feedback.bulk.failed', { count: props.bulkResult.failed }),
          ].filter(Boolean).join(' ')}
        </SaidAtFoot>
        {canTriage && selected.size > 0 && <BulkBar count={selected.size} themes={themes} busy={Boolean(props.bulkBusy)} onBulk={props.onBulk} onClear={() => props.onToggleAll(false)} />}
      </AtFoot>
      {isUnread(list) ? (
        <SkeletonRows rows={4} label={t('specs.feedback.inbox.loading')} />
      ) : list.status === 'error' && list.items.length === 0 ? (
        <FeedbackProblemNotice problem={list.problem} onRetry={props.onRetry} />
      ) : list.items.length === 0 ? (
        <ProjectEmpty icon={MessageSquareText} data-feedback-empty="">
          <p className="text-label-sm text-muted-foreground">{hasFilters(filters) ? t('specs.feedback.inbox.noMatch') : t('specs.feedback.inbox.empty')}</p>
        </ProjectEmpty>
      ) : (
        <div className={`overflow-x-auto ${selected.size > 0 ? CLEAR_OF_FOOT : ''}`}>
          <table className="spec-list-table spec-records w-full md:min-w-[40rem] border-collapse text-left text-label-sm" data-feedback-table="">
            <caption className="sr-only">{t('specs.feedback.inbox.caption')}</caption>
            <thead>
              <tr className="border-b border-border text-foreground/70">
                {canTriage && (
                  <th scope="col" className="w-8 py-2 pr-2">
                    <label className="inline-flex items-center gap-2">
                      <input type="checkbox" className="size-4" checked={allTicked} aria-label={t('specs.feedback.bulk.all')} onChange={(event) => props.onToggleAll(event.target.checked)} data-feedback-tick-all="" />
                      <span aria-hidden="true" className="md:hidden">{t('specs.feedback.bulk.all')}</span>
                    </label>
                  </th>
                )}
                <th scope="col" className="py-2 pr-3 font-medium">{t('specs.feedback.field.key')}</th>
                <th scope="col" className="py-2 pr-3 font-medium">{t('specs.feedback.field.title')}</th>
                <th scope="col" className="py-2 pr-3 font-medium">{t('specs.feedback.field.source')}</th>
                <th scope="col" className="py-2 pr-3 font-medium">{t('specs.feedback.field.status')}</th>
                <th scope="col" className="py-2 pr-3 font-medium">{t('specs.feedback.field.theme')}</th>
                <th scope="col" className="py-2 font-medium">{t('specs.feedback.field.age')}</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((item) => (
                <tr key={item.id} className="border-b border-border align-top" data-feedback-row={item.key}>
                  {canTriage && (
                    <td className="py-2 pr-2">
                      <input type="checkbox" className="size-4" checked={selected.has(item.id)} aria-label={t('specs.feedback.bulk.tick', { key: item.key })} onChange={(event) => props.onToggle(item.id, event.target.checked)} data-feedback-tick={item.key} />
                    </td>
                  )}
                  <td className="whitespace-nowrap py-2 pr-3 font-mono">
                    <ShellLink href={feedbackItemPath(orgSlug, projectKey, item.key, inList)} className="underline-offset-2 hover:underline">{item.key}</ShellLink>
                  </td>
                  <td className="spec-record-title max-w-md py-2 pr-3">
                    <ShellLink href={feedbackItemPath(orgSlug, projectKey, item.key, inList)} className="break-words underline-offset-2 hover:underline" data-feedback-title="">{item.title}</ShellLink>
                    {props.onAddToChat && (
                      <button
                        type="button"
                        onClick={(event) => props.onAddToChat?.(item, event.currentTarget)}
                        aria-label={t('specs.agent.chat.addToChatItem', { key: item.key })}
                        className="ms-2 inline-flex min-h-7 items-center whitespace-nowrap rounded-md bg-accent-tint px-2 text-label-sm font-medium text-accent hover:bg-accent-tint-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        data-feedback-add-to-chat={item.key}
                      >
                        {t('specs.agent.chat.addToChat')}
                      </button>
                    )}
                  </td>
                  <td data-field={t('specs.feedback.field.source')} className="py-2 pr-3">
                    <span className="flex flex-wrap items-center gap-1.5">
                      {t(SOURCE_KEYS[item.source])}
                      {item.kind && <KindBadge kind={item.kind} />}
                      {item.times > 1 && <span className="text-foreground/70" title={item.source === 'alarm' ? comesWords(item, now, i18n.language, t) : t('specs.feedback.item.cameAgain', { count: item.times, when: relativeTime(item.lastAt, now, i18n.language) ?? item.lastAt })} data-feedback-times={item.times}>{t('specs.feedback.inbox.times', { count: item.times })}</span>}
                    </span>
                  </td>
                  <td data-field={t('specs.feedback.field.status')} className="py-2 pr-3"><StatusBadge status={item.status} /></td>
                  <td data-field={t('specs.feedback.field.theme')} className="py-2 pr-3">
                    {item.theme ? <ShellLink href={themePath(orgSlug, projectKey, item.theme.key)} className="break-words underline-offset-2 hover:underline">{item.theme.title}</ShellLink> : <span className="text-foreground/65">{t('specs.feedback.filters.noTheme')}</span>}
                  </td>
                  <td data-field={t('specs.feedback.field.age')} className="whitespace-nowrap py-2" title={formatDateTime(item.createdAt)}>{relativeTime(item.createdAt, now, i18n.language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.status === 'error' && list.items.length > 0 && <FeedbackProblemNotice problem={list.problem} onRetry={props.onMore} />}
      {list.next && (
        <SecondaryButton onClick={props.onMore} disabled={list.more} className="self-start" data-feedback-more="">
          {list.more ? t('specs.feedback.inbox.loadingMore') : t('specs.feedback.inbox.more')}
        </SecondaryButton>
      )}
    </div>
  )
}

/** Suggest themes for as long as the page is open (FDB-2's screen has it too). */
export function useSuggestStore(client: SpecsClient, orgId: string, projectId: string, onChanged: () => void): SuggestStore {
  const changed = useRef(onChanged)
  changed.current = onChanged
  const store = useMemo(() => createSuggestStore({ client, orgId, projectId, onChanged: () => changed.current() }), [client, orgId, projectId])
  useEffect(() => {
    void store.load()
    return () => store.stop()
  }, [store])
  return store
}

function InboxController({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const canTriage = mayTriage(project)
  const userId = useSession().session?.user.id ?? null
  const [filters, setFilters] = useInAddress(
    filtersOfSearch,
    // the plain address is another page (FDB-2)
    (one) => searchOfFilters(one) || ALL_FEEDBACK,
    asksForList,
  )
  const [list, setList] = useState<InboxList>({ status: 'loading', items: [], next: null, problem: null, more: false })
  const [themes, setThemes] = useState<readonly Theme[]>([])
  const [themesUnread, setThemesUnread] = useState<SpecsProblem | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null)
  const [composing, setComposing] = useState(false)
  const [sent, setSent] = useState<{ key: string } | null>(null)
  const [now, setNow] = useNow()
  const read = useRef(0)
  const params = { orgId: org.orgId, projectId: project.id }

  const themesRound = useRef(0)
  const areThemesRead = useRef(false)
  const loadThemes = useCallback(() => {
    const mine = ++themesRound.current
    void client.call('specs.themes.list', { params: { orgId: org.orgId, projectId: project.id }, query: {} }).then(
      (answer) => {
        if (mine !== themesRound.current) return
        areThemesRead.current = true
        setThemes(answer.items)
        setThemesUnread(null)
      },
      // the ones that were read before stay when only a later look fails
      (error: unknown) => { if (mine === themesRound.current && !areThemesRead.current) setThemesUnread(notRead('themes', error)) },
    )
  }, [client, org.orgId, project.id])

  const load = useCallback(
    async (f: InboxFilters, shown?: () => number) => {
      const n = ++read.current
      setList((current) => whileRead(current, shown !== undefined))
      // whoever comes back far down in the list waits for half as many answers
      const size = (shown?.() ?? 0) > INBOX_PAGE_SIZE ? FEEDBACK_LIMITS.pageItems : INBOX_PAGE_SIZE
      try {
        const { items, next } = await readAsLong(shown, async (cursor) => {
          const page = await client.call('specs.feedback.list', { params: { orgId: org.orgId, projectId: project.id }, query: listQueryOf(f, cursor, size) })
          return { items: page.items, nextCursor: page.nextCursor ?? null }
        })
        if (n !== read.current) return
        setList({ status: 'ready', items, next, problem: null, more: false })
        setNow(serverNow())
        setSelected((current) => new Set([...current].filter((id) => items.some((i) => i.id === id))))
      } catch (error) {
        if (n !== read.current) return
        setList((current) => ({ ...current, status: 'error', problem: feedbackProblem(error), more: false }))
      }
    },
    [client, org.orgId, project.id, setNow],
  )

  // EAS-3: whoever comes back from a message stands at the one that was read last, however far down it is
  const here = pathOfList(org.slug, project.key, { of: 'list', filters })
  const [cameBack] = useState(() => ({ filters, rows: rowsToLastRead(here) }))
  useStandAtLastRead({
    list: here,
    rows: isUnread(list) ? null : list.items.map((item) => item.key),
    hasMore: false,
    linkOf: (key) => document.querySelector<HTMLElement>(`[data-feedback-row="${CSS.escape(key)}"] [data-feedback-title]`),
  })

  // the search waits until typing settles
  useEffect(() => {
    const isBack = cameBack.rows > 0 && filters === cameBack.filters
    const timer = setTimeout(() => void load(filters, isBack ? () => cameBack.rows : undefined), filters.query && !isBack ? SEARCH_SETTLE_MS : 0)
    return () => clearTimeout(timer)
  }, [filters, load, cameBack])

  useEffect(loadThemes, [loadThemes])

  // as long as it was: whoever is far down in it stays there
  const again = useAgain(list, (rows) => void load(filters, rows))
  const reloadAll = useCallback(() => {
    again()
    loadThemes()
  }, [again, loadThemes])
  useAppliedFeedback(org.orgId, reloadAll)
  // a message came, or somebody else sorted one: the same list again, as long as it was. A change of ticked messages reads it itself
  useProjectEventsOf(org.orgId, project.id, isFeedbackEvent, () => {
    if (!bulkBusy) reloadAll()
  })

  const suggest = useSuggestStore(client, org.orgId, project.id, reloadAll)
  const suggestState = useSyncExternalStore(suggest.subscribe, suggest.snapshot, suggest.snapshot)
  const running = Boolean(suggestState.job && (suggestState.job.status === 'queued' || suggestState.job.status === 'dispatched' || suggestState.job.status === 'running'))

  async function more() {
    if (!list.next || list.more) return
    const n = read.current
    setList((current) => ({ ...current, more: true }))
    // the list is read again right now: it reads this page too
    if (list.status === 'loading') return
    try {
      const page = await client.call('specs.feedback.list', { params, query: listQueryOf(filters, list.next, INBOX_PAGE_SIZE) })
      if (n !== read.current) return
      setList((current) => ({ status: 'ready', items: [...current.items, ...page.items.filter((i) => !current.items.some((c) => c.id === i.id))], next: page.nextCursor ?? null, problem: null, more: false }))
    } catch (error) {
      if (n !== read.current) return
      setList((current) => ({ ...current, status: 'error', problem: feedbackProblem(error), more: false }))
    }
  }
  useMoreAgain('feedback', list.status === 'ready' ? list.items.length : null, list.status === 'ready' && list.next && !list.more ? () => void more() : null)

  async function bulk(change: BulkChange) {
    if (bulkBusy || selected.size === 0) return
    setBulkBusy(true)
    setBulkResult(null)
    const result: BulkResult = { changed: 0, conflicts: 0, failed: 0 }
    const left = new Set<string>()
    for (const item of list.items.filter((i) => selected.has(i.id))) {
      try {
        await changeItem(client, org.orgId, item, change)
        result.changed++
      } catch (error) {
        const problem = feedbackProblem(error)
        if (problem.conflict) result.conflicts++
        else {
          result.failed++
          left.add(item.id)
        }
      }
    }
    setBulkBusy(false)
    setBulkResult(result)
    // what is to be tried again stays ticked, and the choice beside it
    setSelected(left)
    reloadAll()
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback">
      <FeedbackInboxView
        orgSlug={org.slug}
        projectKey={project.key}
        filters={filters}
        themes={themes}
        themesUnread={<SpecsProblemNotice problem={themesUnread} onRetry={loadThemes} />}
        list={list}
        canSend={!project.switchedOff}
        canTriage={canTriage}
        selected={selected}
        now={now}
        bulkBusy={bulkBusy}
        bulkResult={bulkResult}
        sent={sent}
        suggestBusy={suggestState.busy || running}
        newFeedback={
          composing ? (
            <NewFeedbackForm
              client={client}
              orgId={org.orgId}
              projectId={project.id}
              onClose={() => setComposing(false)}
              onSent={(item) => {
                setComposing(false)
                setSent(item)
                void load(filters)
              }}
            />
          ) : null
        }
        proposals={
          <ThemeProposalsPanel
            orgSlug={org.slug}
            projectKey={project.key}
            state={suggestState}
            canTriage={canTriage}
            canCancel={Boolean(suggestState.job && canCancel(suggestState.job, userId, project.allowed))}
            onAccept={(id) => void suggest.accept(id)}
            onReject={(id) => void suggest.reject(id)}
            onAcceptAll={() => void suggest.acceptAll()}
            onCancel={() => void suggest.cancel()}
          />
        }
        onFilters={(next) => {
          setBulkResult(null)
          setFilters(next)
        }}
        onMore={() => void more()}
        onRetry={() => void load(filters)}
        {...(addToChatShown(org.orgId) ? { onAddToChat: (item: FeedbackSummary, from: Element) => void addToChat({ orgId: org.orgId, projectId: project.id }, [refOfItem('feedbackItem', item)], { from }) } : {})}
        onToggle={(id, on) => {
          setBulkResult(null)
          setSelected((current) => {
            const next = new Set(current)
            if (on) next.add(id)
            else next.delete(id)
            return next
          })
        }}
        onToggleAll={(on) => {
          setBulkResult(null)
          setSelected(on ? new Set(list.items.map((i) => i.id)) : new Set())
        }}
        onBulk={(change) => void bulk(change)}
        onResultRead={() => setBulkResult(null)}
        onNewFeedback={() => {
          setSent(null)
          setComposing(true)
        }}
        onSuggest={() => void suggest.start()}
      />
    </ProjectFrame>
  )
}

export default function FeedbackInboxPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <InboxController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
