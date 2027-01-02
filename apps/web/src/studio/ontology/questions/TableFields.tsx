/** The form of a table that agents may ask (DAT-4): what its columns are called and mean, what may be done with them, and which rows each role sees. */
import { useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { lookedFor, written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { MoreButton } from '../../changes/parts'
import { useMapText } from '../map-text'
import { FIELD, LABEL } from '../parts'
import { COLUMN_RIGHTS, TAXES, type ColumnRight } from './asked-words'
import { waysOfDays, withDays } from './digit-days'
import { comparable, ConditionField, fieldsOf, INPUT, itemsOf, Labelled, textOf, TEXT_BUTTON, withField, WordsField, type Fields } from './form-parts'
import { waysOfKeeping, withKeeping } from './kept-in'
import { canBeRate, firstRate, rateSaid, withRate, type RateSaid, type RateWay } from './rate-of-row'

export interface AskedFieldsProps {
  content: Fields
  disabled: boolean
  /** The column that the person came for, which is there however many stand before it. */
  aboutColumn?: string | null
  onChange(content: Record<string, unknown>): void
}

/** So many columns are drawn at first: each has a dozen fields. */
const ROWS = 30

export interface ColumnsFormProps extends AskedFieldsProps {
  /** Takes a column out of the entry. Without it each column of the entry stays. `nameOf`: what the button is called for somebody who does not see where it stands. */
  takeOut?: { nameOf(column: string): string; press(name: string): void }
  /** Below the columns, such as the way to add one. */
  children?: ReactNode
}

/** With which rows each role sees. */
export function TableFields(props: ColumnsFormProps) {
  return <><RolesForm {...props} /><ColumnsForm {...props} /></>
}

/** What the columns are called and mean, and what may be done with them. */
export function ColumnsForm({ content, disabled, aboutColumn = null, onChange, takeOut, children }: ColumnsFormProps) {
  const t = useMapText()
  const id = useId()
  const [words, setWords] = useState('')
  const [rows, setRows] = useState(ROWS)
  const wanted = lookedFor(useDeferredValue(words).trim())
  const columns = useMemo(() => Object.entries(fieldsOf(content.fields)).map(([name, value]) => [name, fieldsOf(value)] as const), [content.fields])
  const found = wanted === '' ? columns : columns.filter(([name, { title, column }]) => lookedFor(`${name}\n${textOf(title)}\n${textOf(column)}`).includes(wanted))
  const drawn = Math.max(rows, wanted === '' && aboutColumn !== null ? found.findIndex(([name]) => name === aboutColumn) + 1 : 0)
  const unitColumns = useMemo(() => columns.filter(([, { type, format, personal }]) => type === 'string' && format === undefined && personal !== true).map(([name, { title, column }]) => ({ name, called: written(textOf(title) || textOf(column) || name) })), [columns])
  const setColumn = (name: string, next: Fields) => onChange({ ...content, fields: { ...fieldsOf(content.fields), [name]: next } })
  return (
    <section aria-labelledby={`${id}-columns`} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-change-group="fields">
      <h3 id={`${id}-columns`} className="text-label font-medium">{t('studio.map.questions.form.columns')}</h3>
      {columns.length > ROWS && (
        <Labelled label={t('studio.map.questions.form.findColumn')}>{(ids) => <input {...ids} type="search" dir="auto" value={words} onChange={({ target }) => { setWords(target.value); setRows(ROWS) }} className={INPUT} data-find-column="" />}</Labelled>
      )}
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {found.slice(0, drawn).map(([name, field]) => <ColumnForm key={name} name={name} field={field} disabled={disabled} onChange={(next) => setColumn(name, next)} takeOut={takeOut} unitColumns={unitColumns} fields={fieldsOf(content.fields)} />)}
      </ul>
      {found.length > drawn && <MoreButton reading={false} onMore={() => setRows(drawn + ROWS)} className="self-start">{t('studio.map.more', { number: formatNumber(found.length - drawn) })}</MoreButton>}
      {children}
    </section>
  )
}

/** What a column can never do, whatever somebody presses: a text has no sum, and a list no group. */
function possible({ type, format }: Fields): ReadonlySet<ColumnRight> {
  const isAmount = type === 'integer' || (type === 'string' && format === 'decimal')
  const isSingle = type !== 'array' && type !== 'object'
  return new Set(COLUMN_RIGHTS.filter((right) => (right === 'add_up' ? isAmount : right === 'show' || isSingle)))
}

function ColumnForm({ name, field, disabled, onChange, takeOut, unitColumns, fields }: { unitColumns: readonly UnitColumn[]; fields: Fields; name: string; field: Fields; disabled: boolean; onChange(field: Record<string, unknown>): void; takeOut: ColumnsFormProps['takeOut'] }) {
  const t = useMapText()
  const { title, description, column, agents_may: may, also, examples, value_words: valueWords, personal, type, format } = field
  const called = written(textOf(title) || textOf(column) || name)
  const chosen = new Set(itemsOf(may))
  const can = possible(field)
  const isNever = may === 'never'
  const say = (next: ColumnRight[] | 'never') => {
    // a column that no question touches has no examples, and no words for its values
    const { examples: _examples, value_words: _words, ...others } = field
    onChange({ ...(next === 'never' ? others : field), agents_may: next })
  }
  const toggle = (right: ColumnRight) => {
    const next = COLUMN_RIGHTS.filter((one) => can.has(one) && (one === right ? !chosen.has(one) : chosen.has(one)))
    if (next.length > 0) return say(next)
    const { agents_may: _gone, ...others } = field
    onChange(others)
  }
  const hasValues = !isNever && personal !== true && (type === 'integer' || (type === 'string' && format === undefined))
  const typed = (words: readonly string[]): (string | number)[] => (type === 'integer' ? words.filter((one) => /^-?\d+$/.test(one)).map(Number) : [...words])
  return (
    <li className="rounded-lg border border-border bg-background" data-change-column={name}>
      {/* Every column has the same fields: the group says of which one they are */}
      <div role="group" aria-label={called} className="flex min-w-0 flex-col gap-2 p-3">
        <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Labelled label={t('studio.map.questions.form.columnTitle', { column: written(textOf(column) || name) })}>
            {(ids) => <input {...ids} type="text" dir="auto" value={textOf(title)} disabled={disabled} onChange={({ target }) => onChange(withField(field, 'title', target.value || undefined))} className={INPUT} data-column-title="" />}
          </Labelled>
          <Labelled label={t('studio.map.questions.column.means')}>
            {(ids) => <input {...ids} type="text" dir="auto" value={textOf(description)} disabled={disabled} onChange={({ target }) => onChange(withField(field, 'description', target.value || undefined))} className={INPUT} data-column-means="" />}
          </Labelled>
        </div>
        <fieldset className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <legend className="sr-only">{t('studio.map.questions.column.may')}</legend>
          <span aria-hidden="true" className={LABEL}>{t('studio.map.questions.column.may')}</span>
          {COLUMN_RIGHTS.map((right) => (
            <label key={right} className="inline-flex min-h-7 items-center gap-1.5 text-label-sm has-disabled:text-secondary">
              <input type="checkbox" checked={chosen.has(right)} disabled={disabled || !can.has(right)} onChange={() => toggle(right)} className="size-4 shrink-0 accent-[color:var(--accent)]" data-column-may={right} />{t(`studio.map.questions.may.${right}`)}
            </label>
          ))}
          <label className="inline-flex min-h-7 items-center gap-1.5 text-label-sm font-medium text-destructive">
            <input type="checkbox" checked={isNever} disabled={disabled} onChange={() => { if (isNever) { const { agents_may: _gone, ...others } = field; onChange(others) } else say('never') }} className="size-4 shrink-0 accent-[color:var(--destructive)]" data-column-may="never" />{t('studio.map.questions.may.never')}
          </label>
          {personal === true && <span className="text-label-sm text-secondary">{t('studio.map.questions.column.personal')}</span>}
          {takeOut && <button type="button" disabled={disabled} onClick={() => takeOut.press(name)} aria-label={takeOut.nameOf(called)} className={`${TEXT_BUTTON} ms-auto`} data-column-out="">{t('studio.map.decide.takeOut')}</button>}
        </fieldset>
        {!isNever && (
          <details className="min-w-0" data-column-words="">
            <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.map.questions.form.words')}</summary>
            <div className="mt-2 grid min-w-0 gap-3 sm:grid-cols-2">
              <WordsField name="also" label={t('studio.form.label.fields_also')} hint={t('studio.map.questions.form.comma')} value={itemsOf(also)} disabled={disabled} onChange={(words) => onChange(withField(field, 'also', words.length > 0 ? words : undefined))} />
              {hasValues && <WordsField name="examples" label={t('studio.form.label.fields_examples')} hint={t('studio.map.questions.form.examplesHint')} value={itemsOf(examples)} disabled={disabled} onChange={(words) => onChange(withField(field, 'examples', typed(words).length > 0 ? typed(words) : undefined))} />}
              <DaysChoice field={field} disabled={disabled} onChange={onChange} />
              <KeptChoice field={field} disabled={disabled} onChange={onChange} />
              <RateChoice name={name} field={field} fields={fields} columns={unitColumns} disabled={disabled} onChange={onChange} />
              <TaxChoice field={field} disabled={disabled} onChange={onChange} />
              <UnitChoice field={field} columns={unitColumns} disabled={disabled} onChange={onChange} />
              {hasValues && <ValueWords value={itemsOf(valueWords).map(fieldsOf)} disabled={disabled} typed={typed} onChange={(next) => onChange(withField(field, 'value_words', next.length > 0 ? next : undefined))} />}
            </div>
          </details>
        )}
      </div>
    </li>
  )
}

/** Many systems keep a day as digits, and nothing in them says it. Once somebody has said how it stands there, questions take the column for one with days. */
function DaysChoice({ field, disabled, onChange }: { field: Fields; disabled: boolean; onChange(field: Record<string, unknown>): void }) {
  const t = useMapText()
  // what the column was, for whoever takes the days back again
  const [before, setBefore] = useState<Fields | null>(null)
  const ways = waysOfDays(before ?? field)
  if (ways.length === 0) return null
  const choose = (way: string) => {
    if (before === null && field.format !== 'date') setBefore(field)
    onChange(withDays(field, way === '' ? null : way, before))
  }
  return (
    <Labelled label={t('studio.map.questions.form.days')} hint={t('studio.map.questions.form.daysHint')}>
      {(ids) => (
        <select {...ids} value={textOf(field.written)} disabled={disabled} onChange={({ target }) => choose(target.value)} className={INPUT} data-column-days="">
          <option value="">{t(field.format === 'date' && before === null ? 'studio.map.questions.form.daysReal' : 'studio.map.questions.form.daysNone')}</option>
          {ways.map(([way, day]) => <option key={way} value={way}>{t('studio.map.questions.form.daysLike', { day })}</option>)}
        </select>
      )}
    </Labelled>
  )
}

/** Whole cents, or thousands of euros: the digits are right, and whoever reads them is wrong by a hundred. Once somebody has said it, every question and every number has the amount in full. */
function KeptChoice({ field, disabled, onChange }: { field: Fields; disabled: boolean; onChange(field: Record<string, unknown>): void }) {
  const t = useMapText()
  // what the column was, for whoever takes it back again
  const [before, setBefore] = useState<Fields | null>(null)
  const ways = waysOfKeeping(field)
  if (ways.length === 0) return null
  const choose = (way: string) => {
    if (before === null && field.kept_in === undefined) setBefore(field)
    onChange(withKeeping(field, way === '' ? null : way, before))
  }
  return (
    <Labelled label={t('studio.map.questions.form.kept')} hint={t('studio.map.questions.form.keptHint')}>
      {(ids) => (
        <select {...ids} value={textOf(field.kept_in)} disabled={disabled} onChange={({ target }) => choose(target.value)} className={INPUT} data-column-kept="">
          <option value="">{t('studio.map.questions.form.keptNone')}</option>
          {ways.map((way) => <option key={way} value={way}>{t(`studio.changes.word.keptIn.${way}`)}</option>)}
        </select>
      )}
    </Labelled>
  )
}

/** What people have paid and the price without the tax are both euros, and a source rarely says which of them a column holds. Nobody has to say it, and then nothing is refused. */
function TaxChoice({ field, disabled, onChange }: { field: Fields; disabled: boolean; onChange(field: Record<string, unknown>): void }) {
  const t = useMapText()
  if (field.type !== 'string' || field.format !== 'decimal' || field.unit !== undefined || field.unit_field !== undefined || field.rate !== undefined) return null
  return (
    <Labelled label={t('studio.map.questions.form.tax')} hint={t('studio.map.questions.form.taxHint')}>
      {(ids) => (
        <select {...ids} value={textOf(field.tax)} disabled={disabled} onChange={({ target }) => onChange(withField(field, 'tax', target.value || undefined))} className={INPUT} data-column-tax="">
          <option value="">{t('studio.map.questions.form.taxNone')}</option>
          {TAXES.map((tax) => <option key={tax} value={tax}>{t(`studio.map.questions.form.taxIs.${tax}`)}</option>)}
        </select>
      )}
    </Labelled>
  )
}

const RATE_WAYS = ['times', 'divided'] as const satisfies readonly RateWay[]
/** SAP writes what one dollar is worth in euros, and Business Central how many dollars one euro is worth. Nobody sees in the digits which of the two it is, and once somebody has said it every question is right. */
function RateChoice({ name, field, fields, columns, disabled, onChange }: { name: string; field: Fields; fields: Fields; columns: readonly UnitColumn[]; disabled: boolean; onChange(field: Record<string, unknown>): void }) {
  const t = useMapText()
  const [way, setWay] = useState<RateWay | null>(null)
  // what may be done with the column before somebody said that it is a rate
  const [before, setBefore] = useState<unknown>(undefined)
  if (!canBeRate(field)) return null
  const isField = (one: string): boolean => columns.some((column) => column.name === one)
  const said = rateSaid(field.rate, isField, way)
  const say = (next: RateSaid) => onChange(withRate(field, next))
  const choose = (next: string) => {
    if (next === '') { setWay(null); return onChange({ ...withRate(field, null), ...(before !== undefined && { agents_may: before }) }) }
    setWay(next as RateWay)
    if (said) return say({ ...said, way: next as RateWay })
    setBefore(field.agents_may)
    const { [name]: _own, ...others } = fields
    say({ ...firstRate(others, columns), way: next as RateWay })
  }
  // a currency of its own can stand where the form has a column, and the form only keeps that
  const ofs = said === null || said.of === '' || isField(said.of) ? columns : [...columns, { name: said.of, called: said.of }]
  return (
    <div className="flex min-w-0 flex-col gap-2 sm:col-span-2" data-rate-of={name}>
      <Labelled label={t('studio.map.questions.form.rate')} hint={t('studio.map.questions.form.rateHint')}>
        {(ids) => (
          <select {...ids} value={said?.way ?? ''} disabled={disabled} onChange={({ target }) => choose(target.value)} className={INPUT} data-column-rate="">
            <option value="">{t('studio.map.questions.form.rateNone')}</option>
            {RATE_WAYS.map((one) => <option key={one} value={one}>{t(one === 'times' ? 'studio.map.questions.form.rateTimes' : 'studio.map.questions.form.rateDivided')}</option>)}
          </select>
        )}
      </Labelled>
      {said && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <Labelled label={t('studio.map.questions.form.rateOf')}>
            {(ids) => (
              <select {...ids} value={said.of} disabled={disabled} onChange={({ target }) => say({ ...said, of: target.value })} className={INPUT} data-rate-amount="">
                <option value="">{t('studio.map.questions.form.unitNone')}</option>
                {ofs.map((one) => <option key={one.name} value={one.name}>{one.called}</option>)}
              </select>
            )}
          </Labelled>
          <Labelled label={t('studio.map.questions.form.rateInto')}>
            {(ids) => (
              <select {...ids} value={isField(said.into) ? said.into : ONE_UNIT} disabled={disabled} onChange={({ target }) => say({ ...said, into: target.value === ONE_UNIT ? '' : target.value })} className={INPUT} data-rate-into="">
                <option value={ONE_UNIT}>{t('studio.map.questions.form.rateSame')}</option>
                {columns.map((one) => <option key={one.name} value={one.name}>{one.called}</option>)}
              </select>
            )}
          </Labelled>
          {!isField(said.into) && (
            <Labelled label={t('studio.map.questions.form.rateWhich')}>
              {(ids) => <input {...ids} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={3} value={said.into} disabled={disabled} onChange={({ target }) => say({ ...said, into: target.value.toUpperCase() })} className={INPUT} data-rate-code="" />}
            </Labelled>
          )}
        </div>
      )}
    </div>
  )
}

/** A column of the same table that can hold the unit of each row. */
interface UnitColumn { name: string; called: string }
const ONE_UNIT = ':one'
/** In what a number is counted: the same in every row, or what another column says in each. Nobody has to say it, and then nothing is refused. Money is counted in its currency. */
function UnitChoice({ field, columns, disabled, onChange }: { field: Fields; columns: readonly UnitColumn[]; disabled: boolean; onChange(field: Record<string, unknown>): void }) {
  const t = useMapText()
  // an empty text of a unit is none, and the field to write it in has to stay
  const [isOpen, setOpen] = useState(false)
  const { unit, unit_field: holder, ...own } = field
  const { type, format, currency, currency_field: money } = own
  if (!(type === 'integer' || (type === 'string' && format === 'decimal')) || currency !== undefined || money !== undefined || own.rate !== undefined) return null
  const isOne = unit !== undefined || (isOpen && holder === undefined)
  // the unit can stand in another table, and the form only keeps that
  const all = textOf(holder) === '' || columns.some(({ name }) => name === holder) ? columns : [...columns, { name: textOf(holder), called: written(textOf(holder)) }]
  const choose = (value: string) => { setOpen(value === ONE_UNIT); onChange(value === '' || value === ONE_UNIT ? own : { ...own, unit_field: value }) }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Labelled label={t('studio.map.questions.form.unit')} hint={t('studio.map.questions.form.unitHint')}>
        {(ids) => (
          <select {...ids} value={isOne ? ONE_UNIT : textOf(holder)} disabled={disabled} onChange={({ target }) => choose(target.value)} className={INPUT} data-column-unit="">
            <option value="">{t('studio.map.questions.form.unitNone')}</option>
            <option value={ONE_UNIT}>{t('studio.map.questions.form.unitSame')}</option>
            {all.map(({ name, called }) => <option key={name} value={name}>{t('studio.map.questions.form.unitIn', { column: called })}</option>)}
          </select>
        )}
      </Labelled>
      {isOne && (
        <Labelled label={t('studio.map.questions.form.unitWhich')}>
          {(ids) => <input {...ids} type="text" dir="auto" maxLength={40} value={textOf(unit)} disabled={disabled} onChange={({ target }) => { setOpen(true); onChange(target.value === '' ? own : { ...own, unit: target.value }) }} className={INPUT} data-column-unit-name="" />}
        </Labelled>
      )}
    </div>
  )
}

