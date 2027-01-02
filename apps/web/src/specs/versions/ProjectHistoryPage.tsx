/**
 * A project's history, `/o/:orgSlug/specs/:projectKey/history` (SPC-06 step 6): every version of the documents the
 * person can read, newest first, grouped by day, narrowed by spec, document, person, kind and dates (`?documentId=`
 * from a document's History panel starts narrowed to it), all of them in the address. Each row names its document and opens that version there.
 * Admins and Owners take over the earlier history of many documents from a table here (JSY-5).
 * The page is **What happened** and begins with everything that was done in the project (`EverythingDone.tsx`): people look
 * here for what they did, not for automatic versions. The versions are beside it, and the link of a document leads to them.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DOCUMENT_VERSION_KINDS, SPEC_ACTIVITY_AREAS, SPEC_ACTIVITY_PROGRAMS, type DocumentVersionSummary, type SpecProjectDetail, type SpecProjectMember } from '@nexgile/platform-client'
import { DayFilter } from '@nexgile/ui/day-filter'
import { ArrowRight, CalendarDays, FileSpreadsheet, History } from 'lucide-react'
import { Notice, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useMoreAgain } from '../../shell/kept-place'
import { platform } from '../../shell/platform'
import { currentPath, navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { peopleOf } from '../areas/model'
import { projectAllows } from '../permissions'
import { byTitle, compareNames } from '../by-name'
import type { ActivityLookup } from '../components/ActivityList'
import { linkedSettings } from '../components/activity-place'
import { NotRead, useChoices } from '../components/choices'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { FilterFold } from '../components/FilterFold'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { allMembers } from '../every-page'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useAnswerOrder } from '../hooks/answer-order'
import { useProjectEvents, useProjectSpecs } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { usePastVersionTable } from '../past-versions/TableDialog'
import { specsProblem } from '../specs-errors'
import { EverythingDone } from './EverythingDone'
import { historyGroups, KIND_KEYS } from './history-model'
import { NewAbove, NewAboveSaid } from './NewAbove'
import { KindBadge, useVersionTimes, useVersionTitle, VersionBy, VersionChats } from './parts'
import { setVersionView, versionProblem, HISTORY_PAGE, type VersionsClient } from './store'
import {
  activityFiltersOfSearch,
  type ActivityFilters,
  AREA_KEYS,
  filtersOfSearch,
  type HistoryShows,
  newerThan,
  notesToName,
  NO_FILTERS,
  PROJECT_DOC_QUERIES,
  searchOfActivity,
  searchOfFilters,
  searchOfVersions,
  showsOfSearch,
  timelineDocuments,
  timelineQuery,
  type TimelineFilters,
} from './timeline-model'

export default function ProjectHistoryPage({ projectKey, client = platform }: { projectKey: string; client?: VersionsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectHistory key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

const SHOWS: ReadonlyArray<[HistoryShows, string]> = [['all', 'specs.versions.done.all'], ['versions', 'specs.versions.done.versions']]

const NOBODY: readonly SpecProjectMember[] = []

type Page = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; items: DocumentVersionSummary[]; nextCursor: string | null; loadingMore: boolean }

function ProjectHistory({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: VersionsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const table = usePastVersionTable({ client, orgId: org.orgId, project })
  const { time, day } = useVersionTimes()
  const titleOf = useVersionTitle()
  const { snapshot: specs, store: specsStore } = useProjectSpecs(org.orgId, project.id, client)
  const [projectDocs, setProjectDocs] = useState<ReadonlyArray<{ id: string; kind: string; name: string; title: string }>>([])
  const [contracts, setContracts] = useState<Parameters<typeof timelineDocuments>[4]>([])
  // Where they could not be read the filter offers nobody but the one who looks, so it says why
  const team = useChoices<SpecProjectMember>('people', useCallback(() => allMembers(client, { orgId: org.orgId, projectId: project.id }), [client, org.orgId, project.id]))
  const members = team.items ?? NOBODY
  const [notes, setNotes] = useState<ReadonlyArray<{ id: string; name: string }>>([])
  // A list that names the documents could not be read: the lines say "A document", and the page says why
  const [namesFailed, setNamesFailed] = useState(false)
  const [namesRound, setNamesRound] = useState(0)
  const people = useMemo(() => new Map(peopleOf({ items: members }).flatMap(({ userId, displayName }) => (displayName ? [[userId, displayName] as const] : []))), [members])
  /** The documents and the people are read, or could not be. */
  const [isNamed, setNamed] = useState({ documents: false, people: false })
  const { session } = useSession()
  const me = session?.user.id ?? null
  const search = useShellSearch()
  const shows = showsOfSearch(search)
  const filters = useMemo(() => filtersOfSearch(search), [search])
  const done = useMemo(() => activityFiltersOfSearch(search), [search])
  const [page, setPage] = useState<Page>({ status: 'loading' })
  const [round, setRound] = useState(0)
  /** How often the list began anew. */
  const firstPages = useRef(0)

  useEffect(() => {
    let live = true
    const params = { orgId: org.orgId, projectId: project.id }
    const missing = (error: unknown) => live && specsProblem(error).retryable && setNamesFailed(true)
    setNamesFailed(false)
    const documents = Promise.allSettled(PROJECT_DOC_QUERIES.map((query) => client.call('specs.projectDocs.list', { params, query }))).then((lists) => {
      if (!live) return
      setProjectDocs(lists.flatMap((list) => (list.status === 'fulfilled' ? list.value.items : [])))
      for (const list of lists) if (list.status === 'rejected') missing(list.reason)
    })
    const agreed = client.call('specs.contracts.ofProject', { params }).then((list) => live && setContracts(list.items), missing)
    void Promise.all([documents, agreed]).then(() => live && setNamed((now) => ({ ...now, documents: true })))
    return () => {
      live = false
    }
  }, [client, namesRound, org.orgId, project.id])

  const isTeamAnswered = team.items !== null || team.problem !== null
  useEffect(() => {
    if (isTeamAnswered) setNamed((now) => ({ ...now, people: true }))
  }, [isTeamAnswered])

  useEffect(() => {
    if (shows !== 'versions') return
    let live = true
    firstPages.current++
    setPage({ status: 'loading' })
    client.call('specs.versions.timeline', { params: { orgId: org.orgId, projectId: project.id }, query: timelineQuery(filters, HISTORY_PAGE) }).then(
      (answer) => live && setPage({ status: 'ready', items: answer.items, nextCursor: answer.nextCursor, loadingMore: false }),
      (error) => live && setPage({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id, filters, round, shows])

  // versions that somebody saved meanwhile: how many, and they come with a press. What is narrowed differently by now is asked again
  const [newest, setNewest] = useState<{ of: TimelineFilters; page: { items: DocumentVersionSummary[]; nextCursor: string | null } } | null>(null)
  const fresh = shows === 'versions' && page.status === 'ready' && newest?.of === filters ? newerThan(newest.page, page.items) : null
  const order = useAnswerOrder()
  const top = useRef<HTMLHeadingElement>(null)
  useProjectEvents(org.orgId, project.id, () => {
    if (shows !== 'versions' || page.status !== 'ready') return
    const counts = order.ask()
    client.call('specs.versions.timeline', { params: { orgId: org.orgId, projectId: project.id }, query: timelineQuery(filters, HISTORY_PAGE) }).then(
      (answer) => {
        if (!counts()) return
        setNewest({ of: filters, page: answer })
        // nothing stands there that somebody could be reading
        setPage((now) => (now.status === 'ready' && now.items.length === 0 ? { status: 'ready', ...answer, loadingMore: false } : now))
      },
      // without an answer the lines stay as they are, and the next thing that happens asks again
      () => undefined,
    )
  })
  const showNewest = () => {
    if (!fresh || !newest) return
    setPage((now) => (now.status !== 'ready' ? now : fresh.isAll ? { ...now, items: [...fresh.entries, ...now.items] } : { status: 'ready', ...newest.page, loadingMore: false }))
    // a document that was made meanwhile has a name as well
    setNamesRound((n) => n + 1)
    top.current?.focus()
  }

  async function loadMore() {
    if (page.status !== 'ready' || !page.nextCursor || page.loadingMore) return
    const { nextCursor } = page
    const mine = firstPages.current
    setPage({ ...page, loadingMore: true })
    // the answer belongs under these entries: with another filter since, others stand there. New ones above them change nothing
    const put = (next: (now: Extract<Page, { status: 'ready' }>) => Page) => setPage((now) => (mine === firstPages.current && now.status === 'ready' && now.loadingMore && now.nextCursor === nextCursor ? next(now) : now))
    try {
      const answer = await client.call('specs.versions.timeline', { params: { orgId: org.orgId, projectId: project.id }, query: timelineQuery(filters, HISTORY_PAGE, nextCursor) })
      put((now) => ({ status: 'ready', items: [...now.items, ...answer.items], nextCursor: answer.nextCursor, loadingMore: false }))
    } catch (error) {
      put(() => ({ status: 'error', error }))
    }
  }

  useMoreAgain('history', page.status === 'ready' ? page.items.length : null, page.status === 'ready' && page.nextCursor && !page.loadingMore ? () => void loadMore() : null)

  const documents = useMemo(() => timelineDocuments(org.slug, project.key, specs.items, projectDocs, contracts, notes), [org.slug, project.key, specs.items, projectDocs, contracts, notes])
  const asked = useRef(new Set<string>())
  useEffect(() => {
    if (page.status !== 'ready') return
    for (const documentId of notesToName(page.items, documents)) {
      if (asked.current.has(documentId)) continue
      asked.current.add(documentId)
      client.call('specs.knowledge.note', { params: { orgId: org.orgId, documentId } }).then(
        ({ file }) => setNotes((known) => [...known.filter((n) => n.id !== documentId), { id: documentId, name: file.name }]),
        (error: unknown) => {
          if (!specsProblem(error).retryable) return
          asked.current.delete(documentId)
          setNamesFailed(true)
        },
      )
    }
  }, [client, documents, namesRound, org.orgId, page])
  const namesMissing = shows === 'versions' && page.status === 'ready' && (namesFailed || (specs.error !== null && specsProblem(specs.error).retryable === true)) && page.items.some((version) => !documents.has(version.documentId))
  const namesAgain = () => {
    setNamesRound((n) => n + 1)
    if (specs.error !== null) void specsStore.refresh()
  }
  const documentChoices = [...documents.values()].filter((d) => !filters.specId || d.specId === filters.specId).sort((a, b) => compareNames(a.label, b.label))
  const skillChoices = documentChoices.filter((d) => d.skill)
  const groups = shows === 'versions' && page.status === 'ready' ? historyGroups(page.items) : []
  const set = (change: Partial<TimelineFilters>) => navigateShell(`${currentPath()}${searchOfVersions({ ...filters, ...change })}`, { replace: true })
  const setDone = (change: Partial<ActivityFilters>) => navigateShell(`${currentPath()}${searchOfActivity({ ...done, ...change })}`, { replace: true })
  const clear = () => navigateShell(`${currentPath()}${shows === 'versions' ? searchOfVersions(NO_FILTERS) : ''}`, { replace: true })
  const documentName = useDocumentNames()
  const nameOf = useCallback((userId: string) => people.get(userId) ?? (userId === me ? session?.user.displayName ?? null : null), [me, people, session?.user.displayName])
  const lookup = useMemo<ActivityLookup>(() => {
    const titles = new Map(specs.items.map((s) => [s.id, s.title]))
    return { person: nameOf, spec: (specId) => titles.get(specId) ?? null, document: documentName, isGuest: Boolean(org.guest) }
  }, [documentName, nameOf, org.guest, specs.items])
  const at = useMemo(
    () => ({ orgSlug: org.slug, projectKey: project.key, specs: specs.items, documents, settings: linkedSettings(project), t: (key: string, values?: Record<string, string>) => t(key, values) }),
    [documents, org.slug, project, specs.items, t],
  )
  const field = `${SPECS_FIELD} min-w-0`
  const dateField = `${field} max-[379px]:px-1.5 max-[379px]:text-xs`
  const dates = (from: Pick<TimelineFilters, 'since' | 'until'>, change: (dates: Partial<Pick<TimelineFilters, 'since' | 'until'>>) => void) => (
    <>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.since')}
        <DayFilter className={dateField} value={from.since} onDay={(since) => change({ since })} data-history-filter="since" />
      </label>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.until')}
        <DayFilter className={dateField} value={from.until} onDay={(until) => change({ until })} data-history-filter="until" />
      </label>
    </>
  )
  // whoever looks here looks most often for what they did themselves: they stand first
  const others = members.filter((m) => m.userId !== me)
  const doneFields = (
    <>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.done.by')}
        <select
          className={field}
          value={done.by || done.userId}
          onChange={(e) => {
            const by = SPEC_ACTIVITY_PROGRAMS.find((one) => one === e.target.value) ?? ''
            setDone({ by, userId: by ? '' : e.target.value })
          }}
          data-history-filter="by"
        >
          <option value="">{t('specs.versions.timeline.everyone')}</option>
          {me !== null && <option value={me}>{t('specs.workItems.fields.me', { name: nameOf(me) ?? t('specs.versions.someone') })}</option>}
          {others.map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? t('specs.versions.someone')}</option>)}
          {done.userId && done.userId !== me && !others.some((m) => m.userId === done.userId) && <option value={done.userId}>{nameOf(done.userId) ?? t('specs.versions.someone')}</option>}
          <option value="agent">{t('specs.project.activity.byAgent')}</option>
          <option value="automation">{t('specs.project.activity.byAutomation')}</option>
          <option value="mcp">{t('specs.workItems.programWork.codingAgent')}</option>
          <option value="api">{t('specs.workItems.programWork.script')}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.done.about')}
        <select className={field} value={done.about} onChange={(e) => setDone({ about: SPEC_ACTIVITY_AREAS.find((one) => one === e.target.value) ?? '' })} data-history-filter="about">
          <option value="">{t('specs.versions.done.aboutAll')}</option>
          {SPEC_ACTIVITY_AREAS.map((area) => <option key={area} value={area}>{t(AREA_KEYS[area])}</option>)}
        </select>
      </label>
      {dates(done, setDone)}
      <div className="col-span-full empty:hidden"><NotRead choices={team} /></div>
    </>
  )
  const fields = (
    <>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.spec')}
        <select className={field} value={filters.specId} onChange={(e) => set({ specId: e.target.value, documentId: '' })} data-history-filter="spec">
          <option value="">{t('specs.versions.timeline.all')}</option>
          {byTitle(specs.items).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.document')}
        <select className={field} value={filters.documentId} onChange={(e) => set({ documentId: e.target.value })} data-history-filter="document">
          <option value="">{t('specs.versions.timeline.all')}</option>
          {filters.documentId && !documents.has(filters.documentId) && <option value={filters.documentId}>{t('specs.versions.timeline.thisDocument')}</option>}
          {documentChoices.filter((d) => !d.skill).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          {skillChoices.length > 0 && <optgroup label={t('specs.project.tabs.skills')}>{skillChoices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</optgroup>}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.person')}
        <select className={field} value={filters.userId} onChange={(e) => set({ userId: e.target.value })} data-history-filter="person">
          <option value="">{t('specs.versions.timeline.everyone')}</option>
          {members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? t('specs.versions.someone')}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.kind')}
        <select className={field} value={filters.kind} onChange={(e) => set({ kind: e.target.value as TimelineFilters['kind'] })} data-history-filter="kind">
          <option value="">{t('specs.versions.timeline.allKinds')}</option>
          {DOCUMENT_VERSION_KINDS.map((k) => <option key={k} value={k}>{t(KIND_KEYS[k])}</option>)}
        </select>
      </label>
      {dates(filters, set)}
      <div className="col-span-full empty:hidden"><NotRead choices={team} /></div>
    </>
  )

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="history" own={{ fact: t(shows === 'all' ? 'specs.versions.done.fact' : 'specs.versions.timeline.fact'), entries: [table.may && { id: 'table', label: t('specs.pastVersions.table.open'), icon: FileSpreadsheet, data: { 'data-past-table-open': '' }, onSelect: table.open }] }}>
      <section className="flex min-w-0 flex-col gap-2.5" aria-labelledby={`${id}-title`} data-project-history="">
        <h2 id={`${id}-title`} className="sr-only">{t(shows === 'all' ? 'specs.versions.done.all' : 'specs.versions.done.versions')}</h2>
        <FilterFold count={[...new URLSearchParams(shows === 'all' ? searchOfActivity(done) : searchOfFilters(filters))].length} onClear={clear} fields={shows === 'all' ? doneFields : fields}>
          <nav aria-label={t('specs.versions.done.show')}>
            <ul role="list" data-specs-segments="filter" className="flex w-fit max-w-full flex-wrap gap-1 border border-border">
              {SHOWS.map(([one, words]) => (
                <li key={one}>
                  <ShellLink
                    href={`${currentPath()}${one === 'all' ? searchOfActivity({ userId: filters.userId, since: filters.since, until: filters.until }) : searchOfVersions({ ...NO_FILTERS, userId: filters.userId, since: filters.since, until: filters.until })}`}
                    aria-current={shows === one ? 'page' : undefined}
                    className={`inline-flex min-h-7 items-center px-3 text-label-sm max-sm:px-2.5 pointer-coarse:min-h-11 ${shows === one ? 'bg-accent-tint font-medium text-accent' : 'hover:bg-foreground/5'}`}
                    data-history-shows={one}
                  >
                    {t(words)}
                  </ShellLink>
                </li>
              ))}
            </ul>
          </nav>
        </FilterFold>
        {shows === 'all' && <EverythingDone client={client} orgId={org.orgId} projectId={project.id} filters={done} lookup={lookup} at={at} isNamed={isNamed.documents && isNamed.people && specs.status !== 'loading'} mayTakeBack={projectAllows(project, 'workItem.write')} />}
        {shows === 'versions' && page.status === 'loading' && <SkeletonRows rows={6} label={t('specs.versions.panel.loading')} />}
        {shows === 'versions' && page.status === 'error' && <SpecsProblemNotice problem={versionProblem(page.error)} onRetry={() => setRound((r) => r + 1)} />}
        {shows === 'versions' && page.status === 'ready' && groups.length === 0 && <ProjectEmpty icon={History} data-history-empty=""><p className="text-label-sm text-muted-foreground">{t('specs.versions.timeline.empty')}</p></ProjectEmpty>}
        {namesMissing && (
          <div className="flex flex-wrap items-center gap-2" data-history-names-missing="">
            <Notice>{t('specs.versions.timeline.namesMissing')}</Notice>
            <SecondaryButton onClick={namesAgain}>{t('specs.project.retry')}</SecondaryButton>
          </div>
        )}
        {shows === 'versions' && <NewAboveSaid count={fresh?.entries.length ?? 0} />}
        {groups.map((group, nth) => (
          <section key={group.day} className={SPECS_PANEL} aria-labelledby={`${id}-${group.day}`} data-history-day={group.day}>
            <div className="flex items-center justify-between gap-2 rounded-t-xl border-b border-border bg-sunken px-4 py-3 text-label-sm sm:px-5">
              <h3 id={`${id}-${group.day}`} ref={nth === 0 ? top : undefined} tabIndex={nth === 0 ? -1 : undefined} className="flex min-w-0 items-center gap-2 rounded-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-accent" />
                <time dateTime={group.day}>{day(group.day)}</time>
              </h3>
              {nth === 0 && <NewAbove count={fresh?.entries.length ?? 0} isAll={fresh?.isAll ?? true} onShow={showNewest} />}
            </div>
            <ul className="divide-y divide-border sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto]">
              {group.rows.map(({ version }) => {
                const doc = documents.get(version.documentId)
                const title = titleOf(version)
                return (
                  <li key={version.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 sm:col-span-full sm:grid-cols-subgrid sm:px-5" data-history-row={version.id} data-history-kind={version.kind}>
                    <div className="col-span-full flex min-w-0 flex-col gap-1.5 sm:col-span-1">
                      <span className="break-words text-label font-semibold" data-history-document={version.documentId}>{doc?.label ?? t('specs.versions.timeline.unknownDocument')}</span>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                        <KindBadge kind={version.kind} />
                        {version.name !== null && <span className="min-w-0 break-words text-label-sm font-medium" data-history-name="">{version.name}</span>}
                        <VersionBy version={version} />
                        <VersionChats version={version} orgSlug={org.slug} projectKey={project.key} />
                      </div>
                    </div>
                    <time dateTime={version.createdAt} className="text-label-sm tabular-nums text-muted-foreground">{time(version.createdAt)}</time>
                    {doc && (
                      <ShellLink
                        href={doc.href}
                        onClick={() => setVersionView(version.documentId, { kind: 'preview', versionId: version.id })}
                        className={`${SECONDARY_BUTTON_CLASS} gap-1.5 justify-self-end`}
                        aria-label={t('specs.versions.timeline.openOf', { name: title, document: doc.label })}
                        data-history-open-version=""
                      >
                        {t('specs.versions.timeline.open')}
                        <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180" />
                      </ShellLink>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {shows === 'versions' && page.status === 'ready' && page.nextCursor && (
          <SecondaryButton className="self-center" onClick={() => void loadMore()} disabled={page.loadingMore} data-history-more="">
            {page.loadingMore ? t('specs.versions.panel.loading') : t('specs.versions.panel.more')}
          </SecondaryButton>
        )}
      </section>
      {table.dialog}
    </ProjectFrame>
  )
}
