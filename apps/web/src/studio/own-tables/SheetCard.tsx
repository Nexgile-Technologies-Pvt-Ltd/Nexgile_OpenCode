/** One sheet of a file with tables, before it is added (DAT-6): what was found in it, what a person says about it, and what becomes of it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DayOrder, Point, TableNote } from '@nexgile/agent-spec/own-tables'
import { COLUMN_TYPES, type BusinessObject, type ColumnType } from '@nexgile/agent-spec/schema'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { SUMMARY } from '../layout'
import { FIELD, LABEL } from '../tests/parts'
import type { HowMeant, SeenColumn, SeenSheet, SeenTable } from './table-file'
import type { ColumnUse } from './take-in'
import { columnsWords, KIND_KEYS, noteWords, problemWords, readWith, rowsWords, USE_KEYS } from './words'

export interface SheetCardProps {
  sheet: SeenSheet
  /** What it is called, when that is not the name of the sheet. */
  name?: string
  /** For a list inside of the rows of another table: which one that is, whether it is added too, and by which column a row names its own. */
  belongs?: { to: string; by: string; isTaken: boolean } | null
  /** Of a text there is one table, and nothing to choose from. */
  isOnly: boolean
  isTaken: boolean
  /** The table that came from this sheet before. */
  before: BusinessObject | null
  asNew: boolean
  /** Which column is which field of `before`. */
  fields: ReadonlyMap<string, string>
  /** Why it cannot take the place of `before`. */
  blocked: string | null
  how: HowMeant
  chosenUse(column: SeenColumn): ColumnUse
  disabled: boolean
  onTake(isTaken: boolean): void
  onAsNew(asNew: boolean): void
  onHow(how: HowMeant): void
  onUse(letter: string, use: ColumnUse): void
}

const LETTERS = 60
const short = (text: string): string => ([...text].length > LETTERS ? `${[...text].slice(0, LETTERS - 1).join('')}…` : text)

