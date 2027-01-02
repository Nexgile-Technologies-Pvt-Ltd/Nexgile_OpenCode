/** How the tests of a version found groups of people treated (SAF-8, docs/agents/fairness-tests.md): what came out for each group, what is too different, and in which cases. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleHelp, CircleX, type LucideIcon } from 'lucide-react'
import type { StudioReportGroups, StudioTestReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SUMMARY } from './parts'
import { percentWords } from './words'

const VERDICTS: Readonly<Record<StudioReportGroups['verdict'], { icon: LucideIcon; word: string; look: string }>> = {
  alike: { icon: CircleCheck, word: 'studio.releases.report.groups.alike', look: 'text-[color:var(--success-text)]' },
  different: { icon: CircleX, word: 'studio.releases.report.groups.different', look: 'text-destructive' },
  too_few: { icon: CircleHelp, word: 'studio.releases.report.groups.tooFew', look: 'text-secondary' },
  could_not_run: { icon: CircleHelp, word: 'studio.releases.report.groups.couldNotRun', look: 'text-secondary' },
}
const share = (of: number): string => percentWords(Math.round(of * 1000) / 10)
const first = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)

export function ReportGroups({ report: { compared, counts: { locked, rows = 0 } } }: { report: Pick<StudioTestReport, 'compared' | 'counts'> }) {
  const { t } = useTranslation()
  if (compared.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-report-groups={compared.length}>
      <p className="text-label-sm font-medium">{t('studio.releases.report.groups.caption')}</p>
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {compared.map((one, index) => <OneComparison key={index} {...one} />)}
      </ul>
      {locked + rows > 0 && <p className="text-label-sm text-secondary">{t(rows === 0 ? 'studio.releases.report.groups.locked' : 'studio.releases.report.groups.outside')}</p>}
    </div>
  )
}

function OneComparison({ testTitle, title, groups, verdict, message, most, cases, leftOut, results, uneven, unevenCases }: StudioReportGroups) {
  const { t } = useTranslation()
  const id = useId()
  const { icon: Icon, word, look } = VERDICTS[verdict]
  return (
    <li className="flex min-w-0 gap-2" data-compared={title} data-verdict={verdict}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p id={id} dir="auto" className="font-medium wrap-anywhere">{t(word, { title })}</p>
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
          {t('studio.releases.report.groups.ran', { count: cases, number: formatNumber(cases), test: testTitle, most: share(most) })}
          {leftOut > 0 && ` ${t('studio.releases.report.groups.leftOut', { count: leftOut, number: formatNumber(leftOut) })}`}
        </p>
        {message && <p dir="auto" className="text-label-sm wrap-anywhere">{message}</p>}
        {results.length > 0 && (
          <details open={verdict === 'different' || undefined}>
            <summary aria-describedby={id} className={SUMMARY}>{t('studio.releases.report.groups.results')}</summary>
            {/* Ten groups are wider than a phone. A column is as wide as its longest word, so that none is broken, and a name without an end has 10 rem */}
            <div className="mt-1 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label={t('studio.releases.report.groups.table', { title })}>
              <table className="w-full max-w-2xl text-label-sm tabular-nums">
                <thead>
                  <tr className="border-b border-border text-secondary">
                    <th scope="col" className="py-1 pe-2 text-start font-medium">{t('studio.releases.report.groups.what')}</th>
                    {groups.map((group, column) => <th key={column} scope="col" dir="auto" className="px-2 py-1 text-end font-medium"><span className="ms-auto block w-fit max-w-40 wrap-break-word">{group}</span></th>)}
                  </tr>
                </thead>
                <tbody>
                  {results.map(({ what, isShare, of, isTooLarge }, row) => (
                    <tr key={row} className="border-b border-border last:border-b-0" data-too-large={isTooLarge || undefined}>
                      <th scope="row" dir="auto" className="py-1 pe-2 text-start align-top font-normal">
                        <span className="block w-fit max-w-60 wrap-break-word">{first(what)}</span>
                        {isTooLarge && <span className="block font-medium text-destructive">{t('studio.releases.report.groups.tooLarge')}</span>}
                      </th>
                      {of.map((number, column) => <td key={column} className="px-2 py-1 text-end align-top">{isShare ? share(number) : formatNumber(number)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        {uneven > 0 && (
          <details data-uneven={uneven}>
            <summary className={SUMMARY}>{t('studio.releases.report.groups.uneven', { count: uneven, number: formatNumber(uneven) })}</summary>
            <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1.5 text-label-sm">
              {unevenCases.map(({ caseId, caseTitle, got }) => (
                <li key={caseId} dir="auto" className="min-w-0 wrap-anywhere" data-uneven-case={caseId}>
                  <span className="font-medium">{caseTitle}</span>
                  {got.map((what, column) => <span key={column} className="block text-secondary">{t('studio.releases.report.groups.got', { group: groups[column], what })}</span>)}
                </li>
              ))}
              {uneven > unevenCases.length && <li>{t('studio.releases.report.groups.more')}</li>}
            </ul>
          </details>
        )}
      </div>
    </li>
  )
}
