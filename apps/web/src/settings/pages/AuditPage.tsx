/**
 * Audit log (WEB-18 step 4): `/o/<slug>/settings/audit`, for owners and admins (`audit.read`).
 *
 * - Filters (`audit-filters.ts`): a range of days (the last 30 by default, at most 400), an actor (a member or a kind
 *   of actor), an action family (`member.*`, …), a target and an outcome; applied with "Apply filters", so typing sends
 *   nothing.
 * - `SettingsTable` of `audit.list`, newest first, 25 a page with "Load more". A row's "Details" opens a read-only
 *   list: the `details` as the server sent them (JSON, shown as text), IP, user agent, request id and the chain.
 * - Export (`audit-export.ts`): `jsonl` or `csv` with the filters applied, written straight to a picked file where the
 *   browser can, else collected and downloaded; a failure keeps the filters and names the request id.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AUDIT_OUTCOMES, type AuditEventSummary, type Member } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { allMembers } from '../all-members'
import { EXPORT_LARGE_ROWS, exportProblem, exportRows, pickExportFile, runAuditExport, saveBlobAs } from '../audit-export'
import {
  AUDIT_ACTION_FAMILIES,
  auditExportBody,
  auditExportFileName,
  auditFilterProblem,
  auditFiltersKey,
  auditListQuery,
  defaultAuditFilters,
  detailsPreview,
  type AuditFilterValues,
  type AuditOutcomeFilter,
} from '../audit-filters'
import { SettingsColumn, SettingsPageHeading, SettingsSection } from '../components/SettingsPageHeading'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { formatShortDateTime } from '../format'
import { reportSettingsProblem } from '../settings-crash'
import { formatCount } from '../usage-format'
import type { SettingsProblem } from '../settings-errors'
import { ACTOR_TYPE_KEYS } from './activity-model'

const FIELD = 'h-9 rounded-md border border-border bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The kinds of actor the filter offers besides members. */
const ACTOR_KINDS = ['api_token', 'runner', 'system', 'webhook', 'operator'] as const

export const OUTCOME_KEYS: Readonly<Record<(typeof AUDIT_OUTCOMES)[number], string>> = {
  success: 'web.settings.audit.outcome.success',
  denied: 'web.settings.audit.outcome.denied',
  failure: 'web.settings.audit.outcome.failure',
}

type ExportState = { status: 'idle' } | { status: 'running'; lines: number } | { status: 'done'; rows: number } | { status: 'failed'; problem: SettingsProblem }

