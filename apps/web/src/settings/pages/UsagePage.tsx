/**
 * Usage and plan (WEB-18 step 2): `/o/<slug>/settings/usage`, listed for every member.
 *
 * - The plan block (`plan.get`, every member): the plan's name, each limit with its value ("No limit" for none) and
 *   when the monthly limits reset.
 * - While `cloud.adoption_numbers` is on and the page Benefit lists single people: a sentence that says so to every member (CTL-11).
 * - While `cloud.person_budgets` is on: the budgets in money for owners and admins (`BudgetsCard.tsx`, CTL-1), and for everybody the way to their own use.
 * - For owners and admins (`usage.read`):
 *   - the meters of the current or previous period (`usage.summary`): used, limit and a bar with its percent as text,
 *     marked at 80% and 100% (PLT-11's warning levels); below them, once there are any, the knowledge files that stay at
 *     their source, with their bytes there and those of their text here (SRC-11, `storage.usage`);
 *   - the daily view (`usage.daily`): a meter, a range of UTC days (at most 400) and a grouping the meter is recorded by, as a bar chart of the
 *     day's totals and a table;
 *   - the machines of threads (`usage.threads`, MCH-1, `UsageThreads.tsx`), of the same period as the meters;
 *   - "Export CSV" (`usage.export` through `client.download`) for the range: `day,meter,dimension,quantity`. A failed
 *     export says why and offers Retry.
 */
import { lazy, Suspense, useId, useMemo, useState } from 'react'
import { CalendarDays, ChartColumn, Download, Gauge, Layers } from 'lucide-react'
import { serverNow } from '../../server-clock'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsGuide } from '../components/SettingsGuide'
import { ListEmpty } from '../components/SettingsList'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from '../components/SettingsLoading'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { memberAllows, WORKSPACE_KINDS, type UsageSummary, type Workspace } from '@nexgile/platform-client'
import type { z } from 'zod'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useSetFlag, useSetFlags } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { BENEFIT_FLAG } from '../../benefit/model'
import { BudgetsCard } from '../../budgets/BudgetsCard'
import { BUDGETS_FLAG } from '../../budgets/model'
import { sizeWords } from '../../specs/knowledge/model'
import { spreadsheetSeparator } from '../../specs/spreadsheet'
import { platform } from '../../shell/platform'
import { allMembers } from '../all-members'
import { saveBlobAs } from '../audit-export'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { formatList, formatNumber } from '../../format'
import { formatShortDateTime } from '../format'
import { reportSettingsProblem } from '../settings-crash'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { barWidth, formatDay, formatLimitValue, formatMeterValue, meterLevel, USAGE_WARNING_PERCENT } from '../usage-format'
import {
  CHART_UNIT_KEYS,
  chartValue,
  DAILY_GROUP_KEYS,
  dailyGroupsOf,
  DAILY_ROWS_SHOWN,
  dailyRangeProblem,
  dailyRows,
  dailyTotals,
  defaultDailyRange,
  LIMIT_KEYS,
  METER_KEYS,
  groupKeyWords,
  meterNoteKey,
  shownInSpace,
  SWITCH_OF_LIMIT,
  usageExportFileName,
  withRest,
  type DailyGroup,
} from './usage-model'
import { UsageThreadsCard } from './UsageThreads'
import { UsageContainersCard } from './UsageContainers'
import { workspaceTitle } from './workspaces-model'

const UsageChart = lazy(() => import('./UsageChart'))

const FIELD = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export default function UsagePage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const meters = memberAllows(org, 'usage.read')
  const hasBudgets = useSetFlag(BUDGETS_FLAG, org.orgId)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.usage.title')}>{t(meters ? 'web.settings.usage.description' : 'web.settings.usage.descriptionMember')}{hasBudgets && <> <ShellLink href={`/account/usage?space=${encodeURIComponent(org.slug)}`} className="text-accent underline underline-offset-2 max-[16rem]:py-0!" data-usage-own="">{t('web.budgets.ownUse')}</ShellLink> <SettingsGuide guide="company-control" section="budgets" /></>}</SettingsPageHeading>
      <SinglePeopleShown />
      {meters && <BudgetsCard />}
      <PlanBlock />
      {meters && <MetersSection />}
      {meters && <DailySection />}
    </SettingsColumn>
  )
}

/** CTL-11: while the page Benefit has a list of single people, this page says so to every member. */
function SinglePeopleShown() {
  const org = useCurrentOrg()
  return useSetFlag(BENEFIT_FLAG, org.orgId) && !org.personal ? <SinglePeopleSaid orgId={org.orgId} /> : null
}

