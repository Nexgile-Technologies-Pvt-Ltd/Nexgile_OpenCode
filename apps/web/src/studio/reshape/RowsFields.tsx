/**
 * The questions about the rows of a file (FIL-3): which file, which sheet, and which of its columns become which fields. With an example that
 * the person has on the computer, its sheets, headings and kinds are proposed. The example is no part of the package: a run reads its own file.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileSpreadsheet, LoaderCircle, Plus, X } from 'lucide-react'
import { MOST_FILE_ROWS } from '@nexgile/agent-spec/data-step'
import { LANGUAGE_NAMES } from '@nexgile/agent-spec/expr'
import { COLUMN_TYPES, type ColumnType, type RowsResult } from '@nexgile/agent-spec/schema'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatBytes, formatLanguageName } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { dropSecondClick } from '../../settings/components/second-click'
import { PANEL_BUTTON, PANEL_LABEL } from '../edit/panel'
import { CONTROL } from '../form/inputs'
import { FOCUS_INSIDE } from '../changes/parts'
import { columnWords } from '../data-words'
import { EXAMPLE_KINDS, MOST_EXAMPLE_BYTES, MOST_EXAMPLE_ROWS } from './example-file'
import { BOXES, Missing, OPTION, Part, Parts, SMALL, type PartProps } from './parts'
import { NEW_COLUMN, resultOf, sheetOf, tableOf, whatIsOpen, withColumns, type Column, type Rows, type Where } from './recipes'
import type { Examples, WhyNoExample } from './use-examples'

export interface RowsFieldsProps {
  id: string
  recipe: Rows
  disabled: boolean
  examples: Examples
  /** That of the workflow. */
  timeZone: string
  part(of: string): Omit<PartProps, 'children'>
  set(next: Rows): void
  listChoice(of: 'file', value: string, onChange: (text: string) => void): ReactNode
  /** The values that are known here and can stand in a cell of this kind, also as one of a list, by where they come from. */
  valuesFor(type: ColumnType): ReadonlyMap<string, readonly ValueForCell[]>
  /** An expression in words. */
  inWords(expression: string): string
}
export interface ValueForCell { text: string; words: string }

const NAMED = 'named:'