/** "DACH" is DE, AT and CH. */
function ValueWords({ value, disabled, typed, onChange }: { value: readonly Fields[]; disabled: boolean; typed(words: readonly string[]): (string | number)[]; onChange(value: Fields[]): void }) {
  const t = useMapText()
  const change = (at: number, next: Fields) => onChange(value.map((one, index) => (index === at ? next : one)))
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 sm:col-span-2" data-value-words={value.length}>
      <legend className={`${LABEL} mb-1`}>{t('studio.form.label.value_words')}</legend>
      {value.map((one, index) => (
        <div key={index} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end gap-2">
          <Labelled label={t('studio.form.label.word')}>{(ids) => <input {...ids} type="text" dir="auto" value={textOf(one.word)} disabled={disabled} onChange={({ target }) => change(index, { ...one, word: target.value })} className={INPUT} data-value-word="" />}</Labelled>
          <WordsField name="values" label={t('studio.map.questions.form.values')} value={itemsOf(one.values)} disabled={disabled} onChange={(words) => change(index, { ...one, values: typed(words) })} />
          <Remove label={t('studio.map.questions.form.removeWord', { word: textOf(one.word) })} disabled={disabled} onClick={() => onChange(value.filter((_, at) => at !== index))} />
        </div>
      ))}
      <button type="button" disabled={disabled} onClick={() => onChange([...value, { word: '', values: [] }])} className={TEXT_BUTTON} data-add-word="">{t('studio.map.questions.form.addWord')}</button>
    </fieldset>
  )
}

