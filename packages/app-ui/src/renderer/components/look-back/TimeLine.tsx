/** Where the time of a chat went, as one line (WIS-6): a pointer or the arrow keys show each part with its time and its steps; the words below say the same sums. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STRETCH_KINDS, type LookBackNumbers, type Stretch, type StretchKind } from '@nexgile/shared/look-back/types'
import { cn } from '@/lib/utils'
import { stretchName, type LookBackSays } from './look-back-words'

const COLOURS: Readonly<Record<StretchKind, string>> = {
  read: 'bg-[var(--took-read)]', write: 'bg-[var(--took-write)]', run: 'bg-[var(--took-run)]', answer: 'bg-[var(--took-answer)]', again: 'bg-[var(--took-again)]', wait: 'bg-[var(--took-wait)]',
}

export function TimeLine({ line, sums, says }: Pick<LookBackNumbers, 'line' | 'sums'> & { says: LookBackSays }) {
  const { t } = useTranslation()
  const id = useId()
  const [at, setAt] = useState<number | null>(null)
  const parts = line.filter(({ ms }) => ms > 0)
  if (parts.length === 0) return null
  const part = at === null ? undefined : parts[Math.min(at, parts.length - 1)]
  const all = parts.reduce((sum, { ms }) => sum + ms, 0)
  const middle = part ? (parts.slice(0, parts.indexOf(part)).reduce((sum, { ms }) => sum + ms, 0) + part.ms / 2) / all : 0
  const steps = ({ from, to }: Stretch) => (from === to ? t('lookBack.step', { number: from }) : t('lookBack.steps', { from, to }))
  const kinds = STRETCH_KINDS.filter(kind => sums[kind] > 0)

  const move = (key: string): boolean => {
    const end = parts.length - 1
    const next = { ArrowLeft: Math.max(0, (at ?? end + 1) - 1), ArrowRight: Math.min(end, (at ?? -1) + 1), Home: 0, End: end }[key]
    if (next === undefined) return false
    setAt(next)
    return true
  }

  return (
    <div className="space-y-3">
      <div className="relative">
        <div
          role="img"
          tabIndex={0}
          aria-label={t('lookBack.lineName', { sums: kinds.map(kind => `${stretchName(kind, t)} ${says.duration(sums[kind])}`).join(', ') })}
          aria-describedby={`${id}-now`}
          className="flex h-6 w-full items-stretch gap-0.5 rounded-sm outline-none [forced-color-adjust:none] focus-visible:ring-2 focus-visible:ring-accent-solid focus-visible:ring-offset-2 focus-visible:ring-offset-raised"
          onPointerMove={event => {
            const index = (event.target as HTMLElement).closest<HTMLElement>('[data-part]')?.dataset.part
            if (index !== undefined) setAt(Number(index))
          }}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
          onKeyDown={event => {
            if (event.key === 'Escape' && at !== null) setAt(null)
            else if (!move(event.key)) return
            event.preventDefault()
            event.stopPropagation()
          }}
          data-testid="look-back-line"
        >
          {parts.map((one, index) => (
            <span
              key={index}
              data-part={index}
              data-does={one.kind}
              style={{ flexGrow: one.ms }}
              className={cn('min-w-0.5 basis-0 first:rounded-l-sm last:rounded-r-sm', COLOURS[one.kind], part && part !== one && 'opacity-50')}
            />
          ))}
        </div>
        {part && (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-full z-10 mt-1.5 w-max max-w-60 rounded-md bg-floating px-2.5 py-1.5 text-label-sm shadow-elev-2"
            style={middle > 0.5 ? { right: `${(1 - middle) * 100}%` } : { left: `${middle * 100}%` }}
            data-testid="look-back-line-tip"
          >
            <div className="font-medium text-foreground tabular-nums">{stretchName(part.kind, t)} {says.duration(part.ms)}</div>
            <div className="text-secondary">{steps(part)}</div>
          </div>
        )}
        <span id={`${id}-now`} className="sr-only" aria-live="polite">{part ? `${stretchName(part.kind, t)} ${says.duration(part.ms)}, ${steps(part)}` : ''}</span>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label-sm text-secondary" data-testid="look-back-legend">
        {kinds.map(kind => (
          <li key={kind} className="flex items-center gap-1.5" data-does={kind}>
            <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-xs [forced-color-adjust:none]', COLOURS[kind])} />
            <span>{stretchName(kind, t)} <span className="tabular-nums">{says.duration(sums[kind])}</span></span>
          </li>
        ))}
      </ul>
    </div>
  )
}
