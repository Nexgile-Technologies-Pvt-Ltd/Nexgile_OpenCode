/**
 * The requests between a project and others, `/o/:orgSlug/specs/:projectKey/requests` (SGN-5): **Needed from others**
 * and **Others need from us**, each with how many are open. Newest first, 50 a page; the open ones first, with a filter
 * for the others. The list and the filter live in the address (`?side=received&show=refused`), where the notices lead.
 * The pages are under the Work items tab, whose items they are.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Forward } from 'lucide-react'
import { PROJECT_REQUEST_SIDES, type ProjectRequestList, type ProjectRequestSide, type ProjectRequestSummary, type SpecProjectDetail } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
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
import { projectRequestPath, projectSettingsPath, specPath, workItemPath, workItemsPath } from '../paths'
import { dayWords } from '../urgent/model'
import { FIELD } from '../urgent/parts'
import { AskProjectButton } from './AskProject'
import { FILTER_KEYS, LIST_FILTERS, requestProblem, SIDE_KEYS, viewOf, viewSearch, type ListFilter, type ListView } from './model'
import { RequestState, RequestWarnings } from './parts'

export type ListHead = Pick<ProjectRequestList, 'counts' | 'settings'>

/** The two lists, as buttons that say which one is shown and how many are open. */
export function SideSwitch({ side, counts, onSide }: { side: ProjectRequestSide; counts: ProjectRequestList['counts'] | null; onSide(side: ProjectRequestSide): void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('specs.projectRequests.side.label')} className="flex min-w-0 flex-wrap gap-2">
      {PROJECT_REQUEST_SIDES.map(s => (
        <button key={s} type="button" aria-pressed={side === s} className={`rounded-md border px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${side === s ? 'border-accent bg-accent-tint' : 'border-border hover:bg-foreground/[0.04]'}`} onClick={() => onSide(s)} data-request-side={s}>
          {t(SIDE_KEYS[s])}
          {counts && <span className="ms-2 font-normal" data-request-open={counts[s]}>{t('specs.projectRequests.side.open', { count: counts[s] })}</span>}
        </button>
      ))}
    </div>
  )
}

export interface RequestsViewProps {
  orgSlug: string
  projectKey: string
  view: ListView
  list: PagedListSnapshot<ProjectRequestSummary>
  /** The counts and settings of the last answer; null before the first. */
  head: ListHead | null
  onView(view: ListView): void
  onMore(): void
  onRetry(): void
}

