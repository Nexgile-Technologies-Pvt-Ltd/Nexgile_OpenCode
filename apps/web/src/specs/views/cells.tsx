/**
 * The table's cells (SPC-11 step 3): each column's value, and in place of it a control where the person may change it
 * (status, priority, type, assignee, phase, labels, dates). A change is shown at once and sent by the page
 * (`TableStore.edit`); Blocked asks for the reason first; a canceled item's status is changed on its own page. Every
 * control is named with the item's key ("Status of NEX-12"), so a screen reader never meets an unnamed select. The
 * controls are out of the Tab order: the table's grid moves between the cells, and Enter in a cell reaches its control.
 */
import { formatDateTime } from '../../format'
import { createContext, useContext, useRef, type AnchorHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { UpdateWorkItemBody, WorkItemLabel, WorkItemListItem, WorkItemPriority, WorkItemStatusList, WorkItemType } from '@nexgile/platform-client'
import { WORK_ITEM_PRIORITIES, WORK_ITEM_TYPES } from '@nexgile/platform-client'
import { dropHalfDate, saysHalfDate } from '@nexgile/ui/half-dates'
import { nameProps, shortName } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { useFieldDraft } from '../hooks/useFieldDraft'
import { assigneeWords, ITEM_TYPE_KEYS, parseLabels, PR_STATE_KEYS, PRIORITY_KEYS, setInJira } from '../items/model'
import { statusChange, statusChoices, statusLabel, statusValue } from '../items/statuses'
import { InJira } from '../items/ticket'
import { specPath, workItemPath } from '../paths'
import { pullRequestNumber } from '../prs/model'
import type { CellEdit, TableColumnId } from './model/columns'
import { FromPastMark } from './FromPastMark'
import { phasesFor } from './model/from-past'
import { RewordedMark } from './RewordedMark'

export type ItemChange = Omit<UpdateWorkItemBody, 'version'>

/** Names the cells show for ids: people, phases, specs and (in "My work") projects. */
export interface TableLookups {
  people: ReadonlyArray<{ userId: string; displayName: string | null }>
  /** Who can be given an item: the choices of an assignee (all `people` without it). */
  assignees?: ReadonlyArray<{ userId: string; displayName: string | null }>
  /** The project's phases in their order (with their dates: the roadmap's bands). */
  phases: ReadonlyArray<{ id: string; name: string; startDate?: string | null; targetDate?: string | null; fromPast?: true | undefined }>
  specs: ReadonlyMap<string, { slug: string; name: string }>
  projects: ReadonlyMap<string, { key: string; name: string }>
  /** WI-4: the project's statuses (its own, or the built-in ones); null until read, and in "My work". */
  statuses?: WorkItemStatusList | null
}

export const NO_LOOKUPS: TableLookups = { people: [], phases: [], specs: new Map(), projects: new Map() }

/** What the cells need from the page. */
export interface CellActions {
  orgSlug: string
  lookups: TableLookups
  /** The cells the person may change (none without `specs.workItem.write`). */
  editable: ReadonlySet<CellEdit>
  saving: ReadonlySet<string>
  /** `seen`: the version that the person began a text or a day from, when a colleague may have changed it since. */
  onEdit(item: WorkItemListItem, change: ItemChange, shown: Partial<WorkItemListItem>, seen?: number): void
  /** Blocked was picked: the page asks for the reason. */
  /** Blocked asks why first; `statusId` is the Blocked status of the project's own that was picked (WI-4). */
  onBlock(item: WorkItemListItem, statusId?: string): void
  /** UIK-2: the key and the title open the item beside the list (Ctrl or Cmd: its page in a new tab). */
}

export const CellActionsContext = createContext<CellActions>({ orgSlug: '', lookups: NO_LOOKUPS, editable: new Set(), saving: new Set(), onEdit: () => {}, onBlock: () => {} })

/** The project key of an item key (`NEX` of `NEX-12`). */
export function projectKeyOf(itemKey: string): string {
  return itemKey.slice(0, itemKey.lastIndexOf('-'))
}

const CONTROL = 'h-8 w-full min-w-0 rounded-md border border-transparent bg-transparent px-1.5 text-label-sm text-foreground hover:border-control focus-visible:border-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 aria-disabled:opacity-60'

/** The labels shown for names typed (a label the item already has keeps its colour). */
export function labelsShown(names: readonly string[], had: readonly WorkItemLabel[]): WorkItemLabel[] {
  return names.map((name) => had.find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? { id: `new:${name.toLowerCase()}`, name, colour: '#6b7280' })
}

/**
 * A text the person commits with Enter or by leaving the field (dates and labels: a half-typed value is never sent).
 * Escape puts the value back, and the leaving that follows (the grid takes the focus back) sends nothing; a value is
 * sent once, even when Enter is followed by leaving. While the row saves (`busy`) the field is read-only but keeps the
 * focus: a disabled field would drop it to the page, and a keyboard user would start again from the top.
 */
function CommitInput({ value, version, label, type, onCommit, busy, ...data }: { value: string; version: number; label: string; type: 'text' | 'date'; onCommit(next: string, seen: number): void; busy: boolean } & Record<`data-${string}`, string>) {
  const field = useFieldDraft(value, version)
  const dropped = useRef(false)
  const commit = ({ currentTarget }: { currentTarget: HTMLInputElement }) => {
    if (busy) return
    if (dropped.current) {
      dropped.current = false
      return
    }
    // half a day is not "no date"
    if (saysHalfDate(currentTarget)) return
    if (field.draft === value || field.isAsBefore()) return field.back()
    if (field.isSent(field.draft)) return
    field.send(field.draft)
    onCommit(field.draft, field.version)
  }
  return (
    <input
      type={type}
      value={field.draft}
      data-is-stored={field.isStored ? '' : undefined}
      aria-label={label}
      readOnly={busy}
      aria-disabled={busy || undefined}
      tabIndex={-1}
      className={CONTROL}
      onChange={(event) => field.type(event.target.value)}
      onBlur={commit}
      enterKeyHint="done"
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') commit(event)
        if (event.key === 'Escape') {
          dropped.current = true
          dropHalfDate(event.currentTarget)
          field.back()
        }
      }}
      {...data}
    />
  )
}

