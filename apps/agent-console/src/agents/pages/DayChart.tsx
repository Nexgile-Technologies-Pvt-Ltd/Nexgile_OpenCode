/** One column for each day. It shows with the mouse what the table below it has in words, so a screen reader hears one sentence and reads the table. */
import { useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { dayIn } from '../../ui/time.ts'
import { linesFor, type Cost } from '../cost.ts'
import { dollarsIn } from '../words.ts'

/** From here on the columns stand closer together. */
const MANY_DAYS = 31

export interface DayChartProps {
  days: readonly string[]
  /** Days without an entry cost nothing. */
  costs: ReadonlyMap<string, Cost>
  onDay(day: string): void
}

export function DayChart({ days, costs, onDay }: DayChartProps) {
  const { t, language } = useTexts()
  const [over, setOver] = useState<string | null>(null)
  const usdOf = (day: string): number => Number(costs.get(day)?.costUsd ?? 0)
  const dearest = days.reduce((best, day) => (usdOf(day) > usdOf(best) ? day : best))
  const lines = linesFor(usdOf(dearest))
  const top = lines.at(-1)! || 1
  const place = over === null ? -1 : days.indexOf(over)
  return (
    <div role="img" aria-label={t('agents.cost.chart', { from: dayIn(language, days[0]!), to: dayIn(language, days.at(-1)!), day: dayIn(language, dearest), amount: dollarsIn(language, String(usdOf(dearest))) })} className="text-label text-secondary">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 pt-3">
        {/* boxes without a height, so that the middle of each text is at its line */}
        <div className="flex h-40 flex-col-reverse justify-between text-end">
          {lines.map((line) => (
            <span key={line} className="flex h-0 items-center justify-end whitespace-nowrap tabular-nums">
              {dollarsIn(language, String(line))}
            </span>
          ))}
        </div>
        <div className="relative h-40" onMouseLeave={() => setOver(null)}>
          <div className="absolute inset-0 flex flex-col-reverse justify-between">
            {lines.map((line) => (
              <div key={line} className={`border-t ${line === 0 ? 'border-control' : 'border-subtle'}`} />
            ))}
          </div>
          <div className={`absolute inset-0 flex ${days.length > MANY_DAYS ? 'gap-px' : 'gap-0.5'}`}>
            {days.map((day) => (
              <div key={day} data-day={day} onMouseEnter={() => setOver(day)} onClick={() => onDay(day)} className="flex min-w-0 flex-1 cursor-pointer items-end justify-center">
                {usdOf(day) > 0 && <div className={`min-h-0.5 w-full max-w-10 rounded-t bg-accent-solid ${over === null || over === day ? '' : 'opacity-50'}`} style={{ height: `${(usdOf(day) / top) * 100}%` }} />}
              </div>
            ))}
          </div>
          {over !== null && place >= 0 && <Tip day={over} cost={costs.get(over)} at={((place + 0.5) / days.length) * 100} />}
        </div>
        <div className="col-start-2 mt-1 flex justify-between gap-2">
          <span>{dayIn(language, days[0]!)}</span>
          <span className="text-end">{dayIn(language, days.at(-1)!)}</span>
        </div>
      </div>
    </div>
  )
}

/** Moved back by the same share as it stands from the left, it never leaves the chart. */
function Tip({ day, cost, at }: { day: string; cost: Cost | undefined; at: number }) {
  const { t, language } = useTexts()
  return (
    <div className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border bg-paper px-2 py-1 whitespace-nowrap shadow-elev-1" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>
      <p>{dayIn(language, day)}</p>
      <p className="font-semibold text-foreground">{dollarsIn(language, cost?.costUsd ?? '0')}</p>
      <p>{t('agents.cost.runs', { count: cost?.runs ?? 0 })}</p>
    </div>
  )
}
