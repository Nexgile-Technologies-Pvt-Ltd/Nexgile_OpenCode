/** What the report is about: the time, what stands beside it, one or two groupings, and the columns. Each choice is at once in the address and in the table. */
import { type FormEvent, type ReactNode } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { type Asked, BESIDES, type By, byFor, type Column, columnsShown, DAYS, inOrder, isDay, maySeePeople, type Time, TIMES } from '../asked.ts'
import { besideIn, monthIn, monthsFor, type Report } from '../report.ts'
import { UseColumns } from './UseColumns.tsx'

export interface UseBarProps {
  area: AreaOfMe
  asked: Asked
  /** The address asks for people, and this person may not see them: nothing is chosen. */
  isClosed: boolean
  /** The last report: it knows which day it is in the area, and what the area keeps. */
  about: Report | null
  columns: readonly Column[]
  go(more: Partial<Asked>): void
  /** Null: the usual ones. */
  onColumns(columns: readonly Column[] | null): void
}

const NONE = 'none'
const SELECT = `${FIELD} w-auto! max-w-full`

export function UseBar({ area, asked, isClosed, about, columns, go, onColumns }: UseBarProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { time, beside, by, then } = asked
  const month = 'month' in time ? time.month : null
  const choices = byFor(area, asked).filter((one) => one !== 'person' || maySeePeople(area))
  const timeOf = (value: string): Time => {
    if (value === DAYS) return about ? about.days : { from: '', to: '' }
    const name = TIMES.find((one) => one === value)
    return name ? { name } : { month: value }
  }
  const groupBy = (next: By): void => go({ by: next, then: then === next ? (isClosed ? null : by) : then })
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
      <Choice name={t('usage.time')} isUnseen value={'name' in time ? time.name : (month ?? DAYS)} onChoose={(value) => go({ time: timeOf(value) })}>
        {TIMES.map((name) => (
          <option key={name} value={name}>
            {t(`usage.time.${name}`)}
          </option>
        ))}
        <option value={DAYS}>{t('usage.time.days')}</option>
        <optgroup label={t('usage.time.months')}>
          {monthsFor(about?.keptFrom, about?.today, month).map((one) => (
            <option key={one} value={one}>
              {monthIn(language, one)}
            </option>
          ))}
        </optgroup>
      </Choice>
      {'from' in time && <TwoDays key={`${time.from} ${time.to}`} time={time} today={about?.today} onShow={(days) => go({ time: days })} />}
      <Choice name={t('usage.beside')} value={beside} onChoose={(value) => go({ beside: value as Asked['beside'] })}>
        {BESIDES.map((one) => (
          <option key={one} value={one}>
            {besideIn(texts, one, time)}
          </option>
        ))}
      </Choice>
      <Choice name={t('usage.by')} value={isClosed ? '' : by} onChoose={(value) => groupBy(value as By)}>
        {isClosed && <option value="" disabled hidden />}
        {choices.map((one) => (
          <option key={one} value={one}>
            {t(`usage.by.${one}`)}
          </option>
        ))}
      </Choice>
      <Choice name={t('usage.then')} value={then ?? NONE} onChoose={(value) => go({ then: value === NONE ? null : (value as By) })}>
        <option value={NONE}>{t('usage.then.none')}</option>
        {choices.filter((one) => one !== by).map((one) => (
          <option key={one} value={one}>
            {t(`usage.by.${one}`)}
          </option>
        ))}
      </Choice>
      <div className="sm:ms-auto">
        <UseColumns columns={columns} usual={columnsShown(null, about?.hasSaves ?? false)} onChoose={onColumns} />
      </div>
    </div>
  )
}

function Choice({ name, isUnseen = false, value, onChoose, children }: { name: string; isUnseen?: boolean; value: string; onChoose(value: string): void; children: ReactNode }) {
  return (
    <label className="inline-flex max-w-full items-center gap-2">
      <span className={isUnseen ? 'sr-only' : 'shrink-0 text-secondary'}>{name}</span>
      <select className={SELECT} value={value} onChange={(event) => onChoose(event.target.value)}>
        {children}
      </select>
    </label>
  )
}

function TwoDays({ time, today, onShow }: { time: { from: string; to: string }; today: string | undefined; onShow(days: { from: string; to: string }): void }) {
  const { t } = useTexts()
  const show = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const [from, to] = [String(form.get('from')), String(form.get('to'))]
    if (isDay(from) && isDay(to)) onShow(inOrder({ from, to }))
  }
  return (
    <form onSubmit={show} className="flex flex-wrap items-center gap-2">
      {(['from', 'to'] as const).map((name) => (
        <label key={name}>
          <span className="sr-only">{t(`usage.days.${name}`)}</span>
          <input type="date" name={name} required defaultValue={time[name]} max={today} className={SELECT} />
        </label>
      ))}
      <Button type="submit">{t('usage.days.show')}</Button>
    </form>
  )
}
