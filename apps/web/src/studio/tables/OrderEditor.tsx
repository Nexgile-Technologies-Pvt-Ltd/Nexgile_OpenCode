/** What is more important in a table that goes by it (FLW-4): the values of a result, the most important first. With several results, the first one counts first. */
import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { valuesIn, writeResult, type ColumnSaid, type TableColumn, type TableDraft } from '@nexgile/agent-spec/tables'
import { FOCUS } from '../changes/parts'

const BUTTON = `flex size-6 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:opacity-40 pointer-coarse:size-9 ${FOCUS}`

export interface OrderEditorProps {
  columns: readonly TableColumn[]
  draft: TableDraft
  mayEdit: boolean
  onSay(place: number, column: Omit<ColumnSaid, 'kind'>): void
}

export function OrderEditor({ columns, draft, mayEdit, onSay }: OrderEditorProps) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const results = columns.flatMap((column, place) => (column.kind === 'output' && column.schema.type !== 'object' && column.schema.type !== 'array' ? [{ column, place }] : []))
  const counted = results.filter(({ column }) => column.order !== undefined && column.order.length > 0)
  const others = results.filter((one) => !counted.includes(one))
  const say = ({ column: { name, schema, isRequired }, place }: (typeof results)[number], order: TableColumn['order']) => onSay(place, { name, schema, isRequired, ...(order && order.length > 0 && { order }) })
  const known = ({ column: { schema }, place }: (typeof results)[number]) => valuesIn(schema, draft.rows.map(({ cells }) => cells[place] ?? ''))
  /** The focus goes with the value, or stays at the box when its button is gone. */
  const focus = (selector: string) => requestAnimationFrame(() => (box.current?.querySelector<HTMLButtonElement>(`${selector}:not(:disabled)`) ?? box.current)?.focus())
  return (
    <div ref={box} tabIndex={-1} role="group" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 border-t border-border px-3 py-2 outline-none sm:px-4" data-table-order="">
      <p id={`${id}-title`} className="font-medium">{t('studio.tables.order.title')}</p>
      {counted.map((one, index) => {
        const { column, place } = one
        const order = [...column.order!]
        const missing = known(one).filter((value) => !order.includes(value))
        const words = (value: (typeof order)[number]) => writeResult(value, column.schema)
        const move = (at: number, by: 1 | -1) => {
          say(one, order.toSpliced(at, 1).toSpliced(at + by, 0, order[at]!))
          focus(`[data-order-of="${column.name}"] li:nth-child(${at + by + 1}) [data-order-${by === 1 ? 'down' : 'up'}]`)
        }
        return (
          <div key={place} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5" data-order-of={column.name}>
            <span dir="auto" className="text-secondary wrap-anywhere">{t(index === 0 ? 'studio.tables.order.by' : 'studio.tables.order.then', { column: column.title })}</span>
            <ol role="list" className="flex min-w-0 flex-wrap items-center gap-1.5">
              {order.map((value, at) => (
                <li key={String(value)} className="flex min-w-0 items-center gap-0.5 rounded-lg border border-border bg-background ps-2 pe-0.5" data-order-value={String(value)}>
                  <span className="tabular-nums text-secondary">{t('studio.tables.order.place', { number: at + 1 })}</span>
                  <span dir="auto" className="px-1 font-medium wrap-anywhere">{words(value)}</span>
                  {mayEdit && (
                    <>
                      <button type="button" disabled={at === 0} onClick={() => move(at, -1)} aria-label={t('studio.tables.order.up', { value: words(value) })} title={t('studio.tables.order.up', { value: words(value) })} className={BUTTON} data-order-up=""><ArrowUp aria-hidden="true" className="size-3.5" /></button>
                      <button type="button" disabled={at === order.length - 1} onClick={() => move(at, 1)} aria-label={t('studio.tables.order.down', { value: words(value) })} title={t('studio.tables.order.down', { value: words(value) })} className={BUTTON} data-order-down=""><ArrowDown aria-hidden="true" className="size-3.5" /></button>
                      <button type="button" onClick={() => { say(one, order.toSpliced(at, 1)); focus('button') }} aria-label={t('studio.tables.order.out', { value: words(value) })} title={t('studio.tables.order.out', { value: words(value) })} className={BUTTON} data-order-out=""><X aria-hidden="true" className="size-3.5" /></button>
                    </>
                  )}
                </li>
              ))}
            </ol>
            {missing.length > 0 && (
              <span className="flex min-w-0 flex-wrap items-center gap-1.5" data-order-missing={missing.length}>
                <span className="text-destructive">{t('studio.tables.order.missing')}</span>
                {missing.map((value) => (mayEdit
                  ? <button key={String(value)} type="button" onClick={() => { say(one, [...order, value]); focus(`[data-order-of="${column.name}"] li:nth-child(${order.length + 1}) button`) }} className={`rounded-sm font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`} data-order-add={String(value)}>{t('studio.tables.order.add', { value: words(value) })}</button>
                  : <span key={String(value)} dir="auto">{words(value)}</span>))}
              </span>
            )}
          </div>
        )
      })}
      {mayEdit && others.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {others.map((one) => {
            const { schema } = one.column
            const values = (schema.type === 'string' || schema.type === 'integer') && schema.enum ? schema.enum : schema.type === 'boolean' ? [true, false] : known(one)
            return (
              <button
                key={one.place} type="button" disabled={values.length === 0} onClick={() => { say(one, values); focus(`[data-order-of="${one.column.name}"] button`) }}
                className={`rounded-sm font-medium text-accent underline-offset-2 hover:underline disabled:text-secondary disabled:no-underline ${FOCUS}`} data-order-by={one.column.name}
              >
                {t(counted.length === 0 ? 'studio.tables.order.goBy' : 'studio.tables.order.goByToo', { column: one.column.title })}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
