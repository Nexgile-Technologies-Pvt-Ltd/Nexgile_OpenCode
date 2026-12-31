/**
 * How often one thing was done with the memory: one column for each hour of a day, or for each day. Without a mouse the same stands in the table below it.
 */
import { useState } from 'react'
import { linesFor } from '../../agents/cost.ts'
import { useTexts } from '../../state/console.tsx'
import { type Activity, COUNTED, type Counted, mostOf, partText, type Period } from '../calls.ts'

export function CallsChart({ activity: { times, all, timeZone }, what, period }: { activity: Activity; what: Counted; period: Period }) {
  const { t, language } = useTexts()
  const [over, setOver] = useState<number | null>(null)
  const most = mostOf(times, what)
  const top = Math.max(4, linesFor(most?.counts[what] ?? 0).at(-1) ?? 0)
  const shown = over === null ? undefined : times[over]
  const at = over === null ? 0 : ((over + 0.5) / times.length) * 100
  const name = (time: string, isLong = true) => partText(language, time, period, timeZone, isLong)
  const number = (count: number) => count.toLocaleString(language)
  return (
    <div
      role="img"
      aria-label={
        most
          ? t('memoryCalls.chart', { what: t(`memoryCalls.${what}`), from: name(times[0]!.at), to: name(times.at(-1)!.at), all: number(all[what]), most: number(most.counts[what]), at: name(most.at) })
          : t('memoryCalls.chart.none', { what: t(`memoryCalls.${what}`), from: name(times[0]!.at), to: name(times.at(-1)!.at) })
      }
      className="text-label text-secondary"
    >
      <div className="relative h-32 border-b border-control" onMouseLeave={() => setOver(null)}>
        <div className="absolute inset-0 flex">
          {times.map((one, index) => (
            <div key={one.at} data-part={index} onMouseEnter={() => setOver(index)} className={`flex min-w-0 flex-1 items-end justify-center px-px ${over === null || over === index ? '' : 'opacity-50'}`}>
              {one.counts[what] > 0 && <div className="min-h-0.5 w-full max-w-6 rounded-t bg-accent-solid" style={{ height: `${(one.counts[what] / top) * 100}%` }} />}
            </div>
          ))}
        </div>
        {shown && (
          // moved back by the same share as it stands from the left, it never leaves the chart
          <div className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border bg-paper px-2 py-1 whitespace-nowrap shadow-elev-1" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>
            <p>{name(shown.at)}</p>
            {COUNTED.map((one) => (
              <p key={one} className={one === what ? 'font-semibold text-foreground' : ''}>
                {t(`memoryCalls.${one}`)} {number(shown.counts[one])}
              </p>
            ))}
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between gap-2">
        <span>{name(times[0]!.at, false)}</span>
        <span>{name(times.at(-1)!.at, false)}</span>
      </div>
    </div>
  )
}
