/**
 * What stands above the list of the audit log (SEE-6, docs/agents/audit-overview.md), behind the switch `studio.gaps.org`: the numbers of the events that the list
 * shows, three charts whose parts are filters, what is worth a look, and the seal. Each part is read by itself, and the list waits for none of them.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, X } from 'lucide-react'
import { auditTargetName } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { fileNameOf } from '../../../specs/file-name'
import { saveBlobAs } from '../../audit-export'
import { type AuditFilterValues, auditFiltersKey, auditOverviewQuery, auditRange, defaultAuditFilters, lastDays, localDay, rangeDays } from '../../audit-filters'
import { LoadFailed } from '../../components/LoadFailed'
import { SettingsTableSkeleton } from '../../components/SettingsLoading'
import { useLoaded } from '../../components/use-loaded'
import { settingsProblem } from '../../settings-errors'
import { outcomeKey } from '../audit-words'
import { Charts } from './Charts'
import { Numbers } from './Numbers'
import { SealCard } from './SealCard'
import { useKept } from './use-kept'
import { auditTextIfAny, KEY, spanWords } from './words'
import { WorthALook } from './WorthALook'

const TIMES = [1, 7, 30, 90, 365] as const
const OWN = 'own'
const zone = () => browserTimeZone() ?? 'UTC'

/** Beside the heading: which time, and all of it on paper. */
export function OverviewBar({ values, onFilter }: { values: AuditFilterValues; onFilter(next: Partial<AuditFilterValues>): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const now = new Date(serverNow())
  const days = values.to === localDay(now) ? rangeDays(values) : null
  const isUsual = days !== null && (TIMES as readonly number[]).includes(days)
  const [saving, setSaving] = useState<'no' | 'now' | 'done'>('no')
  const [problem, setProblem] = useState<string | null>(null)
  const save = () => {
    if (saving === 'now') return
    setSaving('now')
    setProblem(null)
    void (async () => {
      try {
        const res = await platform.download('audit.overview.file', { params: { orgId: org.orgId }, query: auditOverviewQuery(values, zone()) })
        saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `audit-overview-${org.slug}-${values.from}-${values.to}.pdf`))
        setSaving('done')
      } catch (caught) {
        const { key, values: more, silent, retryAfterSeconds } = settingsProblem(caught)
        if (!silent) setProblem(retryAfterSeconds === undefined ? t(`${KEY}.overview.saveFailed`) : t(key, more))
        setSaving('no')
      }
    })()
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 sm:items-end">
      <div className="flex min-w-0 flex-wrap gap-2">
        <select
          aria-label={t(`${KEY}.overview.time`)} value={isUsual ? String(days) : OWN} data-audit-time=""
          onChange={(event) => onFilter(lastDays(Number(event.target.value), now))}
          className="h-9 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {!isUsual && <option value={OWN} disabled>{spanWords(t, auditRange(values).from, auditRange(values).to)}</option>}
          {TIMES.map((one) => <option key={one} value={one}>{t(`${KEY}.overview.last`, { count: one })}</option>)}
        </select>
        <SecondaryButton onClick={save} aria-disabled={saving === 'now'} className="gap-1.5" data-audit-pdf=""><Download aria-hidden="true" className="size-4" />{t(`${KEY}.overview.${saving === 'now' ? 'saving' : 'savePdf'}`)}</SecondaryButton>
      </div>
      <p role="status" className="text-caption text-secondary empty:hidden" data-audit-pdf-said="">{saving === 'done' ? t(`${KEY}.overview.saved`) : ''}</p>
      {problem && <Notice>{problem}</Notice>}
    </div>
  )
}