export default function AuditPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [draft, setDraft] = useState<AuditFilterValues>(() => defaultAuditFilters(new Date()))
  const [applied, setApplied] = useState<AuditFilterValues>(draft)
  const [filterProblem, setFilterProblem] = useState<string | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [details, setDetails] = useState<AuditEventSummary | null>(null)
  const [format, setFormat] = useState<'csv' | 'jsonl'>('csv')
  const [exporting, setExporting] = useState<ExportState>({ status: 'idle' })
  const running = useRef(false)

  const [snapshot, list] = usePagedList<AuditEventSummary>(`audit:${org.orgId}:${auditFiltersKey(applied)}`, cursor =>
    platform.call('audit.list', { params: { orgId: org.orgId }, query: auditListQuery(applied, cursor) }),
  )

  useEffect(() => {
    let live = true
    allMembers(org.orgId).then(
      found => {
        if (live) setMembers(found)
      },
      () => {
        // The actor filter then offers the kinds of actor only
      },
    )
    return () => {
      live = false
    }
  }, [org.orgId])

  const names = useMemo(() => new Map(members.map(m => [m.userId, m.displayName || m.email || m.userId])), [members])
  const actorOf = useCallback((event: AuditEventSummary) => {
    const name = event.actor.displayName?.trim()
    if (name) return name
    return t(ACTOR_TYPE_KEYS[event.actor.type] ?? 'web.settings.activity.actor.anonymous')
  }, [t])

  function apply(event: FormEvent) {
    event.preventDefault()
    const problem = auditFilterProblem(draft)
    setFilterProblem(problem)
    if (problem) return
    setApplied({ ...draft })
  }

  function reset() {
    const fresh = defaultAuditFilters(new Date())
    setDraft(fresh)
    setFilterProblem(null)
    setApplied(fresh)
  }

  function startExport() {
    if (running.current) return
    const values = applied
    const name = auditExportFileName(org.slug, values, format)
    // Before any await: the save dialog needs the click's activation
    let picked: ReturnType<typeof pickExportFile> = null
    try {
      picked = pickExportFile(window, name, format)
    } catch (error) {
      setExporting({ status: 'failed', problem: exportProblem(error) })
      return
    }
    running.current = true
    setExporting({ status: 'running', lines: 0 })
    runAuditExport(
      {
        picked,
        request: () => platform.download('audit.export', { params: { orgId: org.orgId }, body: auditExportBody(values, format) }),
        saveBlob: blob => saveBlobAs(blob, name),
        onLines: lines => setExporting({ status: 'running', lines }),
      },
      format,
    ).then(
      result => {
        running.current = false
        setExporting(result.kind === 'saved' ? { status: 'done', rows: exportRows(result.lines, format) } : { status: 'idle' })
      },
      error => {
        running.current = false
        const problem = exportProblem(error)
        if (problem.key === 'web.settings.audit.export.failed' || problem.key === 'web.settings.audit.export.failedWithId') reportSettingsProblem(error, 'audit')
        setExporting({ status: 'failed', problem })
      },
    )
  }

  // The same between renders, so "Load more" renders only the new page's rows (SettingsTable)
  const columns = useMemo<Column<AuditEventSummary>[]>(() => [
    {
      key: 'when',
      header: t('web.settings.audit.column.when'),
      cell: e => <time dateTime={e.occurredAt} className="whitespace-nowrap">{formatShortDateTime(e.occurredAt, locale) ?? ''}</time>,
    },
    {
      key: 'actor',
      header: t('web.settings.audit.column.actor'),
      cell: e => (
        <div className="flex min-w-0 flex-col">
          <span className="break-words" data-audit-actor="">{actorOf(e)}</span>
          <code className="font-mono text-foreground/70 md:hidden" data-audit-action-narrow="">{e.action}</code>
        </div>
      ),
    },
    { key: 'action', header: t('web.settings.audit.column.action'), wideOnly: true, cell: e => <code className="font-mono" data-audit-action="">{e.action}</code> },
    {
      key: 'target',
      header: t('web.settings.audit.column.target'),
      wideOnly: true,
      cell: e => (e.target ? <span className="break-all font-mono text-foreground/80">{`${e.target.type}:${e.target.id}`}</span> : <span className="text-foreground/60">—</span>),
    },
    { key: 'outcome', header: t('web.settings.audit.column.outcome'), wideOnly: true, cell: e => <span data-audit-outcome={e.outcome}>{t(OUTCOME_KEYS[e.outcome])}</span> },
    {
      key: 'summary',
      header: t('web.settings.audit.column.details'),
      wideOnly: true,
      className: 'max-w-[18rem]',
      cell: e => <span className="line-clamp-2 break-all font-mono text-foreground/70" data-audit-summary="">{detailsPreview(e.details)}</span>,
    },
    {
      key: 'open',
      header: <span className="sr-only">{t('web.settings.audit.column.open')}</span>,
      cell: e => (
        <SecondaryButton onClick={() => setDetails(e)} aria-label={t('web.settings.audit.detailsOf', { action: e.action })} data-audit-details="">
          {t('web.settings.audit.details')}
        </SecondaryButton>
      ),
    },
  ], [t, locale, actorOf])
  const rowLabel = useCallback(
    (e: AuditEventSummary) => t('web.settings.audit.rowLabel', { action: e.action, actor: actorOf(e), when: formatShortDateTime(e.occurredAt, locale) ?? '' }),
    [t, locale, actorOf],
  )

  const exportLines = exporting.status === 'running' ? exporting.lines : 0

  return (
    <SettingsColumn wide>
      <SettingsPageHeading title={t('web.settings.audit.title')}>{t('web.settings.audit.description')}</SettingsPageHeading>

      <SettingsSection id={`${id}-filters`} title={t('web.settings.audit.filters.title')}>
        <form noValidate onSubmit={apply} className="flex flex-col gap-3" data-audit-filters="">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('web.settings.audit.filters.from')}>
              {props => <input {...props} type="date" value={draft.from} onChange={e => setDraft(d => ({ ...d, from: e.target.value }))} aria-invalid={filterProblem ? true : undefined} aria-describedby={filterProblem ? `${id}-filter-problem` : undefined} className={FIELD} data-audit-from="" />}
            </Field>
            <Field label={t('web.settings.audit.filters.to')}>
              {props => <input {...props} type="date" value={draft.to} onChange={e => setDraft(d => ({ ...d, to: e.target.value }))} aria-invalid={filterProblem ? true : undefined} aria-describedby={filterProblem ? `${id}-filter-problem` : undefined} className={FIELD} data-audit-to="" />}
            </Field>
            <Field label={t('web.settings.audit.filters.actor')}>
              {props => (
                <select {...props} value={draft.actor} onChange={e => setDraft(d => ({ ...d, actor: e.target.value }))} className={FIELD} data-audit-actor-filter="">
                  <option value="">{t('web.settings.audit.filters.anyone')}</option>
                  {members.length > 0 && (
                    <optgroup label={t('web.settings.audit.filters.members')}>
                      {members.map(m => <option key={m.userId} value={`user:${m.userId}`}>{names.get(m.userId)}</option>)}
                    </optgroup>
                  )}
                  <optgroup label={t('web.settings.audit.filters.kinds')}>
                    {ACTOR_KINDS.map(kind => <option key={kind} value={kind}>{t(ACTOR_TYPE_KEYS[kind]!)}</option>)}
                  </optgroup>
                </select>
              )}
            </Field>
            <Field label={t('web.settings.audit.filters.action')}>
              {props => (
                <select {...props} value={draft.family} onChange={e => setDraft(d => ({ ...d, family: e.target.value }))} className={FIELD} data-audit-family="">
                  <option value="">{t('web.settings.audit.filters.anyAction')}</option>
                  {AUDIT_ACTION_FAMILIES.map(family => <option key={family} value={family}>{`${family}.*`}</option>)}
                </select>
              )}
            </Field>
            <Field label={t('web.settings.audit.filters.targetType')}>
              {/* eslint-disable-next-line nexgile-web/no-literal-ui-text -- an example target type, as the platform names it */}
              {props => <input {...props} value={draft.targetType} maxLength={100} autoComplete="off" spellCheck={false} placeholder="member" onChange={e => setDraft(d => ({ ...d, targetType: e.target.value }))} className={FIELD} data-audit-target-type="" />}
            </Field>
            <Field label={t('web.settings.audit.filters.targetId')}>
              {props => <input {...props} value={draft.targetId} maxLength={200} autoComplete="off" spellCheck={false} onChange={e => setDraft(d => ({ ...d, targetId: e.target.value }))} className={FIELD} data-audit-target-id="" />}
            </Field>
            <Field label={t('web.settings.audit.filters.outcome')}>
              {props => (
                <select {...props} value={draft.outcome} onChange={e => setDraft(d => ({ ...d, outcome: e.target.value as AuditOutcomeFilter }))} className={FIELD} data-audit-outcome-filter="">
                  <option value="">{t('web.settings.audit.filters.anyOutcome')}</option>
                  {AUDIT_OUTCOMES.map(o => <option key={o} value={o}>{t(OUTCOME_KEYS[o])}</option>)}
                </select>
              )}
            </Field>
          </div>
          {filterProblem && <p id={`${id}-filter-problem`} className="text-label-sm text-destructive" data-audit-filter-problem="">{t(filterProblem, { max: 400 })}</p>}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" data-audit-apply="">{t('web.settings.audit.filters.apply')}</PrimaryButton>
            <SecondaryButton onClick={reset} data-audit-reset="">{t('web.settings.audit.filters.reset')}</SecondaryButton>
          </div>
        </form>
      </SettingsSection>

      <SettingsSection id={`${id}-export`} title={t('web.settings.audit.export.title')}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('web.settings.audit.export.format')}>
            {props => (
              <select {...props} value={format} onChange={e => setFormat(e.target.value as 'csv' | 'jsonl')} className={FIELD} data-audit-format="">
                <option value="csv">{t('web.settings.audit.export.csv')}</option>
                <option value="jsonl">{t('web.settings.audit.export.jsonl')}</option>
              </select>
            )}
          </Field>
          <PrimaryButton onClick={startExport} aria-disabled={exporting.status === 'running'} data-audit-export="">
            {exporting.status === 'running' ? t('web.settings.audit.export.running') : t('web.settings.audit.export.button')}
          </PrimaryButton>
        </div>
        <p className="text-label-sm text-foreground/70">{t('web.settings.audit.export.hint')}</p>
        <div role="status" className="text-label-sm text-foreground/80" data-audit-export-status={exporting.status}>
          {exporting.status === 'running' && exportLines > 0 && t('web.settings.audit.export.progress', { count: exportLines })}
          {exporting.status === 'done' && t('web.settings.audit.export.done', { count: exporting.rows })}
        </div>
        {exportLines > EXPORT_LARGE_ROWS && <Notice tone="info">{t('web.settings.audit.export.large', { max: formatCount(EXPORT_LARGE_ROWS, locale) })}</Notice>}
        {exporting.status === 'failed' && !exporting.problem.silent && (
          <div data-audit-export-failed="">
            <Notice>{t(exporting.problem.key, exporting.problem.values)}</Notice>
          </div>
        )}
      </SettingsSection>

      <SettingsTable
        name="audit"
        caption={t('web.settings.audit.caption')}
        columns={columns}
        snapshot={snapshot}
        rowKey={e => e.id}
        rowLabel={rowLabel}
        emptyText={t('web.settings.audit.empty')}
        onLoadMore={() => void list.loadMore()}
        onRetry={() => void (snapshot.items.length > 0 ? list.loadMore() : list.load())}
      />

      {details && <AuditDetails event={details} actor={actorOf(details)} onClose={() => setDetails(null)} />}
    </SettingsColumn>
  )
}

