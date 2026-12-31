/**
 * The measured values of a goal as a line (AUT-7): the merged pull requests on it, what is to be reached as a dashed line, and beside the line what does not
 * count. A pointer or the arrow keys show each value with its day and its work; the table below the line holds the same in words.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { withUnit, type Goal } from '@nexgile/shared/threads/goals'
import { cn } from '@/lib/utils'
import { nearestPoint, plotOf, type GoalPoint, type GoalSteps, type PlacedPoint } from './goal-page-data'
import { useNotCounted } from './goal-words'

const HEIGHT = 240
const EDGES = { left: 36, right: 12, top: 28, bottom: 30 }
/** Between the ends of the line and those of the grid, so that the words above the first and the last value have room. */
const INSET = 28
const TIP_WIDTH = 240

export function GoalChart({ goal, points, steps }: { goal: Goal; points: readonly GoalPoint[]; steps: GoalSteps }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState<number | null>(null)
  const notCounted = useNotCounted()
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const measure = () => setWidth(Math.round(box.getBoundingClientRect().width))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const plot = useMemo(() => plotOf(points, goal.target, { width: Math.max(width, 200), height: HEIGHT, ...EDGES, left: EDGES.left + INSET, right: EDGES.right + INSET }), [points, goal.target, width])
  const line = plot.points.filter(({ not }) => !not)
  const last = line.at(-1)
  const current = active === null ? undefined : plot.points[Math.min(active, plot.points.length - 1)]
  const day = useMemo(() => new Intl.DateTimeFormat(i18n.resolvedLanguage, { day: 'numeric', month: 'long', timeZone: goal.timeZone }), [i18n.resolvedLanguage, goal.timeZone])
  const stepWords = (step: number): string => t(`projectGoal.step.${steps.word}`, { number: step })
  const target = t('projectGoal.chart.goal', { value: withUnit(goal.target, goal.unit) })
  // Where the work comes from, and not where it goes: there the last value stands
  const isTargetLeft = last?.isReached === true

  const move = (key: string): boolean => {
    const end = plot.points.length - 1
    const from = active ?? end + 1
    const next = { ArrowLeft: Math.max(0, from - 1), ArrowRight: Math.min(end, (active ?? -1) + 1), Home: 0, End: end }[key]
    if (next === undefined) return false
    setActive(next)
    return true
  }
  const said = (point: PlacedPoint): string => [
    stepWords(point.step), day.format(point.at), point.shown,
    point.pr && `#${point.pr.number}${point.title ? ` ${point.title}` : ''}`,
    point.not && notCounted(point.not),
  ].filter(Boolean).join(', ')

  return (
    <div
      ref={ref}
      role="img"
      aria-label={t('projectGoal.chart.name', { count: points.length, title: goal.title })}
      aria-describedby={`${id}-now`}
      tabIndex={0}
      className="relative w-full rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent-solid"
      style={{ height: HEIGHT }}
      onPointerMove={event => setActive(nearestPoint(plot.points, event.clientX - event.currentTarget.getBoundingClientRect().left))}
      onPointerLeave={() => setActive(null)}
      onBlur={() => setActive(null)}
      onKeyDown={event => {
        if (event.key === 'Escape' && active !== null) setActive(null)
        else if (!move(event.key)) return
        event.preventDefault()
        event.stopPropagation()
      }}
      data-testid="goal-chart"
    >
      {width > 0 && (
        <svg aria-hidden="true" width={width} height={HEIGHT} className="absolute inset-0 block overflow-visible">
          {plot.lines.map(({ value, y }) => (
            <g key={value}>
              <line x1={EDGES.left} x2={width - EDGES.right} y1={y} y2={y} className="stroke-separator" strokeWidth={1} />
              <text x={EDGES.left - 8} y={y + 4} textAnchor="end" className="fill-current text-tertiary text-[0.6875rem] tabular-nums">{withUnit(value, '')}</text>
            </g>
          ))}
          <line x1={EDGES.left} x2={width - EDGES.right} y1={plot.targetY} y2={plot.targetY} className="stroke-current text-secondary" strokeWidth={1.5} strokeDasharray="6 4" data-testid="goal-chart-target" />
          {current && <line x1={current.x} x2={current.x} y1={EDGES.top} y2={HEIGHT - EDGES.bottom} className="stroke-border" strokeWidth={1} />}
          <polyline points={line.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} fill="none" className="stroke-accent-solid" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {plot.points.filter(point => point.not || point.pr || point.id === last?.id || point.id === plot.points[0]?.id || point.id === current?.id).map(point => (
            <Mark key={point.id} point={point} isLarge={point.id === current?.id} />
          ))}
          <g className="text-[0.6875rem]" style={{ paintOrder: 'stroke', strokeLinejoin: 'round' }}>
            <text
              x={isTargetLeft ? EDGES.left + 4 : width - EDGES.right}
              y={goal.way === 'under' ? plot.targetY + 14 : plot.targetY - 6}
              textAnchor={isTargetLeft ? 'start' : 'end'}
              className="fill-current text-secondary stroke-raised font-medium"
              strokeWidth={4}
            >
              {target}
            </text>
            {plot.labels.map(point => (
              <text key={point.id} x={labelLeft(point, line, width)} y={labelTop(point, plot.targetY)} className="fill-current text-foreground stroke-raised tabular-nums" strokeWidth={4}>
                {withUnit(point.value, '')}
                {point.pr && <tspan className="fill-current text-tertiary" dx={4}>#{point.pr.number}</tspan>}
              </text>
            ))}
          </g>
          {plot.steps.map(({ step, x }) => (
            <text key={step} x={Math.min(Math.max(x, EDGES.left), width - EDGES.right)} y={HEIGHT - 8} textAnchor={x <= EDGES.left + 1 ? 'start' : x >= width - EDGES.right - 1 ? 'end' : 'middle'} className="fill-current text-tertiary text-[0.6875rem]">
              {stepWords(step)}
            </text>
          ))}
        </svg>
      )}
      {current && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 w-max rounded-md bg-floating px-2.5 py-1.5 text-label-sm shadow-elev-2 wrap-anywhere"
          style={{
            maxWidth: TIP_WIDTH,
            ...(current.x > width / 2 ? { right: width - current.x + 12 } : { left: current.x + 12 }),
            top: EDGES.top,
          }}
          data-testid="goal-chart-tip"
        >
          <div className="font-medium text-foreground tabular-nums">{current.shown}</div>
          <div className="text-secondary">{stepWords(current.step)} · {day.format(current.at)}</div>
          {current.pr && <div className="text-secondary">#{current.pr.number}{current.title && ` ${current.title}`}</div>}
          {current.not && <div className="text-info">{notCounted(current.not)}</div>}
        </div>
      )}
      <span id={`${id}-now`} className="sr-only" aria-live="polite">{current ? said(current) : ''}</span>
    </div>
  )
}

/** Where the words above a point begin: in its middle, or right of a line that comes down to it, as far as there is room. */
function labelLeft(point: PlacedPoint, line: readonly PlacedPoint[], width: number): number {
  const wide = (withUnit(point.value, '').length + (point.pr ? String(point.pr.number).length + 1.7 : 0)) * 6.3
  const before = line[line.findIndex(({ id }) => id === point.id) - 1]
  const comesDown = before !== undefined && (point.y - before.y) / (point.x - before.x) > 0.15
  return Math.min(comesDown ? point.x - 6 : point.x - wide / 2, width - 2 - wide)
}

/** Above its point; below it where the line of the goal would go through the words. */
const labelTop = ({ y }: PlacedPoint, targetY: number): number => (targetY > y - 24 && targetY < y - 8 && y + 26 < HEIGHT - EDGES.bottom ? y + 20 : y - 12)

/** A value that counts is a full point on the line; one that does not is an empty one with a line through it. */
function Mark({ point: { x, y, not }, isLarge }: { point: PlacedPoint; isLarge: boolean }) {
  const r = isLarge ? 6 : 4.5
  return (
    <g data-goal-point={not ? 'not' : 'counts'}>
      <circle cx={x} cy={y} r={r + 2} className="fill-raised" />
      <circle cx={x} cy={y} r={r} strokeWidth={2} className={cn(not ? 'fill-raised stroke-info-solid' : 'fill-accent-solid stroke-none')} />
      {not && <line x1={x - r} x2={x + r} y1={y + r} y2={y - r} strokeWidth={2} className="stroke-info-solid" />}
    </g>
  )
}
