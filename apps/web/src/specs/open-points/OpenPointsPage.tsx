/**
 * A project's open points, `/o/:orgSlug/specs/:projectKey/open-points` (REG-1): what is not settled, the next due date
 * first, with both sides of a contradiction beside each other, what the team goes on with of an assumption (REG-4), and
 * the rules of features that look wrong (RUL-4), where the answer can be asked for too: what stays as it is, and why.
 * The state is chosen above the list (with how many each has); the words that are looked for, the kind, the owner and the spec beside it. All of it lives in the address, so a link, a reload and Back show the same list.
 *
 * The page **Oddities** (IMP-7) is this list with `view="oddities"`: the rules that look wrong and the oddities of the
 * code, with who relies on them and what was said of each, its own words on top, and its own way to add one.
 *
 * Every role reads the list. Commenters and above add a point; everything else happens on the point's own page. The list
 * is read again when someone changes a point.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { codeTodayWords, isOtherToday, openPointKey, RULE_VERDICTS, type OpenPoint, type OpenPointKind, type OpenPointList, type RuleVerdict, type SpecProjectDetail } from '@nexgile/platform-client'
import { Anchor, CircleHelp, FileStack, Plus, SearchCheck } from 'lucide-react'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { useTypedSearch } from '../../shell/use-typed-search'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { FilterFold } from '../components/FilterFold'
import type { OwnInBar } from '../components/FrameBar'
import { FoundCount, FoundElsewhere, LineSearch, SEARCH_CHARS, useHasSearch } from '../components/ListSearch'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { SPECS_LINK_WRAP } from '../components/specs-styles'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { WithProject } from '../pages/ProjectHomePage'
import { oldSpecsPath, openPointPath } from '../paths'
import { seesLess } from '../permissions'
import { AddPointDialog } from './AddPointDialog'
import { waits } from './AlikePoints'
import { AddOddityDialog } from './OddityDialogs'
import { askAboutPoints, FIND_CONTRADICTIONS, FIND_ODDITIES, usePointsAgent } from './agent'
import { countOf, hasPointFilters, hasVerdict, isOverdue, kindsOf, POINT_KIND_KEYS, POINT_STATE_KEYS, pointFiltersOf, pointFiltersSearch, pointListQuery, pointProblem, stateKey, pointRights, statesOf, VERDICT_KEYS, withKind, withVerdict, type PointFilters, type PointView } from './model'
import { BugLink, ruleHeading, RuleWords, todayBeside } from './RuleOfPoint'
import { OddityCode, PointsNav, ReliedOnBy, untilKey, UntilText } from './oddity-parts'
import { AssumptionTexts, DueText, FIELD, PointKindBadge, PointStateBadge, SideCards, useLinkWords, useMembers, type Members, type Place } from './parts'

export type PointsList = { status: 'loading' } | { status: 'error'; error: unknown } | ({ status: 'ready'; loadingMore: boolean; moreError: unknown; /** What was asked for, to tell an answer to other filters. */ asked?: PointFilters } & OpenPointList)

/**
 * The points of a list as they are read (QAL-2): those that wait and ask about the same sentence of a source stand below the first of them,
 * because whoever answers that one can answer them with it.
 */
export function togetherOf(points: readonly OpenPoint[]): Array<{ first: OpenPoint; others: OpenPoint[] }> {
  const groups: Array<{ first: OpenPoint; others: OpenPoint[] }> = []
  for (const point of points) {
    const group = waits(point) ? groups.find((g) => waits(g.first) && g.first.alike?.includes(point.number)) : undefined
    if (group) group.others.push(point)
    else groups.push({ first: point, others: [] })
  }
  return groups
}

const pointName = (point: OpenPoint) => (
  <>
    <span className="font-mono text-label-sm">{point.key}</span>
    <span className="min-w-0 font-semibold wrap-anywhere" {...nameProps(point.title, 300)} />
  </>
)

