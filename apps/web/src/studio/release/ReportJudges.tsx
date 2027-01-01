/** What the judges said in the tests of a version (QUA-1): how many answers were good, the average on the scale, what it cost, and the reasons of the bad ones. */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StudioTestReport } from '@nexgile/platform-client'
import { formatNumber, formatPercent } from '../../format'
import { useGap } from '../gaps'
import { dollars } from '../runtimes/runtime-words'
import { SUMMARY } from './parts'
import { percentWords } from './words'

/** A result on a scale of which the report knows only the ends: "3 of 4", "85 %", "No". */
function onScale(t: TFunction, result: number, { least, most }: { least: number; most: number }): string {
  if (least === 0 && most === 1) return t(result === 1 ? 'studio.judges.result.yes' : 'studio.judges.result.no')
  return most === 100 ? formatPercent(result) : t('studio.releases.report.judges.of', { number: formatNumber(result), most: formatNumber(most) })
}

/** An average on its scale, short enough for a table: "4.7", "97 %". The best result of a scale stands in its title. */
export const pointsOf = (t: TFunction, average: number | null, { least, most }: { least: number; most: number }): string =>
  average === null ? t('studio.releases.report.judges.dash') : least === 0 && most === 1 ? formatPercent(Math.round(average * 100)) : most === 100 ? formatPercent(Math.round(average)) : formatNumber(Math.round(average * 10) / 10)

export function ReportJudges({ orgId, report: { judges, notGood, allNotGood = notGood.length, counts: { locked, rows = 0 } } }: { orgId: string; report: Pick<StudioTestReport, 'judges' | 'notGood' | 'allNotGood' | 'counts'> }) {
  const { t } = useTranslation()
  if (!useGap('qua', orgId) || judges.length === 0) return null
  const none = t('studio.releases.report.judges.dash')
  const head = 'px-2 py-1 text-end font-medium'
  const cell = 'px-2 py-1 text-end align-top'
  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-1" data-report-judges={judges.length}>
      <table className="w-full text-label-sm tabular-nums">
        <caption className="pb-1 text-start font-medium">{t('studio.releases.report.judges.caption')}</caption>
        <thead>
          <tr className="border-b border-border text-secondary">
            <th scope="col" className="py-1 pe-2 text-start font-medium">{t('studio.releases.report.judges.judge')}</th>
            <th scope="col" className={head}>{t('studio.releases.report.judges.good')}</th>
            <th scope="col" className={head}>{t('studio.releases.report.judges.average')}</th>
            <th scope="col" className="py-1 ps-2 text-end font-medium">{t('studio.releases.report.judges.cost')}</th>
          </tr>
        </thead>
        <tbody>
          {judges.map(({ title, version, judged, good, none: without, average, least, most, asksModel, costUsd }, index) => (
            <tr key={index} className="border-b border-border last:border-b-0" data-report-judge={title}>
              <th scope="row" dir="auto" className="py-1 pe-2 text-start align-top font-normal wrap-anywhere">{version === null ? title : t('studio.releases.report.judges.version', { title, version })}</th>
              <td className={cell}>
                {judged === 0 ? none : t('studio.releases.report.judges.goodOf', { good: formatNumber(good), number: formatNumber(judged), percent: percentWords(Math.floor((good / judged) * 1000) / 10) })}
                {without > 0 && <span className="block text-secondary">{t('studio.releases.report.judges.none', { count: without, number: formatNumber(without) })}</span>}
              </td>
              <td className={cell}>{average === null || (least === 0 && most === 1) ? none : onScale(t, average, { least, most })}</td>
              <td className="py-1 ps-2 text-end align-top">{!asksModel ? t('studio.releases.report.judges.program') : costUsd === null ? t('studio.releases.report.judges.costUnknown') : dollars(costUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {locked + rows > 0 && <p className="text-label-sm text-secondary">{t(rows === 0 ? 'studio.releases.report.judges.locked' : 'studio.releases.report.judges.outside')}</p>}
      {notGood.length > 0 && (
        <details data-report-not-good={allNotGood}>
          <summary className={SUMMARY}>{t('studio.releases.report.judges.notGood', { count: allNotGood, number: formatNumber(allNotGood) })}</summary>
          <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1.5 text-label-sm">
            {notGood.map(({ caseId, caseTitle, judge, result, reason, ...scale }, index) => (
              <li key={index} dir="auto" className="min-w-0 wrap-anywhere" data-not-good-case={caseId}>
                <span className="font-medium">{caseTitle}</span> {t(result === null ? 'studio.releases.report.judges.saidNothing' : 'studio.releases.report.judges.said', { judge, result: result === null ? '' : onScale(t, result, scale) })}
                <span className="block text-secondary">{reason}</span>
              </li>
            ))}
            {allNotGood > notGood.length && <li className="text-secondary">{t('studio.asFile.more', { count: allNotGood - notGood.length, number: formatNumber(allNotGood - notGood.length) })}</li>}
          </ul>
        </details>
      )}
    </div>
  )
}