/** A cell; one of a field that the item's ticket in Jira sets (JSY-2) shows its value and says so. */
export function Cell({ column, item }: { column: TableColumnId; item: WorkItemListItem }) {
  const { editable } = useContext(CellActionsContext)
  const field = column === 'due' ? 'dueDate' : column
  const cell = <Value column={column} item={item} />
  return editable.has(field as CellEdit) && setInJira(item, field) ? <InJira item={item}>{cell}</InJira> : cell
}

function ItemLink({ item, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { item: WorkItemListItem; children: ReactNode }) {
  const { orgSlug } = useContext(CellActionsContext)
  const page = { ...rest, href: workItemPath(orgSlug, projectKeyOf(item.key), item.key), tabIndex: -1 }
  return <SheetLink {...page} sheet={{ kind: 'item', id: item.key }} />
}

function Value({ column, item }: { column: TableColumnId; item: WorkItemListItem }) {
  const { t, i18n } = useTranslation()
  const a = useContext(CellActionsContext)
  const busy = a.saving.has(item.id)
  const can = (edit: CellEdit) => a.editable.has(edit) && !setInJira(item, edit)
  const named = (field: string) => t('specs.views.cell.label', { field, key: item.key })
  switch (column) {
    case 'key':
      return (
        <ItemLink item={item} className="font-mono underline-offset-2 hover:underline" data-work-item-link="">
          {item.key}
        </ItemLink>
      )
    case 'title':
      // the title is what people press to open an item; cut short by its column, it is whole in the tooltip
      return (
        <span className="flex min-w-0 items-center gap-2">
          <ItemLink item={item} className="block min-w-0 truncate text-left font-medium underline-offset-2 hover:underline" title={item.title ?? undefined} dir="auto" data-work-item-title="">
            {shortName(item.title ?? '', 200)}
          </ItemLink>
          {item.fromPast && <FromPastMark />}
          {item.rewordedCriteria?.length && item.status !== 'canceled' ? <RewordedMark criteria={item.rewordedCriteria} className="shrink-0 rounded-sm bg-info-tint px-1.5 text-label-sm text-info" /> : null}
        </span>
      )
    case 'status': {
      const status = item.status
      if (!status) return null
      const words = statusLabel(t, { status, statusName: item.statusName ?? null })
      if (!can('status') || status === 'canceled') return <span title={item.blockedReason ?? undefined} data-cell-status={item.statusId ?? status}>{words}</span>
      // WI-4: the project's own statuses (Canceled keeps its own button), or the built-in ones
      const choices = statusChoices(a.lookups.statuses, t, { canceled: false })
      return (
        <select
          tabIndex={-1}
          className={CONTROL}
          value={statusValue({ status, statusId: item.statusId ?? null }, choices)}
          aria-disabled={busy || undefined}
          aria-label={named(t('specs.workItems.field.status'))}
          title={status === 'blocked' ? item.blockedReason ?? undefined : undefined}
          data-cell-edit="status"
          onChange={(event) => {
            if (busy) return
            const choice = choices.find((c) => c.value === event.target.value)
            if (!choice) return
            if (choice.category === 'blocked') a.onBlock(item, choice.id ?? undefined)
            else {
              const { change, shown } = statusChange(choice)
              a.onEdit(item, change, { ...shown, blockedReason: null })
            }
          }}
        >
          {/* "My work" offers the categories, and says the project's own name for the status the item has */}
          {choices.map((s) => <option key={s.value} value={s.value}>{s.id === null && s.category === status ? words : s.label}</option>)}
        </select>
      )
    }
    case 'priority': {
      const priority = item.priority
      if (!priority) return null
      if (!can('priority')) return <span>{t(PRIORITY_KEYS[priority])}</span>
      return (
        <select tabIndex={-1} className={CONTROL} value={priority} aria-disabled={busy || undefined} aria-label={named(t('specs.workItems.field.priority'))} data-cell-edit="priority" onChange={(event) => busy || a.onEdit(item, { priority: event.target.value as WorkItemPriority }, { priority: event.target.value as WorkItemPriority })}>
          {WORK_ITEM_PRIORITIES.map((p) => <option key={p} value={p}>{t(PRIORITY_KEYS[p])}</option>)}
        </select>
      )
    }
    case 'type': {
      const type = item.type
      if (!type) return null
      if (!can('type')) return <span>{t(ITEM_TYPE_KEYS[type])}</span>
      return (
        <select tabIndex={-1} className={CONTROL} value={type} aria-disabled={busy || undefined} aria-label={named(t('specs.workItems.field.type'))} data-cell-edit="type" onChange={(event) => busy || a.onEdit(item, { type: event.target.value as WorkItemType }, { type: event.target.value as WorkItemType })}>
          {WORK_ITEM_TYPES.map((x) => <option key={x} value={x}>{t(ITEM_TYPE_KEYS[x])}</option>)}
        </select>
      )
    }
    case 'assignee': {
      const name = assigneeWords(item, t)
      if (!can('assignee')) return name ? <span className="block truncate" {...nameProps(name)} /> : <span className="text-foreground/70">{t('specs.workItems.unassigned')}</span>
      const choices = a.lookups.assignees ?? a.lookups.people
      const known = choices.some((p) => p.userId === item.assigneeId)
      return (
        <select
          tabIndex={-1}
          className={CONTROL}
          value={item.assigneeId ?? ''}
          aria-disabled={busy || undefined}
          aria-label={named(t('specs.workItems.field.assignee'))}
          data-cell-edit="assignee"
          onChange={(event) => {
            if (busy) return
            const id = event.target.value || null
            const person = choices.find((p) => p.userId === id)
            a.onEdit(item, { assigneeId: id }, { assigneeId: id, assigneeName: person?.displayName ?? null, assigneeFormer: false })
          }}
        >
          <option value="">{t('specs.workItems.unassigned')}</option>
          {item.assigneeId && !known && <option value={item.assigneeId}>{name}</option>}
          {choices.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.members.unnamed')}</option>)}
        </select>
      )
    }
    case 'phase': {
      const phase = item.phaseId ? a.lookups.phases.find((p) => p.id === item.phaseId) : null
      const text = item.phaseId ? phase?.name ?? t('specs.views.phaseUnknown') : t('specs.views.groups.noPhase')
      if (!can('phase')) return <span className={item.phaseId ? 'block truncate' : 'text-foreground/70'}>{text}</span>
      return (
        <select tabIndex={-1} className={CONTROL} value={item.phaseId ?? ''} aria-disabled={busy || undefined} aria-label={named(t('specs.workItems.field.phase'))} data-cell-edit="phase" onChange={(event) => busy || a.onEdit(item, { phaseId: event.target.value || null }, { phaseId: event.target.value || null })}>
          <option value="">{t('specs.views.groups.noPhase')}</option>
          {item.phaseId && !phase && <option value={item.phaseId}>{text}</option>}
          {phasesFor(a.lookups.phases, item).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )
    }
    case 'labels': {
      const labels = item.labels ?? []
      const text = labels.map((l) => l.name).join(', ')
      if (!can('labels')) return <span className="block truncate" title={text}>{text}</span>
      return (
        <CommitInput
          type="text"
          value={text}
          version={item.version}
          label={named(t('specs.workItems.field.labels'))}
          busy={busy}
          data-cell-edit="labels"
          onCommit={(next, seen) => {
            const names = parseLabels(next)
            a.onEdit(item, { labels: names }, { labels: labelsShown(names, labels) }, seen)
          }}
        />
      )
    }
    case 'start':
    case 'due': {
      const field = column === 'start' ? 'startDate' : 'dueDate'
      const value = item[field] ?? ''
      if (!can(field)) return value ? <time dateTime={value}>{value}</time> : null
      return (
        <CommitInput
          type="date"
          value={value}
          version={item.version}
          label={named(t(column === 'start' ? 'specs.workItems.field.startDate' : 'specs.workItems.field.dueDate'))}
          busy={busy}
          data-cell-edit={field}
          onCommit={(next, seen) => {
            const date = next || null
            if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return
            a.onEdit(item, { [field]: date } as ItemChange, { [field]: date }, seen)
          }}
        />
      )
    }
    case 'spec': {
      const spec = item.specId ? a.lookups.specs.get(item.specId) : undefined
      if (!item.specId) return <span className="text-foreground/70">{t('specs.views.noSpec')}</span>
      if (!spec) return null
      return (
        <ShellLink href={specPath(a.orgSlug, projectKeyOf(item.key), spec.slug)} tabIndex={-1} className="block truncate underline-offset-2 hover:underline">
          <span {...nameProps(spec.name)} />
        </ShellLink>
      )
    }
    case 'pullRequests': {
      const prs = item.pullRequests ?? []
      if (prs.length === 0) return null
      return (
        <span className="block truncate">
          {prs.map((pr, i) => (
            <span key={`${pr.provider ?? ''} ${pr.repo} ${pr.number}`}>
              {i > 0 && ', '}
              {pullRequestNumber(pr)}
              {pr.state && <span className="text-foreground/70"> {t(PR_STATE_KEYS[pr.state])}</span>}
            </span>
          ))}
        </span>
      )
    }
    case 'updated': {
      const at = new Date(item.updatedAt)
      return <time dateTime={item.updatedAt}>{Number.isNaN(at.getTime()) ? item.updatedAt : formatDateTime(at, { locale: i18n.language })}</time>
    }
  }
}
