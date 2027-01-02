/**
 * Settings > Benefit (CTL-11, docs/cloud/benefit.md): what agents have done, beside the work of people in the same repositories. For whoever may see the use of
 * the organisation (`usage.read`), while `cloud.adoption_numbers` is on.
 *
 * - The time, the group, the repository and the kind of work narrow all numbers down. They stand in the address, so Back, a reload and a sent link keep them.
 * - Five numbers, each with what it does not show; merged pull requests by week; how many people used an agent; the hours, only as a calculation with two
 *   values that the organisation enters (`HoursCard.tsx`); a table by group, month, repository or kind of work (`LinesCard.tsx`), which "As a file" saves.
 * - Every number of agents beside that of people, with its definition in one sentence (`MeaningCard.tsx`).
 * - A group of under five people has no numbers, and there is no list of single people unless the organisation switches it on (`SinglePeople.tsx`).
 *
 * While the numbers are worked out the page asks again by itself.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChartColumn, Download } from 'lucide-react'
import { BENEFIT_LIMITS, BENEFIT_WORKS, memberAllows, type BenefitReport } from '@nexgile/platform-client'
import { BarChart, Legend, type BarSeries } from '../../benefit/BarChart'
import { CountAgain } from '../../benefit/CountAgain'
import { HoursCard } from '../../benefit/HoursCard'
import { LinesCard } from '../../benefit/LinesCard'
import { useLinesFile } from '../../benefit/lines-file'
import { CARD, SELECT, TALL } from '../../benefit/looks'
import { MeaningCard } from '../../benefit/MeaningCard'
import {
  addressOf, byChoices, COUNTING_MS, daysOf, daysUsed, filtersOf, firstBy, isEmpty, lastUsed, monthNow, shareWords, timeChoices, timeWords, viewOf, weekWords, WORK_KEYS, type SettingsChange, type View,
} from '../../benefit/model'
import { SinglePeople } from '../../benefit/SinglePeople'
import { UseCard } from '../../benefit/UseCard'
import { usd } from '../../budgets/model'
import { browserTimeZone, formatDateTime, formatList, formatMonth, formatNumber, zoneName } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { apart, shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { ListEmpty } from '../components/SettingsList'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { settingsPath } from '../registry'

export default function BenefitPage() {
  const org = useCurrentOrg()
  return <Benefit key={org.orgId} />
}

function Benefit() {
  const leadOn = useWayFromHere()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const { orgId } = org
  const params = { orgId }
  const mayChange = memberAllows(org, 'org.update')
  const search = useShellSearch()
  const view = viewOf(search, org.personal)
  // The first answer says which day it is for the organisation; until then it is that of this device
  const [zone, setZone] = useState(() => browserTimeZone() ?? 'UTC')
  const month = monthNow(serverNow(), zone)
  const filters = filtersOf(view, month)
  const { state, reload, refresh, set } = useLoaded(`benefit:${orgId}:${JSON.stringify(filters)}`, () => platform.call('benefit.get', { params, query: filters }))
  // While other numbers are read those before stay where they are, so that the page does not jump
  const before = useRef<BenefitReport | null>(null)
  if (state.status === 'ready') before.current = state.data
  const report = state.status === 'ready' ? state.data : state.status === 'loading' ? before.current : null
  const [version, setVersion] = useState(0)
  const [lineSearch, setLineSearch] = useState('')
  const [isWide, setWide] = useState(false)
  const file = useLinesFile(orgId)

  const known = state.status === 'ready' ? state.data : null
  useEffect(() => { if (known) setZone(known.timeZone) }, [known])

  // Worked out now: asked again until it is done, and then the table is read again too
  const isCounting = known?.isCounting ?? false
  const wasCounting = useRef(false)
  useEffect(() => {
    if (wasCounting.current && known && !isCounting) setVersion((n) => n + 1)
    if (known) wasCounting.current = isCounting
  }, [known, isCounting])
  useEffect(() => {
    if (!isCounting) return
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') refresh() }, COUNTING_MS)
    return () => clearInterval(timer)
  }, [isCounting, refresh])

  const show = (next: Partial<View>) => {
    if (!('by' in next)) setLineSearch('')
    leadOn(`${settingsPath(org.slug, 'benefit')}${addressOf({ ...view, ...next }, org.personal)}`)
  }
  const saveSettings = useCallback(async (body: SettingsChange) => {
    const { settings } = await platform.call('benefit.settings.set', { params: { orgId }, body })
    if (before.current) set({ ...before.current, settings })
    return settings
  }, [orgId, set])
  const readSettings = useCallback(async () => {
    const now = await platform.call('benefit.get', { params: { orgId }, query: filters })
    set(now)
    return now.settings
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the filters are in the address
  }, [orgId, set, search])

  // A list of single people is offered only where there is one
  const choices = byChoices(org.personal).filter((by) => by !== 'person' || (report?.settings.peopleShown && report.mayShowPeople) || view.by === 'person')
  const isFiltered = view.group !== '' || view.repository !== '' || view.work !== ''
  const isHidden = report !== null && report.agents === null
  const isPart = isFiltered || view.time !== '3m'
  // Where no agent worked yet there is nothing to compare; a list of single people can still be switched off
  const isBare = report !== null && isEmpty(report) && !isPart && !report.settings.peopleShown

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72"><SettingsPageHeading title={t('web.benefit.title')}>{t('web.benefit.subtitle')}</SettingsPageHeading></div>
        <Choices view={view} report={report} month={month} isPersonal={org.personal} onShow={show}>
          <SecondaryButton onClick={() => void file.save(view.by, filters)} disabled={file.isBusy || !report?.countedUntil} aria-busy={file.isBusy} className={`gap-1.5 ${TALL}`} data-benefit-file="">
            <Download aria-hidden="true" className="size-3.5" />{t(file.isBusy ? 'web.benefit.saving' : 'web.benefit.file')}
          </SecondaryButton>
        </Choices>
      </div>
      {file.problem && !file.problem.silent && <ProblemNotice problem={file.problem} />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="benefit" />}
      {state.status === 'loading' && <SettingsLoading />}
      {report && (
        <div className={`flex min-w-0 flex-col gap-4 ${state.status === 'loading' ? 'opacity-60' : ''}`} aria-busy={state.status === 'loading'} data-benefit={`${report.from}:${report.to}`}>
          <Said report={report} />
          {report.countedUntil === null ? <FirstTime report={report} isPersonal={org.personal} /> : (
            <>
              {isHidden ? <Hidden report={report} /> : isEmpty(report) ? <Empty isFiltered={isPart} href={`/o/${encodeURIComponent(org.slug)}/agents`} /> : <Tiles report={report} isPersonal={org.personal} isOfPart={view.repository !== '' || view.work !== ''} month={month} />}
              {!isBare && (
                <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)] xl:grid-rows-[auto_1fr]">
                  {!isHidden && !isEmpty(report) && (
                    // Beside the wide table nothing has room: what stood below the first chart then stands below the hours
                    <div className={isWide ? 'contents' : 'flex min-w-0 flex-col gap-4 xl:row-span-2'}>
                      <WeeksCard report={report} className={isWide ? 'xl:row-span-2' : ''} />
                      {!org.personal && <UseCard report={report} className={isWide ? 'xl:col-start-2 xl:row-start-2' : ''} />}
                    </div>
                  )}
                  {!isHidden && !isEmpty(report) && report.agents && <HoursCard orgId={orgId} merged={report.agents.merged} settings={report.settings} mayChange={mayChange} onSave={saveSettings} onReload={readSettings} />}
                  <LinesCard
                    orgId={orgId} by={view.by} choices={choices} filters={filters} version={version} search={lineSearch} onSearch={setLineSearch} isWide={isWide} onWide={setWide}
                    onBy={(by) => show({ by })}
                  >
                    {!org.personal && (
                      <SinglePeople
                        settings={report.settings} mayShow={report.mayShowPeople} mayChange={mayChange} onStale={refresh}
                        onSet={async (isShown) => {
                          const { version: seen, ...rest } = report.settings
                          await saveSettings({ ...rest, peopleShown: isShown, expectedVersion: seen })
                          // The list opens at once, and goes at once
                          if (isShown || view.by === 'person') show({ by: isShown ? 'person' : firstBy(false) })
                        }}
                      />
                    )}
                  </LinesCard>
                </div>
              )}
              {!isHidden && <MeaningCard report={report} isPersonal={org.personal} />}
            </>
          )}
          <CountAgain
            report={report} month={month} mayChange={mayChange && report.countedUntil !== null}
            onAsk={async (from) => {
              await platform.call('benefit.count', { params, body: { from } })
              set({ ...report, isCounting: true })
            }}
          />
        </div>
      )}
      <span className="sr-only" role="status">{report && state.status === 'ready' && !isHidden && report.agents ? t('web.benefit.said', { number: formatNumber(report.agents.merged, { locale }), from: formatMonth(report.from, { locale }), to: formatMonth(report.to, { locale }) }) : ''}</span>
    </SettingsColumn>
  )
}

/** Which numbers the page shows, in one row. */
function Choices({ view, report, month, isPersonal, onShow, children }: { view: View; report: BenefitReport | null; month: string; isPersonal: boolean; onShow(next: Partial<View>): void; children: ReactNode }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const times = timeChoices(report?.firstMonth ?? null, month, locale, t)
  const isOffered = [...times.last, ...times.quarters, ...times.months].some(({ value }) => value === view.time)
  const groups = report?.groups ?? []
  const repositories = report?.repositoryChoices ?? []
  const missingGroup = view.group !== '' && view.group !== 'none' && !groups.some(({ id }) => id === view.group)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={t('web.benefit.choices')} data-benefit-choices="">
      <select aria-label={t('web.benefit.time.label')} value={view.time} onChange={(event) => onShow({ time: event.target.value })} className={`${SELECT} max-sm:w-full`} data-benefit-time="">
        {!isOffered && <option value={view.time}>{report ? timeName(report, locale) : view.time}</option>}
        {times.last.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
        <optgroup label={t('web.benefit.time.quarters')}>{times.quarters.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}</optgroup>
        <optgroup label={t('web.benefit.time.months')}>{times.months.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}</optgroup>
      </select>
      {!isPersonal && (
        <select aria-label={t('web.benefit.by.group')} value={view.group} onChange={(event) => onShow({ group: event.target.value })} className={`${SELECT} w-32 max-sm:w-full`} data-benefit-group="">
          <option value="">{t('web.benefit.all.groups')}</option>
          {missingGroup && <option value={view.group}>{shortName(report?.group?.name ?? t('web.benefit.gone.group'))}</option>}
          {groups.map(({ id, name }) => <option key={id} value={id}>{shortName(name)}</option>)}
          <option value="none">{t('web.benefit.none.group')}</option>
        </select>
      )}
      <select aria-label={t('web.benefit.by.repository')} value={view.repository} onChange={(event) => onShow({ repository: event.target.value })} className={`${SELECT} w-40 max-sm:w-full`} data-benefit-repository="">
        <option value="">{t('web.benefit.all.repositories')}</option>
        {view.repository !== '' && !repositories.some(({ id }) => id === view.repository) && <option value={view.repository}>{t('web.benefit.gone.repository')}</option>}
        {repositories.map(({ id, name }) => <option key={id} value={id}>{shortName(name)}</option>)}
      </select>
      <select aria-label={t('web.benefit.by.work')} value={view.work} onChange={(event) => onShow({ work: event.target.value as View['work'] })} className={`${SELECT} w-40 max-sm:w-full`} data-benefit-work="">
        <option value="">{t('web.benefit.all.works')}</option>
        {BENEFIT_WORKS.map((work) => <option key={work} value={work}>{t(WORK_KEYS[work])}</option>)}
      </select>
      {children}
    </div>
  )
}

