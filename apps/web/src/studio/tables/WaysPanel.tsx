/** What a table can do when several rows fit: all hit policies of the standard, and which one this table has (FLW-4). */
import { useTranslation } from 'react-i18next'
import type { Fits } from '@nexgile/agent-spec/schema'
import { GROUPS } from './ways'

export function WaysPanel({ fits }: { fits: Fits }) {
  const { t } = useTranslation()
  return (
    <dl className="flex min-w-0 flex-col gap-0.5" data-table-ways="">
      {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((group) => {
        const isThis = (GROUPS[group] as readonly Fits[]).includes(fits)
        return (
          <div key={group} className={`grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 rounded-md px-2 py-1 ${isThis ? 'bg-fill-selected' : ''}`} data-way={group} data-is-this={isThis ? '' : undefined}>
            <dt className="font-medium wrap-anywhere">{t(`studio.tables.ways.${group}.name`)}</dt>
            <dd className={isThis ? '' : 'text-secondary'}>{t(`studio.tables.ways.${group}.about`)}{isThis && <span className="sr-only"> {t('studio.tables.ways.isThis')}</span>}</dd>
          </div>
        )
      })}
    </dl>
  )
}
