/** How often people wrote in a theme: one bar for each of the last eight weeks with its number, and the same as a table for screen readers (FDB-2). */
import { useTranslation } from 'react-i18next'
import type { ThemeOften } from '@nexgile/platform-client'
import { activeLanguage, formatDateTimeRange, formatNumber, numberFormat } from '../../../format'
import { barHeights, weekWords } from './model'
import { DeskCard } from './parts'

/** A bar has room for four signs: "1.2K" above it. The number itself is in the title of the bar, and in the table. */
const inShort = (people: number): string => (people < 1_000 ? formatNumber(people) : numberFormat(activeLanguage(), { notation: 'compact', maximumFractionDigits: people < 10_000 ? 1 : 0 }).format(people))

export function HowOften({ often }: { often: ThemeOften }) {
  const { t } = useTranslation()
  const { weeks, people, reports } = often
  const heights = barHeights(often)
  const nameOf = (index: number) => {
    const words = weekWords(index, weeks.length)
    return t(words.key, words.values)
  }
  return (
    <DeskCard id="desk-often" title={t('specs.feedback.desk.often.title')} data-desk-often={String(people)}>
      <div aria-hidden="true">
        <div className="flex h-24 items-end gap-1.5 border-b border-border">
          {weeks.map((week, i) => (
            <div key={week.from} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${formatDateTimeRange(week.from, week.to)}: ${t('specs.feedback.desk.people.all', { count: week.people, n: formatNumber(week.people) })}`} data-desk-week={week.people}>
              <span className={`pb-0.5 text-center text-caption whitespace-nowrap tabular-nums ${week.people === 0 ? 'text-secondary' : ''}`}>{inShort(week.people)}</span>
              {/* the running week is the one to look at; the others say whether it is new */}
              <span className={`block w-full rounded-t-[4px] ${i === weeks.length - 1 ? 'bg-accent' : 'bg-accent/35 forced-colors:bg-[CanvasText]'}`} style={{ height: `${heights[i]! * 0.78}%` }} />
            </div>
          ))}
        </div>
        <div className="flex justify-between gap-2 pt-1 text-caption text-secondary">
          <span>{nameOf(0)}</span>
          <span>{nameOf(weeks.length - 1)}</span>
        </div>
      </div>
      {/* a table takes the width of its words whatever it is told, so what hides it stands around it */}
      <div className="sr-only">
        <table>
          <caption>{t('specs.feedback.desk.often.caption')}</caption>
          <thead><tr><th scope="col">{t('specs.feedback.desk.often.week')}</th><th scope="col">{t('specs.feedback.desk.often.people')}</th></tr></thead>
          <tbody>{weeks.map((week, i) => <tr key={week.from}><th scope="row">{nameOf(i)}</th><td>{formatNumber(week.people)}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="text-label-sm text-secondary" data-desk-often-total="">
        {t('specs.feedback.desk.often.total', { people: t('specs.feedback.desk.people.all', { count: people, n: formatNumber(people) }), reports: t('specs.feedback.desk.often.reports', { count: reports, n: formatNumber(reports) }) })}
      </p>
    </DeskCard>
  )
}