/** The others about the sentence of the point above, closed at first. */
function PointsBelow({ points, at }: { points: readonly OpenPoint[]; at: Place }) {
  const { t } = useTranslation()
  return (
    <details className="min-w-0 text-label-sm" data-points-below={points.length}>
      <summary className="w-fit max-w-full cursor-pointer rounded font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.openPoints.alike.below', { count: points.length })}</summary>
      <ul className="mt-2 flex min-w-0 flex-col gap-2.5 border-s-2 border-border ps-3">
        {points.map((point) => (
          <li key={point.id} className="flex min-w-0 flex-col gap-0.5" data-point-below={point.key}>
            <ShellLink href={openPointPath(at.orgSlug, at.projectKey, point.number)} className="inline-flex w-fit min-w-0 max-w-full flex-wrap items-baseline gap-x-2 underline-offset-2 hover:underline">{pointName(point)}</ShellLink>
            {point.rule && <RuleWords rule={{ ref: point.rule.ref, text: point.rule.now ?? point.rule.text }} short />}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function PointRow({ point, at, now, below = [] }: { point: OpenPoint; at: Place; now: number; below?: readonly OpenPoint[] }) {
  const { t } = useTranslation()
  const words = useLinkWords()
  // a document that a place in it names already is not said twice
  const links = point.links.filter((l) => l.kind !== 'document' || !point.links.some((other) => other.kind === 'place' && other.document?.id === l.document?.id))
  const about = links.slice(0, 3).map((l) => words(l, at).name)
  const other = todayBeside(point).find(isOtherToday)
  const decided = waits(point) ? (point.alikeDecided ?? []) : []
  const alike = (point.alike ?? []).filter((n) => !decided.includes(n) && !below.some((b) => b.number === n))
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-5" data-point-row={point.key} data-point-state={point.state} data-point-overdue={isOverdue(point, now) || undefined}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <ShellLink href={openPointPath(at.orgSlug, at.projectKey, point.number)} className="inline-flex min-w-0 flex-wrap items-baseline gap-x-2 text-label underline-offset-2 hover:underline" data-point-link="">
          {pointName(point)}
        </ShellLink>
        <PointKindBadge point={point} />
        <PointStateBadge state={point.state} label={stateKey(point)} />
      </div>
      {point.rule && (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-label-sm font-medium">{t(ruleHeading(point.rule))}</span>
          <RuleWords rule={{ ref: point.rule.ref, text: point.rule.now ?? point.rule.text }} short />
          {other && <p className="line-clamp-3 min-w-0 text-label-sm wrap-anywhere" dir="auto" data-point-code-today={other.why}>{codeTodayWords(other, t, formatDate)}</p>}
        </div>
      )}
      {point.kind === 'assumption' ? <AssumptionTexts point={point} short /> : point.kind === 'oddity' ? point.note && <p className="line-clamp-3 min-w-0 text-label-sm wrap-anywhere" dir="auto" data-point-why="">{point.note}</p> : <SideCards point={point} at={at} short />}
      <ReliedOnBy point={point} short />
      <OddityCode code={point.code} short />
      {point.verdict && point.state !== 'dismissed' && (
        <p className="min-w-0 text-label-sm wrap-anywhere" data-point-verdict={point.verdict}>
          <span className="font-medium">{t(VERDICT_KEYS[point.verdict])}</span>
          {point.fix?.bug && <> <BugLink bug={point.fix.bug} at={at} /></>}
          {point.verdict === 'keep' && point.decision?.reason && <span className="line-clamp-3" dir="auto">{t('specs.openPoints.because', { reason: point.decision.reason })}</span>}
        </p>
      )}
      {point.decision?.decision && point.verdict !== 'keep' && <p className="line-clamp-3 min-w-0 text-label-sm wrap-anywhere" dir="auto" data-point-decision="">{t(point.verdict === 'fix' ? 'specs.openPoints.list.right' : point.state === 'decided' ? 'specs.openPoints.list.decision' : 'specs.openPoints.list.holds', { text: point.decision.decision })}</p>}
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm text-foreground/70">
        <span data-point-owner="">{point.ownerId ? t('specs.openPoints.list.owner', { name: point.ownerName ?? t('specs.members.unnamed') }) : t('specs.openPoints.list.noOwner')}</span>
        {untilKey(point, now) ? <UntilText point={point} now={now} /> : <DueText point={point} now={now} />}
        {about.length > 0 && <span className="min-w-0 wrap-anywhere" data-point-about="">{t('specs.openPoints.list.about', { names: about.join(', ') })}{links.length > about.length && ` ${t('specs.openPoints.list.aboutMore', { count: links.length - about.length })}`}</span>}
        {alike.length > 0 && <span className="min-w-0 wrap-anywhere" data-point-same-sentence={alike.length}>{t('specs.openPoints.alike.row', { keys: alike.map(openPointKey).join(', ') })}</span>}
      </p>
      {decided.length > 0 && (
        <p className="min-w-0 text-label-sm wrap-anywhere" data-point-answered-before={decided.length}>
          {t('specs.openPoints.alike.known')}{' '}
          {decided.map((n, i) => <span key={n}>{i > 0 && ', '}<ShellLink href={openPointPath(at.orgSlug, at.projectKey, n)} className={SPECS_LINK_WRAP}>{openPointKey(n)}</ShellLink></span>)}
        </p>
      )}
      {below.length > 0 && <PointsBelow points={below} at={at} />}
    </li>
  )
}

export interface PointFiltersBarProps {
  at: Place
  filters: PointFilters
  counts: OpenPointList['counts'] | null
  /** How many the search found, once the list is the answer to it. */
  found?: number | null
  members: Members
  specs: ReadonlyArray<{ id: string; title: string }>
  me: string
  view?: PointView
  onFilters(next: PointFilters): void
}

export function PointFiltersBar({ at, filters, counts, found = null, members, specs, me, view = null, onFilters }: PointFiltersBarProps) {
  const { t } = useTranslation()
  const id = useId()
  const newScreens = useNewScreens()
  const owner = filters.owner === me ? 'me' : filters.owner
  const words = (state: PointFilters['state']) => (counts ? t('specs.openPoints.filter.count', { state: t(POINT_STATE_KEYS[state]), n: countOf(counts, state) }) : t(POINT_STATE_KEYS[state]))
  const [typed, setTyped] = useTypedSearch(filters.q, (q) => onFilters({ ...filters, q }))
  const hasSearch = useHasSearch(counts ? countOf(counts, 'all') : 0, typed)
  const fields = (
    <>
      {kindsOf(view).length > 1 && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-kind`} className="text-label-sm font-medium">{t('specs.openPoints.filter.kind')}</label>
          <select id={`${id}-kind`} value={filters.kind ?? ''} onChange={(e) => onFilters(withKind(filters, (e.target.value || null) as OpenPointKind | null, view))} className={FIELD} data-point-filter-kind="">
            <option value="">{t('specs.openPoints.filter.anyKind')}</option>
            {kindsOf(view).map((k) => <option key={k} value={k}>{t(k === 'assumption' ? 'specs.openPoints.filter.assumption' : POINT_KIND_KEYS[k])}</option>)}
          </select>
        </div>
      )}
      {hasVerdict(filters.kind, view) && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-verdict`} className="text-label-sm font-medium">{t('specs.openPoints.filter.verdict')}</label>
          <select id={`${id}-verdict`} value={filters.verdict ?? ''} onChange={(e) => onFilters(withVerdict(filters, (e.target.value || null) as RuleVerdict | null))} className={FIELD} data-point-filter-verdict="">
            <option value="">{t('specs.openPoints.filter.anyVerdict')}</option>
            {RULE_VERDICTS.map((v) => <option key={v} value={v}>{t(VERDICT_KEYS[v])}</option>)}
          </select>
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.openPoints.owner.label')}</label>
        <select id={`${id}-owner`} value={owner ?? 'any'} onChange={(e) => onFilters({ ...filters, owner: e.target.value === 'any' ? null : e.target.value || 'none' })} className={FIELD} data-point-filter-owner="">
          <option value="any">{t('specs.openPoints.filter.anyOwner')}</option>
          <option value="me">{t('specs.openPoints.owner.me')}</option>
          <option value="none">{t('specs.openPoints.owner.nobody')}</option>
          {members.filter((m) => m.userId !== me).map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? t('specs.members.unnamed')}</option>)}
          {owner && owner !== 'me' && owner !== 'none' && !members.some((m) => m.userId === owner) && <option value={owner}>{t('specs.members.unnamed')}</option>}
        </select>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-spec`} className="text-label-sm font-medium">{t('specs.openPoints.filter.spec')}</label>
        <select id={`${id}-spec`} value={filters.spec ?? ''} onChange={(e) => onFilters({ ...filters, spec: e.target.value || null })} className={FIELD} data-point-filter-spec="">
          <option value="">{t('specs.openPoints.filter.anySpec')}</option>
          {specs.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          {filters.spec && !specs.some((s) => s.id === filters.spec) && <option value={filters.spec}>{t('specs.project.activity.aSpec')}</option>}
        </select>
      </div>
    </>
  )
  const search = (
    <>
      {hasSearch && <LineSearch id={`${id}-q`} label={t(WORDS[view ?? 'points'].search)} placeholder={t('specs.search.inList.hint', { key: 'OP-12' })} value={typed} maxLength={SEARCH_CHARS} onChange={(event) => setTyped(event.target.value)} data-point-search="" />}
      <FoundCount found={found} />
    </>
  )
  if (newScreens) return (
    <div className="min-w-0" data-point-filters="">
      <FilterFold
        count={[filters.kind, filters.verdict, filters.owner, filters.spec].filter(Boolean).length}
        onClear={() => onFilters({ ...filters, kind: null, verdict: null, owner: null, spec: null })}
        fields={fields}
      >
        <PointsNav at={at} current={view ?? 'points'} />
        <select aria-label={t('specs.openPoints.filter.state')} value={filters.state} onChange={(e) => onFilters({ ...filters, state: e.target.value as PointFilters['state'] })} className={`${FIELD} !w-auto`} data-point-filter-state={filters.state}>
          {statesOf(filters.kind, view).map((state) => <option key={state} value={state}>{words(state)}</option>)}
        </select>
        {search}
      </FilterFold>
    </div>
  )
  return (
    // by the width the page has here, which the agent's drawer beside it takes from
    <div className="@container min-w-0" data-point-filters="">
      <div className="flex min-w-0 flex-col gap-3 @6xl:flex-row @6xl:items-end @6xl:justify-between">
        <div role="group" aria-label={t('specs.openPoints.filter.state')} className="flex min-w-0 flex-wrap gap-1">
          {statesOf(filters.kind, view).map((state) => (
            <button
              key={state}
              type="button"
              aria-pressed={filters.state === state}
              onClick={() => onFilters({ ...filters, state })}
              className={`min-h-9 rounded-lg px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${filters.state === state ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
              data-point-filter-state={state}
            >
              {words(state)}
            </button>
          ))}
        </div>
        {search}
        <div className={`grid min-w-0 grid-cols-1 gap-3 @md:grid-cols-2 @6xl:shrink-0 ${hasVerdict(filters.kind, view) ? '@2xl:grid-cols-4 @6xl:w-2xl' : '@2xl:grid-cols-3 @6xl:w-xl'}`}>
          {fields}
        </div>
      </div>
    </div>
  )
}

