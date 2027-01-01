/** In which variants of its decision table a test went wrong (STP-2, docs/agents/decision-tables.md#variants-for-a-region-a-customer-or-a-plan): one table with each of them and the first reason. */
import { useTranslation } from 'react-i18next'
import type { StudioTestReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SUMMARY } from './parts'

type Variants = NonNullable<StudioTestReport['notPassed'][number]['variants']>

export function ReportVariants({ name, all, wrong }: Variants & { name: string }) {
  const { t } = useTranslation()
  return (
    <details className="text-label-sm" open={wrong.length <= 10 || undefined} data-variants-wrong={wrong.length}>
      <summary className={SUMMARY}>{t('studio.releases.report.variants.wrong', { count: all, wrong: formatNumber(wrong.length), number: formatNumber(all) })}</summary>
      <div className="mt-1 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label={t('studio.releases.report.variants.table', { name })}>
        <table className="w-full max-w-2xl tabular-nums">
          <thead>
            <tr className="border-b border-border text-secondary">
              <th scope="col" className="py-1 pe-2 text-start font-medium">{t('studio.releases.report.variants.variant')}</th>
              <th scope="col" className="px-2 py-1 text-end font-medium">{t('studio.releases.report.variants.passed')}</th>
              <th scope="col" className="px-2 py-1 text-start font-medium">{t('studio.releases.report.variants.why')}</th>
            </tr>
          </thead>
          <tbody>
            {wrong.map(({ id, title, passed, runs, why }) => (
              <tr key={id} className="border-b border-border last:border-b-0" data-variant={id}>
                <th scope="row" dir="auto" className="py-1 pe-2 text-start align-top font-medium"><span className="block w-fit max-w-60 wrap-break-word">{title ?? (id === 'basis' ? t('studio.tables.variants.basis') : id)}</span></th>
                <td className="px-2 py-1 text-end align-top whitespace-nowrap">{t('studio.releases.report.variants.times', { passed: formatNumber(passed), runs: formatNumber(runs) })}</td>
                <td dir="auto" className="min-w-48 px-2 py-1 align-top text-secondary wrap-anywhere">{why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
