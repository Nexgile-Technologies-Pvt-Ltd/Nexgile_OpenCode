/**
 * A project's history, `/o/:orgSlug/specs/:projectKey/history` (SPC-06 step 6): every version of the documents the
 * person can read, newest first, grouped by day, narrowed by spec, document, person, kind and dates (`?documentId=`
 * from a document's History panel starts narrowed to it), all of them in the address. Each row names its document and opens that version there.
 * Admins and Owners take over the earlier history of many documents from a table here (JSY-5).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DOCUMENT_VERSION_KINDS, type DocumentVersionSummary, type SpecProjectDetail, type SpecProjectMember } from '@nexgile/platform-client'
import { ArrowRight, CalendarDays, FileSpreadsheet, History } from 'lucide-react'
import { Notice, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { currentPath, navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { FilterFold } from '../components/FilterFold'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectSpecs } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { usePastVersionTable } from '../past-versions/TableDialog'
import { specsProblem } from '../specs-errors'
import { historyGroups, KIND_KEYS } from './history-model'
import { Authors, KindBadge, SourceBadges, useVersionTimes, useVersionTitle, VersionChats } from './parts'
import { setVersionView, versionProblem, HISTORY_PAGE, type VersionsClient } from './store'
import { filtersOfSearch, notesToName, PROJECT_DOC_QUERIES, searchOfFilters, timelineDocuments, timelineQuery, type TimelineFilters } from './timeline-model'

export default function ProjectHistoryPage({ projectKey, client = platform }: { projectKey: string; client?: VersionsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectHistory key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

type Page = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; items: DocumentVersionSummary[]; nextCursor: string | null; loadingMore: boolean }

function ProjectHistory({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: VersionsClient }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const table = usePastVersionTable({ client, orgId: org.orgId, project })
  const { time, day } = useVersionTimes()
  const titleOf = useVersionTitle()
  const { snapshot: specs, store: specsStore } = useProjectSpecs(org.orgId, project.id, client)
  const [projectDocs, setProjectDocs] = useState<ReadonlyArray<{ id: string; kind: string; name: string; title: string }>>([])
  const [contracts, setContracts] = useState<Parameters<typeof timelineDocuments>[4]>([])
  const [members, setMembers] = useState<readonly SpecProjectMember[]>([])
  const [notes, setNotes] = useState<ReadonlyArray<{ id: string; name: string }>>([])
  // A list that names the documents could not be read: the lines say "A document", and the page says why
  const [namesFailed, setNamesFailed] = useState(false)
  const [namesRound, setNamesRound] = useState(0)
  const search = useShellSearch()
  const filters = useMemo(() => filtersOfSearch(search), [search])
  const [page, setPage] = useState<Page>({ status: 'loading' })
  const [round, setRound] = useState(0)

  useEffect(() => {
    let live = true
    const params = { orgId: org.orgId, projectId: project.id }
    const missing = (error: unknown) => live && specsProblem(error).retryable && setNamesFailed(true)
    setNamesFailed(false)
    void Promise.allSettled(PROJECT_DOC_QUERIES.map((query) => client.call('specs.projectDocs.list', { params, query }))).then((lists) => {
      if (!live) return
      setProjectDocs(lists.flatMap((list) => (list.status === 'fulfilled' ? list.value.items : [])))
      for (const list of lists) if (list.status === 'rejected') missing(list.reason)
    })
    client.call('specs.contracts.ofProject', { params }).then((list) => live && setContracts(list.items), missing)
    return () => {
      live = false
    }
  }, [client, namesRound, org.orgId, project.id])

  useEffect(() => {
    let live = true
    client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100 } }).then((list) => live && setMembers(list.items), () => undefined)
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id])

  useEffect(() => {
    let live = true
    setPage({ status: 'loading' })
    client.call('specs.versions.timeline', { params: { orgId: org.orgId, projectId: project.id }, query: timelineQuery(filters, HISTORY_PAGE) }).then(
      (answer) => live && setPage({ status: 'ready', items: answer.items, nextCursor: answer.nextCursor, loadingMore: false }),
      (error) => live && setPage({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id, filters, round])

  async function loadMore() {
    if (page.status !== 'ready' || !page.nextCursor || page.loadingMore) return
    const before = page
    setPage({ ...before, loadingMore: true })
    try {
      const answer = await client.call('specs.versions.timeline', { params: { orgId: org.orgId, projectId: project.id }, query: timelineQuery(filters, HISTORY_PAGE, before.nextCursor) })
      setPage({ status: 'ready', items: [...before.items, ...answer.items], nextCursor: answer.nextCursor, loadingMore: false })
    } catch (error) {
      setPage({ status: 'error', error })
    }
  }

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
  const namesMissing = page.status === 'ready' && (namesFailed || (specs.error !== null && specsProblem(specs.error).retryable === true)) && page.items.some((version) => !documents.has(version.documentId))
  const namesAgain = () => {
    setNamesRound((n) => n + 1)
    if (specs.error !== null) void specsStore.refresh()
  }
  const documentChoices = [...documents.values()].filter((d) => !filters.specId || d.specId === filters.specId).sort((a, b) => a.label.localeCompare(b.label))
  const skillChoices = documentChoices.filter((d) => d.skill)
  const groups = page.status === 'ready' ? historyGroups(page.items) : []
  const set = (change: Partial<TimelineFilters>) => navigateShell(`${currentPath()}${searchOfFilters({ ...filters, ...change })}`, { replace: true })
  const field = `${SPECS_FIELD} min-w-0`
  const dateField = `${field} max-[379px]:px-1.5 max-[379px]:text-xs`
  const fields = (
    <>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.spec')}
        <select className={field} value={filters.specId} onChange={(e) => set({ specId: e.target.value, documentId: '' })} data-history-filter="spec">
          <option value="">{t('specs.versions.timeline.all')}</option>
          {specs.items.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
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
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.since')}
        <input type="date" className={dateField} value={filters.since} onChange={(e) => set({ since: e.target.value })} data-history-filter="since" />
      </label>
      <label className="flex flex-col gap-1 text-label-sm">
        {t('specs.versions.timeline.until')}
        <input type="date" className={dateField} value={filters.until} onChange={(e) => set({ until: e.target.value })} data-history-filter="until" />
      </label>
    </>
  )

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="history" own={{ fact: t('specs.versions.timeline.fact'), entries: [table.may && { id: 'table', label: t('specs.pastVersions.table.open'), icon: FileSpreadsheet, data: { 'data-past-table-open': '' }, onSelect: table.open }] }}>
      <section className={`flex min-w-0 flex-col ${newScreens ? 'gap-2.5' : 'gap-5'}`} aria-labelledby={`${id}-title`} data-project-history="">
        {newScreens ? (
          <h2 id={`${id}-title`} className="sr-only">{t('specs.versions.timeline.title')}</h2>
        ) : (
          <div className="specs-intro flex flex-wrap items-center justify-between gap-3">
            <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.versions.timeline.title')}</h2>
            {table.may && <SecondaryButton onClick={table.open} aria-haspopup="dialog" data-past-table-open="">{t('specs.pastVersions.table.open')}</SecondaryButton>}
          </div>
        )}
        {newScreens ? (
          <FilterFold count={[...new URLSearchParams(searchOfFilters(filters))].length} onClear={() => navigateShell(currentPath(), { replace: true })} fields={fields} />
        ) : (
          <fieldset className="grid min-w-0 grid-cols-2 gap-3 rounded-xl border border-border bg-raised p-3 sm:grid-cols-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_repeat(4,minmax(0,1fr))] [&>label]:min-w-0" data-history-filters="">
            <legend className="sr-only">{t('specs.versions.timeline.filters')}</legend>
            {fields}
          </fieldset>
        )}
        {page.status === 'loading' && <SkeletonRows rows={6} label={t('specs.versions.panel.loading')} />}
        {page.status === 'error' && <SpecsProblemNotice problem={versionProblem(page.error)} onRetry={() => setRound((r) => r + 1)} />}
        {page.status === 'ready' && groups.length === 0 && <ProjectEmpty icon={History} data-history-empty=""><p className="text-label-sm text-muted-foreground">{t('specs.versions.timeline.empty')}</p></ProjectEmpty>}
        {namesMissing && (
          <div className="flex flex-wrap items-center gap-2" data-history-names-missing="">
            <Notice>{t('specs.versions.timeline.namesMissing')}</Notice>
            <SecondaryButton onClick={namesAgain}>{t('specs.project.retry')}</SecondaryButton>
          </div>
        )}
        {groups.map((group) => (
          <section key={group.day} className={SPECS_PANEL} aria-labelledby={`${id}-${group.day}`} data-history-day={group.day}>
            <h3 id={`${id}-${group.day}`} className="flex items-center gap-2 rounded-t-xl border-b border-border bg-sunken px-4 py-3 text-label-sm font-semibold sm:px-5">
              <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <time dateTime={group.day}>{day(group.day)}</time>
            </h3>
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
                        <Authors version={version} />
                        <SourceBadges sources={version.sources} />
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
        {page.status === 'ready' && page.nextCursor && (
          <SecondaryButton className="self-center" onClick={() => void loadMore()} disabled={page.loadingMore} data-history-more="">
            {page.loadingMore ? t('specs.versions.panel.loading') : t('specs.versions.panel.more')}
          </SecondaryButton>
        )}
      </section>
      {table.dialog}
    </ProjectFrame>
  )
}
