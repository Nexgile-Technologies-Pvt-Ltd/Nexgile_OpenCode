/**
 * Audit log (WEB-18 step 4): `/o/<slug>/settings/audit`, for owners, admins and auditors (`audit.read`). Whoever may make somebody
 * an auditor finds the way to it under the heading.
 *
 * - Filters (`audit-filters.ts`): a range of days (the last 30 by default, at most 400), an actor (a member or a kind
 *   of actor), an action family (`member.*`, …), a target and an outcome; applied with "Apply filters", so typing sends
 *   nothing.
 * - `SettingsTable` of `audit.list`, newest first, 25 a page with "Load more". A row's "Details" opens a read-only
 *   list: the `details` as the server sent them (JSON, shown as text), IP, user agent, request id and the chain.
 * - Export (`audit-export.ts`): `jsonl` or `csv` with the filters applied, written straight to a picked file where the
 *   browser can, else collected and downloaded; a failure keeps the filters and names the request id.
 * - "Connect a monitoring system" (`AuditFollowDialog.tsx`): what to enter there so that it follows the log.
 * - Above all of it, behind `studio.gaps.org`, the overview (`audit-overview/`, SEE-6): numbers and charts of the events that the
 *   list shows, what is worth a look, and the seal. The filters then stand in the address, so that Back takes one back.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Braces, Check, CircleCheck, CircleX, Clock3, Copy, Crosshair, Download, FileDown, Globe,
  Hash, Link2, ListFilter, Monitor, Radio, ScrollText, SearchX, UserRound, Zap, type LucideIcon,
} from 'lucide-react'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount, ListEmpty } from '../components/SettingsList'
import { useTranslation } from 'react-i18next'
import { AUDIT_KINDS, AUDIT_OUTCOMES, type AuditEventSummary, type AuditThing, type Member } from '@nexgile/platform-client'
import { Combo } from '../../shell/Combo'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useOwnTranslation } from '../../shell/own-installation'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../specs/components/parts'
import { useGap } from '../../studio/gaps'
import { allMembers } from '../all-members'
import { EXPORT_LARGE_ROWS, exportProblem, exportRows, pickExportFile, runAuditExport, saveBlobAs } from '../audit-export'
import {
  AUDIT_ACTION_FAMILIES,
  auditAddress,
  auditExportBody,
  auditExportFileName,
  auditFilterProblem,
  auditFiltersKey,
  auditFiltersOf,
  auditListQuery,
  defaultAuditFilters,
  detailsPreview,
  type AuditFilterValues,
  type AuditOutcomeFilter,
} from '../audit-filters'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { formatShortDateTime } from '../format'
import { settingsPath } from '../registry'
import { reportSettingsProblem } from '../settings-crash'
import { formatCount } from '../usage-format'
import type { SettingsProblem } from '../settings-errors'
import { ACTOR_TYPE_KEYS } from './activity-model'
import { AuditFollowDialog } from './AuditFollowDialog'
import { AuditOverview, OverviewBar } from './audit-overview/AuditOverview'
import { auditEntryInWords, AuditDetailNames, AuditMeans, AuditTarget, AuditTargetInFull, AuditThingOption, isAboutOneThing, namesInDetails, placeOf } from './audit-names'
import { outcomeKey } from './audit-words'
import { mayGiveRights } from './members-model'

const FIELD = 'h-9 min-w-0 w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The kinds of actor the filter offers besides members. */
const ACTOR_KINDS = ['api_token', 'runner', 'system', 'webhook', 'operator'] as const

type ExportState = { status: 'idle' } | { status: 'running'; lines: number } | { status: 'done'; rows: number } | { status: 'failed'; problem: SettingsProblem }

