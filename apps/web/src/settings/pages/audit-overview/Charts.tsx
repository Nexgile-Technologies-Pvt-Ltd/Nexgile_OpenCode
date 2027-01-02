/**
 * The three charts above the audit log (SEE-6): by day, by kind of action, by what it was done to. Each part is a button that shows its events alone, here and in
 * the list, and shows all again when it is pressed once more. A part says its number in words, so nothing is said by length or colour alone.
 */
import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type AuditOverview, auditTargetName } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { type AuditFilterValues, localDay } from '../../audit-filters'
import { auditTextIfAny, barLabels, KEY, lastMoment, shareWords, spanWords } from './words'

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function Card({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1" data-audit-chart={name}>
      <h2 id={id} className="text-label-sm font-semibold">{title}</h2>
      {children}
    </section>
  )
}

interface ChartsProps {
  overview: AuditOverview
  values: AuditFilterValues
  onFilter(next: Partial<AuditFilterValues>): void
}

/** One stop for the Tab key; the arrows go from bar to bar. */
function Times({ overview, onFilter }: ChartsProps) {
  const { t } = useTranslation()
  const { times, step } = overview
  const bars = useRef<Array<HTMLButtonElement | null>>([])
  const [at, setAt] = useState(times.length - 1)
  const active = Math.min(at, times.length - 1)
  const most = Math.max(1, ...times.map(({ events }) => events))
  const labels = barLabels(overview)
  const row = useRef<HTMLDivElement>(null)
  // a phone has no room for all days: then the newest ones are there first
  const first = times[0]?.from
  useLayoutEffect(() => {
    if (row.current) row.current.scrollLeft = row.current.scrollWidth
  }, [times.length, first])
  const go = (event: KeyboardEvent, index: number) => {
    const isRtl = getComputedStyle(event.currentTarget).direction === 'rtl'
    const next = { ArrowRight: index + (isRtl ? -1 : 1), ArrowLeft: index + (isRtl ? 1 : -1), Home: 0, End: times.length - 1 }[event.key]
    if (next === undefined || !times[next]) return
    event.preventDefault()
    setAt(next)
    bars.current[next]?.focus()
  }
  return (
    <Card name="times" title={t(`${KEY}.overview.by.${step}`)}>
      <div ref={row} role="group" aria-label={t(`${KEY}.overview.by.${step}`)} className="-m-1 flex min-h-36 min-w-0 flex-1 gap-1 p-1 max-sm:overflow-x-auto sm:gap-[min(0.5rem,1.5%)]">
        {times.map(({ from, to, events, notWell }, index) => {
          const words = t(`${KEY}.overview.bar`, { when: spanWords(t, from, to), count: events, number: formatNumber(events), notWell: formatNumber(notWell) })
          return (
            <button
              key={from} ref={(element) => { bars.current[index] = element }} type="button" title={words} aria-label={labels[index] && !words.includes(labels[index]) ? `${labels[index]}, ${words}` : words} tabIndex={index === active ? 0 : -1} onKeyDown={(event) => go(event, index)} onFocus={() => setAt(index)}
              onClick={() => onFilter({ from: localDay(new Date(from)), to: localDay(new Date(lastMoment(to))) })} data-audit-part={`time ${localDay(new Date(from))}`} data-events={events}
              className={`group flex min-w-6 flex-1 flex-col rounded-sm sm:min-w-0 ${RING}`}
            >
              <span className="flex min-h-0 w-full flex-1 flex-col justify-end">
                <span className={`block w-full rounded-sm group-hover:bg-[color:var(--accent-text)] ${events === most ? 'bg-[color:var(--accent-text)]' : 'bg-accent'}`} style={{ height: events === 0 ? '1px' : `max(3px, ${(events / most) * 100}%)` }} />
              </span>
              <span aria-hidden="true" className="flex h-5 w-full items-end justify-center overflow-visible whitespace-nowrap text-caption text-secondary">{labels[index]}</span>
            </button>
          )
        })}
      </div>
    </Card>
  )
}

interface Part {
  key: string
  name: string
  events: number
  /** Null: no filter finds them. */
  chosen: boolean | null
  choose(): void
}

function Parts({ name, title, parts, all }: { name: string; title: string; parts: Part[]; all: number }) {
  const { t } = useTranslation()
  const most = Math.max(1, ...parts.map(({ events }) => events))
  return (
    <Card name={name} title={title}>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {parts.map(({ key, name: words, events, chosen, choose }) => {
          const share = shareWords(events, all)
          const line = (
            <>
              <span className="min-w-0 truncate text-start">{words}</span>
              <span className="sr-only">{t(`${KEY}.overview.partEvents`, { count: events, number: formatNumber(events) })}</span>
              <span aria-hidden="true" className="h-1.5 min-w-0 overflow-hidden rounded-full bg-sunken"><span className="block h-full rounded-full bg-accent" style={{ width: `${(events / most) * 100}%` }} /></span>
              <span className="text-end tabular-nums">{share}</span>
            </>
          )
          const grid = 'grid min-h-7 w-full min-w-0 grid-cols-[minmax(0,8fr)_minmax(0,7fr)_3.25rem] items-center gap-3 rounded-sm px-1.5 -mx-1.5 text-label-sm max-sm:min-h-9'
          const said = t(`${KEY}.overview.part`, { name: words, count: events, number: formatNumber(events), share })
          return (
            <li key={key} className="flex min-w-0" data-part-events={events}>
              {chosen === null
                ? <span className={`${grid} text-secondary`} title={said} data-audit-rest={key}>{line}</span>
                : <button type="button" aria-pressed={chosen} title={said} onClick={choose} className={`${grid} hover:bg-foreground/5 aria-pressed:bg-accent-tint aria-pressed:font-medium ${RING}`} data-audit-part={key}>{line}</button>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export function Charts({ overview, values, onFilter }: ChartsProps) {
  const { t, i18n } = useTranslation()
  const { kinds, targets, otherTargets, sums } = overview
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr]" data-audit-charts="">
      <div className="grid min-w-0 lg:max-xl:col-span-2"><Times overview={overview} values={values} onFilter={onFilter} /></div>
      <Parts
        name="kinds" title={t(`${KEY}.overview.byKind`)} all={sums.events}
        parts={kinds.map(({ kind, events }) => ({ key: `kind ${kind}`, name: t(`${KEY}.kind.${kind}`), events, chosen: values.kind === kind, choose: () => onFilter({ kind: values.kind === kind ? '' : kind }) }))}
      />
      <Parts
        name="targets" title={t(`${KEY}.overview.byTarget`)} all={sums.events}
        parts={[
          ...targets.map(({ type, events }) => ({ key: `target ${type ?? ''}`, name: auditTargetName(type, auditTextIfAny(t, i18n)), events, chosen: type === null ? null : values.targetType === type, choose: () => onFilter({ targetType: values.targetType === type ? '' : type! }) })),
          ...(otherTargets.types > 0 ? [{ key: 'others', name: t(`${KEY}.overview.otherTargets`, { count: otherTargets.types }), events: otherTargets.events, chosen: null, choose: () => undefined }] : []),
        ]}
      />
    </div>
  )
}
