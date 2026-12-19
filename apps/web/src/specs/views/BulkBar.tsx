/**
 * The bulk bar (SPC-11 step 3): shown while rows are selected, it sets status, assignee, priority, phase, labels added
 * or removed and due date on all of them at once (`PATCH …/work-items/bulk`, at most 200 items, all or none). Only the
 * fields the person chose are sent; Blocked needs a reason, as for one item.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WORK_ITEM_PRIORITIES, type BulkUpdateWorkItemsBody, type WorkItemPriority, type WorkItemStatus } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { parseLabels, PICKABLE_STATUSES, PRIORITY_KEYS, STATUS_KEYS } from '../items/model'
import { BULK_MAX } from './model/selection'
import { isStatusId, statusChoices, type StatusChoice } from '../items/statuses'

type BulkSet = BulkUpdateWorkItemsBody['set']

const SELECT = 'h-8 rounded-md border border-border bg-background px-2 text-label-sm'
const KEEP = ''
const NOBODY = '∅'

export interface BulkDraft {
  status: string
  reason: string
  assignee: string
  priority: string
  phase: string
  labelsAdd: string
  labelsRemove: string
  due: string
  clearDue: boolean
}

export const EMPTY_BULK: BulkDraft = { status: KEEP, reason: '', assignee: KEEP, priority: KEEP, phase: KEEP, labelsAdd: '', labelsRemove: '', due: '', clearDue: false }

/** What a bulk edit sends for a draft (null when it changes nothing, or Blocked has no reason). */
export function bulkSetOf(d: BulkDraft, statuses: readonly StatusChoice[] = []): BulkSet | null {
  const set: Record<string, unknown> = {}
  if (d.status !== KEEP) {
    // WI-4: a status of the project's own (by id) goes by its category's rules
    const category = isStatusId(d.status) ? statuses.find((s) => s.value === d.status)?.category : d.status
    if (!category) return null
    if (category === 'blocked' && !d.reason.trim()) return null
    if (isStatusId(d.status)) set.statusId = d.status
    else set.status = d.status
    if (category === 'blocked') set.blockedReason = d.reason.trim()
  }
  if (d.assignee !== KEEP) set.assignee = d.assignee === NOBODY ? null : d.assignee
  if (d.priority !== KEEP) set.priority = d.priority
  if (d.phase !== KEEP) set.phase = d.phase === NOBODY ? null : d.phase
  const add = parseLabels(d.labelsAdd)
  const remove = parseLabels(d.labelsRemove)
  if (add.length > 0) set.labelsAdd = add
  if (remove.length > 0) set.labelsRemove = remove
  if (d.clearDue) set.dueDate = null
  else if (/^\d{4}-\d{2}-\d{2}$/.test(d.due)) set.dueDate = d.due
  return Object.keys(set).some((k) => k !== 'blockedReason') ? (set as BulkSet) : null
}

export interface BulkBarProps {
  count: number
  busy: boolean
  people: ReadonlyArray<{ userId: string; displayName: string | null }>
  phases: ReadonlyArray<{ id: string; name: string }>
  /** WI-4: the statuses to set (the project's own, or the built-in ones); Canceled is not among them. */
  statuses?: readonly StatusChoice[]
  /** Resolves whether it was saved (the draft is then cleared). */
  onApply(set: BulkSet): Promise<boolean>
  onClear(): void
  /** AGT-4.3: Add to chat: the selected items go into Ask the agent's question box (shown when given). */
  onAddToChat?(): void
}