export default function AuditPage() {
  const { t, i18n } = useOwnTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const isOverviewOn = useGap('org', org.orgId)
  const search = useShellSearch()
  const [own, setOwn] = useState<AuditFilterValues>(() => defaultAuditFilters(new Date(serverNow())))
  const inAddress = useMemo(() => auditFiltersOf(search, new Date(serverNow())), [search])
  const applied = isOverviewOn ? inAddress : own
  const appliedKey = auditFiltersKey(applied)
  // What a chart, a line or Back has changed stands in the form too: what was typed belongs to the filters that were applied then
  const [typed, setTyped] = useState({ of: appliedKey, values: applied })
  const draft = typed.of === appliedKey ? typed.values : applied
  const setDraft = (change: (values: AuditFilterValues) => AuditFilterValues) => setTyped((one) => ({ of: appliedKey, values: change(one.of === appliedKey ? one.values : applied) }))
  const setApplied = (next: AuditFilterValues) => {
    if (isOverviewOn) navigateShell(`${settingsPath(org.slug, 'audit')}${auditAddress(next, new Date(serverNow()))}`)
    else setOwn(next)
  }
  const filterBy = (change: Partial<AuditFilterValues>) => {
    setFilterProblem(null)
    setApplied({ ...applied, ...change })
  }
  const listCard = useRef<HTMLDivElement>(null)
  const openList = () => {
    listCard.current?.scrollIntoView({ block: 'start' })
    listCard.current?.focus({ preventScroll: true })
  }
  const [filterProblem, setFilterProblem] = useState<string | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [details, setDetails] = useState<AuditEventSummary | null>(null)
  const [following, setFollowing] = useState(false)
  const [format, setFormat] = useState<'csv' | 'jsonl'>('csv')
  const [exporting, setExporting] = useState<ExportState>({ status: 'idle' })
  const running = useRef(false)

  const [snapshot, list] = usePagedList<AuditEventSummary>(`audit:${org.orgId}:${appliedKey}`, cursor =>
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
    // The list of members tells two of one name apart
    const name = (event.actor.displayName?.trim() && names.get(event.actor.id ?? '')) || event.actor.displayName?.trim()
    // What an agent, a terminal or a schedule of a workspace did for somebody (LST-3)
    if (name) return event.actor.type === 'runner' ? t('web.settings.audit.inWorkspace', { name }) : name
    // A program: what its token is called, and whose it is (OPN-1)
    const { token } = event.actor
    if (token) {
      const owner = token.owner && (names.get(token.owner.id) ?? token.owner.displayName?.trim())
      return owner ? t('web.settings.audit.tokenOf', { token: token.name, name: owner }) : t('web.settings.audit.token', { token: token.name })
    }
    // A member without a name: their address, as in the filter
    if (event.actor.type === 'user' && event.actor.isMember) return names.get(event.actor.id ?? '') ?? t('web.settings.members.unnamed')
    return t(ACTOR_TYPE_KEYS[event.actor.type] ?? 'web.settings.activity.actor.anonymous')
  }, [names, t])

  const findThings = useCallback(async (words: string, signal: AbortSignal) =>
    (await platform.call('audit.things', { params: { orgId: org.orgId }, query: { q: words.slice(0, 200) } }, { signal })).items, [org.orgId])
  const [pickedThing, setPickedThing] = useState<AuditThing | null>(null)
  /** What the filter for one thing means, by name: what somebody chose, or what the events are about that are there. */
  const nameOfThing = (target: string): string => {
    const named = pickedThing?.id === target ? pickedThing.named : target === '' ? undefined : snapshot.items.find(event => event.target?.id === target)?.names?.[target.toLowerCase()]
    return named?.name ?? ''
  }

  /** Whom a filter means, by name. */
  const nameOfFilter = useCallback((actor: string): string => {
    const [type, id] = [actor.slice(0, actor.indexOf(':')), actor.slice(actor.indexOf(':') + 1)]
    if (!type) return t(ACTOR_TYPE_KEYS[actor] ?? 'web.settings.activity.actor.anonymous')
    if (type === 'user') return names.get(id) ?? t('web.settings.audit.look.gone')
    const token = snapshot.items.find(({ actor: one }) => one.type === type && one.id === id)?.actor.token?.name
    return token ? t('web.settings.audit.token', { token }) : t('web.settings.audit.oneToken')
  }, [names, snapshot.items, t])

  function apply(event: FormEvent) {
    event.preventDefault()
    const problem = auditFilterProblem(draft)
    setFilterProblem(problem)
    if (problem) return
    setApplied({ ...draft })
  }

  function reset() {
    const fresh = defaultAuditFilters(new Date(serverNow()))
    setTyped({ of: auditFiltersKey(fresh), values: fresh })
    setFilterProblem(null)
    setApplied(fresh)
  }

  /** Everything that happened to what an event is about, in the time that is chosen. */
  function showAllOf(target: { type: string; id: string }) {
    setDetails(null)
    filterBy({ targetType: target.type, targetId: target.id, actor: '', family: '', kind: '', outcome: '' })
    openList()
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
      // the day on one line and the time on the next
      className: 'lg:min-w-27',
      cell: e => <time dateTime={e.occurredAt} className="text-caption text-secondary">{formatShortDateTime(e.occurredAt, locale) ?? ''}</time>,
    },
    {
      key: 'actor',
      header: t('web.settings.audit.column.actor'),
      // a long name may break anywhere, so without this the other columns leave it a few letters a line
      className: 'lg:min-w-40',
      cell: e => (
        <div className="flex min-w-0 flex-col">
          <span className="[overflow-wrap:anywhere] font-medium" data-audit-actor="">{actorOf(e)}</span>
          <code className="[overflow-wrap:anywhere] font-mono text-caption text-secondary lg:hidden" data-audit-action-narrow="">{e.action}</code>
          {e.target && (e.names?.[e.target.id] || placeOf(e)) && <span className="mt-1 text-label-sm xl:hidden" data-audit-target-narrow=""><AuditTarget event={e} /></span>}
        </div>
      ),
    },
    { key: 'action', header: t('web.settings.audit.column.action'), wideOnly: 'lg', cell: e => (
      <>
        <code className="[overflow-wrap:anywhere] font-mono text-caption text-accent" data-audit-action="">{e.action}</code>
        {e.means && <span className="mt-0.5 line-clamp-2 text-caption text-secondary" lang="en" dir="ltr" data-audit-means=""><AuditMeans means={e.means} /></span>}
      </>
    ) },
    {
      key: 'target',
      header: t('web.settings.audit.column.target'),
      // what it is about is what people look for: of a name they read words, never single letters. On a small desk it stands under who did it
      className: 'text-caption xl:w-[18%] xl:min-w-44',
      wideOnly: 'xl',
      cell: e => <AuditTarget event={e} />,
    },
    { key: 'outcome', header: t('web.settings.audit.column.outcome'), className: 'max-lg:col-start-2 max-lg:row-start-1 max-lg:justify-self-end', cell: e => <OutcomeBadge hasOverview={isOverviewOn} outcome={e.outcome} /> },
    {
      key: 'summary',
      header: t('web.settings.audit.column.details'),
      // the record as it is stored stands in "Details" too, so it gives way first
      wideOnly: 'xl',
      className: 'max-w-[18rem] text-caption xl:w-[18%]',
      cell: e => <span className="line-clamp-2 break-all font-mono text-foreground/70" data-audit-summary="">{detailsPreview(e.details)}</span>,
    },
    {
      key: 'open',
      header: <span className="sr-only">{t('web.settings.audit.column.open')}</span>,
      className: 'max-lg:justify-self-end',
      cell: e => (
        <SecondaryButton onClick={() => setDetails(e)} aria-label={t('web.settings.audit.detailsOf', { action: e.action })} aria-description={auditEntryInWords(e, actorOf(e), locale)} className="whitespace-nowrap !px-3 !text-label-sm" data-audit-details="">
          {t('web.settings.audit.details')}
        </SecondaryButton>
      ),
    },
  ], [t, locale, actorOf, isOverviewOn])
  const rowLabel = useCallback(
    (e: AuditEventSummary) => t('web.settings.audit.rowLabel', { action: e.action, actor: actorOf(e), when: formatShortDateTime(e.occurredAt, locale) ?? '' }),
    [t, locale, actorOf],
  )

  const exportLines = exporting.status === 'running' ? exporting.lines : 0

  return (
    <SettingsColumn>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <SettingsPageHeading title={t('web.settings.audit.title')}>
            {t(isOverviewOn ? 'web.settings.audit.overview.intro' : 'web.settings.audit.description')}
            {!org.personal && mayGiveRights(org) && (
              <span className="mt-1 block">
                {t('web.settings.audit.whoReads')} <ShellLink href={settingsPath(org.slug, 'members')} className="font-medium text-accent underline underline-offset-2">{t('web.settings.audit.chooseAuditor')}</ShellLink>
              </span>
            )}
          </SettingsPageHeading>
        </div>
        {isOverviewOn && <OverviewBar values={applied} onFilter={filterBy} />}
      </div>

      {isOverviewOn && <AuditOverview values={applied} onFilter={filterBy} nameOf={nameOfFilter} onOpenList={openList} />}

      {/* Two thirds and one third; with larger text each card keeps 18rem, so they go under each other */}
      <div className="flex min-w-0 flex-col gap-6 xl:flex-row xl:flex-wrap xl:[&>*]:min-w-[min(100%,18rem)] xl:[&>*]:flex-1 xl:[&>*:first-child]:flex-2">
        <SettingsCard icon={ListFilter} id={`${id}-filters`} title={t('web.settings.audit.filters.title')}>
          <form noValidate onSubmit={apply} className="flex flex-col gap-3" data-audit-filters="">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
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
                    {/* one token, or somebody who is gone, that a line above the list is about */}
                    {draft.actor.includes(':') && !names.has(draft.actor.slice(5)) && <option value={draft.actor}>{nameOfFilter(draft.actor)}</option>}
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
              {isOverviewOn && (
                <Field label={t('web.settings.audit.filters.kind')}>
                  {props => (
                    <select {...props} value={draft.kind} onChange={e => setDraft(d => ({ ...d, kind: e.target.value as AuditFilterValues['kind'] }))} className={FIELD} data-audit-kind="">
                      <option value="">{t('web.settings.audit.filters.anyKind')}</option>
                      {AUDIT_KINDS.map(kind => <option key={kind} value={kind}>{t(`web.settings.audit.kind.${kind}`)}</option>)}
                    </select>
                  )}
                </Field>
              )}
              <Field label={t('web.settings.audit.filters.thing')}>
                {({ id: field }) => (
                  <Combo<AuditThing>
                    id={field} label={t('web.settings.audit.filters.thing')} placeholder={t('web.settings.audit.filters.thingHint')} none={t('web.settings.audit.filters.noThing')} failed={t('web.settings.audit.filters.thingsFailed')} disabled={false}
                    value={nameOfThing(draft.targetId.trim())} picked={draft.targetId} find={findThings} keyOf={one => one.id} optionOf={one => <AuditThingOption thing={one} />}
                    onChoose={one => {
                      if (one) setPickedThing(one)
                      setDraft(d => ({ ...d, targetId: one?.id ?? '', targetType: '' }))
                    }}
                  />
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
                    {AUDIT_OUTCOMES.map(o => <option key={o} value={o}>{t(outcomeKey(o, isOverviewOn))}</option>)}
                  </select>
                )}
              </Field>
            </div>
            {filterProblem && <p id={`${id}-filter-problem`} className="text-label-sm text-destructive" data-audit-filter-problem="">{t(filterProblem, { max: 400 })}</p>}
            <div className="flex flex-wrap gap-2 border-t border-border pt-4 max-sm:[&>button]:flex-1">
              <PrimaryButton type="submit" data-audit-apply="">{t('web.settings.audit.filters.apply')}</PrimaryButton>
              <SecondaryButton onClick={reset} data-audit-reset="">{t('web.settings.audit.filters.reset')}</SecondaryButton>
            </div>
          </form>
        </SettingsCard>

        <SettingsCard icon={FileDown} id={`${id}-export`} title={t('web.settings.audit.export.title')}>
          <div className="flex flex-wrap items-end gap-3 [&>div]:flex-1 [&>div]:basis-52">
            <Field label={t('web.settings.audit.export.format')}>
              {props => (
                <select {...props} value={format} onChange={e => setFormat(e.target.value as 'csv' | 'jsonl')} className={FIELD} data-audit-format="">
                  <option value="csv">{t('web.settings.audit.export.csv')}</option>
                  <option value="jsonl">{t('web.settings.audit.export.jsonl')}</option>
                </select>
              )}
            </Field>
            <PrimaryButton onClick={startExport} aria-disabled={exporting.status === 'running'} className="min-h-9 gap-2 max-sm:w-full" data-audit-export="">
              <Download aria-hidden="true" className="size-4" />
              {exporting.status === 'running' ? t('web.settings.audit.export.running') : t('web.settings.audit.export.button')}
            </PrimaryButton>
          </div>
          <p className="text-label-sm text-foreground/70">{t('web.settings.audit.export.hint')}</p>
          <div role="status" className="text-label-sm text-secondary empty:hidden" data-audit-export-status={exporting.status}>
            {exporting.status === 'running' && exportLines > 0 && t('web.settings.audit.export.progress', { count: exportLines })}
            {exporting.status === 'done' && t('web.settings.audit.export.done', { count: exporting.rows })}
          </div>
          {exportLines > EXPORT_LARGE_ROWS && <Notice tone="info">{t('web.settings.audit.export.large', { max: formatCount(EXPORT_LARGE_ROWS, locale) })}</Notice>}
          {exporting.status === 'failed' && !exporting.problem.silent && (
            <div data-audit-export-failed="">
              <Notice>{t(exporting.problem.key, exporting.problem.values)}</Notice>
            </div>
          )}
          <div className="mt-auto flex flex-col items-start gap-2 border-t border-border pt-4">
            <p className="text-label-sm text-foreground/70">{t('web.settings.audit.follow.openHint')}</p>
            <SecondaryButton onClick={() => setFollowing(true)} className="gap-2 max-sm:w-full" data-audit-follow="">
              <Radio aria-hidden="true" className="size-4" />
              {t('web.settings.audit.follow.open')}
            </SecondaryButton>
          </div>
        </SettingsCard>
      </div>

      <div ref={listCard} tabIndex={-1} role="group" aria-labelledby={`${id}-events`} className="min-w-0 scroll-mt-4 outline-none">
        <SettingsCard
          icon={ScrollText}
          id={`${id}-events`}
          title={<>{t('web.settings.audit.events')}{snapshot.status === 'ready' && <ListCount count={snapshot.items.length} more={snapshot.hasMore} />}</>}
        >
          <SettingsTable
            name="audit"
            className="[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover [&_td]:py-3 max-lg:[&_thead]:sr-only max-lg:[&_tbody_tr]:grid max-lg:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto] max-lg:[&_tbody_tr]:items-center max-lg:[&_tbody_tr]:p-3 max-lg:[&_td]:p-1 max-lg:[&_td:first-child]:col-start-1 max-lg:[&_td:last-child]:col-start-2 max-[16rem]:[&_tbody_tr]:grid-cols-1 max-[16rem]:[&_td]:col-start-1! max-[16rem]:[&_td]:row-auto! max-[16rem]:[&_td]:justify-self-start"
            caption={t('web.settings.audit.caption')}
            columns={columns}
            snapshot={snapshot}
            rowKey={e => e.id}
            rowLabel={rowLabel}
            emptyText={<ListEmpty icon={SearchX} title={t('web.settings.audit.empty')} />}
            onLoadMore={() => void list.loadMore()}
            onRetry={() => void (snapshot.items.length > 0 ? list.loadMore() : list.load())}
          />
        </SettingsCard>
      </div>

      {following && <AuditFollowDialog onClose={() => setFollowing(false)} />}
      {details && <AuditDetails event={details} actor={actorOf(details)} hasOverview={isOverviewOn} onClose={() => setDetails(null)} onShowAll={showAllOf} />}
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

function OutcomeBadge({ outcome, hasOverview, showIcon = false }: { outcome: AuditEventSummary['outcome']; hasOverview: boolean; showIcon?: boolean }) {
  const { t } = useTranslation()
  const Icon = outcome === 'success' ? CircleCheck : CircleX
  const tone = outcome === 'success' ? 'bg-success-tint text-success' : 'bg-destructive-tint text-destructive'
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-caption font-medium ${tone}`} data-audit-outcome={outcome}>
      {showIcon && <Icon aria-hidden="true" className="size-3.5" />}
      {t(outcomeKey(outcome, hasOverview))}
    </span>
  )
}

function DetailRow({ icon: Icon, label, children, divider }: { icon: LucideIcon; label: string; children: ReactNode; divider?: boolean }) {
  return (
    <div className={`grid min-w-0 gap-1 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4 ${divider ? 'mt-1 border-t border-border pt-4' : ''}`}>
      <dt className="flex items-start gap-2 font-medium text-secondary">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
        {label}
      </dt>
      <dd className="min-w-0 [overflow-wrap:anywhere] max-sm:pl-6">{children}</dd>
    </div>
  )
}

/** The details of one event, read only; `details` is shown as the server sent it, as text. */
function AuditDetails({ event, actor, hasOverview, onClose, onShowAll }: { event: AuditEventSummary; actor: string; hasOverview: boolean; onClose(): void; onShowAll(target: { type: string; id: string }): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const json = useMemo(() => JSON.stringify(event.details, null, 2), [event.details])
  const named = useMemo(() => namesInDetails(event), [event])
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const jsonLabel = useId()

  useEffect(() => {
    if (copyState !== 'copied') return
    const timer = setTimeout(() => setCopyState('idle'), 2500)
    return () => clearTimeout(timer)
  }, [copyState])

  async function copyJson() {
    try {
      await navigator.clipboard.writeText(json)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  return (
    <SettingsDialog
      name="audit-details"
      wide="lg"
      scrollBody
      title={
        <span className="flex flex-wrap items-center gap-2 sm:gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-accent-tint text-accent max-sm:hidden">
            <ScrollText aria-hidden="true" className="size-5" strokeWidth={1.75} />
          </span>
          <span className="mr-auto">{t('web.settings.audit.detailsTitle')}</span>
          <OutcomeBadge hasOverview={hasOverview} outcome={event.outcome} showIcon />
        </span>
      }
      onClose={onClose}
      onSubmit={onClose}
      actions={
        <>
          <span className="mr-auto flex min-w-0 flex-1 items-center gap-2 text-caption text-secondary">
            <Link2 aria-hidden="true" className="size-4 shrink-0" />
            <span>
              <span className="sr-only">{t('web.settings.audit.chain')} </span>
              {event.sealed && event.chainSeq !== null ? t('web.settings.audit.sealed', { seq: event.chainSeq }) : t('web.settings.audit.notSealed')}
            </span>
          </span>
          <PrimaryButton type="submit" autoFocus className="self-center !px-5">{t('web.settings.audit.close')}</PrimaryButton>
        </>
      }
    >
      <dl className="mb-4 flex flex-col gap-3 text-label-sm" data-audit-detail-list="">
        <DetailRow icon={Zap} label={t('web.settings.audit.column.action')}>
          <code className="font-mono font-medium text-accent">{event.action}</code>
          {event.means && <p className="mt-1 text-foreground/80" lang="en" dir="ltr" data-audit-detail-means=""><AuditMeans means={event.means} /></p>}
        </DetailRow>
        <DetailRow icon={Clock3} label={t('web.settings.audit.column.when')}>
          <time dateTime={event.occurredAt}>{formatShortDateTime(event.occurredAt, locale) ?? event.occurredAt}</time>
        </DetailRow>
        <DetailRow icon={UserRound} label={t('web.settings.audit.column.actor')}>
          <span className="font-medium">{actor}</span>
          <code className="mt-0.5 block font-mono text-caption text-secondary">{event.actor.id ? `${event.actor.type}:${event.actor.id}` : event.actor.type}</code>
        </DetailRow>
        <DetailRow icon={Crosshair} label={t('web.settings.audit.column.target')}>
          <div data-audit-detail-target=""><AuditTargetInFull event={event} /></div>
          {isAboutOneThing(event) && (
            <button type="button" onClick={() => onShowAll(event.target!)} className="mt-1 inline-flex min-h-8 items-center gap-1.5 rounded-md text-caption font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-audit-show-all="">
              <ListFilter aria-hidden="true" className="size-3.5" />
              {t('web.settings.audit.showAllOf')}
            </button>
          )}
        </DetailRow>
        <DetailRow divider icon={Hash} label={t('web.settings.audit.requestId')}>
          <code className="font-mono text-caption">{event.requestId ?? '—'}</code>
        </DetailRow>
        <DetailRow icon={Globe} label={t('web.settings.audit.ip')}>
          <code className="font-mono text-caption">{event.ip ?? '—'}</code>
        </DetailRow>
        <DetailRow icon={Monitor} label={t('web.settings.audit.userAgent')}>{event.userAgent ?? '—'}</DetailRow>
      </dl>
      <div className="overflow-hidden rounded-lg border border-border bg-sunken">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border bg-raised px-3 py-2">
          <h3 id={jsonLabel} className="flex items-center gap-2 text-label-sm font-medium">
            <Braces aria-hidden="true" className="size-4 text-secondary max-[360px]:hidden" />
            {t('web.settings.audit.detailsLabel')}
          </h3>
          <button
            type="button"
            onClick={() => void copyJson()}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-caption font-medium text-accent hover:bg-accent-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-[360px]:px-0"
          >
            {copyState === 'copied' ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
            <span aria-live="polite">{copyState === 'copied' ? t('web.settings.audit.copied') : t('web.settings.audit.copyJson')}</span>
          </button>
        </div>
        {named.length > 0 && <AuditDetailNames names={named} />}
        {copyState === 'failed' && <p role="alert" className="px-3 pt-3 text-label-sm text-destructive">{t('web.settings.audit.copyFailed')}</p>}
        <pre aria-labelledby={jsonLabel} className="whitespace-pre-wrap p-3 font-mono text-caption leading-relaxed [overflow-wrap:anywhere] sm:px-4" data-audit-detail-json="">{json}</pre>
      </div>
    </SettingsDialog>
  )
}