const timeName = (report: BenefitReport, locale: string): string => (report.from === report.to ? formatMonth(report.from, { locale }) : `${formatMonth(report.from, { locale, isShort: true })} – ${formatMonth(report.to, { locale, isShort: true })}`)

/** What the person should know before they read the numbers. */
function Said({ report }: { report: BenefitReport }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { group, notRead, notReadCount } = report
  const names = formatList(notRead.map(({ name }) => apart(shortName(name))), { locale })
  const since = notRead.flatMap(({ since: at }) => at ?? []).sort()[0]
  return (
    <>
      {group && report.agents !== null && group.monthsLeftOut > 0 && <Notice tone="info"><span data-benefit-group-left-out={group.monthsLeftOut}>{t('web.benefit.monthsLeftOut', { count: group.monthsLeftOut, small: formatNumber(BENEFIT_LIMITS.smallGroup, { locale: i18n.language || 'en' }) })}</span></Notice>}
      {notReadCount > 0 && (
        <Notice tone="info">
          <span className="wrap-anywhere" data-benefit-not-read={notReadCount}>
            {notReadCount > notRead.length ? t('web.benefit.notRead.more', { names, count: notReadCount - notRead.length, number: formatNumber(notReadCount - notRead.length, { locale }) }) : t('web.benefit.notRead.these', { count: notReadCount, names })}{' '}
            {since ? t('web.benefit.notRead.since', { when: formatDateTime(since, { locale, timeZone: report.timeZone }) }) : t('web.benefit.notRead.never')}
          </span>
        </Notice>
      )}
    </>
  )
}

