/** What stands beside the marks of a round: the daily sample of the same agents, or another round. */
import { useId, useState } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { shortDayIn } from '../../ui/time.ts'
import { scoreIn } from '../words.ts'
import type { RoundPage } from './words.ts'

/** From so many on, somebody looks for one by its name. */
const LISTED = 50

export function CompareWith({ area, page: { round, beside }, pathOf }: { area: string; page: RoundPage; /** Null: the daily sample. */ pathOf(other: string | null): string }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const id = useId()
  const [search, setSearch] = useState('')
  const all = useAnswer('quality_rounds.list', { params: { area }, query: { limit: LISTED } }).data
  const isLong = all?.next != null
  const found = useAnswer('quality_rounds.list', { params: { area }, query: { limit: LISTED, search } }, { waits: search === '' })
  const listed = ((search === '' ? all : found.data)?.rounds ?? []).filter((one) => one.id !== round.id)
  const { sample, round: other } = beside
  const options = [...(other && !listed.some((one) => one.id === other.id) ? [other] : []), ...listed]
  return (
    <div data-compare className="mt-3 text-label">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 max-w-full flex-[0_1_20rem]">
          <label htmlFor={id} className="mb-1 block text-secondary">{t('rounds.with')}</label>
          <select id={id} value={other?.id ?? ''} onChange={(event) => address.go(pathOf(event.target.value === '' ? null : event.target.value), { replace: true, isByPerson: false })} className={FIELD}>
            <option value="">{t('rounds.with.sample', { count: sample.days })}</option>
            {options.map((one) => (
              <option key={one.id} value={one.id}>
                {visible(one.name)} · {shortDayIn(language, one.askedAt.slice(0, 10))}
              </option>
            ))}
          </select>
        </div>
        {isLong && (
          <div className="min-w-0 max-w-full flex-[0_1_16rem]">
            <label htmlFor={`${id}-search`} className="mb-1 block text-secondary">{t('rounds.with.search')}</label>
            <input id={`${id}-search`} type="search" value={search} maxLength={200} autoComplete="off" onChange={(event) => setSearch(event.target.value)} className={FIELD} />
          </div>
        )}
      </div>
      <p className="mt-2">
        {other === null
          ? sample.average === null ? t('rounds.with.sample.none', { count: sample.days }) : t('rounds.with.sample.is', { score: scoreIn(language, sample.average), count: sample.judged })
          : other.average === null ? t('rounds.with.round.none') : (
            <>
              {t('rounds.with.round.is', { score: scoreIn(language, other.average), count: other.judged, low: other.low })}{' '}
              {other.both.pieces > 0 && other.both.average !== null && other.both.other !== null && t('rounds.with.both', { count: other.both.pieces, here: scoreIn(language, other.both.average), there: scoreIn(language, other.both.other) })}
            </>
          )}
      </p>
    </div>
  )
}