function Remove({ label, disabled, onClick }: { label: string; disabled: boolean; onClick(): void }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="grid size-9 shrink-0 place-items-center rounded-lg text-secondary hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 aria-hidden="true" className="size-4" /></button>
}

const NO_ROLE = { who: 'role:', where: '' }

/** Which rows each role sees, and what else is said about the table for questions. */
function RolesForm({ content, disabled, onChange }: AskedFieldsProps) {
  const t = useMapText()
  const id = useId()
  const questions = fieldsOf(content.questions)
  const rows = itemsOf(questions.rows).map(fieldsOf)
  const columns = useMemo(() => comparable(content.fields, { withPerson: true }), [content.fields])
  const say = (next: Fields) => onChange({ ...content, questions: next })
  const setRows = (next: readonly Fields[]) => say({ ...questions, rows: next })
  const change = (at: number, next: Fields) => setRows(rows.map((one, index) => (index === at ? next : one)))
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-change-group="questions">
      <h3 id={`${id}-title`} className="text-label font-medium">{t('studio.map.questions.rows.title')}</h3>
      <p className="text-label-sm text-secondary">{t('studio.map.questions.form.rowsHint')}</p>
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {rows.map((one, index) => {
          const isAll = one.all === true
          const role = textOf(one.who).replace(/^role:/, '')
          return (
            <li key={index} className="rounded-lg border border-border bg-background" data-role-form={index}>
              <div role="group" aria-label={role || t('studio.map.questions.form.role')} className="flex min-w-0 flex-col gap-3 p-3">
                <div className="flex min-w-0 flex-wrap items-end gap-3">
                  <div className="min-w-0 flex-1 basis-40"><Labelled label={t('studio.map.questions.form.role')}>{(ids) => <input {...ids} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={64} value={role} disabled={disabled} onChange={({ target }) => change(index, { ...one, who: `role:${target.value.trim()}` })} className={INPUT} data-role-name="" data-answer-here="" />}</Labelled></div>
                  <div className="min-w-0"><Labelled label={t('studio.map.questions.rows.rows')}>{(ids) => (
                    <select {...ids} value={isAll ? 'all' : 'some'} disabled={disabled} onChange={({ target }) => { const { all: _all, where: _where, ...others } = one; change(index, target.value === 'all' ? { ...others, all: true } : { ...others, where: '' }) }} className={`${FIELD} h-9`} data-role-rows="">
                      <option value="all">{t('studio.map.questions.rows.all')}</option>
                      <option value="some">{t('studio.map.questions.form.someRows')}</option>
                    </select>
                  )}</Labelled></div>
                  <Remove label={t('studio.map.questions.form.removeRole', { role })} disabled={disabled} onClick={() => setRows(rows.filter((_, at) => at !== index))} />
                </div>
                {!isAll && <ConditionField name="role" label={t('studio.form.label.rows_where')} value={textOf(one.where)} columns={columns} withPerson disabled={disabled} onChange={(where) => change(index, { ...one, where })} />}
              </div>
            </li>
          )
        })}
      </ul>
      <div><SecondaryButton disabled={disabled} onClick={() => setRows([...rows, NO_ROLE])} data-add-role="" data-answer-here="">{t('studio.map.questions.form.addRole')}</SecondaryButton></div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        <WordsField name="questions-also" label={t('studio.form.label.questions_also')} hint={t('studio.map.questions.form.comma')} value={itemsOf(questions.also)} disabled={disabled} onChange={(words) => say(withField(questions, 'also', words.length > 0 ? words : undefined))} />
        <Labelled label={t('studio.form.label.questions_connection')}>{(ids) => <input {...ids} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={64} value={textOf(questions.connection)} disabled={disabled} onChange={({ target }) => say({ ...questions, connection: target.value.trim() })} className={INPUT} data-questions-connection="" />}</Labelled>
        <Labelled label={t('studio.map.questions.form.zone')} hint={t('studio.map.questions.form.zoneHint')}>{(ids) => <input {...ids} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={64} value={textOf(questions.time_zone)} disabled={disabled} onChange={({ target }) => say(withField(questions, 'time_zone', target.value.trim() || undefined))} className={INPUT} data-questions-zone="" />}</Labelled>
      </div>
    </section>
  )
}
