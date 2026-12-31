/**
 * One test report of a project (QUA-6): how the tests of a version came out, which of them began to fail or to pass since the version before,
 * and the report itself while Studio keeps it.
 */
import { useCallback, useEffect, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_RELEASE_LIMITS, type StudioTrendDetails } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { statusOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { Card } from '../judges/parts'
import { Report } from '../release/Report'
import { SUMMARY } from '../tests/parts'
import type { TestsPlace } from '../tests/place'
import { useKept } from '../tests/use-kept'
import { keyOfJudge } from './values'
import { costWords, judgeWords, nameWords, rightWords, timeOf } from './words'

interface ReportPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  hrefOf(place: Partial<TestsPlace>): string
  /** Null: the address names none. */
  id: string | null
  /** What the person asked for is on the page, with its heading. */
  onShown(): void
  heading: RefObject<HTMLHeadingElement>
}

/** So many names stand open at first. */
const OPEN = 20

export function ReportPage({ client, params, hrefOf, id, onShown, heading }: ReportPageProps) {
  const { t } = useTranslation()
  const ask = useCallback((signal: AbortSignal) => client.call('studio.testReports.get', { params: { ...params, reportId: id! } }, { signal }), [client, params, id])
  const { value, error, again } = useKept(id === null ? null : ask)
  const isGone = id === null || statusOf(error) === 404
  const isThere = value !== null || isGone
  useEffect(() => {
    if (isThere) onShown()
  }, [isThere, onShown])
  if (isGone) return <h2 ref={heading} tabIndex={-1} className="text-section font-semibold outline-none" data-report-gone="">{t('studio.trend.report.gone')}</h2>
  return (
    <>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.trend.report.reading')} />}
      {value && <OneReport orgId={params.orgId} hrefOf={hrefOf} one={value} heading={heading} />}
    </>
  )
}

function OneReport({ orgId, hrefOf, one, heading }: Pick<ReportPageProps, 'hrefOf'> & { orgId: string; one: StudioTrendDetails; heading: RefObject<HTMLHeadingElement> }) {
  const { t } = useTranslation()
  const { version, read, release, report, tests, wrong, counts, addedAt } = one
  const changes = read?.changes
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1" data-trend-report={version}>
        <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.trend.report.title', { version })}</h2>
        <p className="text-secondary wrap-anywhere">
          {[
            read ? t('studio.trend.report.ran', { time: formatDateTime(read.testedAt) }) : t('studio.trend.report.added', { time: formatDateTime(addedAt) }),
            ...(release ? [t(release.takenBack ? 'studio.trend.report.releaseBack' : 'studio.trend.report.release', { version: release.version })] : []),
            ...(counts ? [] : [t('studio.trend.report.older')]),
          ].join(' ')}
        </p>
      </div>
      {!read && <p data-trend-report-unread="">{t('studio.trend.unread')}</p>}
      {read && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
          <Card name="numbers" title={t('studio.trend.report.numbers')}>
            <dl className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-4 gap-y-1.5 tabular-nums">
              {([
                ['result', t(`studio.trend.result.${read.result}`)], ['right', rightWords(t, read.numbers)], ['cost', costWords(t, read.numbers)],
                ...(read.numbers.ms === null ? [] : [['time', timeOf(t, read.numbers)] as const]),
              ] as const).map(([key, words]) => <div key={key} className="contents"><dt className="text-secondary">{t(`studio.trend.table.${key}`)}</dt><dd data-trend-number={key}>{words}</dd></div>)}
              {read.numbers.judges.map((judge) => <div key={keyOfJudge(judge)} className="contents"><dt dir="auto" className="text-secondary wrap-anywhere">{written(judge.title)}</dt><dd>{judgeWords(t, judge)}</dd></div>)}
            </dl>
          </Card>
          <Card name="changes" title={changes ? t('studio.trend.report.changes', { version: changes.since }) : t('studio.trend.report.first')}>
            {!changes && <p className="text-secondary">{t('studio.trend.report.firstAbout')}</p>}
            {changes?.testsChanged && <p data-trend-other-tests="">{t('studio.trend.report.otherTests', { version: changes.since })}{tests && ` ${t('studio.trend.report.tests', { added: formatNumber(tests.added), removed: formatNumber(tests.removed) })}`}</p>}
            {changes && !tests && <p>{t('studio.trend.tooMany')}</p>}
            {tests && tests.fell.length + tests.rose.length === 0 && <p>{t('studio.trend.report.same')}</p>}
            {tests && (['fell', 'rose'] as const).map((what) => tests[what].length > 0 && <Names key={what} what={what} names={tests[what]} />)}
          </Card>
        </div>
      )}
      {report && <Card name="report" title={t('studio.trend.report.whole')}><Report orgId={orgId} report={report} {...(release && { version: release.version })} onAllow={null} rowHref={({ setId, caseId }) => hrefOf({ set: setId, list: 'ready', search: caseId })} /></Card>}
      {read && !report && (
        <Card name="wrong" title={t('studio.trend.report.wrong')}>
          <p className="text-secondary" data-trend-not-kept="">{t('studio.trend.report.notKept', { number: formatNumber(STUDIO_RELEASE_LIMITS.reports) })}</p>
          {wrong?.length === 0 && <p>{t('studio.trend.report.allRight')}</p>}
          {wrong && wrong.length > 0 && <List names={wrong} />}
        </Card>
      )}
    </>
  )
}

const List = ({ names }: { names: ReadonlyArray<{ id: string; title: string | null }> }) => {
  const { t } = useTranslation()
  return <ul className="flex list-disc flex-col gap-1 ps-6 marker:text-accent">{names.map((one) => <li key={one.id} dir="auto" className="wrap-anywhere" data-trend-test={one.id}>{nameWords(one, t)}</li>)}</ul>
}

function Names({ what, names }: { what: 'fell' | 'rose'; names: ReadonlyArray<{ id: string; title: string | null }> }) {
  const { t } = useTranslation()
  const Icon = what === 'fell' ? TrendingDown : TrendingUp
  return (
    <details open={names.length <= OPEN || undefined} data-trend-changed={what}>
      <summary className={SUMMARY}><span><Icon aria-hidden="true" className={`me-1.5 inline size-4 ${what === 'fell' ? 'text-destructive' : 'text-[color:var(--success-text)]'}`} />{t(`studio.trend.${what}.title`, { count: names.length, number: formatNumber(names.length) })}</span></summary>
      <div className="mt-1.5"><List names={names} /></div>
    </details>
  )
}