function SinglePeopleSaid({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation()
  const { state } = useLoaded(`benefit-people:${orgId}`, () => platform.call('benefit.peopleShown', { params: { orgId } }))
  // a failed read says nothing: the page is about something else, and everybody got the notification
  if (state.status !== 'ready' || !state.data.isShown || !state.data.since) return null
  return <Notice tone="info"><span data-benefit-people-told="">{t('web.benefit.people.told', { date: formatShortDateTime(state.data.since, i18n.language || 'en') ?? '' })}</span></Notice>
}

function PlanBlock() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const isOn = useSetFlags(org.orgId)
  const { state, reload } = useLoaded(`plan:${org.orgId}`, () => platform.call('plan.get', { params: { orgId: org.orgId } }))
  const id = useId()
  return (
    <SettingsCard icon={Layers} id={`${id}-plan`} title={t('web.settings.usage.plan.title')}>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="plan" />}
      {state.status === 'ready' && (
        <div className="flex flex-col gap-3" data-usage-plan={state.data.plan.id}>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm">
            <span className="rounded-full bg-accent-tint px-3 py-1 font-semibold text-accent" data-usage-plan-name="">{builtIn(state.data.plan.name)}</span>
            <span className="text-secondary">{t('web.settings.usage.plan.resets', { date: formatShortDateTime(state.data.periodEnd, locale) ?? '' })}</span>
          </p>
          <dl className="grid grid-cols-1 gap-x-8 text-label-sm sm:grid-cols-2 2xl:grid-cols-3">
            {Object.entries(state.data.limits).filter(([key]) => shownInSpace(key, org.personal) && (!SWITCH_OF_LIMIT[key] || isOn(SWITCH_OF_LIMIT[key]))).map(([key, value]) => (
              <div key={key} className="flex justify-between gap-3 border-b border-border py-2.5" data-usage-limit={key}>
                <dt className="text-secondary">{LIMIT_KEYS[key] ? t(LIMIT_KEYS[key]!) : key}</dt>
                <dd className="text-right font-medium tabular-nums">{formatLimitValue(key, value, locale) ?? t('web.settings.usage.noLimit')}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </SettingsCard>
  )
}

type Summary = z.infer<typeof UsageSummary>

function MetersSection() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [period, setPeriod] = useState<'current' | 'previous'>('current')
  const { state, reload } = useLoaded(`usage:${org.orgId}:${period}`, () => platform.call('usage.summary', { params: { orgId: org.orgId }, query: { period } }))

  return (
    <>
      <SettingsCard icon={Gauge} id={`${id}-meters`} title={t('web.settings.usage.meters.title')}>
        <fieldset className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-2 text-label-sm">
          <legend className="sr-only">{t('web.settings.usage.meters.period')}</legend>
          {(['current', 'previous'] as const).map(p => (
            <label key={p} className="relative flex cursor-pointer">
              <input className="peer absolute inset-0 size-full cursor-pointer opacity-0" type="radio" name={`${id}-period`} value={p} checked={period === p} onChange={() => setPeriod(p)} data-usage-period={p} />
              <span className="rounded-md border border-transparent bg-sunken px-3 py-2 font-medium text-secondary peer-checked:border-accent/30 peer-checked:bg-accent-tint peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                {t(p === 'current' ? 'web.settings.usage.meters.current' : 'web.settings.usage.meters.previous')}
              </span>
            </label>
          ))}
          {state.status === 'ready' && (
            <span className="text-secondary sm:ml-auto" data-usage-period-range="">
              {t('web.settings.usage.meters.range', { from: formatDay(state.data.period.start, locale), to: formatDay(state.data.period.end, locale) })}
            </span>
          )}
        </fieldset>
        {state.status === 'loading' && <SettingsLoading />}
        {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="usage-summary" />}
        {state.status === 'ready' && <MetersTable summary={state.data} personal={org.personal} />}
        {period === 'current' && <FilesAtSource />}
      </SettingsCard>
      <UsageThreadsCard period={period} />
      <UsageContainersCard period={period} />
    </>
  )
}

/** SRC-11: the bytes of knowledge files of which only the text is kept are not stored, so no meter has them. What lies there now: nothing is known of an earlier period. */
function FilesAtSource() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const { state } = useLoaded(`storage:${org.orgId}`, () => platform.call('storage.usage', { params: { orgId: org.orgId } }))
  // the meters stand without this line: a failed read says nothing
  const away = state.status === 'ready' ? state.data.atSource : null
  if (!away || away.files === 0) return null
  const words = (bytes: number) => sizeWords(bytes, locale)
  return (
    <p className="break-words text-label-sm text-secondary" data-usage-at-source={away.files} data-usage-at-source-bytes={away.bytes} data-usage-at-source-text={away.textBytes}>
      {t('web.settings.usage.atSource', { count: away.files, number: formatNumber(away.files, { locale }), originals: words(away.bytes), text: words(away.textBytes) })}
    </p>
  )
}

export function MetersTable({ summary, personal }: { summary: Summary; personal: boolean }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const meters = summary.meters.filter(m => shownInSpace(m.meter, personal))
  if (meters.length === 0) return <p className="text-label-sm text-secondary">{t('web.settings.usage.meters.empty')}</p>
  return (
    // WEB-12: a wide table scrolls inside its own region, which the keyboard reaches
    <div className="relative overflow-x-auto rounded-md border border-border" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
      <table className="w-full border-collapse text-left text-label-sm [&_tbody_tr:hover]:bg-fill-hover sm:[&_td]:py-3 max-sm:[&_td]:px-1.5 max-sm:[&_th]:px-1.5 max-sm:[&_tbody_th]:[overflow-wrap:anywhere] max-sm:[&_tbody_th]:hyphens-auto" data-usage-meters="">
        <caption id={`${id}-caption`} className="sr-only">{t('web.settings.usage.meters.caption', { from: formatDay(summary.period.start, locale), to: formatDay(summary.period.end, locale) })}</caption>
        <thead className="bg-sunken text-secondary">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{t('web.settings.usage.meters.meter')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{t('web.settings.usage.meters.used')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{t('web.settings.usage.meters.limit')}</th>
            <th scope="col" className="px-3 py-2 font-medium">{t('web.settings.usage.meters.percent')}</th>
          </tr>
        </thead>
        <tbody>
          {meters.map(m => {
            const level = meterLevel(m.percent)
            const estimate = m.meter === 'ai.cost_estimate_microusd'
            const used = formatMeterValue(m.meter, m.used, locale)
            const limit = m.limit === null ? null : formatMeterValue(m.meter, m.limit, locale)
            const note = meterNoteKey(m)
            const unpriced = m.withoutPrice ?? []
            return (
              <tr key={m.meter} className="border-t border-border align-middle" data-usage-meter={m.meter} data-usage-used={m.used} data-usage-limit-value={m.limit ?? ''} data-usage-percent={m.percent ?? ''} data-usage-level={level}>
                <th scope="row" className="px-3 py-2 font-normal">
                  {METER_KEYS[m.meter] ? t(METER_KEYS[m.meter]!) : m.meter}
                  {note && <span className="block max-w-80 text-secondary" data-usage-note="">{t(note)}</span>}
                  {unpriced.length > 0 && <span className="block max-w-80 wrap-anywhere text-secondary" data-usage-no-price="">{t('web.settings.usage.meter.aiCostWithoutPrice', { count: unpriced.length, models: formatList(unpriced, { locale }) })}</span>}
                </th>
                <td className="px-3 py-2 text-right tabular-nums">{unpriced.length > 0 && m.used === 0 ? t('web.settings.usage.notKnown') : estimate ? t('web.settings.usage.estimate', { amount: used }) : used}</td>
                <td className="px-3 py-2 text-right tabular-nums">{limit ?? t('web.settings.usage.noLimit')}</td>
                <td className="px-3 py-2">
                  {m.percent === null ? (
                    <span className="text-tertiary">{t('web.settings.usage.meters.noPercent')}</span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative h-2 w-full max-w-48 rounded-full bg-fill-selected sm:w-24 xl:w-40" aria-hidden="true">
                        <div className={`h-2 rounded-full ${level === 'reached' ? 'bg-destructive-mark' : level === 'warning' ? 'bg-info-mark' : 'bg-accent'}`} style={{ width: `${barWidth(m.percent)}%` }} />
                        <span className="absolute -top-0.5 h-3 w-px bg-foreground/60" style={{ left: `${USAGE_WARNING_PERCENT}%` }} />
                      </div>
                      <span className="tabular-nums">{t('web.settings.usage.meters.percentValue', { percent: m.percent })}</span>
                      {level === 'warning' && <span className="rounded bg-info/10 px-1.5 text-foreground" data-usage-mark="80">{t('web.settings.usage.meters.warning')}</span>}
                      {level === 'reached' && <span className="rounded bg-destructive/10 px-1.5 text-destructive" data-usage-mark="100">{t('web.settings.usage.meters.reached')}</span>}
                    </div>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

type ExportState = { status: 'idle' } | { status: 'running' } | { status: 'failed'; problem: SettingsProblem }

function DailySection() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [meter, setMeter] = useState('runner.seconds')
  const [range, setRange] = useState(() => defaultDailyRange(serverNow()))
  const [split, setSplit] = useState<DailyGroup>('')
  const [exporting, setExporting] = useState<ExportState>({ status: 'idle' })
  // The split chosen stays while another meter is looked at that is not recorded by it
  const groups = dailyGroupsOf(meter, org.personal)
  const group = groups.includes(split) ? split : ''
  const rangeProblem = dailyRangeProblem(range)
  const query = rangeProblem ? null : { meter, from: range.from, to: range.to }
  const { state, reload } = useLoaded(`daily:${org.orgId}:${group}:${JSON.stringify(query)}`, async () => {
    if (!query) return { series: [] }
    const params = { orgId: org.orgId }
    const total = platform.call('usage.daily', { params, query: query as never })
    if (!group) return total
    const [parts, all] = await Promise.all([platform.call('usage.daily', { params, query: { ...query, groupBy: group } as never }), total])
    return withRest(parts, all)
  })
  const names = useGroupNames(org.orgId, group)

  const rows = useMemo(() => (state.status === 'ready' ? dailyRows(state.data) : []), [state])
  const chart = useMemo(() => {
    if (state.status !== 'ready' || rangeProblem) return null
    const totals = dailyTotals(state.data, range)
    const unit = CHART_UNIT_KEYS[meter] ? t(CHART_UNIT_KEYS[meter]!) : ''
    const label = METER_KEYS[meter] ? t(METER_KEYS[meter]!) : meter
    return {
      kind: 'bar' as const,
      title: t('web.settings.usage.daily.chartTitle', { meter: label }),
      labels: totals.map(d => formatDay(d.day, locale)),
      series: [{ name: unit ? `${label} (${unit})` : label, values: totals.map(d => chartValue(meter, d.quantity)) }],
      ...(unit ? { yLabel: unit } : {}),
    }
  }, [state, range, meter, rangeProblem, t, locale])

  async function exportCsv() {
    if (exporting.status === 'running' || rangeProblem) return
    setExporting({ status: 'running' })
    try {
      const res = await platform.download('usage.export', { params: { orgId: org.orgId }, query: { from: range.from, to: range.to, separator: spreadsheetSeparator() } })
      saveBlobAs(await res.blob(), usageExportFileName(org.slug, range))
      setExporting({ status: 'idle' })
    } catch (error) {
      const problem = settingsProblem(error)
      if (problem.key === 'web.common.unexpected' || problem.key === 'web.common.unexpectedWithId') reportSettingsProblem(error, 'usage')
      setExporting({ status: 'failed', problem })
    }
  }

  const groupName = (key: string) => {
    const words = groupKeyWords(group, key, names)
    return 'text' in words ? words.text : t(words.key, words.values)
  }

  return (
    <SettingsCard icon={CalendarDays} id={`${id}-daily`} title={t('web.settings.usage.daily.title')}>
      <div className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))_auto]">
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.settings.usage.daily.meter')}</span>
          <select value={meter} onChange={e => setMeter(e.target.value)} className={FIELD} data-usage-daily-meter="">
            {Object.keys(METER_KEYS).filter(m => shownInSpace(m, org.personal)).map(m => <option key={m} value={m}>{t(METER_KEYS[m]!)}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.settings.usage.daily.from')}</span>
          <input type="date" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} aria-invalid={rangeProblem ? true : undefined} aria-describedby={rangeProblem ? `${id}-range-problem` : undefined} className={FIELD} data-usage-daily-from="" />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.settings.usage.daily.to')}</span>
          <input type="date" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} aria-invalid={rangeProblem ? true : undefined} aria-describedby={rangeProblem ? `${id}-range-problem` : undefined} className={FIELD} data-usage-daily-to="" />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.settings.usage.daily.groupBy')}</span>
          <select value={group} onChange={e => setSplit(e.target.value as DailyGroup)} className={FIELD} data-usage-daily-group="">
            {groups.map(g => <option key={g} value={g}>{t(DAILY_GROUP_KEYS[g])}</option>)}
          </select>
        </label>
        <PrimaryButton onClick={() => void exportCsv()} aria-disabled={exporting.status === 'running' || !!rangeProblem} className="min-h-9 gap-2" data-usage-export="">
          <Download aria-hidden="true" className="size-4" />
          {exporting.status === 'running' ? t('web.settings.usage.export.running') : t('web.settings.usage.export.button')}
        </PrimaryButton>
      </div>
      {rangeProblem && <p id={`${id}-range-problem`} className="text-label-sm text-destructive">{t(rangeProblem, { max: 400 })}</p>}
      {exporting.status === 'failed' && !exporting.problem.silent && (
        <div className="flex flex-col items-start gap-2" data-usage-export-failed="">
          <Notice>{t(exporting.problem.key, exporting.problem.values)}</Notice>
          <SecondaryButton onClick={() => void exportCsv()} data-usage-export-retry="">{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}

      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="usage-daily" />}
      {state.status === 'ready' && !rangeProblem && (
        <>
          {chart && (
            <Suspense fallback={null}>
              <UsageChart spec={chart} />
            </Suspense>
          )}
          {rows.length === 0 ? (
            <div data-usage-daily-empty=""><ListEmpty icon={ChartColumn} title={t('web.settings.usage.daily.empty')} /></div>
          ) : (
            <div className="relative max-h-[28rem] overflow-auto rounded-md border border-border" role="region" aria-labelledby={`${id}-daily-caption`} tabIndex={0}>
              <table className="w-full border-collapse text-left text-label-sm" data-usage-daily="">
                <caption id={`${id}-daily-caption`} className="sr-only">{t('web.settings.usage.daily.caption', { meter: METER_KEYS[meter] ? t(METER_KEYS[meter]!) : meter })}</caption>
                <thead className="sticky top-0 bg-sunken text-secondary">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">{t('web.settings.usage.daily.day')}</th>
                    {group && <th scope="col" className="px-3 py-2 font-medium">{t(DAILY_GROUP_KEYS[group])}</th>}
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('web.settings.usage.daily.quantity')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, DAILY_ROWS_SHOWN).map(row => (
                    <tr key={`${row.day}:${row.key}`} className="border-t border-border" data-usage-daily-row={row.day}>
                      <td className="px-3 py-1.5">{formatDay(row.day, locale)}</td>
                      {group && <td className="max-w-[16rem] break-all px-3 py-1.5">{groupName(row.key)}</td>}
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatMeterValue(meter, row.quantity, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > DAILY_ROWS_SHOWN && <p className="px-3 py-2 text-label-sm text-secondary">{t('web.settings.usage.daily.more', { shown: DAILY_ROWS_SHOWN, total: rows.length })}</p>}
            </div>
          )}
        </>
      )}
    </SettingsCard>
  )
}

/**
 * Names for a grouping's ids: workspaces (`workspaces.list`, those of the Specs agents too), members (`orgs.members.list`) and
 * projects (`specs.projects.list`, the archived ones too; an owner or admin reads every one); null while they are read, when they could not be, and with more workspaces than are read here.
 */
function useGroupNames(orgId: string, group: DailyGroup): Map<string, string> | null {
  const { state } = useLoaded(`names:${orgId}:${group}`, async () => {
    const names = new Map<string, string>()
    if (group === 'workspace') {
      for (const kind of WORKSPACE_KINDS) {
        let cursor: string | undefined
        for (let page = 0; page < 10; page++) {
          const answer: { items: Workspace[]; nextCursor: string | null } = await platform.call('workspaces.list', { params: { orgId }, query: { kind, limit: 100, ...(cursor ? { cursor } : {}) } })
          for (const ws of answer.items) names.set(ws.id, workspaceTitle(ws))
          if (!answer.nextCursor) break
          if (page === 9) return null
          cursor = answer.nextCursor
        }
      }
    } else if (group === 'user') {
      for (const member of await allMembers(orgId)) names.set(member.userId, member.displayName || member.email || member.userId)
    } else if (group === 'project') {
      for (const route of ['specs.projects.list', 'specs.projects.listArchived'] as const) {
        let cursor: string | undefined
        do {
          const answer: { items: ReadonlyArray<{ id: string; name: string }>; nextCursor: string | null } = await platform.call(route, { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
          for (const project of answer.items) names.set(project.id, project.name)
          cursor = answer.nextCursor ?? undefined
        } while (cursor)
      }
    }
    return names
  })
  return state.status === 'ready' ? state.data : null
}
