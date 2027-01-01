/**
 * "All numbers, and what they mean" of Settings > Benefit (CTL-11): every number of agents beside that of people in the same repositories, with one sentence
 * that says what is counted and one that says what it does not show. The guide says the same at length.
 */
import { Fragment, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BENEFIT_LIMITS, type BenefitReport } from '@nexgile/platform-client'
import { usd } from '../budgets/model'
import { formatNumber } from '../format'
import { guidePath } from '../guides/guides'
import { None } from './LinesCard'
import { CARD } from './looks'
import { lastUsed, shareOfAll, shareWords, timeWords } from './model'

const HEAD = 'px-3 py-2 font-medium'
const CELL = 'px-3 py-2.5 align-top'
/** On a phone the sentences stand below the numbers. */
const WIDE_ONLY = '@max-3xl:hidden'

export function MeaningCard({ report, isPersonal }: { report: BenefitReport; isPersonal: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { agents, people } = report
  const said = (n: number | undefined) => (n === undefined ? none : formatNumber(n, { locale }))
  const none = <None />
  const used = lastUsed(report)
  const share = (value: NonNullable<BenefitReport['people']>['changed'] | undefined): ReactNode => (value ? shareWords(value, locale, t) ?? none : none)
  const time = (minutes: number | null | undefined): ReactNode => (minutes == null ? none : timeWords(minutes, locale, t))
  // `both`: one number that is not of agents or of people alone
  const rows: Array<{ key: string; both?: ReactNode; agents?: ReactNode; people?: ReactNode }> = [
    { key: 'used', both: used && !isPersonal ? t('web.benefit.of', { n: formatNumber(used.n, { locale }), of: formatNumber(used.of, { locale }) }) : undefined, ...(isPersonal || !used ? { both: none } : {}) },
    { key: 'opened', agents: said(agents?.opened), people: said(people?.opened) },
    { key: 'merged', agents: said(agents?.merged), people: said(people?.merged) },
    { key: 'share', both: agents ? shareWords(shareOfAll(report), locale, t) ?? none : none },
    { key: 'untilMerged', agents: time(agents?.minutesToMerge), people: time(people?.minutesToMerge) },
    { key: 'changed', agents: share(agents?.changed), people: share(people?.changed) },
    { key: 'takenBack', agents: share(agents?.takenBack), people: share(people?.takenBack) },
    { key: 'cost', agents: agents?.usdForEach == null ? none : usd(agents.usdForEach, locale, t), people: none },
    { key: 'finished', agents: said(agents?.finished), people: none },
  ]
  const values = { days: formatNumber(BENEFIT_LIMITS.backDays, { locale }) }
  return (
    <section aria-labelledby={id} className={`@container ${CARD} gap-3 text-label-sm`} data-benefit-meaning="">
      <h2 id={id} className="text-label font-semibold">{t('web.benefit.meaning.title')}</h2>
      <p className="text-secondary" data-benefit-compared={report.repositories}>{report.repositories === 0 ? t('web.benefit.meaning.comparedNone') : t('web.benefit.meaning.compared', { count: report.repositories, number: formatNumber(report.repositories, { locale }) })}</p>
      <div className="relative overflow-x-auto" role="region" aria-labelledby={id} tabIndex={0}>
        <table className="w-full border-collapse text-left">
          <thead className="text-secondary">
            <tr>
              <th scope="col" className={HEAD}>{t('web.benefit.meaning.number')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.benefit.byAgents')}</th>
              <th scope="col" className={`${HEAD} text-right`}>{t('web.benefit.byPeople')}</th>
              <th scope="col" className={`${HEAD} ${WIDE_ONLY}`}>{t('web.benefit.meaning.counted')}</th>
              <th scope="col" className={`${HEAD} ${WIDE_ONLY}`}>{t('web.benefit.meaning.notShown')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.filter((row) => !(isPersonal && row.key === 'used')).map((row) => {
              const means = t(`web.benefit.means.${row.key}`, values)
              const not = t(`web.benefit.not.${row.key}`)
              return (
                <Fragment key={row.key}>
                  <tr className="border-t border-border" data-benefit-number={row.key}>
                    <th scope="row" className={`${CELL} font-medium @max-3xl:pb-1`}>{t(`web.benefit.number.${row.key}`, values)}</th>
                    {row.both !== undefined ? <td colSpan={2} className={`${CELL} text-center tabular-nums whitespace-nowrap`} data-benefit-both="">{row.both}</td> : (
                      <>
                        <td className={`${CELL} text-right tabular-nums whitespace-nowrap`} data-benefit-agents="">{row.agents}</td>
                        <td className={`${CELL} text-right tabular-nums whitespace-nowrap`} data-benefit-people="">{row.people}</td>
                      </>
                    )}
                    <td className={`${CELL} ${WIDE_ONLY}`}>{means}</td>
                    <td className={`${CELL} ${WIDE_ONLY} text-secondary`}>{not}</td>
                  </tr>
                  <tr className="hidden @max-3xl:table-row" data-benefit-narrow={row.key}><td colSpan={3} className="px-3 pb-2.5 text-secondary">{means} {not}</td></tr>
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-secondary">
        {t('web.benefit.meaning.guide')}{' '}
        <a href={guidePath('benefit')} target="_blank" rel="noreferrer noopener" className="rounded-sm text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-benefit-guide="">{t('web.benefit.meaning.guideLink')}</a>
      </p>
    </section>
  )
}
