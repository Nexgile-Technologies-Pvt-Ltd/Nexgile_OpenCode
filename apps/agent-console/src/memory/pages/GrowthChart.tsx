/**
 * How the memory of an area has grown: one column for each of the last twelve months, as high as what of the memory of today was there at its end.
 * The lower part of a column is what an agent has read at least once. Without a mouse the same stands in the table below it.
 */
import { useState } from 'react'
import { linesFor } from '../../agents/cost.ts'
import { useTexts } from '../../state/console.tsx'
import type { Month } from '../growth.ts'
import { monthIn } from '../words.ts'

export const INK = { used: 'bg-accent-solid', unused: 'bg-(--border-control)' } as const

export function GrowthChart({ months, timeZone }: { months: readonly Month[]; timeZone: string }) {
  const { t, language } = useTexts()
  const [over, setOver] = useState<number | null>(null)
  const last = months.at(-1)!
  const top = Math.max(4, linesFor(last.entries).at(-1)!)
  const shown = over === null ? undefined : months[over]
  const at = over === null ? 0 : ((over + 0.5) / months.length) * 100
  return (
    <div role="img" aria-label={t('memories.growth.chart', { from: monthIn(language, months[0]!.at, timeZone), to: monthIn(language, last.at, timeZone), first: months[0]!.entries.toLocaleString(language), last: last.entries.toLocaleString(language) })} className="text-label text-secondary">
      <div className="relative mt-3 h-28 border-b border-control" onMouseLeave={() => setOver(null)}>
        <div className="absolute inset-0 flex gap-1.5">
          {months.map((month, index) => (
            <div key={month.at} data-month={index} onMouseEnter={() => setOver(index)} className={`flex min-w-0 flex-1 flex-col justify-end gap-0.5 ${over === null || over === index ? '' : 'opacity-50'}`}>
              {month.entries > month.used && <div className={`min-h-0.5 rounded-t ${INK.unused}`} style={{ height: `${((month.entries - month.used) / top) * 100}%` }} />}
              {month.used > 0 && <div className={`min-h-0.5 ${month.entries > month.used ? '' : 'rounded-t'} ${INK.used}`} style={{ height: `${(month.used / top) * 100}%` }} />}
            </div>
          ))}
        </div>
        {shown && (
          // moved back by the same share as it stands from the left, it never leaves the chart
          <div className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border bg-paper px-2 py-1 whitespace-nowrap shadow-elev-1" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>
            <p>{monthIn(language, shown.at, timeZone)}</p>
            <p className="font-semibold text-foreground">{t('memory.count', { count: shown.entries })}</p>
            <p>{t('memories.growth.used', { count: shown.used })}</p>
            <p>{t('memories.growth.new', { count: shown.added })}</p>
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between gap-2">
        <span>{monthIn(language, months[0]!.at, timeZone, 'short')}</span>
        <span>{monthIn(language, last.at, timeZone, 'short')}</span>
      </div>
    </div>
  )
}
