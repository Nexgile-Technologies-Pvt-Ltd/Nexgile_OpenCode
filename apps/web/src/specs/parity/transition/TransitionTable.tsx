/**
 * RPL-3: the table of the transition steps: the steps as columns, the old system's features as rows, and the kinds of
 * record below them. A cell says in words where people use the feature, or who owns the record and what the other system
 * gets; its colour says the same. What a step says itself is strong, what it takes over from the step before is lighter.
 *
 * For someone who may change it the table is a grid: one stop for the Tab key, the arrow keys go from cell to cell, Home
 * and End to the ends of a row (with Ctrl of the table), Page Up and Page Down ten rows, and Enter opens the cell.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { Transition, TransitionStep } from '@nexgile/platform-client'
import type { TransitionFeatureRule, TransitionRecordRule } from '@nexgile/spec-model/transition'
import { nameProps } from '../../../shell/display'
import { STATE_KEYS } from '../model'
import { OWNER_KEYS, SHARE_KEYS, USE_KEYS, type Cell, type TransitionTable as Table } from './model'
import '../../components/print-sheet.css'

export type CellRef = { kind: 'feature' | 'record'; id: string; step: string }

/** The day a step has: the real one, else the planned one. */
export function StepDay({ step, day }: { step: Pick<TransitionStep, 'plannedOn' | 'doneOn'>; day(ymd: string): string }) {
  const { t } = useTranslation()
  if (step.doneOn) return <>{t('specs.transition.step.done', { day: day(step.doneOn) })}</>
  return <>{step.plannedOn ? t('specs.transition.step.planned', { day: day(step.plannedOn) }) : t('specs.transition.step.noDay')}</>
}

const LOOK = {
  old: 'bg-foreground/[0.06]',
  new: 'bg-accent-tint',
  both: 'bg-info-tint',
  off: 'bg-foreground/[0.03]',
} as const
const GRID_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])

function FeatureWords({ rule }: { rule: TransitionFeatureRule }) {
  const { t } = useTranslation()
  return (
    <>
      <span className={rule.use === 'off' ? 'line-through decoration-foreground/50' : ''}>{t(USE_KEYS[rule.use])}</span>
      {rule.groups && <span className="text-foreground/80">: {rule.groups}</span>}
    </>
  )
}
function RecordWords({ rule }: { rule: TransitionRecordRule }) {
  const { t } = useTranslation()
  return (
    <>
      <span>{t(OWNER_KEYS[rule.owner])}</span>
      {rule.owner !== 'both' && <span className="block text-foreground/80">{t(SHARE_KEYS[rule.owner][rule.share])}</span>}
      {rule.delay && <span className="block text-foreground/80">{t('specs.transition.record.delayOf', { delay: rule.delay })}</span>}
      {rule.conflict && <span className="block text-foreground/80">{t('specs.transition.record.conflictOf', { conflict: rule.conflict })}</span>}
    </>
  )
}

