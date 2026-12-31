/** The bar of days (RDY-8): one line for each day of UTC. A day with a break has another colour and a mark below, and whoever does not see the bar hears it in one sentence. */
import { useTranslation } from 'react-i18next'
import type { StudioHostedWatch } from '@nexgile/platform-client'
import { type DayLook, dayLook, daysWords, dayWords } from './words'

const LOOKS: Readonly<Record<DayLook, string>> = { good: 'bg-success-solid', break: 'bg-info-solid', apart: 'border border-info-solid bg-info-tint', none: 'border border-border bg-sunken' }
const LEGEND: Readonly<Record<DayLook, string>> = { good: 'studio.hosted.legend.good', break: 'studio.hosted.legend.break', apart: 'studio.hosted.legend.apart', none: 'studio.hosted.legend.none' }

export function Days({ days, legend = false }: { days: StudioHostedWatch['days']; /** What each colour means stands below. */ legend?: boolean }) {
  const { t } = useTranslation()
  const looks = days.map(dayLook)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div role="img" aria-label={daysWords(t, days)} className={`flex min-w-0 ${days.length > 60 ? 'gap-px sm:gap-0.5' : 'gap-0.5'}`} data-hosted-days={days.length}>
        {days.map((day, i) => (
          <span key={day.day} title={dayWords(t, day)} className="flex min-w-0 flex-1 flex-col items-center gap-1" data-day={day.day} data-day-look={looks[i]}>
            <span className={`h-8 w-full rounded-[2px] ${LOOKS[looks[i]!]}`} />
            <span className={`size-1 rounded-full ${looks[i] === 'break' ? 'bg-info-solid' : ''}`} />
          </span>
        ))}
      </div>
      {legend && (
        <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm text-secondary">
          {(['good', 'break', 'apart', 'none'] as const).filter((look) => looks.includes(look)).map((look) => (
            <li key={look} className="flex items-center gap-1.5"><span aria-hidden="true" className={`h-3 w-1.5 shrink-0 rounded-[2px] ${LOOKS[look]}`} />{t(LEGEND[look])}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
