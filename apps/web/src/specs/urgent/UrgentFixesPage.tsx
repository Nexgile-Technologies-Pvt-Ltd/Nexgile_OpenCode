/**
 * A project's urgent fixes, `/o/:orgSlug/specs/:projectKey/urgent-fixes` (IMP-5): what went live before its spec, who
 * owes the spec until when, and what is overdue. Newest first, 50 a page, with a filter that lives in the address
 * (`?show=overdue`, where the weekly notice leads). **Export** saves the urgent fixes of one quarter for an audit; its
 * quarters are the last eight, and days are UTC as in the file. The pages are under the Work items tab, whose items they
 * are.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Siren } from 'lucide-react'
import type { SpecProjectDetail, UrgentFixList, UrgentFixSummary } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { saveBlobAs } from '../../settings/audit-export'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { projectSettingsPath, urgentFixPath, workItemPath, workItemsPath } from '../paths'
import type { ExportClient } from '../views/ExportCsv'
import { dayWords, filterOf, filterSearch, quarterWords, recentQuarters, STATE_KEYS, URGENT_FIX_FILTERS, urgentFixProblem, type UrgentFixFilter, type UrgentFixProblem } from './model'
import { FIELD, PullRequestLink, StateBadge } from './parts'
import { UrgentFixButton } from './RecordUrgentFix'

export type ListHead = Pick<UrgentFixList, 'counts' | 'settings' | 'blocked'>

export interface UrgentFixesViewProps {
  orgSlug: string
  projectKey: string
  list: PagedListSnapshot<UrgentFixSummary>
  /** The counts and settings of the last answer; null before the first. */
  head: ListHead | null
  filter: UrgentFixFilter | null
  onFilter(filter: UrgentFixFilter | null): void
  onMore(): void
  onRetry(): void
}

