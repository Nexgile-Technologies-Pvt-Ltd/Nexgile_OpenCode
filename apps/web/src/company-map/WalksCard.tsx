/** Below the first steps (PRV-6): the walks that were made through all of it with a made-up company, who made each of them and how it ended. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CARD } from '../cloud/looks'
import { formatNumber } from '../format'
import { CHIP } from './Chips'
import { WALKS } from './walks'

const HEAD = 'py-2 pr-4 text-left text-label-sm font-medium text-secondary'
/** A cell says on a narrow page what its column is: there the rows stand as cards, without the line of the heads. */
const CELL = 'min-w-0 wrap-anywhere max-sm:block sm:py-2 sm:pr-4 sm:align-top'

export function WalksCard() {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} flex min-w-0 flex-col gap-1 p-4`} data-walks="">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id={id} className="text-label-lg font-semibold">{t('companyMap.walks.title')}</h3>
        <span className={`${CHIP} bg-success-tint text-success tabular-nums`}>{t('companyMap.walks.count', { done: formatNumber(WALKS.length), all: formatNumber(WALKS.length) })}</span>
      </div>
      <p className="text-label-sm text-secondary">{t('companyMap.walks.text')}</p>
      <table role="table" className="mt-1 w-full text-label max-sm:block">
        <thead role="rowgroup" className="max-sm:sr-only">
          <tr role="row">
            <th role="columnheader" scope="col" className={`${HEAD} sm:w-[30%]`}>{t('companyMap.walks.walk')}</th>
            <th role="columnheader" scope="col" className={`${HEAD} sm:w-[22%]`}>{t('companyMap.walks.as')}</th>
            <th role="columnheader" scope="col" className={HEAD}>{t('companyMap.walks.ends')}</th>
            <th role="columnheader" scope="col" className={HEAD}><span className="sr-only">{t('companyMap.walks.state')}</span></th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-sm:block">
          {WALKS.map(({ id: walk }) => (
            <tr key={walk} role="row" data-walk={walk} className="border-t border-border max-sm:block max-sm:py-2">
              <th role="rowheader" scope="row" className={`${CELL} text-left font-semibold`}>{t(`companyMap.walks.${walk}.title`)}</th>
              <td role="cell" className={`${CELL} text-secondary`}>{t(`companyMap.walks.${walk}.as`)}</td>
              <td role="cell" className={CELL}>{t(`companyMap.walks.${walk}.ends`)}</td>
              <td role="cell" className={`${CELL} max-sm:pt-1 sm:pr-0 sm:text-right`}><span className={`${CHIP} bg-success-tint text-success`}>{t('companyMap.walks.done')}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
