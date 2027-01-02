/** The tables of a test database, from which a person chooses what agents may be asked about (DAT-4). */
import { useDeferredValue, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ListedTable, TableAt, TablesListed } from '@nexgile/agent-spec/studio-link'
import { lookedFor, written } from '@nexgile/agent-spec/signs'
import { STUDIO_TABLES_LIMITS } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../../format'
import { MoreButton, SaidHere } from '../../changes/parts'
import { FIELD } from '../parts'
import { rowsWords } from './asked-words'

const ROWS = 100

/** JSON, because the name of a table can have a point in it: "a.b" in c is not "b" in a. */
export const tableKey = ({ schema, name }: TableAt): string => JSON.stringify([schema, name])

export interface TableChooserProps {
  listed: TablesListed
  /** By `tableKey`. */
  chosen: ReadonlyMap<string, TableAt>
  /** The names of the tables that the map has already, as `sales.orders`. */
  known: ReadonlySet<string>
  disabled: boolean
  onChoose(tables: readonly TableAt[], isChosen: boolean): void
}

export function TableChooser({ listed, chosen, known, disabled, onChoose }: TableChooserProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const [rows, setRows] = useMoreLines(ROWS)
  const texts = useMemo(() => listed.tables.map((table) => ({ table, text: lookedFor(`${table.schema}.${table.name}\n${table.comment ?? ''}`) })), [listed])
  const wanted = lookedFor(useDeferredValue(words).trim())
  const found = useMemo(() => (wanted === '' ? listed.tables : texts.filter(({ text }) => text.includes(wanted)).map(({ table }) => table)), [listed, texts, wanted])
  const room = STUDIO_TABLES_LIMITS.drafted - chosen.size
  const free = found.filter((table) => table.readable && !chosen.has(tableKey(table)))
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <label htmlFor={id} className="text-label-sm font-medium">{t('studio.map.questions.database.find')}</label>
          <input id={id} type="search" dir="auto" maxLength={200} value={words} onChange={({ target }) => { setWords(target.value); setRows(ROWS) }} className={`${FIELD} h-9 w-full`} data-find-table="" />
        </div>
        <button
          type="button" disabled={disabled || (chosen.size === 0 && (free.length === 0 || free.length > room))} onClick={() => (chosen.size > 0 ? onChoose([...chosen.values()], false) : onChoose(free, true))}
          className="min-h-9 rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:text-secondary disabled:no-underline" data-choose-tables={chosen.size > 0 ? 'none' : 'all'}
        >
          {chosen.size > 0 ? t('studio.map.together.chooseNone') : t('studio.map.questions.database.chooseAll', { count: free.length, number: formatNumber(free.length) })}
        </button>
      </div>
      <p role="status" className="text-label-sm text-secondary" data-tables-found={found.length}>{t('studio.map.questions.database.found', { count: found.length, number: formatNumber(found.length) })}</p>
      <ul role="list" aria-label={t('studio.map.questions.list.tables')} className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background" data-table-list="">
        {found.slice(0, rows).map((table) => {
          const key = tableKey(table)
          const isChosen = chosen.has(key)
          return (
            <li key={key} data-table={`${table.schema}.${table.name}`}>
              <label className="flex min-w-0 cursor-pointer items-start gap-3 px-3 py-2 has-disabled:cursor-default hover:bg-fill-hover">
                <input type="checkbox" checked={isChosen} disabled={disabled || !table.readable || (!isChosen && room <= 0)} onChange={({ target }) => onChoose([table], target.checked)} className="mt-1 size-4 shrink-0 accent-[color:var(--accent)]" />
                <TableLine table={table} isKnown={known.has(`${table.schema}.${table.name}`) || known.has(table.name)} />
              </label>
            </li>
          )
        })}
      </ul>
      {found.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-more-tables="">{t('studio.map.more', { number: formatNumber(found.length - rows) })}</MoreButton>}
      {listed.more > 0 && <p className="text-label-sm text-secondary" data-tables-left-out="">{t('studio.map.questions.database.moreThere', { count: listed.more, number: formatNumber(listed.more) })}</p>}
      <SaidHere>{room <= 0 && <p className="text-label-sm text-secondary" data-tables-full="">{t('studio.map.questions.database.full', { max: formatNumber(STUDIO_TABLES_LIMITS.drafted) })}</p>}</SaidHere>
    </div>
  )
}

function TableLine({ table: { schema, name, kind, columns, rows, readable, comment }, isKnown }: { table: ListedTable; isKnown: boolean }) {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2">
        <bdi dir="ltr" className="text-label font-medium wrap-anywhere">{written(`${schema}.${name}`)}</bdi>
        {isKnown && <span className="rounded-full bg-accent-tint px-2 py-0.5 text-label-sm font-medium text-accent" data-table-known="">{t('studio.map.questions.database.known')}</span>}
      </span>
      <span className="text-label-sm text-secondary">
        {[kind === 'view' && t('studio.map.questions.database.view'), t('studio.map.questions.database.columns', { count: columns, number: formatNumber(columns) }), rows !== null && rowsWords(t, { rows, isGuess: true })].filter(Boolean).join(' · ')}
      </span>
      {comment && <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{written(comment)}</span>}
      {!readable && <span className="text-label-sm text-secondary" data-not-readable="">{t('studio.map.questions.database.notReadable')}</span>}
    </span>
  )
}