export function BulkBar({ count, busy, people, phases, statuses: given, onApply, onClear, onAddToChat }: BulkBarProps) {
  const { t } = useTranslation()
  const id = useId()
  const [d, setD] = useState<BulkDraft>(EMPTY_BULK)
  const statuses = given ?? statusChoices(null, t, { canceled: false })
  const set = bulkSetOf(d, statuses)
  const blocked = (isStatusId(d.status) ? statuses.find((s) => s.value === d.status)?.category : d.status) === 'blocked'
  const tooMany = count > BULK_MAX
  const field = (key: keyof BulkDraft) => ({ id: `${id}-${key}`, value: d[key] as string, onChange: (e: { target: { value: string } }) => setD({ ...d, [key]: e.target.value }) })
  const label = (key: keyof BulkDraft, words: string) => <label htmlFor={`${id}-${key}`} className="font-medium">{words}</label>
  return (
    <section aria-label={t('specs.views.bulk.label')} className="flex flex-col gap-2 rounded-md border border-accent/40 bg-accent/5 p-3 text-label-sm" data-bulk-bar="">
      <p className="font-medium" role="status" data-bulk-count={count}>{t('specs.views.bulk.selected', { count })}</p>
      {tooMany && <p className="text-destructive" data-bulk-too-many="">{t('specs.views.bulk.tooMany', { max: BULK_MAX })}</p>}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (!set || tooMany || busy) return
          void onApply(set).then((ok) => ok && setD(EMPTY_BULK))
        }}
      >
        <div className="flex flex-col gap-1">
          {label('status', t('specs.workItems.field.status'))}
          <select className={SELECT} {...field('status')} data-bulk-field="status">
            <option value={KEEP}>{t('specs.views.bulk.keep')}</option>
            {statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
        {blocked && (
          <div className="flex flex-col gap-1">
            {label('reason', t('specs.workItems.field.blockedReason'))}
            <input className={`${SELECT} w-56`} {...field('reason')} required data-bulk-field="reason" />
          </div>
        )}
        <div className="flex flex-col gap-1">
          {label('assignee', t('specs.workItems.field.assignee'))}
          <select className={SELECT} {...field('assignee')} data-bulk-field="assignee">
            <option value={KEEP}>{t('specs.views.bulk.keep')}</option>
            <option value={NOBODY}>{t('specs.workItems.unassigned')}</option>
            {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.workItems.formerMember')}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          {label('priority', t('specs.workItems.field.priority'))}
          <select className={SELECT} {...field('priority')} data-bulk-field="priority">
            <option value={KEEP}>{t('specs.views.bulk.keep')}</option>
            {WORK_ITEM_PRIORITIES.map((p) => <option key={p} value={p}>{t(PRIORITY_KEYS[p as WorkItemPriority])}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          {label('phase', t('specs.workItems.field.phase'))}
          <select className={SELECT} {...field('phase')} data-bulk-field="phase">
            <option value={KEEP}>{t('specs.views.bulk.keep')}</option>
            <option value={NOBODY}>{t('specs.views.groups.noPhase')}</option>
            {phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          {label('labelsAdd', t('specs.views.bulk.labelsAdd'))}
          <input className={`${SELECT} w-36`} {...field('labelsAdd')} data-bulk-field="labelsAdd" />
        </div>
        <div className="flex flex-col gap-1">
          {label('labelsRemove', t('specs.views.bulk.labelsRemove'))}
          <input className={`${SELECT} w-36`} {...field('labelsRemove')} data-bulk-field="labelsRemove" />
        </div>
        <div className="flex flex-col gap-1">
          {label('due', t('specs.workItems.field.dueDate'))}
          <input type="date" className={SELECT} {...field('due')} disabled={d.clearDue} data-bulk-field="due" />
        </div>
        <label className="flex h-8 items-center gap-2">
          <input type="checkbox" className="size-4" checked={d.clearDue} onChange={(e) => setD({ ...d, clearDue: e.target.checked })} data-bulk-field="clearDue" />
          {t('specs.views.bulk.clearDue')}
        </label>
        <div className="flex gap-2">
          <PrimaryButton type="submit" disabled={!set || tooMany || busy} data-bulk-apply="">{busy ? t('specs.views.bulk.applying') : t('specs.views.bulk.apply', { count })}</PrimaryButton>
          <SecondaryButton onClick={onClear} disabled={busy} data-bulk-clear="">{t('specs.views.bulk.clearSelection')}</SecondaryButton>
          {onAddToChat && <SecondaryButton onClick={onAddToChat} data-bulk-add-to-chat="">{t('specs.agent.chat.addToChat')}</SecondaryButton>}
        </div>
      </form>
    </section>
  )
}
