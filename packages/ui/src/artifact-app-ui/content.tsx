/**
 * Content for app artifacts (ART-69, #311): cards, KPIs, badges, callouts, tables, tabs, accordions,
 * progress bars, avatars and empty states, drawn with the classes of kit:ui.css so the design style
 * sets every colour, font and radius.
 */
import { useId, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { cx, withVars } from './internal'

/** The tones of badges, callouts, notices, progress bars and toasts. */
export type Tone = 'accent' | 'good' | 'warn' | 'bad' | 'neutral'

const toneOf = (tone: Tone | undefined) => (tone && tone !== 'accent' ? tone : undefined)

// ── Card ───────────────────────────────────────────────────────────────

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  variant?: 'raised' | 'flat' | 'tinted' | 'well' | 'glass' | 'accent' | 'hero'
  title?: ReactNode
  description?: ReactNode
  /** Buttons or a badge at the right of the title. */
  actions?: ReactNode
  /** The element: `section` or `article` when the card is a part of the page with its own heading. */
  as?: 'div' | 'section' | 'article'
}

/** A surface for one thing: a title, its content and its actions. */
export function Card({ variant, title, description, actions, as: Tag = 'div', className, children, ...rest }: CardProps) {
  const head = title !== undefined || actions !== undefined
  return (
    <Tag className={cx('ui-card', variant && `ui-card--${variant}`, className)} {...rest}>
      {head ? (
        <div className="ui-card-head">
          <div className="ui-stack" style={{ ['--gap' as string]: '2px' }}>
            {title !== undefined ? <h3 className="ui-card-title">{title}</h3> : null}
            {description !== undefined ? <p className="ui-muted ui-small">{description}</p> : null}
          </div>
          {actions !== undefined ? <div className="ui-row">{actions}</div> : null}
        </div>
      ) : description !== undefined ? (
        <p className="ui-muted ui-small">{description}</p>
      ) : null}
      {children}
    </Tag>
  )
}

// ── KPI ────────────────────────────────────────────────────────────────

export interface KpiProps extends HTMLAttributes<HTMLDivElement> {
  label: ReactNode
  value: ReactNode
  /** Written small after the value: `%`, `ms`, `users`. */
  unit?: ReactNode
  /** The change, as written: `+12%`. */
  delta?: ReactNode
  /** The arrow before the change. */
  trend?: 'up' | 'down'
  /** Whether the change is good or bad news (up is not always good). */
  deltaTone?: 'good' | 'bad'
  /** A line under the value: `vs last month`. */
  foot?: ReactNode
  /** An icon before the label (a lucide-react icon). */
  icon?: ReactNode
  variant?: 'accent' | 'tinted' | 'bar'
}

/** One figure with its label, and how it changed. */
export function Kpi({ label, value, unit, delta, trend, deltaTone, foot, icon, variant, className, ...rest }: KpiProps) {
  return (
    <div className={cx('ui-kpi', variant && `ui-kpi--${variant}`, className)} {...rest}>
      <div className="ui-kpi-label">
        {icon}
        {label}
      </div>
      <div className="ui-kpi-value">
        {value}
        {unit !== undefined ? <small>{unit}</small> : null}
      </div>
      {delta !== undefined || foot !== undefined ? (
        <div className="ui-kpi-foot">
          {delta !== undefined ? (
            <span className="ui-delta" data-tone={deltaTone} data-trend={trend}>
              {trend ? <span className="ui-visually-hidden">{trend === 'up' ? 'Up ' : 'Down '}</span> : null}
              {delta}
            </span>
          ) : null}
          {foot}
        </div>
      ) : null}
    </div>
  )
}

export interface KpisProps extends HTMLAttributes<HTMLDivElement> {
  /** The narrowest a KPI gets before the row folds (px); 220 by default. */
  min?: number
}

/** A row of KPIs that folds on narrow screens. */
export function Kpis({ min, className, style, ...rest }: KpisProps) {
  return <div className={cx('ui-kpis', className)} style={withVars(style, { '--min': min === undefined ? undefined : `${min}px` })} {...rest} />
}