export function TransitionTable({ transition, table, mayEdit, shown, day, onOpen }: { transition: Transition; table: Table; mayEdit: boolean; shown: Pick<Table, 'features' | 'records'>; day(ymd: string): string; onOpen(cell: CellRef): void }) {
  const { t } = useTranslation()
  const grid = useRef<HTMLTableElement>(null)
  const { steps } = transition
  const rows = shown.features.length + shown.records.length
  const [at, setAt] = useState<[row: number, step: number]>([0, 0])
  // rows or steps that went away do not take the table's one Tab stop with them
  const [row, col] = [Math.min(at[0], Math.max(0, rows - 1)), Math.min(at[1], Math.max(0, steps.length - 1))]
  const move = useRef(false)
  useEffect(() => {
    if (!move.current) return
    move.current = false
    grid.current?.querySelector<HTMLElement>('[data-cell][tabindex="0"]')?.focus()
  }, [row, col])

  function onKeyDown(event: KeyboardEvent) {
    if (!GRID_KEYS.has(event.key) || event.altKey || event.metaKey || !(event.target instanceof HTMLElement) || !event.target.matches('[data-cell]')) return
    const jump = event.ctrlKey
    if (jump && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const last: [number, number] = [rows - 1, steps.length - 1]
    const to: [number, number] =
      event.key === 'ArrowUp' ? [row - 1, col]
      : event.key === 'ArrowDown' ? [row + 1, col]
      : event.key === 'ArrowLeft' ? [row, col - 1]
      : event.key === 'ArrowRight' ? [row, col + 1]
      : event.key === 'PageUp' ? [row - 10, col]
      : event.key === 'PageDown' ? [row + 10, col]
      : event.key === 'Home' ? [jump ? 0 : row, 0]
      : [jump ? last[0] : row, last[1]]
    const next: [number, number] = [Math.max(0, Math.min(last[0], to[0])), Math.max(0, Math.min(last[1], to[1]))]
    if (next[0] === row && next[1] === col) return
    move.current = true
    setAt(next)
  }

  const cells = <R extends object>(kind: 'feature' | 'record', id: string, list: ReadonlyArray<Cell<R>>, n: number, look: (rule: R) => keyof typeof LOOK, words: (rule: R) => ReactNode) =>
    list.map(({ step, rule, problems }, c) => {
      const own = rule.own
      const content = (
        <>
          <span className="block min-w-0 flex-1 wrap-anywhere">
            {words(rule)}
            {!own && <span className="sr-only"> ({t('specs.transition.asBefore')})</span>}
          </span>
          {problems.length > 0 && <TriangleAlert role="img" aria-label={t('specs.transition.problem.mark')} className="mt-0.5 size-4 shrink-0 text-destructive" />}
        </>
      )
      const text = `flex w-full min-w-0 items-start gap-1.5 px-2 py-1.5 text-left text-label-sm ${own ? 'font-medium' : 'text-foreground/70'}`
      return (
        <td key={step} className={`border-b border-l border-border p-0 align-top ${own ? LOOK[look(rule)] : ''}`} data-look={look(rule)} data-own={own ? '' : undefined} data-problem={problems.length > 0 ? problems.map((p) => p.kind).join(' ') : undefined}>
          {mayEdit ? (
            <button
              type="button"
              tabIndex={n === row && c === col ? 0 : -1}
              className={`${text} min-h-9 hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent`}
              onFocus={() => setAt([n, c])}
              onClick={() => onOpen({ kind, id, step })}
              data-cell={`${kind}:${id}:${step}`}
            >
              {content}
            </button>
          ) : <div className={text} data-cell={`${kind}:${id}:${step}`}>{content}</div>}
        </td>
      )
    })
  const rowHead = 'sticky left-0 z-10 w-40 min-w-32 max-w-56 border-b border-border bg-background px-3 py-1.5 text-left align-top text-label-sm font-normal sm:w-64 sm:max-w-80'
  const group = 'border-b border-border bg-foreground/[0.03] px-3 py-1.5 text-left text-label-sm font-semibold'

  return (
    <div className="min-w-0 overflow-x-auto rounded-md border border-border" role="region" aria-label={t('specs.transition.table')} tabIndex={mayEdit ? -1 : 0} data-print-scroll="">
      <table ref={grid} role={mayEdit ? 'grid' : undefined} aria-label={t('specs.transition.table')} onKeyDown={mayEdit ? onKeyDown : undefined} className="w-full border-separate border-spacing-0" style={{ minWidth: `${8 + steps.length * 9}rem` }} data-transition-table={steps.length}>
        <thead>
          <tr>
            <th scope="col" className={`${rowHead} font-semibold`}>{t('specs.transition.feature')}</th>
            {steps.map((s, n) => (
              <th key={s.id} scope="col" className="min-w-36 border-b border-l border-border px-2 py-1.5 text-left align-top text-label-sm font-normal" aria-current={s.id === table.today ? 'step' : undefined} data-step-head={s.id}>
                <span className="block font-semibold wrap-anywhere">{n + 1}. <span {...nameProps(s.name, 200)} /></span>
                <span className="block text-foreground/80"><StepDay step={s} day={day} /></span>
                {s.id === table.today && <span className="mt-0.5 inline-block rounded bg-accent-tint px-1.5 font-medium text-accent" data-transition-today="">{t('specs.transition.today')}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.features.map(({ feature, cells: list }, n) => (
            <tr key={feature.itemId} data-transition-feature={feature.itemId}>
              <th scope="row" className={rowHead}>
                <span className="block wrap-anywhere" style={{ paddingInlineStart: `${Math.min(feature.depth - 1, 4) * 0.75}rem` }}>
                  <span {...nameProps(feature.name, 200)} />
                  {feature.gone && <span className="text-foreground/70"> ({t('specs.transition.gone')})</span>}
                  {feature.state === 'dropped' && <span className="text-foreground/70"> ({t(STATE_KEYS.dropped)})</span>}
                </span>
              </th>
              {cells('feature', feature.itemId, list, n, (r: TransitionFeatureRule) => r.use, (r) => <FeatureWords rule={r} />)}
            </tr>
          ))}
        </tbody>
        {shown.records.length > 0 && (
          <tbody>
            <tr><th scope="rowgroup" colSpan={steps.length + 1} className={group}>{t('specs.transition.records')}</th></tr>
            {shown.records.map(({ record, cells: list }, n) => (
              <tr key={record.id} data-transition-record={record.id}>
                <th scope="row" className={rowHead}><span className="block wrap-anywhere" {...nameProps(record.name, 200)} /></th>
                {cells('record', record.id, list, shown.features.length + n, (r: TransitionRecordRule) => r.owner, (r) => <RecordWords rule={r} />)}
              </tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  )
}
