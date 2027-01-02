/**
 * The Work items list (HND-03, #435): the person's items from Nexgile Cloud (assigned to them by default), with the
 * status, project and assignee filters, under the epic (spec) each is for: one row per item (key, title, its story, status,
 * priority, project, updated). Each row is a button, so the list is reachable by keyboard; the selected one carries
 * `aria-current`.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { CloudSpecProject, CloudWorkItemAssigneeFilter, CloudWorkItemSummary } from '@nexgile/shared/cloud/work-items'
import { CLOUD_WORK_ITEM_STATUSES } from '@nexgile/shared/cloud/work-items'
import {
  byEpic,
  PRIORITY_LABEL_KEYS,
  projectFilterValue,
  projectOfItem,
  STATUS_LABEL_KEYS,
  type StatusFilterValue,
} from './work-items-view'

export interface WorkItemListFilters {
  status: StatusFilterValue
  /** `all` or `<organisation>/<project id>`. */
  project: string
  assignee: CloudWorkItemAssigneeFilter
}

export function StatusPill({ status }: { status: CloudWorkItemSummary['status'] }) {
  const { t } = useTranslation()
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-label-sm font-medium',
        status === 'done' && 'bg-success-tint text-success',
        status === 'blocked' && 'bg-destructive-tint text-destructive',
        (status === 'in_progress' || status === 'in_review') && 'bg-accent-tint text-accent',
        (status === 'backlog' || status === 'ready' || status === 'canceled') && 'bg-fill-hover text-secondary',
      )}
    >
      {t(STATUS_LABEL_KEYS[status])}
    </span>
  )
}

export function WorkItemList({
  items,
  projects,
  filters,
  onFiltersChange,
  selected,
  onSelect,
  loading,
  unread,
  hasMore,
  onLoadMore,
}: {
  items: CloudWorkItemSummary[]
  projects: CloudSpecProject[]
  filters: WorkItemListFilters
  onFiltersChange: (next: WorkItemListFilters) => void
  selected: { organisation: string; key: string } | null
  onSelect: (item: CloudWorkItemSummary) => void
  loading: boolean
  /** The list could not be read: then it says nothing about what it holds (the problem stands above it) */
  unread?: boolean
  hasMore: boolean
  onLoadMore: () => void
}) {
  const { t, i18n } = useTranslation()
  const updated = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })
  const heading = useId()
  const filtered = filters.status !== 'open' || filters.project !== 'all' || filters.assignee !== 'me'

  return (
    <div className="flex min-h-0 flex-col gap-2" data-testid="work-items-list">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.workItems.list.filters')}>
        <Select value={filters.assignee} onValueChange={value => onFiltersChange({ ...filters, assignee: value as CloudWorkItemAssigneeFilter })}>
          <SelectTrigger aria-label={t('specs.workItems.field.assignee')} className="h-8 w-40" data-testid="work-items-assignee">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-floating-menu">
            <SelectItem value="me">{t('specs.workItems.desktop.assignedToMe')}</SelectItem>
            <SelectItem value="unassigned">{t('specs.workItems.unassigned')}</SelectItem>
            <SelectItem value="anyone">{t('specs.workItems.desktop.everyone')}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filters.status} onValueChange={value => onFiltersChange({ ...filters, status: value as StatusFilterValue })}>
          <SelectTrigger aria-label={t('specs.workItems.field.status')} className="h-8 w-40" data-testid="work-items-status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-floating-menu">
            <SelectItem value="open">{t('specs.workItems.desktop.notDone')}</SelectItem>
            {CLOUD_WORK_ITEM_STATUSES.map(status => (
              <SelectItem key={status} value={status}>{t(STATUS_LABEL_KEYS[status])}</SelectItem>
            ))}
            <SelectItem value="all">{t('specs.workItems.desktop.allStatuses')}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filters.project} onValueChange={value => onFiltersChange({ ...filters, project: value })}>
          <SelectTrigger aria-label={t('specs.workItems.desktop.project')} className="h-8 w-48" data-testid="work-items-project">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-floating-menu">
            <SelectItem value="all">{t('specs.workItems.desktop.allProjects')}</SelectItem>
            {projects.map(project => (
              <SelectItem key={projectFilterValue(project)} value={projectFilterValue(project)}>{`${project.key} · ${project.name}`}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_6.5rem] max-[16rem]:hidden gap-2 px-2 text-label-sm font-medium uppercase tracking-wide text-tertiary" aria-hidden="true">
        <span>{t('specs.workItems.desktop.key')}</span>
        <span>{t('specs.workItems.field.title')}</span>
        <span>{t('specs.workItems.field.status')}</span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" role="group" aria-label={t('specs.workItems.list.title')} aria-busy={loading}>
        {items.length === 0 && !loading && !unread && (
          <p className="px-2 py-6 text-center text-label text-tertiary">
            {filtered ? t('specs.workItems.list.noMatch') : t('specs.workItems.desktop.noneAssigned')}
          </p>
        )}
        {byEpic(items).map((epic, index) => (
          <section key={epic.id} aria-labelledby={`${heading}-${index}`} data-testid="work-item-epic">
            <h2 id={`${heading}-${index}`} className="truncate px-2 pb-1 text-label-sm font-semibold text-secondary">
              {epic.title === null ? t('specs.workItems.desktop.noEpic') : t('specs.workItems.desktop.epic', { title: epic.title })}
            </h2>
            <ul className="flex flex-col">
              {epic.items.map(item => {
                const project = projectOfItem(projects, item)
                const current = selected?.organisation === item.organisation && selected.key === item.key
                const date = new Date(item.updatedAt)
                return (
                  <li key={`${item.organisation}/${item.key}`}>
                    <button
                      type="button"
                      className={cn(
                        'grid w-full grid-cols-[5.5rem_minmax(0,1fr)_6.5rem] max-[16rem]:grid-cols-1 items-start gap-2 rounded-md px-2 py-2 text-left outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-focus',
                        current && 'bg-fill-selected',
                      )}
                      aria-current={current ? 'true' : undefined}
                      data-testid={`work-item-row-${item.key}`}
                      onClick={() => onSelect(item)}
                    >
                      <span className="truncate font-mono text-label-sm text-secondary">{item.key}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-label font-medium" title={item.title}>{item.title}</span>
                        {item.story && <span className="block truncate text-label-sm text-secondary">{t('specs.workItems.desktop.story', { title: item.story.title })}</span>}
                        <span className="block truncate text-label-sm text-tertiary">
                          {[
                            t(PRIORITY_LABEL_KEYS[item.priority]),
                            project?.name,
                            Number.isNaN(date.getTime()) ? null : t('specs.workItems.desktop.updatedOn', { date: updated.format(date) }),
                          ].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span><StatusPill status={item.status} /></span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {hasMore && (
          <button type="button" className="mx-2 my-2 self-start text-label-sm text-accent underline-offset-2 hover:underline" onClick={onLoadMore}>
            {t('specs.workItems.desktop.loadMore')}
          </button>
        )}
      </div>
    </div>
  )
}
