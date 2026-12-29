/** The card of a step, and the start above the first one. The page gives the words; the outline is that of the kind of step. */
import type { CSSProperties, ReactNode } from 'react'
import type { Box, PlacedStep } from '../arrange.ts'
import { CARD } from '../size.ts'
import { rem } from '../view-model.ts'
import { iconOfStep, shapeOf } from './shapes.ts'
import { boxStyle, clamp } from './style.ts'

export interface StepFact {
  name: string
  lines: number
  text: ReactNode
  /** Classes for its colour. */
  look?: string
}

export interface StepBoxProps {
  placed: Omit<PlacedStep, 'frame'>
  /** The word for its kind. */
  kind: string
  title: string
  /** At the end of the first line, such as a mark. */
  aside?: ReactNode
  /** Only for a screen reader: in which branch it stands. */
  place?: string
  facts: readonly StepFact[]
  isActive: boolean
  isOpen: boolean
  isFound?: boolean
  /** The classes of the outline and of what it holds. */
  stroke: string
  strokeWidth?: number
  dashes?: string | undefined
  roundDashes?: boolean
  fill?: string
  /** Classes for the title. */
  titleLook?: string
  onActive(key: string): void
  onOpen(key: string): void
  data?: Readonly<Record<`data-${string}`, string | boolean | undefined>>
}

const FILL = 'fill-[var(--surface-raised)] group-hover:fill-[var(--surface-sunken)]'
const FOUND = 'fill-[color-mix(in_srgb,var(--accent-solid)_14%,var(--surface-raised))]'

export function StepBox({ placed, kind, title, aside, place, facts, isActive, isOpen, isFound = false, stroke, strokeWidth = 1.25, dashes, roundDashes = false, fill, titleLook = 'text-foreground', onActive, onOpen, data }: StepBoxProps) {
  const { step, titleLines, width, height } = placed
  const Icon = iconOfStep(step)
  const { outline, behind, more } = shapeOf(step.known, width, height)
  return (
    <button
      type="button"
      tabIndex={isActive ? 0 : -1}
      aria-expanded={isOpen}
      onFocus={() => onActive(step.key)}
      onClick={() => onOpen(step.key)}
      className="group absolute flex scroll-m-6 flex-col items-start text-start outline-none"
      style={{ ...boxStyle(placed), padding: `${rem(CARD.padY)} ${rem(CARD.padX)}`, gap: rem(CARD.gap) }}
      data-step={step.id}
      data-step-key={step.key}
      data-step-kind={step.known ?? 'unknown'}
      data-found={isFound || undefined}
      {...data}
    >
      <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} className={`pointer-events-none absolute inset-0 size-full overflow-visible ${stroke}`} strokeWidth={strokeWidth}>
        {/* around both sheets of a kind that has two: the one behind lies over a ring around the first alone */}
        <path d={behind ? outline + behind : outline} data-ring="" fill="none" stroke="var(--focus-ring)" strokeWidth={8} className={`opacity-0 group-focus-visible:opacity-100 ${isOpen ? 'opacity-60' : ''}`} />
        {behind && <path d={behind} className="fill-[var(--surface-raised)]" />}
        <path d={outline} strokeDasharray={dashes} strokeLinecap={roundDashes ? 'round' : undefined} className={fill ?? (isFound ? FOUND : FILL)} />
        {more && <path d={more} fill="none" />}
      </svg>
      <span className="relative flex w-full min-w-0 items-center gap-1.5 text-[0.75rem] font-medium text-accent" style={{ height: rem(CARD.head) }}>
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 truncate">{kind}</span>
        {aside && <span className="ms-auto flex shrink-0 items-center gap-1.5">{aside}</span>}
      </span>
      {place && <span className="sr-only">{place}</span>}
      <span dir="auto" className={`relative w-full text-[0.875rem] font-semibold ${titleLook}`} style={{ ...clamp(titleLines), lineHeight: rem(CARD.titleLine), height: rem(titleLines * CARD.titleLine) }}>{title}</span>
      {facts.map(({ name, lines, text, look = 'text-secondary' }) => (
        <span key={name} dir="auto" className={`relative w-full text-[0.8125rem] ${look}`} style={{ ...clamp(lines), lineHeight: rem(CARD.line), height: rem(lines * CARD.line) }} data-fact={name}>{text}</span>
      ))}
    </button>
  )
}

/** What the run or the workflow begins with. With `onClick` it opens something. */
export function StartBox({ box, title, onClick, children }: { box: Box; title?: string | undefined; onClick?: (() => void) | undefined; children: ReactNode }) {
  const look = 'absolute flex flex-col justify-center rounded-full border border-[color:var(--border-control)] bg-[var(--surface-raised)] px-6 text-center'
  const style: CSSProperties = boxStyle(box)
  if (!onClick) return <div className={look} style={style} data-canvas-start="">{children}</div>
  return <button type="button" onClick={onClick} title={title} className={`${look} outline-none hover:bg-[var(--surface-sunken)] focus-visible:ring-2 focus-visible:ring-accent`} style={style} data-canvas-start="">{children}{title && <span className="sr-only">{title}</span>}</button>
}