/** A labelled field whose control gets the label's id. */
function Field({ label, children }: { label: string; children(props: { id: string }): ReactNode }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children({ id })}
    </div>
  )
}

/** The details of one event, read only; `details` is shown as the server sent it, as text. */
function AuditDetails({ event, actor, onClose }: { event: AuditEventSummary; actor: string; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const json = useMemo(() => JSON.stringify(event.details, null, 2), [event.details])
  const rows: Array<[string, string]> = [
    [t('web.settings.audit.column.when'), formatShortDateTime(event.occurredAt, locale) ?? event.occurredAt],
    [t('web.settings.audit.column.actor'), event.actor.id ? `${actor} (${event.actor.type}:${event.actor.id})` : `${actor} (${event.actor.type})`],
    [t('web.settings.audit.column.action'), event.action],
    [t('web.settings.audit.column.target'), event.target ? `${event.target.type}:${event.target.id}` : '—'],
    [t('web.settings.audit.column.outcome'), t(OUTCOME_KEYS[event.outcome])],
    [t('web.settings.audit.ip'), event.ip ?? '—'],
    [t('web.settings.audit.userAgent'), event.userAgent ?? '—'],
    [t('web.settings.audit.requestId'), event.requestId ?? '—'],
    [t('web.settings.audit.chain'), event.sealed && event.chainSeq !== null ? t('web.settings.audit.sealed', { seq: event.chainSeq }) : t('web.settings.audit.notSealed')],
  ]
  return (
    <SettingsDialog
      name="audit-details"
      wide
      title={t('web.settings.audit.detailsTitle', { action: event.action })}
      onClose={onClose}
      onSubmit={onClose}
      actions={<PrimaryButton type="submit" autoFocus>{t('web.settings.audit.close')}</PrimaryButton>}
    >
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-label-sm sm:grid-cols-[max-content_1fr]" data-audit-detail-list="">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-medium text-foreground/70">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1">
        <p className="text-label-sm font-medium text-foreground/70">{t('web.settings.audit.detailsLabel')}</p>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-foreground/[0.03] p-2 font-mono text-label-sm" tabIndex={0} data-audit-detail-json="">{json}</pre>
      </div>
    </SettingsDialog>
  )
}