export function RowsFields({ id, recipe, disabled, examples, timeZone, part, set, listChoice, valuesFor, inWords }: RowsFieldsProps) {
  const { t } = useTranslation()
  const { file, sheetBy, sheet, header, columns } = recipe
  const [isSheetOpen, isHeaderOpen] = [part('sheet').isOpen, part('header').isOpen]
  const example = examples.files.get(file)
  // while the number of a sheet is typed, the first one is as good as any
  const looked = example?.look((isSheetOpen ? undefined : sheetOf(recipe).sheet) ?? 1, header.trim() === '' || isHeaderOpen ? undefined : Number(header))
  const look = looked?.is === 'there' ? looked.look : undefined
  const { proposed } = look ?? {}
  const table = proposed && tableOf(proposed)
  const isProposed = table !== undefined && JSON.stringify(table.columns) === JSON.stringify(columns)

  /**
   * Each proposal is taken once, and only as long as the person has changed nothing of the one before. Kept are the columns of the proposal,
   * also of one that was not taken: what the person wrote is never what the next example, sheet or row of headings may replace.
   */
  const last = useRef<{ proposed: unknown; columns: string } | null>(null)
  useEffect(() => {
    if (table === undefined || disabled || last.current?.proposed === proposed) return
    const isFree = columns.length === 0 || JSON.stringify(columns) === last.current?.columns
    last.current = { proposed, columns: JSON.stringify(table.columns) }
    if (isFree) set({ ...recipe, ...table, header: header || table.header })
  })

  const result = resultOf(recipe) as RowsResult | null
  const { rows_of: _, where: __, ...asked } = result ?? { rows_of: '', columns: {} }
  const count = result && example ? example.countOf(asked, timeZone) : null
  return (
    <>
      {listChoice('file', file, (next) => { examples.alsoFor(next, file); set({ ...recipe, file: next }) })}
      <ExampleChoice id={id} disabled={disabled} examples={examples} expression={file}>
        {example && looked && (
          looked.is === 'reading' ? t('studio.reshape.rows.reading', { name: example.name })
            : looked.is === 'failed' ? <span className="text-destructive">{whyWords(t, example.name, looked.why)}</span>
              : (
                  <>
                    <span data-example-facts="">{factsOf(t, example.name, looked.look.sheets, proposed?.rows)}</span>
                    {isProposed && <span className="block text-secondary">{t('studio.reshape.rows.proposed')}</span>}
                    {count !== null && count > MOST_EXAMPLE_ROWS && <span className="block text-secondary" data-only-first="">{t('studio.reshape.rows.first', { shown: MOST_EXAMPLE_ROWS, count })}</span>}
                  </>
                )
        )}
      </ExampleChoice>
      <Part {...part('sheet')} label={t('studio.reshape.rows.sheet')} problem={look && !proposed && !isSheetOpen ? t('studio.reshape.rows.why.sheet', { name: example!.name }) : null}>
        <select
          id={`${id}-sheet`} disabled={disabled} className={`${CONTROL} h-9 truncate`} data-choose-sheet=""
          value={sheetBy === 'name' && look?.sheets.includes(sheet) ? `${NAMED}${sheet}` : sheetBy}
          onChange={({ target: { value } }) => {
            const next = value.startsWith(NAMED) ? { sheetBy: 'name' as const, sheet: value.slice(NAMED.length) } : { sheetBy: value as Rows['sheetBy'], sheet: '' }
            // the row was the one of the other sheet
            set({ ...recipe, ...next, ...(example && { header: '' }) })
          }}
        >
          <option value="">{look?.sheets[0] ? t('studio.reshape.rows.sheetFirstIs', { name: look.sheets[0] }) : t('studio.reshape.rows.sheetFirst')}</option>
          {look?.sheets.map((name) => name !== '' && <option key={name} value={`${NAMED}${name}`}>{name}</option>)}
          <option value="name">{t('studio.reshape.rows.sheetByName')}</option>
          <option value="number">{t('studio.reshape.rows.sheetByNumber')}</option>
        </select>
        {sheetBy !== '' && !(sheetBy === 'name' && look?.sheets.includes(sheet)) && (
          <>
            <label htmlFor={`${id}-sheet-is`} className={PANEL_LABEL}>{t(`studio.reshape.rows.sheetIs.${sheetBy}`)}</label>
            <input id={`${id}-sheet-is`} dir="auto" value={sheet} maxLength={sheetBy === 'name' ? 31 : 4} inputMode={sheetBy === 'name' ? 'text' : 'numeric'} autoComplete="off" disabled={disabled} onChange={({ target }) => set({ ...recipe, sheet: target.value })} className={`${CONTROL} h-9`} data-sheet-is="" />
          </>
        )}
      </Part>
      <Part {...part('header')} label={t('studio.reshape.rows.header')} isOpen={false} problem={isHeaderOpen ? t('studio.reshape.rows.headerWrong') : null} hint={header === '' ? `${t('studio.reshape.rows.headerAbout')}${proposed?.head ? ` ${t('studio.reshape.rows.headerFound', { name: example!.name, number: proposed.head })}` : ''}` : undefined}>
        <input id={`${id}-header`} value={header} inputMode="numeric" maxLength={7} autoComplete="off" disabled={disabled} aria-invalid={isHeaderOpen || undefined} aria-describedby={`${id}-header-about`} onChange={({ target }) => set({ ...recipe, header: target.value })} className={`${CONTROL} h-9`} data-header-row="" />
      </Part>
      <ColumnsChoice {...part('columns')} columns={columns} proposed={table?.columns ?? []} disabled={disabled} onChange={(next) => set(withColumns(recipe, next))}>
        {table && !isProposed && table.columns.length > 0 && (
          <SecondaryButton disabled={disabled} onClick={() => set({ ...recipe, ...table, header: header || table.header })} className="self-start" data-take-proposed="">{t('studio.reshape.rows.takeProposed', { count: table.columns.length })}</SecondaryButton>
        )}
      </ColumnsChoice>
      <WhereChoice {...part('where')} id={id} recipe={recipe} disabled={disabled} set={set} valuesFor={valuesFor} inWords={inWords} />
      <Part {...part('language')} label={t('studio.reshape.rows.language')} isOpen={false}>
        <select id={`${id}-language`} value={recipe.language} disabled={disabled} onChange={({ target }) => set({ ...recipe, language: target.value })} className={`${CONTROL} h-9 truncate`} data-choose-language="">
          <option value="">{t('studio.reshape.rows.languageNone')}</option>
          {LANGUAGE_NAMES.map((one) => <option key={one} value={one}>{formatLanguageName(one)}</option>)}
        </select>
      </Part>
    </>
  )
}