export function RequestsView({ orgSlug, projectKey, view, list, head, onView, onMore, onRetry }: RequestsViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const problem = list.error ? requestProblem(list.error) : null
  const day = (value: string) => <time dateTime={value}>{dayWords(value, i18n.language)}</time>
  const cell = 'px-3 py-2.5 align-top max-md:block max-md:px-0 max-md:py-0.5'
  const column = 'px-3 py-2 text-left font-medium text-foreground/70'
  /** The heading of a column in front of its value, on a narrow screen. */
  const narrow = (key: string) => <span className="text-foreground/70 md:hidden">{t(key)}: </span>
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SideSwitch side={view.side} counts={head?.counts ?? null} onSide={side => onView({ ...view, side })} />
      {view.side === 'received' && head && !head.settings.allowed && <p className="text-label-sm text-foreground/70" data-request-closed="">{t('specs.projectRequests.list.closed')}</p>}
      <div className="flex max-w-60 min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-show`} className="text-label-sm font-medium">{t('specs.projectRequests.list.show')}</label>
        <select id={`${id}-show`} className={FIELD} value={view.show} onChange={event => onView({ ...view, show: event.target.value as ListFilter })} data-request-filter="">
          {LIST_FILTERS.map(f => <option key={f} value={f}>{t(FILTER_KEYS[f])}</option>)}
        </select>
      </div>
      {list.status === 'loading' && <SkeletonRows rows={3} label={t('specs.projectRequests.list.loading')} />}
      {list.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {list.status === 'ready' && list.items.length === 0 && (
        <ProjectEmpty icon={Forward} data-request-empty={view.show}>
          <p className="text-label-sm text-muted-foreground">{t(view.show !== 'open' && view.show !== 'all' ? 'specs.projectRequests.list.noneInFilter' : view.side === 'asked' ? 'specs.projectRequests.list.noneAsked' : 'specs.projectRequests.list.noneReceived')}</p>
        </ProjectEmpty>
      )}
      {list.items.length > 0 && (
        <table className="spec-list-table w-full border-collapse text-left text-label-sm max-md:block" data-request-list={view.side}>
          <caption className="sr-only">{t(SIDE_KEYS[view.side])}</caption>
          <thead className="max-md:sr-only">
            <tr className="border-b border-border">
              <th scope="col" className={column}>{t('specs.projectRequests.field.request')}</th>
              <th scope="col" className={column}>{t(view.side === 'asked' ? 'specs.projectRequests.field.toProject' : 'specs.projectRequests.field.fromProject')}</th>
              <th scope="col" className={column}>{t('specs.projectRequests.field.neededBy')}</th>
              <th scope="col" className={column}>{t('specs.projectRequests.field.promised')}</th>
              <th scope="col" className={column}>{t('specs.projectRequests.field.state')}</th>
              <th scope="col" className={column}>{t('specs.projectRequests.field.ourItem')}</th>
            </tr>
          </thead>
          <tbody className="max-md:flex max-md:flex-col max-md:gap-3">
            {list.items.map(r => (
              <tr key={r.id} className="border-b border-border max-md:block max-md:rounded-lg max-md:border max-md:p-3" data-request-row={r.key}>
                <td className={cell}>
                  <ShellLink href={projectRequestPath(orgSlug, projectKey, r.id)} className="font-medium wrap-anywhere underline-offset-2 hover:underline" data-request-link=""><span {...nameProps(r.title, 300)} /></ShellLink>
                  <p className="font-mono text-foreground/70">{r.key}</p>
                </td>
                <td className={`${cell} wrap-anywhere`}>{narrow(view.side === 'asked' ? 'specs.projectRequests.field.toProject' : 'specs.projectRequests.field.fromProject')}<span {...nameProps(r.project.name, 120)} /></td>
                <td className={`${cell} whitespace-nowrap`}>{narrow('specs.projectRequests.field.neededBy')}{day(r.neededBy)}</td>
                <td className={`${cell} whitespace-nowrap`}>{r.acceptedFor && <>{narrow('specs.projectRequests.field.promised')}{day(r.acceptedFor)}</>}</td>
                <td className={cell}><div className="flex min-w-0 flex-col gap-1"><RequestState state={r.state} /><RequestWarnings warnings={r.warnings} /></div></td>
                <td className={cell}>
                  {r.item && <>{narrow('specs.projectRequests.field.ourItem')}<ShellLink href={workItemPath(orgSlug, projectKey, r.item.key)} className="font-mono underline-offset-2 hover:underline">{r.item.key}</ShellLink></>}
                  {r.spec && <>{narrow('specs.projectRequests.field.spec')}<ShellLink href={specPath(orgSlug, projectKey, r.spec.slug)} className="wrap-anywhere underline-offset-2 hover:underline"><span {...nameProps(r.spec.title, 120)} /></ShellLink></>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.status === 'ready' && problem && <SpecsProblemNotice problem={problem} />}
      {list.hasMore && <div><SecondaryButton onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-request-more="">{list.loadingMore ? t('specs.projectRequests.list.loading') : t('specs.projectRequests.list.more')}</SecondaryButton></div>}
    </div>
  )
}

function Requests({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [view, setView] = useState<ListView>(() => viewOf(typeof window === 'undefined' ? '' : window.location.search))
  const [head, setHead] = useState<ListHead | null>(null)
  const [list, pages] = usePagedList<ProjectRequestSummary>(`project-requests:${org.orgId}:${project.id}:${view.side}:${view.show}`, async cursor => {
    const page = await client.call('specs.projectRequests.list', { params: { orgId: org.orgId, projectId: project.id }, query: { side: view.side, limit: 50, ...(view.show !== 'all' ? { show: view.show } : {}), ...(cursor ? { cursor } : {}) } })
    setHead({ counts: page.counts, settings: page.settings })
    return page
  })
  useProjectEvents(org.orgId, project.id, () => void pages.refresh())

  useEffect(() => {
    const url = `${window.location.pathname}${viewSearch(view)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [view])

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items" title={t('specs.projectRequests.title')}>
      <div className="spec-list-panel">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <nav aria-label={t('specs.workItems.page.backLabel')}>
            <ShellLink href={workItemsPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.workItems.page.back')}</ShellLink>
          </nav>
          <AskProjectButton org={org} project={project} client={client} subject={null} />
        </div>
        <p className="max-w-3xl text-label-sm text-muted-foreground">
          {t('specs.projectRequests.intro')}{' '}
          <ShellLink href={projectSettingsPath(org.slug, project.key, 'requests')} className="underline underline-offset-2" data-request-settings-link="">{t('specs.projectRequests.seeSettings')}</ShellLink>
        </p>
        <RequestsView orgSlug={org.slug} projectKey={project.key} view={view} list={list} head={head} onView={setView} onMore={() => void pages.loadMore()} onRetry={() => void pages.load()} />
      </div>
    </ProjectFrame>
  )
}

export default function RequestsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Requests key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