// ── Badge, callout ─────────────────────────────────────────────────────

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone
  /** A dot before the words, for a status. */
  dot?: boolean
  outline?: boolean
}

/** A short status or label. */
export function Badge({ tone, dot, outline, className, ...rest }: BadgeProps) {
  return <span className={cx('ui-badge', dot && 'ui-badge--dot', outline && 'ui-badge--outline', className)} data-tone={toneOf(tone)} {...rest} />
}

export interface CalloutProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: Tone
  title?: ReactNode
  icon?: ReactNode
}

/** A note set apart from the text: a tip, a caveat, a finding. */
export function Callout({ tone, title, icon, className, children, ...rest }: CalloutProps) {
  return (
    <div className={cx('ui-callout', className)} data-tone={toneOf(tone)} {...rest}>
      {title !== undefined ? (
        <p className="ui-callout-title">
          {icon ? <>{icon} </> : null}
          {title}
        </p>
      ) : null}
      {typeof children === 'string' ? <p>{children}</p> : children}
    </div>
  )
}

// ── Table ──────────────────────────────────────────────────────────────

/** One column of a `Table`. */
export interface TableColumn<Row> {
  /** The row's field this column shows (and sorts by). */
  key: string
  header: ReactNode
  /** `right` for numbers: right-aligned, tabular figures. */
  align?: 'left' | 'right'
  /** A header button sorts the rows by this column. */
  sortable?: boolean
  /** What the cell shows; the field's value otherwise. */
  render?: (row: Row, index: number) => ReactNode
  /** What the column sorts by, when the cell shows something else (a date, a status). */
  sortValue?: (row: Row) => string | number
}

export interface TableProps<Row> extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  columns: TableColumn<Row>[]
  rows: Row[]
  /** Each row's key; its index otherwise. */
  rowKey?: (row: Row, index: number) => string | number
  /** Says what the table holds, for screen readers (shown above it unless `captionHidden`). */
  caption?: ReactNode
  captionHidden?: boolean
  zebra?: boolean
  compact?: boolean
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode
  /** The column and order the rows start sorted by. */
  defaultSort?: { key: string; direction: 'ascending' | 'descending' }
  onSortChange?: (sort: { key: string; direction: 'ascending' | 'descending' } | null) => void
}

const valueOf = (row: unknown, key: string): unknown => (row && typeof row === 'object' ? (row as Record<string, unknown>)[key] : undefined)

const compare = (a: unknown, b: unknown): number => {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (a === undefined || a === null) return b === undefined || b === null ? 0 : 1
  if (b === undefined || b === null) return -1
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}

