/** How the lines of the trend look (QUA-6): a colour, a dash and a mark for each, so that nobody needs the colour to tell them apart. */
import type { ReactNode } from 'react'

export interface Look { color: string; dash: string | undefined; mark: 'circle' | 'square' | 'triangle' | 'diamond' }

export const ONE_LINE: Look = { color: 'var(--trend-line)', dash: undefined, mark: 'circle' }
const LOOKS: readonly Look[] = [
  { color: 'var(--trend-1)', dash: undefined, mark: 'circle' }, { color: 'var(--trend-2)', dash: '8 3', mark: 'square' }, { color: 'var(--trend-3)', dash: '2 3', mark: 'triangle' },
  { color: 'var(--trend-4)', dash: '10 3 2 3', mark: 'diamond' }, { color: 'var(--trend-5)', dash: '5 2', mark: 'circle' }, { color: 'var(--trend-6)', dash: '1 4', mark: 'square' },
]
/** Of a judge, by its place in the list of all judges: it keeps its look when another one is taken out of the chart. */
export const lookOf = (index: number): Look => LOOKS[index % LOOKS.length]!

const R = 4
/** A mark with a ring of the surface around it, so that two that overlap stay two. */
export function Mark({ mark, x, y, color }: { mark: Look['mark']; x: number; y: number; color: string }): ReactNode {
  const shared = { fill: color, stroke: 'var(--surface-raised)', strokeWidth: 2 }
  switch (mark) {
    case 'circle': return <circle cx={x} cy={y} r={R + 0.5} {...shared} />
    case 'square': return <rect x={x - R} y={y - R} width={2 * R} height={2 * R} rx={1} {...shared} />
    case 'triangle': return <path d={`M${x} ${y - R - 1}L${x + R + 1} ${y + R}H${x - R - 1}Z`} {...shared} />
    case 'diamond': return <path d={`M${x} ${y - R - 1.5}L${x + R + 1.5} ${y}L${x} ${y + R + 1.5}L${x - R - 1.5} ${y}Z`} {...shared} />
  }
}

/** The piece of a line that stands before its name in the legend. */
export const Sample = ({ look }: { look: Look }) => (
  <svg aria-hidden="true" width={28} height={12} className="shrink-0">
    <path d="M1 6H27" stroke={look.color} strokeWidth={2} strokeDasharray={look.dash} fill="none" />
    <Mark mark={look.mark} x={14} y={6} color={look.color} />
  </svg>
)
