/**
 * What the judges found in this version beside the active one (EVA-2, docs/agents/judges.md): new critical findings stand before every average, because a good average can hide one bad
 * answer. One critical finding holds the release, until a second person says why it may go out all the same.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioJudgeBeside, StudioTestReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useGap } from '../gaps'
import { BADGE } from '../judges/parts'
import { SeverityMark } from '../judges/Severity'
import { SUMMARY } from './parts'
import { pointsOf } from './ReportJudges'

type Found = StudioJudgeBeside['found'][number]
const PANEL = 'flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-raised p-4 sm:p-5'

/** What the page says first: nobody has to read a table to learn why a release waits. */
function stateOf({ rules, beside }: Pick<StudioTestReport, 'rules' | 'beside'>) {
  const outcome = rules.find(({ rule }) => rule === 'no_critical')?.outcome
  const critical = (beside ?? []).flatMap(({ counts }) => counts.filter(({ severity }) => severity === 'critical'))
  const sum = (some: typeof critical) => some.reduce((all, { cases }) => all + cases, 0)
  return { outcome, all: sum(critical), isNew: sum(critical.filter((one) => one.isNew === true)) }
}
/** A rule that is broken by a locked case or a real run (EVA-6) alone has no finding that the page could show. */
function useHeadline(report: Pick<StudioTestReport, 'rules' | 'beside' | 'counts'>): string {
  const { t } = useTranslation()
  const { outcome, all, isNew } = stateOf(report)
  if (outcome === 'held' || outcome === undefined) return t('studio.releases.beside.nothingCritical')
  if (outcome === 'excused') return t('studio.releases.beside.excused')
  if (all === 0) return t(report.counts.rows ? 'studio.releases.beside.holdsOutside' : 'studio.releases.beside.holdsLocked')
  return isNew > 0 ? t('studio.releases.beside.holdsNew', { count: isNew, number: formatNumber(isNew) }) : t('studio.releases.beside.holds', { count: all, number: formatNumber(all) })
}

function InWhich({ found: { caseTitle, runs, of } }: { found: Pick<Found, 'caseTitle' | 'runs' | 'of'> }) {
  const { t } = useTranslation()
  return <>{t('studio.releases.beside.inCase', { title: caseTitle })} {t('studio.releases.beside.inRuns', { count: of, runs: formatNumber(runs), of: formatNumber(of) })}</>
}

/** Better or worse than the active version. Without a finding, the average says it. */
function Compared({ judge: { counts, average, before } }: { judge: StudioJudgeBeside }) {
  const { t } = useTranslation()
  const fresh = counts.filter(({ isNew }) => isNew !== false)
  const old = counts.filter(({ isNew }) => isNew === false)
  if (fresh.length + old.length > 0) {
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {[...fresh, ...old].map(({ severity, cases, isNew }) => (
          <span key={`${severity}-${isNew}`} className="inline-flex items-center gap-1.5" data-found={severity} data-new={isNew ?? undefined}>
            <SeverityMark severity={severity} />
            {t(isNew === null ? 'studio.releases.beside.found' : isNew ? 'studio.releases.beside.new' : 'studio.releases.beside.asBefore', { count: cases, number: formatNumber(cases) })}
          </span>
        ))}
      </span>
    )
  }
  const change = average === null || before === null || before.average === null ? 0 : average - before.average
  if (change === 0) return <span className="text-secondary">{t('studio.releases.beside.nothing')}</span>
  return change > 0
    ? <span className={`${BADGE} bg-success-tint text-[color:var(--success-text)]`} data-compared="better">{t('studio.releases.beside.better')}</span>
    : <span className={`${BADGE} bg-sunken text-secondary`} data-compared="worse">{t('studio.releases.beside.worse')}</span>
}

export interface BesideProps {
  orgId: string
  report: Pick<StudioTestReport, 'id' | 'beside' | 'rules' | 'comparedWith' | 'counts'>
  /** Of this version. */
  version: string
  /** Opens the form in which a second person says why. Null: this person may not. */
  onAllow: (() => void) | null
  /** What stands beside it: how bad each result is. */
  aside?: ReactNode
}

/** The places of a page to which its buttons lead. */
export const foundId = (reportId: string): string => `found-${reportId}`

function openFound(reportId: string): void {
  const place = document.getElementById(foundId(reportId))
  if (!(place instanceof HTMLDetailsElement)) return
  place.open = true
  const first = place.querySelector<HTMLElement>('[data-found-one]')
  first?.focus({ preventScroll: true })
  first?.scrollIntoView({ block: 'center' })
}