export function UrgentFixesView({ orgSlug, projectKey, list, head, filter, onFilter, onMore, onRetry }: UrgentFixesViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const problem = list.error ? urgentFixProblem(list.error) : null
  const cell = 'px-3 py-2.5 align-top max-md:block max-md:px-0 max-md:py-0.5'
  const column = 'px-3 py-2 text-left font-medium text-foreground/70'
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {head?.blocked && <p className="rounded-md border border-info/50 bg-info/10 px-3 py-2 text-label-sm" data-urgent-blocked="">{t('specs.urgentFixes.blocked', { count: head.counts.open })}</p>}
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-show`} className="text-label-sm font-medium">{t('specs.urgentFixes.list.show')}</label>
          <select id={`${id}-show`} className={FIELD} value={filter ?? ''} onChange={event => onFilter((event.target.value || null) as UrgentFixFilter | null)} data-urgent-filter="">
            <option value="">{t('specs.urgentFixes.list.all')}</option>
            {URGENT_FIX_FILTERS.map(f => <option key={f} value={f}>{t(STATE_KEYS[f])}</option>)}
          </select>
        </div>
        {head && (
          <p className="text-label-sm text-foreground/70" data-urgent-open={head.counts.open} data-urgent-overdue={head.counts.overdue}>
            {t('specs.urgentFixes.list.open', { count: head.counts.open })}{head.counts.overdue > 0 && <>, <strong className="font-semibold text-foreground">{t('specs.urgentFixes.list.overdue', { count: head.counts.overdue })}</strong></>}
          </p>
        )}
      </div>
      {list.status === 'loading' && <SkeletonRows rows={3} label={t('specs.urgentFixes.list.loading')} />}
      {list.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {list.status === 'ready' && list.items.length === 0 && (
        <ProjectEmpty icon={Siren} data-urgent-empty={filter ?? ''}>
          <p className="text-label-sm text-muted-foreground">{filter ? t('specs.urgentFixes.list.noneInFilter') : t('specs.urgentFixes.list.none', { label: head?.settings.label ?? '' })}</p>
        </ProjectEmpty>
      )}
      {list.items.length > 0 && (
        <table className="spec-list-table w-full border-collapse text-left text-label-sm max-md:block" data-urgent-list="">
          <caption className="sr-only">{t('specs.urgentFixes.title')}</caption>
          <thead className="max-md:sr-only">
            <tr className="border-b border-border">
              <th scope="col" className={column}>{t('specs.urgentFixes.field.text')}</th>
              <th scope="col" className={column}>{t('specs.urgentFixes.field.pullRequest')}</th>
              <th scope="col" className={column}>{t('specs.urgentFixes.field.owner')}</th>
              <th scope="col" className={column}>{t('specs.urgentFixes.field.dueOn')}</th>
              <th scope="col" className={column}>{t('specs.urgentFixes.field.state')}</th>
            </tr>
          </thead>
          <tbody className="max-md:flex max-md:flex-col max-md:gap-3">
            {list.items.map(fix => (
              <tr key={fix.id} className="border-b border-border max-md:block max-md:rounded-lg max-md:border max-md:p-3" data-urgent-row={fix.id}>
                <td className={cell}>
                  <ShellLink href={urgentFixPath(orgSlug, projectKey, fix.id)} className="font-medium wrap-anywhere underline-offset-2 hover:underline" data-urgent-link=""><span {...nameProps(fix.text, 300)} /></ShellLink>
                  {fix.workItem && <p><ShellLink href={workItemPath(orgSlug, projectKey, fix.workItem.key)} className="inline-flex min-h-6 items-center font-mono text-foreground/70 underline-offset-2 hover:underline">{fix.workItem.key}</ShellLink></p>}
                </td>
                <td className={cell}>{fix.pullRequest && <PullRequestLink pullRequest={fix.pullRequest} />}</td>
                <td className={`${cell} wrap-anywhere`}>{fix.owner && <span {...nameProps(fix.owner.displayName ?? t('specs.members.unnamed'), 80)} />}</td>
                <td className={`${cell} whitespace-nowrap`}><time dateTime={fix.dueOn}>{dayWords(fix.dueOn, i18n.language)}</time></td>
                <td className={cell}>
                  <StateBadge fix={fix} />
                  {(fix.draft?.pending ?? 0) > 0 && fix.state === 'open' && <p className="text-foreground/70">{t('specs.urgentFixes.pending', { count: fix.draft!.pending })}</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.status === 'ready' && problem && <SpecsProblemNotice problem={problem} />}
      {list.hasMore && <div><SecondaryButton onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-urgent-more="">{list.loadingMore ? t('specs.urgentFixes.list.loading') : t('specs.urgentFixes.list.more')}</SecondaryButton></div>}
    </div>
  )
}

/** The quarter to export, and the button that saves its file. */
export function ExportQuarter({ client, orgId, project, now, save = saveBlobAs }: { client: ExportClient; orgId: string; project: Pick<SpecProjectDetail, 'id' | 'key'>; now: number; save?(blob: Blob, fileName: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const quarters = useMemo(() => recentQuarters(now), [now])
  const [quarter, setQuarter] = useState(quarters[0]!)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<UrgentFixProblem | null>(null)
  const running = useRef(false)

  async function run() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const res = await client.download('specs.urgentFixes.export', { params: { orgId, projectId: project.id }, query: { quarter } })
      save(await res.blob(), `${project.key}-urgent-fixes-${quarter}.csv`)
    } catch (error) {
      setProblem(urgentFixProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-h`} className="flex min-w-0 flex-col gap-2 border-t border-border pt-4" data-urgent-export="">
      <h2 id={`${id}-h`} className="text-label-lg font-semibold">{t('specs.urgentFixes.export.title')}</h2>
      <p id={`${id}-hint`} className="max-w-3xl text-label-sm text-foreground/70">{t('specs.urgentFixes.export.description')}</p>
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-quarter`} className="text-label-sm font-medium">{t('specs.urgentFixes.export.quarter')}</label>
          <select id={`${id}-quarter`} className={FIELD} value={quarter} disabled={busy} onChange={event => setQuarter(event.target.value)} aria-describedby={`${id}-hint`} data-urgent-quarter="">
            {quarters.map(q => <option key={q} value={q}>{quarterWords(q)}</option>)}
          </select>
        </div>
        <SecondaryButton className="h-9 gap-2" onClick={() => void run()} disabled={busy} aria-disabled={busy} data-urgent-export-run="">
          <Download aria-hidden="true" className="size-4 shrink-0" />
          {busy ? t('specs.views.export.running') : t('specs.views.export.button')}
        </SecondaryButton>
      </div>
      <SpecsProblemNotice problem={problem} />
    </section>
  )
}

function UrgentFixes({ org, project, client, exportClient }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; exportClient: ExportClient }) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<UrgentFixFilter | null>(() => filterOf(typeof window === 'undefined' ? '' : window.location.search))
  const [head, setHead] = useState<ListHead | null>(null)
  const [now] = useState(serverNow)
  const [list, pages] = usePagedList<UrgentFixSummary>(`urgent-fixes:${org.orgId}:${project.id}:${filter ?? ''}`, async cursor => {
    const page = await client.call('specs.urgentFixes.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 50, ...(filter ? { show: filter } : {}), ...(cursor ? { cursor } : {}) } })
    setHead({ counts: page.counts, settings: page.settings, blocked: page.blocked })
    return page
  })
  useProjectEvents(org.orgId, project.id, () => void pages.refresh())

  useEffect(() => {
    const url = `${window.location.pathname}${filterSearch(filter)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [filter])

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items" title={t('specs.urgentFixes.title')}>
      <div className="spec-list-panel">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <nav aria-label={t('specs.workItems.page.backLabel')}>
            <ShellLink href={workItemsPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.workItems.page.back')}</ShellLink>
          </nav>
          <UrgentFixButton org={org} project={project} client={client} />
        </div>
        <p className="max-w-3xl text-label-sm text-muted-foreground">
          {t('specs.urgentFixes.intro')}{' '}
          <ShellLink href={projectSettingsPath(org.slug, project.key, 'urgent-fixes')} className="underline underline-offset-2" data-urgent-settings-link="">{t('specs.urgentFixes.seeSettings')}</ShellLink>
        </p>
        <UrgentFixesView orgSlug={org.slug} projectKey={project.key} list={list} head={head} filter={filter} onFilter={setFilter} onMore={() => void pages.loadMore()} onRetry={() => void pages.load()} />
        {list.status === 'ready' && <ExportQuarter client={exportClient} orgId={org.orgId} project={project} now={now} />}
      </div>
    </ProjectFrame>
  )
}

export default function UrgentFixesPage({ projectKey, client = platform, exportClient = platform }: { projectKey: string; client?: SpecsClient; exportClient?: ExportClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <UrgentFixes key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} exportClient={exportClient} />} />
}
