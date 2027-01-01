/**
 * The report for a time, `?view=report&from=…&to=…` (GRD-1, docs/agents/rules-for-laws.md#the-report-for-a-time): how the ready sets held on each day of a
 * month, for an auditor. The page shows the same as the files: first what did not hold and what nobody has proven. Only Owners, Admins and auditors open it.
 */
import { useCallback, useId, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { isLawSetId, LAW_SET_IDS } from '@nexgile/agent-spec/content-rules'
import { type PlatformClient, type StudioContentRulesPage, type StudioPeriodRequests, type StudioPeriodRule, type StudioPeriodSet, type StudioPeriodVerdict, type StudioRulesPeriod, STUDIO_RULES_PERIOD_FORMATS, type StudioRulesPeriodFormat } from '@nexgile/platform-client'
import { browserTimeZone, formatDate, formatDateTime, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { saveBlobAs } from '../../settings/audit-export'
import { codeOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { navigateShell } from '../../shell/router'
import { fileNameOf } from '../../specs/file-name'
import { spreadsheetQuery } from '../../specs/spreadsheet'
import { LINK, Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { BADGE, Segments } from '../judges/parts'
import { useKeptOpen } from '../kept-place'
import { CARD, SECTION_TITLE } from '../layout'
import { studioContentRulesPath } from '../paths'
import { useStep } from '../release/parts'
import { Card, Choice, Refused, SMALL_BUTTON } from './parts'
import { type AskedReport, DAYS_BACK, MOST_DAYS, problemsOf, QUICK_TIMES, timeOf, type TimeProblem } from './time'
import { setTitle } from './words'

export interface TimeReportProps {
  client: StudioClient & Pick<PlatformClient, 'download'>
  orgId: string
  slug: string
  page: StudioContentRulesPage
  /** What the address asks for. Null: nothing yet. */
  asked: AskedReport | null
  mayReport: boolean
}

/** The day where the person sits. */
const today = (): string => {
  const at = new Date(serverNow())
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}
const day = (date: string): string => formatDate(`${date}T12:00:00`)

export function TimeReportPage(props: TimeReportProps) {
  const { t } = useTranslation()
  if (!props.mayReport) return <Notice tone="info"><span data-time-not-yours="">{t('studio.contentRules.sets.time.notYours')}</span></Notice>
  const { asked } = props
  return (
    <div className="flex min-w-0 flex-col gap-4" data-time-report="">
      <Form key={`form ${JSON.stringify(asked)}`} {...props} />
      {asked && <Report key={`report ${JSON.stringify(asked)}`} {...props} asked={asked} />}
    </div>
  )
}

function Form({ page, slug, asked }: TimeReportProps) {
  const { t } = useTranslation()
  const id = useId()
  const now = today()
  const [time, setTime] = useState(() => asked ?? timeOf('lastMonth', now))
  const [set, setSet] = useState<string>(asked?.set ?? 'all')
  const [runtime, setRuntime] = useState<string>(asked?.runtime ?? 'all')
  const [isTried, setTried] = useState(false)
  const problems = problemsOf(time, now)
  const words = (problem: TimeProblem | undefined) => (isTried && problem ? { error: t(`studio.contentRules.sets.time.wrong.${problem}`, { days: formatNumber(problem === 'old' ? DAYS_BACK : MOST_DAYS) }) } : {})
  return (
    <form
      className={CARD} noValidate data-time-form=""
      onSubmit={(event) => {
        event.preventDefault()
        setTried(true)
        if (Object.keys(problems).length === 0) navigateShell(studioContentRulesPath(slug, { view: 'report', from: time.from, to: time.to, set: set === 'all' ? undefined : set, runtime: runtime === 'all' ? undefined : runtime }))
      }}
    >
      <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={t('studio.contentRules.sets.time.quick')}>
        {QUICK_TIMES.map((quick) => <SecondaryButton key={quick} onClick={() => setTime(timeOf(quick, now))} className={SMALL_BUTTON} data-time-quick={quick}>{t(`studio.contentRules.sets.time.${quick}`)}</SecondaryButton>)}
      </div>
      <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <TextField id={`${id}-from`} type="date" label={t('studio.contentRules.sets.time.from')} value={time.from} onChange={(event) => setTime({ ...time, from: event.target.value })} {...words(problems.from)} />
        <TextField id={`${id}-to`} type="date" label={t('studio.contentRules.sets.time.to')} value={time.to} onChange={(event) => setTime({ ...time, to: event.target.value })} {...words(problems.to)} />
        <Choice name="time-set" label={t('studio.contentRules.sets.time.set')} value={set} onChange={setSet} options={[['all', t('studio.contentRules.sets.time.everySet')], ...LAW_SET_IDS.map((one) => [one, setTitle(t, one)] as const)]} />
        <Choice name="time-runtime" label={t('studio.contentRules.sets.time.runtime')} value={runtime} onChange={setRuntime} options={[['all', t('studio.contentRules.sets.time.everyRuntime')], ...page.runtimes.map((one) => [one.id, one.name] as const)]} />
      </div>
      <PrimaryButton type="submit" className="self-start" data-time-show="">{t('studio.contentRules.sets.time.show')}</PrimaryButton>
    </form>
  )
}

const queryOf = ({ from, to, set, runtime }: AskedReport) => ({ from, to, ...(set && { sets: set }), ...(runtime && { runtime }) })

function Report({ client, orgId, asked }: TimeReportProps & { asked: AskedReport }) {
  const { t } = useTranslation()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another time is another page, with a key of its own
  const read = useCallback((signal: AbortSignal) => client.call('studio.contentRules.timeReport', { params: { orgId }, query: queryOf(asked) }, { signal }), [client, orgId])
  const { value: report, error, again } = useRead(read)
  if (error !== null) {
    const code = codeOf(error)
    if (code === 'not_found' || code === 'validation_failed') return <Notice tone="info"><span data-time-nothing="">{t(code === 'not_found' ? 'studio.contentRules.sets.time.nothing' : 'studio.contentRules.sets.time.tooMany')}</span></Notice>
    return <Problem error={error} onRetry={again} />
  }
  if (!report) return <LoadingRows label={t('studio.contentRules.sets.time.reading')} />
  return <Shown report={report}><Save client={client} orgId={orgId} asked={asked} /></Shown>
}

/** The report itself. `children`: its files. */
export function Shown({ report, children }: { report: StudioRulesPeriod; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-4" data-time-ready="">
      <InShort report={report}>{children}</InShort>
      {report.sets.map((set) => <OneSet key={set.id} set={set} from={report.from} />)}
      {report.requests && <Requests requests={report.requests} />}
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        <Areas report={report} />
        <Versions report={report} />
      </div>
    </div>
  )
}

const VERDICTS: readonly StudioPeriodVerdict[] = ['held', 'said', 'exceptions', 'needs_answer', 'not_proven', 'broken', 'not_ours']
const TONES: Record<StudioPeriodVerdict, string> = {
  held: 'bg-success-tint text-success', said: 'bg-success-tint text-success', exceptions: 'bg-info-tint text-info', needs_answer: 'bg-info-tint text-info', not_proven: 'bg-info-tint text-info', broken: 'bg-destructive-tint text-destructive', not_ours: 'bg-fill-selected text-secondary',
}
function Verdict({ verdict }: { verdict: StudioPeriodVerdict }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${TONES[verdict]}`} data-verdict={verdict}>{t(`studio.contentRules.sets.period.verdict.${verdict}`)}</span>
}

const HEAD = 'px-2.5 py-2 text-start font-normal'
const CELL = 'px-2.5 py-2.5 wrap-anywhere'
/** Words that a person made up may break anywhere, so a browser gives a column that has them hardly any room beside long texts: a word such as "Answered" stood in two lines in Safari. */
const WORDS = `${CELL} min-w-32`
const Table = ({ name, heads, wide = true, children }: { name: string; heads: string[]; wide?: boolean; children: ReactNode }) => (
  <div className="min-w-0 overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent" role="group" aria-label={name} tabIndex={0}>
    <table className={`w-full border-collapse text-start text-label-sm ${wide ? 'min-w-[40rem]' : ''}`} aria-label={name}>
      <thead><tr className="text-secondary">{heads.map((head) => <th key={head} scope="col" className={HEAD}>{head}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
)

function InShort({ report, children }: { report: StudioRulesPeriod; children: ReactNode }) {
  const { t } = useTranslation()
  const { sets, from, to, last_whole_day: last, version, runtime, notes } = report
  const title = t('studio.contentRules.sets.period.title', { sets: formatList(sets.map((set) => set.title)) })
  return (
    <Card title={title} name="time-summary">
      <p dir="auto" className="text-label-sm" data-time-is={`${from} ${to}`}>
        {t('studio.contentRules.sets.period.time', { from: day(from), to: day(to) })}{runtime !== null && <span className="block">{t('studio.contentRules.sets.period.oneRuntime', { name: runtime })}</span>}
        {last !== to && <span className="block" data-time-last={last ?? ''}>{last === null ? t('studio.contentRules.sets.period.noneOver') : t('studio.contentRules.sets.period.overUntil', { date: day(last) })}</span>}
        <span className="block text-secondary">{t('studio.contentRules.sets.time.version', { number: version.number, time: formatDateTime(version.signed_at) })}</span>
      </p>
      <Table name={title} wide={sets.length > 3} heads={[t('studio.contentRules.sets.period.verdictColumn'), ...sets.map((set) => set.title)]}>
        {VERDICTS.filter((verdict) => sets.some(({ counts }) => counts[verdict] > 0)).map((verdict) => (
          <tr key={verdict} className="border-t border-border" data-time-count={verdict}>
            <th scope="row" className={`${CELL} text-start font-normal`}><Verdict verdict={verdict} /></th>
            {sets.map((set) => <td key={set.id} className={`${CELL} tabular-nums`}>{formatNumber(set.counts[verdict])}</td>)}
          </tr>
        ))}
      </Table>
      <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">{notes.map((note) => <li key={note} dir="auto" className="wrap-anywhere">{note}</li>)}</ul>
      {children}
    </Card>
  )
}

function Save({ client, orgId, asked }: Pick<TimeReportProps, 'client' | 'orgId'> & { asked: AskedReport }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const save = (format: StudioRulesPeriodFormat) => run(format, async () => {
    const res = await client.download('studio.contentRules.timeFile', { params: { orgId }, query: { ...queryOf(asked), format, ...((format === 'csv' || format === 'zip') && spreadsheetQuery()), ...(format !== 'json' && { timeZone: browserTimeZone() ?? 'UTC' }) } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), `content-rules-${asked.from}-${asked.to}.${format}`))
  })
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap gap-2">
        {(['pdf', 'zip', 'csv', 'json'] as const satisfies readonly (typeof STUDIO_RULES_PERIOD_FORMATS)[number][]).map((format) => (
          <SecondaryButton key={format} onClick={() => void save(format)} disabled={busy !== null} className={SMALL_BUTTON} data-time-save={format}>
            <span className="inline-flex items-center gap-1.5"><Download aria-hidden="true" className="size-4" />{t(busy === format ? 'studio.contentRules.sets.time.saving' : `studio.contentRules.sets.time.save.${format}`)}</span>
          </SecondaryButton>
        ))}
      </div>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.sets.time.saveAbout')}</p>
      <Refused error={error} stays />
    </div>
  )
}

// ── one set ──────────────────────────────────────────────────────────────────

const OPEN: readonly StudioPeriodVerdict[] = ['broken', 'not_proven', 'needs_answer', 'exceptions']
type Tab = 'open' | 'rules' | 'points'

function OneSet({ set, from }: { set: StudioPeriodSet; from: string }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>('open')
  const heading = useId()
  const { title, rules, points, standard, as_of: asOf, read_by: readBy, lawyer, first_day: first, in_use: since } = set
  const open = OPEN.flatMap((verdict) => rules.filter((rule) => rule.verdict === verdict))
  const words = (key: string, count: number) => t(`studio.contentRules.sets.time.tab.${key}`, { number: formatNumber(count) })
  const heads = [t('studio.contentRules.sets.laws.point'), t('studio.contentRules.sets.laws.words')]
  return (
    <section aria-labelledby={heading} className={CARD} data-time-set={set.id} data-tab={tab}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id={heading} className={`${SECTION_TITLE} min-w-0`}>{isLawSetId(set.id) ? setTitle(t, set.id) : title}</h2>
        <Segments<Tab>
          name={`time-tab-${set.id}`} label={t('studio.contentRules.sets.laws.show')} value={tab} onChange={setTab}
          options={[['open', words('open', open.length)], ['rules', words('rules', rules.length)], ...(points.length > 0 ? [['points', words('points', points.length)] as const] : [])]}
        />
      </div>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
        {standard !== null && `${t('studio.contentRules.sets.period.standard', { edition: standard })}. `}{t('studio.contentRules.sets.lawyer.asOf', { date: day(asOf), name: readBy })} {lawyer ? t('studio.contentRules.sets.lawyer.yes', { name: lawyer.name, date: day(lawyer.on) }) : t('studio.contentRules.sets.lawyer.no')}
        <span className="block" data-time-first={first}>{first > from ? t('studio.contentRules.sets.time.since', { number: since.number, date: day(first) }) : t('studio.contentRules.sets.time.sinceAll')}</span>
      </p>
      {tab === 'points' ? (
        <Table name={title} heads={[...heads, t('studio.contentRules.sets.laws.whose'), t('studio.contentRules.sets.report.state')]}>
          {points.map((point) => (
            <tr key={point.id} className="border-t border-border align-top" data-time-point={point.id}>
              <th scope="row" className={`${CELL} w-28 text-start font-normal`}>{point.id}</th>
              <td className={WORDS}>{point.title}{point.answer?.words && <span dir="auto" className="block whitespace-pre-line text-secondary">{point.answer.words}</span>}</td>
              <td className={WORDS}>{t(`studio.contentRules.sets.period.list.${point.list}`)}</td>
              <td className={WORDS}>{point.verdict && <Verdict verdict={point.verdict} />}</td>
            </tr>
          ))}
        </Table>
      ) : tab === 'open' && open.length === 0 ? <p className="text-label-sm" data-time-all-held="">{t('studio.contentRules.sets.period.nothingOpen')}</p> : (
        <Table name={title} heads={[...heads, t('studio.contentRules.sets.report.state'), t('studio.contentRules.sets.laws.proof')]}>
          {(tab === 'open' ? open : rules).map((rule) => <RuleRow key={rule.id} rule={rule} />)}
        </Table>
      )}
    </section>
  )
}

/** Areas and days that a row names before somebody asks for more. */
const AREAS_SHOWN = 3, DAYS_SHOWN = 5

/** What an exception of a kind is stands beside their number: "0 exceptions" says nothing to whoever reads it beside a rule that did not hold. */
function proofLine(t: TFunction, kind: string, what: string, count: number, exceptions: number | null): string {
  if (count === 0 && !exceptions) return t('studio.contentRules.sets.period.proofNone', { what })
  if (exceptions === null) return t('studio.contentRules.sets.period.proofLine', { what, number: formatNumber(count) })
  return t('studio.contentRules.sets.period.proofWith', { what, number: formatNumber(count), which: t(`studio.contentRules.sets.exceptionOf.${kind}`), exceptions: formatNumber(exceptions) })
}

function RuleRow({ rule }: { rule: StudioPeriodRule }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useKeptOpen(`areas ${rule.id}`)
  const own = useId()
  const { id, points, place, url, title, verdict, why, wanted, is_own: isOwn, question, answer, proof, areas, more_areas: more } = rule
  const wrong = areas.filter((area) => area.wrong + area.missing > 0 || area.proof.some(({ exceptions }) => (exceptions ?? 0) > 0))
  const shown = showsAll ? wrong : wrong.slice(0, AREAS_SHOWN)
  return (
    <tr className="border-t border-border align-top" data-time-rule={id} data-verdict={verdict}>
      <th scope="row" className={`${CELL} w-28 text-start font-normal`}><a href={url} target="_blank" rel="noreferrer noopener" className={LINK} title={place}>{points.length > AREAS_SHOWN ? `${points.slice(0, AREAS_SHOWN).join(', ')} …` : points.length > 0 ? points.join(', ') : place}</a></th>
      <td className={WORDS}>
        {title}
        {wanted !== null && <span className="block text-secondary">{t('studio.contentRules.sets.period.wanted', { what: wanted })}{isOwn && ` ${t('studio.contentRules.sets.holds.isOwn')}`}</span>}
      </td>
      <td className={`${CELL} w-40`}><Verdict verdict={verdict} /></td>
      <td className={WORDS}>
        {question !== null && <span className="block">{question}</span>}
        {answer && <span dir="auto" className="block whitespace-pre-line text-secondary">{[t(`studio.contentRules.sets.says.${answer.says}`), answer.words].filter(Boolean).join('. ')}</span>}
        {why !== null && question === null && <span dir="auto" className="block">{why}</span>}
        {proof.map(({ kind, title: what, count, exceptions }) => (
          <span key={kind} className="block" data-time-proof={kind}>
            {proofLine(t, kind, what, count, exceptions)}
          </span>
        ))}
        {shown.length > 0 && (
          <ul role="list" className="mt-1.5 flex min-w-0 flex-col gap-1.5">
            {shown.map((area, at) => (
              <li key={`${area.runtime} ${area.area}`} dir="auto" className="border-s-2 border-border ps-2 wrap-anywhere" data-time-area={area.area}>
                <span id={`${own}-${at}`} className="font-medium">{t('studio.contentRules.where.runtimeArea', { name: area.runtime, area: area.area })}</span>
                {area.wrong > 0 && <span className="block">{t('studio.contentRules.sets.time.wrongDay', { dates: formatList([...area.wrong_days.slice(0, DAYS_SHOWN).map(day), ...(area.wrong > DAYS_SHOWN ? [t('studio.contentRules.sets.laws.more', { count: area.wrong - DAYS_SHOWN, number: formatNumber(area.wrong - DAYS_SHOWN) })] : [])]) })}{area.words !== null && ` ${t('studio.contentRules.sets.period.itWas', { what: area.words })}.`}</span>}
                {area.missing > 0 && <span className="block">{t('studio.contentRules.sets.time.nobodyTold', { count: area.missing, number: formatNumber(area.missing) })}</span>}
                {area.changed && <span className="block text-secondary">{t(area.changed.by === null ? 'studio.contentRules.sets.period.changed' : 'studio.contentRules.sets.period.changedBy', { date: formatDateTime(area.changed.at), name: area.changed.by ?? '', how: t(`studio.contentRules.sets.period.how.${area.changed.how}`) })}</span>}
                {area.evidence !== null && <a href={area.evidence} target="_blank" rel="noopener noreferrer" aria-describedby={`${own}-${at}`} className={LINK} data-time-evidence="">{t('studio.contentRules.sets.period.evidence')}</a>}
              </li>
            ))}
          </ul>
        )}
        {wrong.length > AREAS_SHOWN && <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className={`${LINK} min-h-9`} data-time-more-areas="">{showsAll ? t('studio.contentRules.sets.time.fewerAreas') : t('studio.contentRules.sets.time.showsAreas', { count: wrong.length - AREAS_SHOWN, number: formatNumber(wrong.length - AREAS_SHOWN) })}</button>}
        {more > 0 && wrong.length === areas.length && <span className="block text-secondary">{t('studio.contentRules.sets.time.moreAreas', { count: more, number: formatNumber(more) })}</span>}
      </td>
    </tr>
  )
}

// ── the areas and the versions ───────────────────────────────────────────────

const LINES = 50

/** What people asked about their own data. Who they were is known in the area alone. */
function Requests({ requests: { count, late, open, list, more, untold } }: { requests: StudioPeriodRequests }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useKeptOpen('requests')
  const name = t('studio.contentRules.sets.period.requests')
  const words = (key: string, of: number) => t(`studio.contentRules.sets.period.request.${key}`, { count: of, number: formatNumber(of) })
  return (
    <Card title={name} name="time-requests">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.sets.period.requestsAbout')}</p>
      <p className="text-label-sm" data-time-requests={count} data-late={late}>{count === 0 ? t('studio.contentRules.sets.period.request.none') : [words('count', count), words('lateCount', late), words('openCount', open)].join(' ')}</p>
      {count > 0 && (
        <Table name={name} heads={[t('studio.contentRules.sets.period.request.name'), t('studio.contentRules.sets.period.csv.came'), t('studio.contentRules.sets.period.csv.due'), t('studio.contentRules.sets.period.csv.request.answered'), t('studio.contentRules.sets.period.csv.done')]}>
          {(showsAll ? list : list.slice(0, LINES)).map((one) => (
            <tr key={`${one.runtime} ${one.area} ${one.number}`} className="border-t border-border align-top" data-time-request={one.number} data-late={one.late}>
              <th scope="row" dir="auto" className={`${WORDS} text-start font-normal`}>
                {t('studio.contentRules.sets.period.request.number', { number: one.number, what: t(`studio.contentRules.sets.request.what.${one.what}`) })}
                <span className="block text-secondary">{t('studio.contentRules.where.runtimeArea', { name: one.runtime, area: one.area })}</span>
              </th>
              <td className={WORDS}>{day(one.came)}</td>
              <td className={WORDS}>{day(one.due)}</td>
              <td className={WORDS}>
                {one.late && <span className={`${BADGE} bg-destructive-tint text-destructive`}>{t('studio.contentRules.sets.period.request.late')}</span>}
                {(one.answered !== null || !one.late) && <span className="block">{one.answered === null ? t('studio.contentRules.sets.period.request.open') : day(one.answered)}</span>}
                {one.answer !== null && <span className="block text-secondary">{t(`studio.contentRules.sets.request.answer.${one.answer}`)}</span>}
              </td>
              <td className={WORDS}>{one.done !== null && day(one.done)}</td>
            </tr>
          ))}
        </Table>
      )}
      {list.length > LINES && <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className={`${LINK} min-h-9 self-start text-label-sm`} data-time-all-requests="">{t(showsAll ? 'studio.contentRules.sets.period.request.showFewer' : 'studio.contentRules.sets.period.request.showAll', { number: formatNumber(list.length) })}</button>}
      {more > 0 && <p className="text-label-sm text-secondary">{words('more', more)}</p>}
      {untold > 0 && <p className="text-label-sm text-secondary">{words('untold', untold)}</p>}
    </Card>
  )
}

function Areas({ report: { areas } }: { report: StudioRulesPeriod }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useKeptOpen('areas')
  // a hole in the days is what somebody looks for
  const inOrder = areas.toSorted((a, b) => Number(b.missing.length > 0) - Number(a.missing.length > 0))
  const name = t('studio.contentRules.sets.time.areas')
  return (
    <Card title={name} name="time-areas">
      {areas.length === 0 ? <p className="text-label-sm">{t('studio.contentRules.sets.period.why.no_area')}</p> : (
        <Table name={name} wide={false} heads={[t('studio.contentRules.where.area'), t('studio.contentRules.sets.time.told'), t('studio.contentRules.sets.period.missing')]}>
          {(showsAll ? inOrder : inOrder.slice(0, LINES)).map((area) => (
            <tr key={`${area.runtime.id} ${area.area}`} className="border-t border-border align-top" data-time-days={area.area}>
              <th scope="row" dir="auto" className={`${WORDS} text-start font-normal`}>
                {t('studio.contentRules.where.runtimeArea', { name: area.runtime.name, area: area.area })}{!area.is_there && <span className="block text-secondary">{t('studio.contentRules.sets.period.gone')}</span>}
                {area.evidence !== null && <a href={area.evidence} target="_blank" rel="noopener noreferrer" className={`${LINK} block`}>{t('studio.contentRules.sets.period.evidence')}</a>}
              </th>
              <td className={`${CELL} tabular-nums`}>{formatNumber(area.days)}</td>
              <td className={WORDS} data-time-missing={area.missing.length}>
                {area.kept_back ? t('studio.contentRules.sets.proofState.kept_back') : area.missing.length === 0 ? t('studio.contentRules.sets.period.noneMissing')
                  : <>{area.missing.slice(0, DAYS_SHOWN).map(({ from, to }) => <span key={from} className="block">{from === to ? day(from) : t('studio.contentRules.sets.period.time', { from: day(from), to: day(to) })}</span>)}{area.missing.length > DAYS_SHOWN && <span className="block">{t('studio.contentRules.sets.period.moreTimes', { count: area.missing.length - DAYS_SHOWN, number: formatNumber(area.missing.length - DAYS_SHOWN) })}</span>}</>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {areas.length > LINES && <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className={`${LINK} min-h-9 self-start text-label-sm`} data-time-all-areas="">{t(showsAll ? 'studio.contentRules.sets.fewerAreas' : 'studio.contentRules.sets.allAreas', { number: formatNumber(areas.length) })}</button>}
    </Card>
  )
}

function Versions({ report: { versions } }: { report: StudioRulesPeriod }) {
  const { t } = useTranslation()
  return (
    <Card title={t('studio.contentRules.sets.time.versions')} name="time-versions">
      <ul role="list" className="flex min-w-0 flex-col gap-3 text-label-sm">
        {versions.map((one) => (
          <li key={one.number} dir="auto" className="min-w-0 wrap-anywhere" data-time-version={one.number}>
            <span className="font-medium">{t('studio.contentRules.versions.name', { number: one.number })}</span>
            <span className="block">{t('studio.contentRules.sets.time.versionLine', { time: formatDateTime(one.signed_at), name: one.approved_by ?? t('studio.releases.somebody') })}</span>
            {one.reason && <span className="block text-secondary">{t('studio.contentRules.newest.why', { words: one.reason })}</span>}
          </li>
        ))}
      </ul>
    </Card>
  )
}