/** What each of the two pages says. */
const WORDS = {
  points: { search: 'specs.openPoints.filter.search', title: 'specs.openPoints.title', fact: 'specs.openPoints.fact', intro: 'specs.openPoints.intro', empty: 'specs.openPoints.empty', emptyWriter: 'specs.openPoints.emptyWriter', emptyFilter: 'specs.openPoints.emptyFilter', emptyProposed: 'specs.openPoints.emptyProposed', add: 'specs.openPoints.add.open', find: 'specs.openPoints.agent.find', request: 'specs.openPoints.agent.findRequest' },
  oddities: { search: 'specs.oddities.filter.search', title: 'specs.oddities.title', fact: 'specs.oddities.fact', intro: 'specs.oddities.intro', empty: 'specs.oddities.empty', emptyWriter: 'specs.oddities.emptyWriter', emptyFilter: 'specs.oddities.emptyFilter', emptyProposed: 'specs.openPoints.emptyProposed', add: 'specs.oddities.add.open', find: 'specs.oddities.find', request: 'specs.oddities.findRequest' },
} as const

/** The rows, or why there are none. */
export function PointsSection({ list, filters, at, now, mayAdd, view = null, onMore, onRetry, onState }: { list: PointsList; filters: PointFilters; at: Place; now: number; mayAdd: boolean; view?: PointView; onMore(): void; onRetry(): void; onState?(state: PointFilters['state']): void }) {
  const { t } = useTranslation()
  const words = WORDS[view ?? 'points']
  // the answer to the filters from before says nothing about these: "none" would be wrong until theirs is here
  if (list.status === 'loading' || (list.status === 'ready' && list.asked && list.asked !== filters)) return <SkeletonRows rows={3} label={t('specs.openPoints.loading')} />
  if (list.status === 'error') return <SpecsProblemNotice problem={pointProblem(list.error)} onRetry={onRetry} />
  if (list.items.length === 0) {
    const none = countOf(list.counts, 'all') === 0 && !hasPointFilters(filters)
    // what the agent found is not open yet: "none" alone would hide that it waits for a person
    const proposed = filters.state === 'open' ? countOf(list.counts, 'proposed') : 0
    // somebody looks for a point that is settled long ago: found nothing among the open ones is not found nothing
    const elsewhere = filters.q !== '' && filters.state !== 'all' ? countOf(list.counts, 'all') : 0
    if (elsewhere > 0 && onState) return <ProjectEmpty icon={view ? Anchor : CircleHelp} data-points-empty="elsewhere"><FoundElsewhere count={elsewhere} onShow={() => onState('all')} /></ProjectEmpty>
    return (
      <ProjectEmpty icon={view ? Anchor : CircleHelp} data-points-empty={none ? 'none' : proposed > 0 ? 'proposed' : 'filter'}>
        <p className="max-w-xl text-label-sm text-muted-foreground">{proposed > 0 ? t(words.emptyProposed, { count: proposed }) : t(none ? (mayAdd ? words.emptyWriter : words.empty) : words.emptyFilter)}</p>
        {proposed > 0 && onState && <SecondaryButton onClick={() => onState('proposed')} data-points-proposed="">{t('specs.openPoints.showProposed', { count: proposed })}</SecondaryButton>}
      </ProjectEmpty>
    )
  }
  return (
    <>
      <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t(words.title)} data-points-list={list.items.length}>
        {/* whoever looks for words sees each point that has them */}
        {(filters.q === '' ? togetherOf(list.items) : list.items.map((first) => ({ first, others: [] }))).map(({ first, others }) => <PointRow key={first.id} point={first} at={at} now={now} below={others} />)}
      </ul>
      {list.moreError != null && <SpecsProblemNotice problem={pointProblem(list.moreError)} />}
      {list.nextCursor && <SecondaryButton className="self-center" onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-points-more="">{t(list.loadingMore ? 'specs.openPoints.loading' : 'specs.openPoints.list.more')}</SecondaryButton>}
    </>
  )
}