export function SheetCard({ sheet, name: own, belongs = null, isOnly, isTaken, before, asNew, fields, blocked, how, chosenUse, disabled, onTake, onAsNew, onHow, onUse }: SheetCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const name = own ?? sheet.sheet ?? t('studio.ownTables.sheet.whole')
  const table = sheet.ok ? sheet.table : null
  const isOdd = !sheet.ok && sheet.problem.code === 'odd'
  const kept = before && !asNew ? before : null
  return (
    <li className={`flex min-w-0 flex-col gap-3 rounded-lg border p-3 ${sheet.ok ? 'border-border' : 'border-destructive/40'}`} data-sheet={sheet.at} data-sheet-is={sheet.ok ? (blocked ? 'blocked' : 'ready') : sheet.problem.code}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        {isOnly ? <h3 id={`${id}-name`} dir="auto" className="min-w-0 text-label font-semibold wrap-anywhere">{name}</h3> : (
          <label className="flex min-w-0 items-start gap-2 text-label font-semibold">
            <input type="checkbox" checked={isTaken} disabled={disabled || !sheet.ok} onChange={({ target }) => onTake(target.checked)} aria-describedby={`${id}-size`} className="mt-0.5 size-4 shrink-0 accent-accent" data-take-sheet="" />
            <span id={`${id}-name`} dir="auto" className="min-w-0 wrap-anywhere">{name}</span>
          </label>
        )}
        {table && <span id={`${id}-size`} className="text-label-sm text-secondary" data-sheet-size="">{`${rowsWords(t, table.count)}, ${columnsWords(t, table.columns.length)}`}</span>}
      </div>
      {!sheet.ok && (
        <div className="flex min-w-0 flex-col gap-2">
          <p dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-sheet-problem="">{problemWords(t, sheet.problem)}</p>
          {isOdd && (
            <div role="group" aria-labelledby={`${id}-name`} className="flex min-w-0 flex-wrap gap-2">
              <SecondaryButton onClick={() => onHow({ ...how, oddAsText: true })} disabled={disabled} data-odd-as-text="">{t('studio.ownTables.sheet.asText')}</SecondaryButton>
              {how.types && <SecondaryButton onClick={() => onHow(without(how, 'types'))} disabled={disabled} data-kinds-back="">{t('studio.ownTables.sheet.kindsBack')}</SecondaryButton>}
            </div>
          )}
        </div>
      )}
      {table && isTaken && (
        <>
          {before && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-becomes`} className={LABEL}>{t('studio.ownTables.sheet.becomes')}</label>
              <select id={`${id}-becomes`} value={asNew ? 'new' : 'rows'} disabled={disabled} onChange={({ target }) => onAsNew(target.value === 'new')} className={`${FIELD} h-9 w-full max-w-md`} data-becomes="">
                <option value="rows">{t('studio.ownTables.sheet.replaces', { title: before.title })}</option>
                <option value="new">{t('studio.ownTables.sheet.asNew')}</option>
              </select>
              {kept && !blocked && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.ownTables.sheet.stays', { title: kept.title })}</p>}
            </div>
          )}
          {blocked && <Notice><span dir="auto" className="wrap-anywhere" data-sheet-blocked="">{blocked}</span></Notice>}
          {belongs && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-sheet-belongs={belongs.isTaken}>{t(belongs.isTaken ? 'studio.ownTables.sheet.belongs' : 'studio.ownTables.sheet.belongsLeft', { title: belongs.to, column: short(belongs.by) })}</p>}
          <Notes notes={table.notes} how={how} disabled={disabled} onHow={onHow} />
          <details className="min-w-0" open={isOnly || undefined}>
            <summary aria-describedby={`${id}-name`} className={SUMMARY} data-show-columns="">{t('studio.ownTables.columns.show')}</summary>
            <Columns table={table} known={kept ? fields : NONE} how={how} chosenUse={chosenUse} disabled={disabled} onHow={onHow} onUse={onUse} />
          </details>
          {!kept && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-sheet-key={table.key.length}>{table.key.length === 0 ? t('studio.ownTables.sheet.noKey') : t('studio.ownTables.sheet.key', { columns: headingsOf(table, table.key) })}</p>}
        </>
      )}
    </li>
  )
}
const NONE: ReadonlyMap<string, string> = new Map()

/** The columns with these names, as the file calls them. */
export const headingsOf = ({ columns }: Pick<SeenTable, 'columns'>, names: readonly string[]): string => columns.filter(({ name }) => names.includes(name)).map(({ heading, letter }) => `"${short(heading ?? letter)}"`).join(', ')

/** A number that can be meant in two ways, for a person who said which way before this sheet was seen. */
const TWO_WAYS = '1.234'

/** What there is to say about how the file was read. A question that the person has answered stays, because they can change their mind. */
function Notes({ notes, how, disabled, onHow }: { notes: readonly TableNote[]; how: HowMeant; disabled: boolean; onHow(how: HowMeant): void }) {
  const [written, setWritten] = useState(TWO_WAYS)
  const of = (code: TableNote['code']) => notes.filter((note) => note.code === code)
  const [order, point] = [of('guessed_order'), of('guessed_point')]
  const lines: Array<{ key: string; note: TableNote | null; asks: Asked | null }> = [
    ...notes.filter(({ code }) => code !== 'guessed_order' && code !== 'guessed_point').map((note, index) => ({ key: `note-${index}`, note, asks: null })),
    ...(order.length > 0 || !how.order ? order : [null]).map((note, index) => ({ key: `order-${index}`, note, asks: { code: 'guessed_order' as const } })),
    ...(point.length > 0 || !how.point ? point : [null]).map((note, index) => ({ key: `point-${index}`, note, asks: { code: 'guessed_point' as const, written: note?.code === 'guessed_point' ? note.written : written } })),
  ]
  if (lines.length === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-2">
      {lines.map(({ key, note, asks }) => (
        <NoteLine key={key} note={note} asks={asks} how={how} disabled={disabled} onHow={(next) => { if (asks?.code === 'guessed_point') setWritten(asks.written); onHow(next) }} />
      ))}
    </ul>
  )
}
type Asked = { code: 'guessed_order' } | { code: 'guessed_point'; written: string }

/** Something about how the file was read. Where it could be meant in two ways, the person says which one. */
function NoteLine({ note, asks, how, disabled, onHow }: { note: TableNote | null; asks: Asked | null; how: HowMeant; disabled: boolean; onHow(how: HowMeant): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md bg-sunken p-2 text-label-sm" data-sheet-note={note?.code ?? asks?.code}>
      {note && <p dir="auto" className="wrap-anywhere">{noteWords(t, note)}</p>}
      {asks?.code === 'guessed_order' && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label htmlFor={`${id}-order`} className={LABEL}>{t('studio.ownTables.order.label')}</label>
          <select id={`${id}-order`} value={how.order ?? ''} disabled={disabled} onChange={({ target }) => onHow(without({ ...how, order: target.value as DayOrder }, target.value === '' && 'order'))} className={`${FIELD} h-8`} data-day-order="">
            <option value="">{t('studio.ownTables.asRead')}</option>
            <option value="day_first">{t('studio.ownTables.order.day')}</option>
            <option value="month_first">{t('studio.ownTables.order.month')}</option>
          </select>
        </div>
      )}
      {asks?.code === 'guessed_point' && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label htmlFor={`${id}-point`} className={LABEL}>{t('studio.ownTables.point.label', { written: asks.written })}</label>
          <select id={`${id}-point`} value={how.point ?? ''} disabled={disabled} onChange={({ target }) => onHow(without({ ...how, point: target.value as Point }, target.value === '' && 'point'))} className={`${FIELD} h-8`} data-number-point="">
            <option value="">{t('studio.ownTables.asRead')}</option>
            {(['.', ','] as const).map((point) => <option key={point} value={point}>{readWith(asks.written, point)}</option>)}
          </select>
        </div>
      )}
    </li>
  )
}
const without = (how: HowMeant, name: 'order' | 'point' | 'types' | false): HowMeant => {
  if (!name) return how
  const { [name]: _, ...others } = how
  return others
}

interface ColumnsProps {
  table: SeenTable
  /** The columns that the table of the project has already, by their letters: what is said about them stays. */
  known: ReadonlyMap<string, string>
  how: HowMeant
  chosenUse(column: SeenColumn): ColumnUse
  disabled: boolean
  onHow(how: HowMeant): void
  onUse(letter: string, use: ColumnUse): void
}
function Columns({ table: { columns, rows }, known, how, chosenUse, disabled, onHow, onUse }: ColumnsProps) {
  const { t } = useTranslation()
  return (
    <div className="mt-2 max-h-96 min-w-0 overflow-auto rounded-md border border-border" tabIndex={0} role="group" aria-label={t('studio.ownTables.columns.show')}>
      <table className="w-full text-start text-label-sm">
        <thead className="sticky top-0 bg-sunken">
          <tr>{(['name', 'values', 'kind', 'use'] as const).map((one) => <th key={one} scope="col" className="px-2 py-1.5 text-start font-medium text-secondary">{t(HEADS[one])}</th>)}</tr>
        </thead>
        <tbody>
          {columns.map((column, index) => {
            const heading = column.heading ?? column.letter
            const isKnown = known.has(column.letter)
            const values = rows.map((row) => row[index]!)
            return (
              <tr key={column.letter} className="border-t border-border align-top" data-column={column.name} data-column-type={column.type} data-column-use={isKnown ? 'known' : chosenUse(column)}>
                <th scope="row" dir="auto" className="min-w-28 px-2 py-2.5 text-start font-medium wrap-anywhere">{short(heading)}</th>
                <td dir="auto" className="min-w-36 px-2 py-2.5 text-secondary wrap-anywhere">{values.map((value) => (value === null ? t('studio.ownTables.columns.none') : short(value))).join(' · ')}</td>
                <td className="px-2 py-1">
                  {isKnown ? <span className="block py-1.5">{t(KIND_KEYS[column.type])}</span> : (
                    <select value={column.type} disabled={disabled} aria-label={t('studio.ownTables.columns.kindOf', { name: heading })} onChange={({ target }) => onHow({ ...how, types: { ...how.types, [column.letter]: target.value as ColumnType } })} className={`${FIELD} h-8`} data-kind-of={column.letter}>
                      {COLUMN_TYPES.map((type) => <option key={type} value={type}>{t(KIND_KEYS[type])}</option>)}
                    </select>
                  )}
                </td>
                <td className="px-2 py-1">
                  {isKnown ? <span className="block py-1.5 text-secondary">{t('studio.ownTables.columns.known')}</span> : (
                    <select value={chosenUse(column)} disabled={disabled} aria-label={t('studio.ownTables.columns.useOf', { name: heading })} onChange={({ target }) => onUse(column.letter, target.value as ColumnUse)} className={`${FIELD} h-8`} data-use-of={column.letter}>
                      {(['asked', 'person', 'closed'] as const).map((use) => <option key={use} value={use}>{t(USE_KEYS[use])}</option>)}
                    </select>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
const HEADS = { name: 'studio.ownTables.columns.name', values: 'studio.ownTables.columns.values', kind: 'studio.ownTables.columns.kind', use: 'studio.ownTables.columns.use' } as const