function Hidden({ report }: { report: BenefitReport }) {
  const { t, i18n } = useTranslation()
  const values = { number: formatNumber(BENEFIT_LIMITS.smallGroup, { locale: i18n.language || 'en' }) }
  return <Notice tone="info"><span data-benefit-hidden-group={report.group?.kind}>{t(report.group?.kind === 'covers' ? 'web.benefit.hidden.covers' : 'web.benefit.hidden.small', values)}</span></Notice>
}

/** Nothing to show yet: the first count runs, or it is done and the first day of the organisation is not over, since the numbers hold whole days only. */
function FirstTime({ report, isPersonal }: { report: BenefitReport; isPersonal: boolean }) {
  const { t } = useTranslation()
  const isCounting = report.isCounting
  return (
    <div role="status" data-benefit-first-time={isPersonal || undefined} data-benefit-first-day={!isCounting || undefined}>
      <ListEmpty icon={ChartColumn} title={t(isCounting ? 'web.benefit.firstTime.title' : 'web.benefit.firstDay.title')}>
        {isCounting ? t('web.benefit.firstTime.text') : t('web.benefit.firstDay.text', { zone: zoneName(report.timeZone) })}
      </ListEmpty>
    </div>
  )
}

function Empty({ isFiltered, href }: { isFiltered: boolean; href: string }) {
  const { t } = useTranslation()
  return (
    <div data-benefit-empty={isFiltered ? 'part' : 'all'}>
      <ListEmpty icon={ChartColumn} title={t(isFiltered ? 'web.benefit.empty.part' : 'web.benefit.empty.title')}>
        {isFiltered ? t('web.benefit.empty.partText') : <>{t('web.benefit.empty.text')} <ShellLink href={href} className="text-accent underline underline-offset-2">{t('web.benefit.empty.start')}</ShellLink></>}
      </ListEmpty>
    </div>
  )
}