export function Points({ org, project, client, view = null }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; view?: PointView }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const me = useSession().session?.user.id ?? ''
  const [filters, setFilters] = useInAddress((search) => pointFiltersOf(search, view), pointFiltersSearch)
  const [list, setList] = useState<PointsList>({ status: 'loading' })
  const [adding, setAdding] = useState(false)
  const reads = useRef(0)
  const members = useMembers(org, project.id, client)
  const specs = useProjectSpecs(org.orgId, project.id, client).snapshot.items
  const rights = pointRights(project.allowed)
  const words = WORDS[view ?? 'points']
  const odditiesOn = useFlag('specs.oddities', org.orgId)
  const on = useFlag('specs.open_points', org.orgId) && (view === null || odditiesOn)
  const oldSpecsOn = useFlag('specs.old_specs', org.orgId) && view === null && !seesLess(project) && project.guest !== true
  const agent = usePointsAgent(org.orgId, project)
  const at: Place = { orgId: org.orgId, orgSlug: org.slug, projectKey: project.key }

  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      if (!quiet) setList((now) => (now.status === 'ready' ? now : { status: 'loading' }))
      try {
        const page = await client.call('specs.openPoints.list', { params: { orgId: org.orgId, projectId: project.id }, query: pointListQuery(filters, null, view) })
        if (mine === reads.current) setList({ status: 'ready', ...page, asked: filters, loadingMore: false, moreError: null })
      } catch (error) {
        // a quiet read that failed leaves the list as it is: the next change or a visit reads it again
        if (mine === reads.current && !quiet) setList({ status: 'error', error })
      }
    },
    [client, filters, org.orgId, project.id, view],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
  }, [read])
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'open_point.changed', () => void read(true))


  async function more() {
    if (list.status !== 'ready' || !list.nextCursor || list.loadingMore) return
    const mine = reads.current
    setList({ ...list, loadingMore: true, moreError: null })
    try {
      const page = await client.call('specs.openPoints.list', { params: { orgId: org.orgId, projectId: project.id }, query: pointListQuery(filters, list.nextCursor, view) })
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, items: [...now.items, ...page.items.filter((p) => !now.items.some((i) => i.id === p.id))], nextCursor: page.nextCursor, loadingMore: false } : now))
    } catch (moreError) {
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, moreError } : now))
    }
  }

  const mayAdd = rights.comment && on
  const find = (from: Element | null) => void askAboutPoints({ orgId: org.orgId, projectId: project.id }, t(words.request), view ? FIND_ODDITIES : FIND_CONTRADICTIONS, from)
  const mayFind = mayAdd && (view ? agent.oddities : agent.find)
  const own: OwnInBar = {
    fact: t(words.fact),
    action: mayAdd && { id: 'add', label: t(words.add), icon: Plus, data: { 'data-point-add': '' }, onSelect: () => setAdding(true) },
    entries: [
      mayFind && { id: 'find', label: t(words.find), icon: SearchCheck, data: { 'data-points-find': '' }, onSelect: find },
      oldSpecsOn && { id: 'oldSpecs', label: t('specs.oldSpecs.link'), icon: FileStack, href: oldSpecsPath(org.slug, project.key), data: { 'data-old-specs-page': '' } },
    ],
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="openPoints" own={own}>
      <section className={`flex min-w-0 flex-col ${newScreens ? 'gap-2.5' : 'gap-5'}`} aria-labelledby={`${id}-title`} data-open-points={view ?? ''}>
        {!newScreens && <PointsNav at={at} current={view ?? 'points'} />}
        {newScreens ? (
          <h2 id={`${id}-title`} className="sr-only">{t(words.title)}</h2>
        ) : (
          <div className="specs-intro flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t(words.title)}</h2>
              <p className="max-w-3xl text-label-sm text-foreground/70">{t(words.intro)}</p>
              {oldSpecsOn && <ShellLink href={oldSpecsPath(org.slug, project.key)} className="w-fit text-label-sm text-foreground/70 underline underline-offset-2 hover:text-accent" data-old-specs-page="">{t('specs.oldSpecs.link')}</ShellLink>}
            </div>
            {mayAdd && (
              <div className="flex flex-wrap gap-2 sm:shrink-0 sm:justify-end">
                {mayFind && <SecondaryButton onClick={(e) => find(e.currentTarget)} data-points-find="">{t(words.find)}</SecondaryButton>}
                <PrimaryButton onClick={() => setAdding(true)} data-point-add="">{t(words.add)}</PrimaryButton>
              </div>
            )}
          </div>
        )}
        <PointFiltersBar at={at} filters={filters} counts={list.status === 'ready' ? list.counts : null} found={filters.q !== '' && list.status === 'ready' && list.asked === filters ? countOf(list.counts, filters.state) : null} members={members} specs={specs} me={me} view={view} onFilters={setFilters} />
        <PointsSection list={list} filters={filters} at={at} now={serverNow()} mayAdd={mayAdd} view={view} onMore={() => void more()} onRetry={() => void read(false)} onState={(state) => setFilters({ ...filters, state })} />
      </section>
      {adding && view === 'oddities' && (
        <AddOddityDialog client={client} at={at} projectId={project.id} isGuest={project.guest === true} members={members} specs={specs} me={me} rights={rights} specId={filters.spec} onClose={() => setAdding(false)} onAdded={(point) => navigateShell(openPointPath(org.slug, project.key, point.number))} />
      )}
      {adding && view === null && (
        <AddPointDialog
          client={client}
          at={at}
          projectId={project.id}
          members={members}
          specs={specs}
          me={me}
          rights={rights}
          specId={filters.spec}
          kind={filters.kind}
          onClose={() => setAdding(false)}
          onAdded={(point) => navigateShell(openPointPath(org.slug, project.key, point.number))}
        />
      )}
    </ProjectFrame>
  )
}

export default function OpenPointsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Points key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