/** Rows and columns, with headers that sort and a box that scrolls sideways on narrow screens. */
export function Table<Row>({ columns, rows, rowKey, caption, captionHidden, zebra, compact, empty, defaultSort, onSortChange, className, ...rest }: TableProps<Row>) {
  const [sort, setSort] = useState(defaultSort ?? null)
  const sorted = useMemo(() => {
    if (!sort) return rows.map((row, index) => ({ row, index }))
    const column = columns.find(item => item.key === sort.key)
    const read = (row: Row) => (column?.sortValue ? column.sortValue(row) : valueOf(row, sort.key))
    const order = sort.direction === 'ascending' ? 1 : -1
    return rows.map((row, index) => ({ row, index })).sort((a, b) => compare(read(a.row), read(b.row)) * order || a.index - b.index)
  }, [rows, columns, sort])
  const sortBy = (key: string) => {
    const next = sort?.key === key ? { key, direction: sort.direction === 'ascending' ? ('descending' as const) : ('ascending' as const) } : { key, direction: 'ascending' as const }
    setSort(next)
    onSortChange?.(next)
  }
  return (
    <div className={cx('ui-table-wrap', className)} {...rest}>
      <table className={cx('ui-table', zebra && 'ui-table--zebra', compact && 'ui-table--compact', columns.some(column => column.sortable) && 'ui-table--sortable')}>
        {caption !== undefined ? <caption className={captionHidden ? 'ui-visually-hidden' : 'ui-small ui-muted'} style={captionHidden ? undefined : { textAlign: 'left', padding: '12px 16px 0' }}>{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map(column => {
              const direction = sort?.key === column.key ? sort.direction : undefined
              return (
                <th key={column.key} scope="col" className={column.align === 'right' ? 'num' : undefined} aria-sort={column.sortable ? (direction ?? 'none') : undefined}>
                  {column.sortable ? (
                    <button type="button" className="ui-sort" onClick={() => sortBy(column.key)}>
                      {column.header}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 && empty !== undefined ? (
            <tr>
              <td colSpan={columns.length}>{empty}</td>
            </tr>
          ) : (
            sorted.map(({ row, index }) => (
              <tr key={rowKey ? rowKey(row, index) : index}>
                {columns.map(column => (
                  <td key={column.key} className={column.align === 'right' ? 'num' : undefined}>
                    {column.render ? column.render(row, index) : (valueOf(row, column.key) as ReactNode)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

// ── Tabs ───────────────────────────────────────────────────────────────

/** One tab of `Tabs`. */
export interface TabItem {
  value: string
  label: ReactNode
  content: ReactNode
  icon?: ReactNode
  disabled?: boolean
}

export interface TabsProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange' | 'defaultValue'> {
  items: TabItem[]
  /** The selected tab, when the app keeps it; with `onValueChange`. */
  value?: string
  /** The tab selected at first; the first one otherwise. */
  defaultValue?: string
  onValueChange?: (value: string) => void
  /** Names the tab list for screen readers. */
  label?: string
}

/**
 * Views of one place, one shown at a time. Arrow keys move between tabs (and select them), Home and
 * End go to the first and last; only the selected tab is in the Tab order.
 */
export function Tabs({ items, value, defaultValue, onValueChange, label, className, ...rest }: TabsProps) {
  const base = useId()
  const [own, setOwn] = useState(defaultValue ?? items.find(item => !item.disabled)?.value)
  const selected = value ?? own
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const select = (next: string) => {
    if (value === undefined) setOwn(next)
    onValueChange?.(next)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.disabled)
    const at = enabled.findIndex(({ item }) => item.value === selected)
    let to: number | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') to = (at + 1) % enabled.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') to = (at - 1 + enabled.length) % enabled.length
    else if (event.key === 'Home') to = 0
    else if (event.key === 'End') to = enabled.length - 1
    const target = to === undefined ? undefined : enabled[to]
    if (!target) return
    event.preventDefault()
    select(target.item.value)
    tabs.current[target.index]?.focus()
  }
  return (
    <div className={cx('ui-tabs', className)} {...rest}>
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {items.map((item, index) => {
          const on = item.value === selected
          return (
            <button
              key={item.value}
              ref={element => {
                tabs.current[index] = element
              }}
              type="button"
              role="tab"
              id={`${base}-tab-${index}`}
              aria-selected={on}
              aria-controls={`${base}-panel-${index}`}
              tabIndex={on ? 0 : -1}
              disabled={item.disabled}
              onClick={() => select(item.value)}
            >
              {item.icon}
              {item.label}
            </button>
          )
        })}
      </div>
      {items.map((item, index) => (
        <div key={item.value} role="tabpanel" id={`${base}-panel-${index}`} aria-labelledby={`${base}-tab-${index}`} hidden={item.value !== selected} tabIndex={0}>
          {item.content}
        </div>
      ))}
    </div>
  )
}

// ── Accordion ──────────────────────────────────────────────────────────

/** One part of an `Accordion`. */
export interface AccordionItem {
  value?: string
  title: ReactNode
  content: ReactNode
}

export interface AccordionProps extends HTMLAttributes<HTMLDivElement> {
  items: AccordionItem[]
  /** `single` closes the others when one opens; several may be open otherwise. */
  type?: 'single' | 'multiple'
  /** The parts open at first, by value (or index as a string). */
  defaultOpen?: string[]
}

/** Parts that open and close: questions and answers, details. Each title is a button (Enter or Space). */
export function Accordion({ items, type = 'multiple', defaultOpen = [], className, ...rest }: AccordionProps) {
  const [open, setOpen] = useState<string[]>(defaultOpen)
  const keyOf = (item: AccordionItem, index: number) => item.value ?? String(index)
  return (
    <div className={cx('ui-accordion', className)} {...rest}>
      {items.map((item, index) => {
        const key = keyOf(item, index)
        return (
          <details
            key={key}
            open={open.includes(key)}
            onToggle={event => {
              const isOpen = (event.currentTarget as HTMLDetailsElement).open
              setOpen(current => {
                if (isOpen === current.includes(key)) return current
                if (!isOpen) return current.filter(value => value !== key)
                return type === 'single' ? [key] : [...current, key]
              })
            }}
          >
            <summary>{item.title}</summary>
            <div className="ui-accordion-body">{typeof item.content === 'string' ? <p>{item.content}</p> : item.content}</div>
          </details>
        )
      })}
    </div>
  )
}

// ── Progress ───────────────────────────────────────────────────────────

export interface ProgressProps extends HTMLAttributes<HTMLDivElement> {
  value: number
  /** 100 by default. */
  max?: number
  tone?: Tone
  /** Names the bar for screen readers: `Storage used`. */
  label: string
  /** How the value is read out: `3 of 5 steps`. */
  valueText?: string
}

/** How far along something is. */
export function Progress({ value, max = 100, tone, label, valueText, className, style, ...rest }: ProgressProps) {
  const clamped = Math.min(Math.max(value, 0), max)
  const percent = max > 0 ? (clamped / max) * 100 : 0
  return (
    <div
      className={cx('ui-progress', className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={clamped}
      aria-valuetext={valueText}
      data-tone={toneOf(tone)}
      style={withVars(style, { '--value': Number(percent.toFixed(2)) })}
      {...rest}
    />
  )
}

// ── Avatar ─────────────────────────────────────────────────────────────

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  /** The person's name: their initials are drawn, and the name read out. */
  name: string
  /** A picture (a data: URL; nothing is fetched from the network). */
  src?: string
  /** Width and height in px; 36 by default. */
  size?: number
}

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]!.toUpperCase())
    .join('')

/** A person: their picture or initials. */
export function Avatar({ name, src, size, className, style, ...rest }: AvatarProps) {
  const sized = size ? { width: size, height: size, fontSize: Math.round(size * 0.36), ...style } : style
  return (
    <span className={cx('ui-avatar', className)} role="img" aria-label={name} title={name} style={sized} {...rest}>
      {src ? <img src={src} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} /> : <span aria-hidden="true">{initialsOf(name)}</span>}
    </span>
  )
}

export interface AvatarGroupProps extends HTMLAttributes<HTMLDivElement> {
  /** Names the group for screen readers: `Assigned to`. */
  label?: string
}

/** Avatars that overlap, for the people on something. */
export function AvatarGroup({ label, className, ...rest }: AvatarGroupProps) {
  return <div className={cx('ui-avatars', className)} role="group" aria-label={label} {...rest} />
}

// ── Empty state ────────────────────────────────────────────────────────

export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** An icon (a lucide-react icon), drawn in a tile. */
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** The one thing to do next: a button. */
  action?: ReactNode
}

/** What shows where there is nothing yet: what is missing, why, and what to do. */
export function EmptyState({ icon, title, description, action, className, ...rest }: EmptyStateProps) {
  return (
    <div className={cx('ui-empty', className)} {...rest}>
      {icon ? (
        <span className="ui-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <p className="ui-empty-title">{title}</p>
      {description !== undefined ? <p>{description}</p> : null}
      {action}
    </div>
  )
}
