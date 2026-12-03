/**
 * A project's work items, `/o/:orgSlug/specs/:projectKey/items` (SPC-10 step 7): a simple list with status and
 * assignee filters (`me`, nobody, or anyone) and "Load more", read again when SPC-02's project event stream says
 * something changed (`work_item.changed`), after it reconnects and every minute. SPC-11 puts its table view on the
 * same route.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fullWorkItems, type SpecProjectDetail, type WorkItem, type WorkItemStatus } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { usePagedList } from '../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { workItemPath } from '../paths'
import { workItemProblem } from './errors'
import { FILTER_STATUSES, PRIORITY_KEYS, STATUS_KEYS } from './model'

/** How often an open list reads its items again when no event came. */
export const ITEMS_REFRESH_MS = 60_000

export type AssigneeFilter = 'any' | 'me' | 'none'

export interface WorkItemListViewProps {
  orgSlug: string
  projectKey: string
  snapshot: PagedListSnapshot<WorkItem>
  status: WorkItemStatus | 'any'
  assignee: AssigneeFilter
  onStatus(status: WorkItemStatus | 'any'): void
  onAssignee(assignee: AssigneeFilter): void
  onLoadMore(): void
  onRetry(): void
}

/** The list with its filters (unit tests render it with `react-dom/server`). */
export function WorkItemListView({ orgSlug, projectKey, snapshot, status, assignee, onStatus, onAssignee, onLoadMore, onRetry }: WorkItemListViewProps) {
  const { t } = useTranslation()
  const head = 'px-3 py-2 text-left text-label-sm font-medium text-foreground/70'
  const cell = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-0.5'
  return (
    <section aria-labelledby="work-items-heading" className="flex flex-col gap-3" data-work-item-list="">
      <h2 id="work-items-heading" className="text-label-lg font-semibold">{t('specs.workItems.list.title')}</h2>
      <div className="flex flex-wrap gap-3" role="group" aria-label={t('specs.workItems.list.filters')}>
        <label className="flex items-center gap-2 text-label-sm">
          <span className="font-medium">{t('specs.workItems.field.status')}</span>
          <select value={status} onChange={event => onStatus(event.target.value as WorkItemStatus | 'any')} className="h-8 rounded-md border border-border bg-background px-2 text-label-sm" data-filter="status">
            <option value="any">{t('specs.workItems.list.any')}</option>
            {FILTER_STATUSES.map(s => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-label-sm">
          <span className="font-medium">{t('specs.workItems.field.assignee')}</span>
          <select value={assignee} onChange={event => onAssignee(event.target.value as AssigneeFilter)} className="h-8 rounded-md border border-border bg-background px-2 text-label-sm" data-filter="assignee">
            <option value="any">{t('specs.workItems.list.anyone')}</option>
            <option value="me">{t('specs.workItems.list.me')}</option>
            <option value="none">{t('specs.workItems.unassigned')}</option>
          </select>
        </label>
      </div>
      {snapshot.status === 'loading' && <SkeletonRows rows={5} label={t('specs.workItems.list.loading')} />}
      {snapshot.status === 'error' && snapshot.items.length === 0 && <SpecsProblemNotice problem={workItemProblem(snapshot.error)} onRetry={onRetry} />}
      {snapshot.status !== 'loading' && snapshot.items.length === 0 && snapshot.status !== 'error' && (
        <p className="rounded-lg border border-dashed border-border p-6 text-label-sm text-foreground/70" data-work-items-empty="">
          {status === 'any' && assignee === 'any' ? t('specs.workItems.list.empty') : t('specs.workItems.list.noMatch')}
        </p>
      )}
      {snapshot.items.length > 0 && (
        <table className="w-full border-collapse text-label-sm max-md:block" aria-busy={snapshot.loadingMore}>
          <caption className="sr-only">{t('specs.workItems.list.caption')}</caption>
          <thead className="max-md:sr-only">
            <tr>
              <th scope="col" className={head}>{t('specs.workItems.list.columnKey')}</th>
              <th scope="col" className={head}>{t('specs.workItems.field.title')}</th>
              <th scope="col" className={head}>{t('specs.workItems.field.status')}</th>
              <th scope="col" className={head}>{t('specs.workItems.field.assignee')}</th>
              <th scope="col" className={head}>{t('specs.workItems.field.priority')}</th>
            </tr>
          </thead>
          <tbody className="max-md:block">
            {snapshot.items.map(item => (
              <tr key={item.id} className="border-t border-border max-md:mb-2 max-md:block max-md:rounded-md max-md:border max-md:p-3" data-work-item-row={item.key} data-status={item.status}>
                <td className={`${cell} font-mono`}>
                  <ShellLink href={workItemPath(orgSlug, projectKey, item.key)} className="underline-offset-2 hover:underline" data-work-item-link="">{item.key}</ShellLink>
                </td>
                <th scope="row" className={`${cell} text-left font-medium`}><span className="break-words" {...nameProps(item.title, 120)} /></th>
                <td className={cell}>{t(STATUS_KEYS[item.status])}</td>
                <td className={cell}>
                  {item.assigneeId ? <span {...nameProps(item.assigneeFormer ? t('specs.workItems.formerMember') : item.assigneeName ?? t('specs.workItems.formerMember'))} /> : <span className="text-foreground/70">{t('specs.workItems.unassigned')}</span>}
                </td>
                <td className={cell}>{t(PRIORITY_KEYS[item.priority])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {snapshot.status === 'error' && snapshot.items.length > 0 && <SpecsProblemNotice problem={workItemProblem(snapshot.error)} onRetry={onRetry} />}
      {snapshot.hasMore && <div><SecondaryButton onClick={onLoadMore} disabled={snapshot.loadingMore} data-work-items-more="">{t('specs.workItems.list.loadMore')}</SecondaryButton></div>}
    </section>
  )
}

function ItemsController({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const [status, setStatus] = useState<WorkItemStatus | 'any'>('any')
  const [assignee, setAssignee] = useState<AssigneeFilter>('any')
  const [snapshot, list] = usePagedList<WorkItem>(`work-items:${org.orgId}:${project.id}:${status}:${assignee}`, cursor =>
    client
      .call('specs.workItems.list', {
        params: { orgId: org.orgId, projectId: project.id },
        query: { limit: 50, ...(status !== 'any' ? { status } : {}), ...(assignee !== 'any' ? { assignee } : {}), ...(cursor ? { cursor } : {}) },
      })
      // asked without `fields`: every column is there
      .then(page => ({ ...page, items: fullWorkItems(page.items) })),
  )
  useProjectEvents(org.orgId, project.id, () => void list.refresh())
  usePeriodicRefresh(() => void list.refresh(), ITEMS_REFRESH_MS)
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items">
      <WorkItemListView
        orgSlug={org.slug}
        projectKey={project.key}
        snapshot={snapshot}
        status={status}
        assignee={assignee}
        onStatus={setStatus}
        onAssignee={setAssignee}
        onLoadMore={() => void list.loadMore()}
        onRetry={() => void (snapshot.items.length === 0 ? list.load() : list.refresh())}
      />
    </ProjectFrame>
  )
}

export default function WorkItemList({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ItemsController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