/** Every filter that is on, each with a way to take it off. The time stands beside the heading. */
function Chosen({ values, nameOf, onFilter }: { values: AuditFilterValues; nameOf(actor: string): string; onFilter(next: Partial<AuditFilterValues>): void }) {
  const { t, i18n } = useTranslation()
  const { from, to, ...usual } = defaultAuditFilters(new Date(serverNow()))
  const all: Array<[name: keyof AuditFilterValues, label: string, value: string]> = [
    ['kind', t(`${KEY}.filters.kind`), values.kind && t(`${KEY}.kind.${values.kind}`)], ['outcome', t(`${KEY}.filters.outcome`), values.outcome && t(outcomeKey(values.outcome, true))],
    ['actor', t(`${KEY}.filters.actor`), values.actor && nameOf(values.actor)], ['family', t(`${KEY}.filters.action`), values.family && `${values.family}.*`],
    ['targetType', t(`${KEY}.filters.targetType`), values.targetType && auditTargetName(values.targetType, auditTextIfAny(t, i18n))], ['targetId', t(`${KEY}.filters.targetId`), values.targetId],
  ]
  const on = all.filter(([, , value]) => value !== '')
  if (on.length === 0) return null
  return (
    <div role="group" aria-label={t(`${KEY}.overview.filteredBy`)} className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-audit-chosen={on.map(([name]) => name).join(' ')}>
      <span className="text-secondary">{t(`${KEY}.overview.filteredBy`)}</span>
      {on.map(([name, label, value]) => (
        <button
          key={name} type="button" onClick={() => onFilter({ [name]: '' })} aria-label={t(`${KEY}.overview.removeFilter`, { name: `${label}: ${value}` })} data-audit-unfilter={name}
          className="inline-flex min-h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-accent-tint px-3 py-0.5 text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        ><span dir="auto" className="min-w-0 truncate">{label}: {value}</span><X aria-hidden="true" className="size-3.5 shrink-0" /></button>
      ))}
      <SecondaryButton onClick={() => onFilter(usual)} className="!min-h-8 !px-3 !py-1 !text-label-sm" data-audit-show-all="">{t(`${KEY}.overview.showAll`)}</SecondaryButton>
    </div>
  )
}

export interface AuditOverviewProps {
  values: AuditFilterValues
  /** Changes some of the filters of the page. */
  onFilter(next: Partial<AuditFilterValues>): void
  nameOf(actor: string): string
  onOpenList(): void
}

export function AuditOverview({ values, onFilter, nameOf, onOpenList }: AuditOverviewProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const loaded = useLoaded(`${orgId} ${auditFiltersKey(values)}`, () => platform.call('audit.overview', { params: { orgId }, query: auditOverviewQuery(values, zone()) }))
  const { from, to } = auditRange(values)
  const looks = useLoaded(`${orgId} ${from} ${to}`, () => platform.call('audit.look', { params: { orgId }, query: { from, to } }))
  const { data, isOld, error } = useKept(loaded.state)
  const usual = defaultAuditFilters(new Date(serverNow()))
  const isFiltered = auditFiltersKey({ ...values, from: usual.from, to: usual.to }) !== auditFiltersKey(usual)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-audit-overview={data && !isOld ? 'ready' : 'reading'}>
      <Chosen values={values} nameOf={nameOf} onFilter={onFilter} />
      {error !== null && (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-label-sm">{t(`${KEY}.overview.failedToLoad`)}</p>
          <LoadFailed error={error} onRetry={loaded.reload} name="audit-overview" />
        </div>
      )}
      <p role="status" className="sr-only">{isOld || (data === null && error === null) ? t(`${KEY}.overview.counting`) : data ? t(`${KEY}.overview.counted`, { count: data.sums.events, number: formatNumber(data.sums.events) }) : ''}</p>
      {data === null && error === null && <div className="flex min-w-0 flex-col gap-2"><p aria-hidden="true" className="text-label-sm text-secondary">{t(`${KEY}.overview.counting`)}</p><SettingsTableSkeleton /></div>}
      {data && (
        <div aria-busy={isOld || undefined} className={`flex min-w-0 flex-col gap-3 ${isOld ? 'opacity-60' : ''}`}>
          <Numbers overview={data} values={values} onFilter={onFilter} />
          {data.sums.events > 0 ? <Charts overview={data} values={values} onFilter={onFilter} /> : (
            <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-raised p-4 text-label-sm" data-audit-overview-empty="">
              <p>{t(`${KEY}.overview.${isFiltered ? 'emptyFiltered' : 'empty'}`)}</p>
              <p className="text-secondary">{t(`${KEY}.overview.emptyHint`)}</p>
            </div>
          )}
        </div>
      )}
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <WorthALook
          orgId={orgId} loaded={looks} from={from}
          onShow={(filters) => {
            onFilter({ ...usual, from: values.from, to: values.to, ...filters })
            onOpenList()
          }}
        />
        <SealCard orgId={orgId} onOpenList={onOpenList} />
      </div>
    </div>
  )
}
