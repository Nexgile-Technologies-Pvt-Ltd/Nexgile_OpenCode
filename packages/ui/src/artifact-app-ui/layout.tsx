/**
 * Layout for app artifacts (ART-69, #311): the page width, sections, grids, stacks and rows of
 * kit:ui.css. Every gap is a spacing step of the design style (1 to 9) or a CSS length.
 */
import type { HTMLAttributes, ReactNode } from 'react'
import { cx, space, withVars } from './internal'

/** A spacing step of the style, 1 (smallest) to 9, or a CSS length such as `"12px"`. */
export type Space = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | (string & {})

export interface ContainerProps extends HTMLAttributes<HTMLDivElement> {
  /** `narrow` (760 px) for reading, `wide` (1400 px) for dashboards; 1200 px otherwise. */
  size?: 'narrow' | 'wide'
}

/** The page's width, centred, with the side margins of the style (16 px on a phone). */
export function Container({ size, className, ...rest }: ContainerProps) {
  return <div className={cx('ui-container', size && `ui-container--${size}`, className)} {...rest} />
}

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** `alt` on the well colour, `accent` on the accent colour. */
  tone?: 'alt' | 'accent'
  /** Less room above and below. */
  tight?: boolean
  /** A small line above the title. */
  eyebrow?: ReactNode
  title?: ReactNode
  description?: ReactNode
  /** Centre the heading. */
  center?: boolean
  /** The width of what is inside, as `Container`'s; `full` for edge to edge (no side margins). */
  width?: 'default' | 'narrow' | 'wide' | 'full'
}

/** A band of the page with room above and below, an optional heading, and its content at the page's width. */
export function Section({ tone, tight, eyebrow, title, description, center, width = 'default', className, children, ...rest }: SectionProps) {
  const head = eyebrow !== undefined || title !== undefined || description !== undefined
  const inner = (
    <>
      {head ? (
        <div className={cx('ui-section-head', center && 'ui-section-head--center')}>
          {eyebrow !== undefined ? <p className="ui-eyebrow">{eyebrow}</p> : null}
          {title !== undefined ? <h2 className="ui-h2">{title}</h2> : null}
          {description !== undefined ? <p className="ui-lead">{description}</p> : null}
        </div>
      ) : null}
      {children}
    </>
  )
  return (
    <section className={cx('ui-section', tone && `ui-section--${tone}`, tight && 'ui-section--tight', className)} {...rest}>
      {width === 'full' ? inner : <div className={cx('ui-container', width !== 'default' && `ui-container--${width}`)}>{inner}</div>}
    </section>
  )
}

export interface GridProps extends HTMLAttributes<HTMLDivElement> {
  /** A fixed number of columns: 2 at most under 900 px, 1 under 560 px. */
  cols?: number
  /** Instead of `cols`: as many columns as fit, each at least this wide (px or a CSS length). */
  min?: number | string
  gap?: Space
}

/** Columns that fold on narrow screens. */
export function Grid({ cols, min, gap, className, style, ...rest }: GridProps) {
  const auto = min !== undefined
  return (
    <div
      className={cx(auto ? 'ui-grid-auto' : 'ui-grid', className)}
      style={withVars(style, { '--cols': auto ? undefined : cols, '--min': typeof min === 'number' ? `${min}px` : min, '--gap': space(gap) })}
      {...rest}
    />
  )
}

export interface StackProps extends HTMLAttributes<HTMLDivElement> {
  gap?: Space
}

/** Children one under another. */
export function Stack({ gap, className, style, ...rest }: StackProps) {
  return <div className={cx('ui-stack', className)} style={withVars(style, { '--gap': space(gap) })} {...rest} />
}

export interface RowProps extends HTMLAttributes<HTMLDivElement> {
  gap?: Space
  /** `between` pushes the first and last child to the ends. */
  justify?: 'between'
}

/** Children side by side, wrapping when there is no room. */
export function Row({ gap, justify, className, style, ...rest }: RowProps) {
  return <div className={cx('ui-row', justify === 'between' && 'ui-row--between', className)} style={withVars(style, { '--gap': space(gap) })} {...rest} />
}