/** Which rows are taken: a column and what stands in it. Without one, all of them. */
function WhereChoice({ id, recipe, disabled, set, valuesFor, inWords, ...part }: Pick<RowsFieldsProps, 'id' | 'recipe' | 'disabled' | 'set' | 'valuesFor' | 'inWords'> & Omit<PartProps, 'children'>) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const { where } = recipe
  const columns = recipe.columns.filter(({ field }) => field.trim() !== '')
  const change = (at: number, next: Partial<Where>) => set({ ...recipe, where: where.map((one, index) => (index === at ? { ...one, ...next } : one)) })
  if (columns.length === 0 && where.length === 0) return null
  return (
    <Parts {...part} id={`${id}-where`}>
      <p className="text-label-sm text-secondary">{t('studio.reshape.rows.whereAbout', { count: MOST_FILE_ROWS })}</p>
      <div ref={box} className="flex min-w-0 flex-col gap-3 empty:hidden">
        {where.map(({ field, is }, index) => {
          const choices = valuesFor(columns.find((one) => one.field.trim() === field)?.type ?? 'text')
          return (
            <div key={index} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1" data-where={index}>
              <select value={field} disabled={disabled} aria-label={t('studio.reshape.rows.whereField', { number: index + 1 })} onChange={({ target }) => change(index, { field: target.value, is: '' })} className={`${CONTROL} h-9 min-w-0 truncate`} data-where-field="">
                <option value="">{t('studio.form.choose')}</option>
                {field !== '' && !columns.some((one) => one.field.trim() === field) && <option value={field}>{t('studio.form.missing', { name: field })}</option>}
                {columns.map((one) => <option key={one.field} value={one.field.trim()} disabled={where.some((other, at) => at !== index && other.field === one.field.trim())}>{one.field.trim()}</option>)}
              </select>
              <span className="shrink-0 text-label-sm text-secondary">{t('studio.reshape.rows.whereIs')}</span>
              <select value={is} disabled={disabled} aria-label={t('studio.reshape.rows.whereValue', { number: index + 1 })} onChange={({ target }) => change(index, { is: target.value })} className={`${CONTROL} h-9 min-w-0 truncate`} data-where-value="">
                <option value="">{t('studio.form.choose')}</option>
                {is !== '' && ![...choices.values()].flat().some(({ text }) => text === is) && <option value={is}>{inWords(is)}</option>}
                {[...choices].map(([from, all]) => <optgroup key={from} label={from}>{all.map(({ text, words }) => <option key={text} value={text}>{words}</option>)}</optgroup>)}
              </select>
              <button
                type="button" disabled={disabled} aria-label={t('studio.reshape.rows.takeWhere', { number: index + 1 })} title={t('studio.reshape.rows.takeWhere', { number: index + 1 })} className={SMALL} data-take-where=""
                onClick={() => {
                  dropSecondClick(window)
                  set({ ...recipe, where: where.filter((_, at) => at !== index) })
                  focusSoon(() => box.current?.querySelector<HTMLElement>(`[data-where="${Math.max(0, index - 1)}"] select`) ?? box.current?.parentElement?.querySelector<HTMLElement>('[data-add-where]'))
                }}
              ><X aria-hidden="true" className="size-3.5" /></button>
            </div>
          )
        })}
      </div>
      {where.length < columns.length && (
        <button
          type="button" disabled={disabled} className={`${PANEL_BUTTON} self-start`} data-add-where=""
          onClick={(event) => { if (event.detail < 2) { set({ ...recipe, where: [...where, { field: '', is: '' }] }); focusSoon(() => box.current?.querySelector<HTMLElement>(`[data-where="${where.length}"] select`)) } }}
        ><Plus aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.reshape.rows.addWhere')}</button>
      )}
    </Parts>
  )
}

