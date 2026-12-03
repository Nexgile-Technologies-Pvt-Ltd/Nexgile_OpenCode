/**
 * The roadmap's dependency lines (SPC-11 step 5), drawn over the bars: from the item waited for to each item that waits
 * for it, in the error colour (and dashed, so the colour is not the only sign) when the waiting item starts before the
 * other is due. The words are in each bar's own label; the lines are a picture of them.
 */
import { memo } from 'react'
import { pathOf, type DependencyLine } from './model/dependency-lines'

export const DependencyLines = memo(function DependencyLines({ lines, width, height }: { lines: readonly DependencyLine[]; width: number; height: number }) {
  return (
    <svg className="pointer-events-none absolute left-0 top-0" width={width} height={height} aria-hidden="true" data-dependency-lines="">
      <defs>
        <marker id="roadmap-arrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0L6 3L0 6z" className="fill-foreground/60" />
        </marker>
        <marker id="roadmap-arrow-late" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0L6 3L0 6z" className="fill-destructive" />
        </marker>
      </defs>
      {lines.map((l) => (
        <path
          key={`${l.from}>${l.to}`}
          d={pathOf(l)}
          fill="none"
          strokeWidth={l.late ? 2 : 1.25}
          strokeDasharray={l.late ? '4 3' : undefined}
          className={l.late ? 'stroke-destructive' : 'stroke-foreground/50'}
          markerEnd={`url(#${l.late ? 'roadmap-arrow-late' : 'roadmap-arrow'})`}
          data-dependency={`${l.from}>${l.to}`}
          data-late={l.late ? 'true' : 'false'}
        />
      ))}
    </svg>
  )
})