interface TileProps { id: string; value: ReactNode; label: string; note: string }
function Tile({ id, value, label, note }: TileProps) {
  return (
    <li className={`${CARD} gap-1`} data-benefit-tile={id}>
      <p className="text-title font-semibold tabular-nums" data-benefit-value="">{value}</p>
      <p className="text-label-sm text-foreground/80">{label}</p>
      <p className="mt-1 text-label-sm text-tertiary" data-benefit-note="">{note}</p>
    </li>
  )
}

/** The five numbers that are asked for most. Each one says what it does not show. */
function Tiles({ report, isPersonal, isOfPart, month }: { report: BenefitReport; isPersonal: boolean; /** Only of a repository or a kind of work. */ isOfPart: boolean; month: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { agents, people } = report
  if (!agents || !people) return null
  const said = (n: number) => formatNumber(n, { locale })
  const used = lastUsed(report)
  const usedMonth = used?.startsOn.slice(0, 7)
  const isNow = usedMonth === month
  const time = (minutes: number | null) => (minutes === null ? t('web.benefit.tile.none') : timeWords(minutes, locale, t))
  const back = (share: typeof agents.takenBack) => shareWords(share, locale, t) ?? t('web.benefit.tile.none')
  const tiles: TileProps[] = [
    isPersonal
      ? { id: 'used', value: said(daysUsed(report)), label: t(isNow ? 'web.benefit.tile.daysNow' : 'web.benefit.tile.daysIn', { count: daysUsed(report), month: usedMonth ? formatMonth(usedMonth, { locale }) : '' }), note: t(isOfPart ? 'web.benefit.tile.usedOfAll' : 'web.benefit.tile.usedNot') }
      : {
          id: 'used', value: used ? t('web.benefit.of', { n: said(used.n), of: said(used.of) }) : t('web.benefit.tile.none'),
          label: isNow || !usedMonth ? t('web.benefit.tile.usedNow') : t('web.benefit.tile.usedIn', { month: formatMonth(usedMonth, { locale }) }), note: t(isOfPart ? 'web.benefit.tile.usedOfAll' : 'web.benefit.tile.usedNot'),
        },
    { id: 'merged', value: said(agents.merged), label: t('web.benefit.tile.merged', { count: agents.merged, people: said(people.merged) }), note: t('web.benefit.tile.mergedNot') },
    { id: 'untilMerged', value: time(agents.minutesToMerge), label: t('web.benefit.tile.untilMerged', { people: time(people.minutesToMerge) }), note: t('web.benefit.tile.untilMergedNot') },
    { id: 'takenBack', value: back(agents.takenBack), label: t('web.benefit.tile.takenBack', { days: said(BENEFIT_LIMITS.backDays), people: back(people.takenBack) }), note: t('web.benefit.tile.takenBackNot') },
    { id: 'cost', value: agents.usdForEach === null ? t('web.benefit.tile.none') : usd(agents.usdForEach, locale, t), label: t('web.benefit.tile.cost'), note: t('web.benefit.tile.costNot') },
  ]
  return <ul className="grid min-w-0 grid-cols-1 gap-4 min-[26rem]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" data-benefit-tiles="">{tiles.map((tile) => <Tile key={tile.id} {...tile} />)}</ul>
}

function WeeksCard({ report, className }: { report: BenefitReport; className: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { first, last } = daysOf(report)
  const series: BarSeries[] = [{ key: 'agents', name: t('web.benefit.byAgents'), color: 'var(--bar-agents)' }, { key: 'people', name: t('web.benefit.byPeople'), color: 'var(--bar-people)' }]
  const title = t('web.benefit.weeks.title')
  return (
    <section aria-labelledby="benefit-weeks" className={`${CARD} gap-3 text-label-sm ${className}`} data-benefit-weeks={report.weeks.length}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="benefit-weeks" className="text-label font-semibold">{title}</h2>
        <Legend series={series} />
      </div>
      <BarChart
        label={title} series={series} column={t('web.benefit.use.week')}
        bars={report.weeks.map(({ startsOn, week, agents, people }) => ({
          key: startsOn, short: formatNumber(week, { locale }), values: [agents, people],
          name: t('web.benefit.chart.week', { number: formatNumber(week, { locale }), days: weekWords(startsOn, first, last, locale) }),
        }))}
      />
      <p className="text-secondary">{t('web.benefit.weeks.not')}</p>
    </section>
  )
}