type Say = ReturnType<typeof useTranslation>['t']
const whyWords = (t: Say, name: string, why: WhyNoExample): string => t(`studio.reshape.rows.why.${why}`, { name, max: formatBytes(MOST_EXAMPLE_BYTES) })
function factsOf(t: Say, name: string, sheets: readonly string[], rows: number | undefined): string {
  const has = rows === undefined ? '' : rows > MOST_FILE_ROWS ? t('studio.reshape.rows.manyRows', { count: MOST_FILE_ROWS }) : t('studio.reshape.rows.rows', { count: rows })
  // a table that is written as text has no sheets
  const facts = [sheets[0] === '' ? '' : t('studio.reshape.rows.sheets', { count: sheets.length }), has].filter((one) => one !== '')
  return t('studio.reshape.rows.facts', { name, facts: facts.join(', ') })
}

/** The example: chosen, said in a line, and forgotten again. */
function ExampleChoice({ id, disabled, examples: { files, refused, take, drop }, expression, children }: { id: string; disabled: boolean; examples: Examples; expression: string; children: ReactNode }) {
  const { t } = useTranslation()
  const [picker, choose] = [useRef<HTMLInputElement>(null), useRef<HTMLDivElement>(null)]
  const example = files.get(expression)
  const isReading = example !== undefined && typeof children === 'string'
  return (
    <div ref={choose} role="group" aria-labelledby={`${id}-example`} aria-describedby={`${id}-example-about`} className="flex min-w-0 flex-col gap-1.5" data-example={example?.name ?? ''}>
      <span id={`${id}-example`} className={PANEL_LABEL}>{t('studio.reshape.rows.example')}</span>
      <p id={`${id}-example-about`} className="text-label-sm text-secondary">{t('studio.reshape.rows.exampleAbout')}</p>
      <div role="status" dir="auto" className="flex min-w-0 items-start gap-1.5 text-label-sm wrap-anywhere empty:sr-only" data-example-says="">
        {example && (isReading ? <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin text-secondary motion-reduce:animate-none" /> : <FileSpreadsheet aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />)}
        {example && <div className="min-w-0">{children}</div>}
      </div>
      <p role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden" data-example-refused="">{refused ? whyWords(t, refused.name, refused.why) : ''}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <button type="button" disabled={disabled} onClick={() => picker.current?.click()} className={PANEL_BUTTON} data-choose-example="">{t(example ? 'studio.reshape.rows.anotherExample' : 'studio.reshape.rows.chooseExample')}</button>
        {example && <button type="button" disabled={disabled} onClick={() => { drop(expression); focusSoon(() => choose.current?.querySelector<HTMLElement>('[data-choose-example]')) }} className={PANEL_BUTTON} data-drop-example="">{t('studio.reshape.rows.dropExample')}</button>}
        <input
          ref={picker} type="file" accept={EXAMPLE_KINDS.join(',')} hidden tabIndex={-1} data-example-file=""
          onChange={({ target }) => {
            const [chosen] = target.files ?? []
            // the same file can be chosen again, after somebody has changed it
            target.value = ''
            if (chosen) void take(expression, chosen)
          }}
        />
      </div>
    </div>
  )
}

interface ColumnsChoiceProps extends PartProps {
  columns: readonly Column[]
  /** Those of the example. */
  proposed: readonly Column[]
  disabled: boolean
  onChange(next: Column[]): void
}
const isSame = (a: Column, b: Column): boolean => a.by === b.by && a.from.trim().toLowerCase() === b.from.trim().toLowerCase()

function ColumnsChoice({ id, label, isOpen, isAsked, columns, proposed, disabled, onChange, children }: ColumnsChoiceProps) {
  const { t } = useTranslation()
  const box = useRef<HTMLFieldSetElement>(null)
  const [shown, setShown] = useState<number | null>(null)
  const others = proposed.filter((one) => !columns.some((taken) => isSame(taken, one)))
  /** Gets the focus as soon as it is drawn, before the second press of a double click comes. */
  const wanted = useRef<string | null>(null)
  useEffect(() => {
    const target = wanted.current === null ? null : box.current?.querySelector<HTMLElement>(wanted.current)
    if (!target) return
    wanted.current = null
    target.focus()
  })
  const focusOn = (what: string) => { wanted.current = what }
  const add = (column: Column) => onChange([...columns, column])
  const take = (at: number) => {
    dropSecondClick(window)
    onChange(columns.filter((_, index) => index !== at))
    setShown(null)
    focusOn(columns.length === 1 ? '[data-add-column]' : `[data-column="${Math.max(0, at - 1)}"] [data-column-words]`)
  }
  return (
    <fieldset ref={box} className="flex min-w-0 flex-col gap-1.5" data-parts="columns">
      <legend className={`${PANEL_LABEL} mb-1 wrap-anywhere`}>{label}{isOpen && <> <Missing isAsked={isAsked} /></>}</legend>
      {children}
      {columns.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {columns.map((column, index) => {
            const open = whatIsOpen(columns, index)
            const isShown = shown === index || (isAsked && open !== null)
            return (
              <li key={index} className="flex min-w-0 flex-col rounded-md border border-border bg-raised" data-column={index} data-open-column={open ?? ''}>
                <div className="flex min-w-0 items-center gap-1 pe-1">
                  <button type="button" aria-expanded={isShown} onClick={() => setShown(isShown ? null : index)} dir="auto" className={`min-h-8 min-w-0 flex-1 rounded-md px-2 py-1 text-start text-label-sm wrap-anywhere hover:bg-fill-hover ${FOCUS_INSIDE} ${open === null ? '' : 'text-secondary'}`} data-column-words="">
                    {open === null ? columnWords(t, column) : t('studio.reshape.rows.columnAt', { number: index + 1 })}
                  </button>
                  <button type="button" disabled={disabled} aria-label={t('studio.reshape.rows.takeColumn', { number: index + 1 })} title={t('studio.reshape.rows.takeColumn', { number: index + 1 })} onClick={() => take(index)} className={SMALL} data-take-column=""><X aria-hidden="true" className="size-3.5" /></button>
                </div>
                {isShown && <ColumnFields id={`${id}-${index}`} column={column} open={open} disabled={disabled} onChange={(next) => onChange(columns.map((one, at) => (at === index ? next : one)))} />}
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {others.length > 0 && columns.length > 0 && (
          <select value="" disabled={disabled} aria-label={t('studio.reshape.rows.addProposed')} onChange={({ target }) => { const chosen = others[Number(target.value)]; if (chosen) add({ ...chosen, field: freeName(chosen.field, columns) }) }} className={`${CONTROL} h-9 max-w-full truncate`} data-add-proposed={others.length}>
            <option value="">{t('studio.reshape.rows.addProposed')}</option>
            {others.map((one, index) => <option key={`${one.by} ${one.from}`} value={index}>{columnWords(t, one)}</option>)}
          </select>
        )}
        <button
          type="button" disabled={disabled} className={`${PANEL_BUTTON} self-start`} data-add-column=""
          onClick={() => {
            // the new column takes the place of the button, and the second click of a double click would close it
            dropSecondClick(window)
            add(NEW_COLUMN)
            setShown(columns.length)
            focusOn(`[data-column="${columns.length}"] input`)
          }}
        ><Plus aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.reshape.rows.addColumn')}</button>
      </div>
    </fieldset>
  )
}

/** A person may have given the name to another column. */
function freeName(name: string, columns: readonly Column[]): string {
  const isFree = (one: string) => !columns.some(({ field }) => field.trim() === one)
  for (let number = 2, one = name; ; number++) {
    if (isFree(one)) return one
    one = `${name}${number}`
  }
}

/** The ways to say what is not right yet. That something is empty says the mark beside its question. */
const PROBLEMS = { name: 'studio.form.nameForm.field_name', twice: 'studio.form.nameTaken', letter: 'studio.reshape.rows.letterWrong' } as const

function ColumnFields({ id, column, open, disabled, onChange }: { id: string; column: Column; open: ReturnType<typeof whatIsOpen>; disabled: boolean; onChange(next: Column): void }) {
  const { t } = useTranslation()
  const { field, by, from, type, optional } = column
  const problem = open === 'name' || open === 'twice' || open === 'letter' ? t(PROBLEMS[open], { name: field.trim() }) : null
  const isOfName = open === 'field' || open === 'name' || open === 'twice'
  const isOfFrom = open === 'from' || open === 'letter'
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border p-2" data-column-fields="">
      <Part id={`${id}-field`} label={t('studio.reshape.rows.field')} isOpen={open === 'field'} isAsked problem={isOfName ? problem : null}>
        <input id={`${id}-field`} dir="auto" value={field} maxLength={64} autoComplete="off" spellCheck={false} disabled={disabled} aria-invalid={(isOfName && open !== 'field') || undefined} aria-describedby={`${id}-field-about`} onChange={({ target }) => onChange({ ...column, field: target.value })} className={`${CONTROL} h-9`} data-column-field="" />
      </Part>
      <Part id={`${id}-from`} label={t('studio.reshape.rows.from')} isOpen={open === 'from'} isAsked problem={isOfFrom ? problem : null}>
        <div className="flex min-w-0 gap-1">
          <select value={by} disabled={disabled} aria-label={t('studio.reshape.rows.by')} onChange={({ target }) => onChange({ ...column, by: target.value as Column['by'], from: '' })} className={`${CONTROL} h-9 !w-auto max-w-1/2 truncate`} data-column-by="">
            <option value="heading">{t('studio.reshape.rows.byHeading')}</option>
            <option value="column">{t('studio.reshape.rows.byLetter')}</option>
          </select>
          <input id={`${id}-from`} dir="auto" value={from} maxLength={by === 'column' ? 3 : 255} autoComplete="off" spellCheck={false} disabled={disabled} aria-invalid={open === 'letter' || undefined} aria-describedby={`${id}-from-about`} onChange={({ target }) => onChange({ ...column, from: target.value })} className={`${CONTROL} h-9 flex-1`} data-column-from="" />
        </div>
      </Part>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-type`} className={PANEL_LABEL}>{t('studio.form.label.columns_type')}</label>
        <select id={`${id}-type`} value={type} disabled={disabled} onChange={({ target }) => onChange({ ...column, type: target.value as ColumnType })} className={`${CONTROL} h-9 truncate`} data-column-type="">
          {COLUMN_TYPES.map((one) => <option key={one} value={one}>{t(`studio.words.cell.${one}`)}</option>)}
        </select>
      </div>
      <label className={OPTION}>
        <input type="checkbox" checked={optional} disabled={disabled} onChange={({ target }) => onChange({ ...column, optional: target.checked })} className={BOXES} data-column-optional="" />
        <span className="min-w-0 wrap-anywhere">{t('studio.form.label.columns_optional')}</span>
      </label>
    </div>
  )
}