/** Nothing where no judge says how bad its results are: such a report is shown as it always was. */
export function Beside({ orgId, report, version, onAllow, aside }: BesideProps) {
  const { t } = useTranslation()
  const id = useId()
  const headline = useHeadline(report)
  if (!useGap('qua', orgId) || report.beside === null || report.beside.length === 0) return null
  const { beside, comparedWith } = report
  const { outcome } = stateOf(report)
  // the tests of a release that is at work already ran once more, and two columns with the same number would say nothing
  const isAgain = comparedWith?.version === version
  const isHeld = outcome === 'broken'
  const worst = beside.flatMap(({ title, least, most, found }) => found.map((one) => ({ title, least, most, one }))).find(({ one }) => one.severity === 'critical')
  const head = 'px-2 py-1.5 text-end font-medium'
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-beside={isHeld ? 'held' : 'fine'}>
      <h3 id={id} className="text-title font-semibold wrap-anywhere">{isAgain ? t('studio.releases.beside.titleAgain', { version }) : comparedWith ? t('studio.releases.beside.title', { version, before: comparedWith.version }) : t('studio.releases.beside.titleFirst', { version })}</h3>
      <div className={aside ? 'grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]' : 'min-w-0'}>
        <div className={PANEL}>
          <p className="flex min-w-0 flex-wrap items-center gap-2 font-semibold" data-beside-says={outcome}>{outcome !== 'held' && outcome !== undefined && <SeverityMark severity="critical" />}<span className="min-w-0 wrap-anywhere">{headline}</span></p>
          {worst && (
            <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-sunken px-4 py-3" data-worst={worst.one.caseId}>
              <p dir="auto" className="wrap-anywhere"><strong className="font-semibold">{worst.title}</strong> <InWhich found={worst.one} /></p>
              <p dir="auto" className="text-label-sm wrap-anywhere">{worst.one.reason}</p>
            </div>
          )}
          <div className="min-w-0 overflow-x-auto" tabIndex={0} role="group" aria-labelledby={id}>
            <table className="w-full text-label-sm tabular-nums">
              <thead>
                <tr className="border-b border-border text-secondary">
                  <th scope="col" className="py-1.5 pe-2 text-start font-medium">{t('studio.releases.report.judges.judge')}</th>
                  {comparedWith && <th scope="col" className={head}>{isAgain ? t('studio.releases.beside.then') : comparedWith.version}</th>}
                  <th scope="col" className={head}>{isAgain ? t('studio.releases.beside.now') : version}</th>
                  <th scope="col" className="py-1.5 ps-4 text-start font-medium">{t('studio.releases.beside.findings')}</th>
                </tr>
              </thead>
              <tbody>
                {beside.map((judge, index) => {
                  const { title, average, before } = judge
                  const isBetter = average !== null && before !== null && before.average !== null && average > before.average
                  return (
                    <tr key={index} className="border-b border-border last:border-b-0" data-beside-judge={title}>
                      <th scope="row" dir="auto" className="py-2 pe-2 text-start align-top font-normal wrap-anywhere">{title}</th>
                      {comparedWith && <td className="px-2 py-2 text-end align-top">{pointsOf(t, before?.average ?? null, judge)}</td>}
                      <td className={`px-2 py-2 text-end align-top ${isBetter ? 'font-semibold' : ''}`}>{pointsOf(t, average, judge)}</td>
                      <td className="py-2 ps-4 align-top"><Compared judge={judge} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {report.counts.locked + (report.counts.rows ?? 0) > 0 && <p className="text-label-sm text-secondary">{t(report.counts.rows ? 'studio.releases.report.judges.outside' : 'studio.releases.report.judges.locked')}</p>}
          {(worst || isHeld) && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              {worst && <SecondaryButton onClick={() => openFound(report.id)} data-open-finding="">{t('studio.releases.beside.open')}</SecondaryButton>}
              {isHeld && onAllow && <SecondaryButton onClick={onAllow} data-release-all-the-same="">{t('studio.releases.beside.allTheSame')}</SecondaryButton>}
              {isHeld && <span className="min-w-0 text-label-sm text-secondary">{t(onAllow ? 'studio.releases.beside.needs' : 'studio.releases.beside.needsOther')}</span>}
            </div>
          )}
        </div>
        {aside}
      </div>
    </section>
  )
}

/** Each finding with its reason, in the report. The ones that are critical and new stand first. */
export function FoundList({ orgId, report: { id, beside } }: { orgId: string; report: Pick<StudioTestReport, 'id' | 'beside'> }) {
  const { t } = useTranslation()
  if (!useGap('qua', orgId) || beside === null) return null
  const all = beside.reduce((sum, { counts }) => sum + counts.reduce((some, { cases }) => some + cases, 0), 0)
  if (all === 0) return null
  const order = ['critical', 'high', 'medium', 'low']
  const shown = beside.flatMap(({ title, found }) => found.map((one) => ({ title, one }))).sort((a, b) => order.indexOf(a.one.severity) - order.indexOf(b.one.severity) || Number(b.one.isNew !== false) - Number(a.one.isNew !== false))
  return (
    <details id={foundId(id)} data-found-list={all}>
      <summary className={SUMMARY}>{t('studio.releases.beside.list', { count: all, number: formatNumber(all) })}</summary>
      <ul role="list" className="mt-1 flex min-w-0 flex-col gap-2 text-label-sm">
        {shown.map(({ title, one }, index) => (
          <li key={index} tabIndex={-1} className="flex min-w-0 flex-col gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" data-found-one={one.caseId} data-found-severity={one.severity}>
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><SeverityMark severity={one.severity} /><span dir="auto" className="min-w-0 font-medium wrap-anywhere">{title}</span>{one.isNew === true && <span className="text-secondary">{t('studio.releases.beside.isNew')}</span>}</span>
            <span dir="auto" className="wrap-anywhere"><InWhich found={one} /></span>
            <span dir="auto" className="text-secondary wrap-anywhere">{one.reason}</span>
          </li>
        ))}
        {all > shown.length && <li>{t('studio.releases.beside.more')}</li>}
      </ul>
    </details>
  )
}
