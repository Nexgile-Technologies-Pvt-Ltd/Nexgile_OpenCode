/** The second part of `starts/<start>/table`: which column of the table fills which field of the form, and how the table writes its numbers and days. */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { useId } from 'react'
import { useTexts } from '../state/console.tsx'
import type { Draft } from '../starts/input.ts'
import { InputFields } from '../starts/pages/InputFields.tsx'
import { CARD } from '../ui/card.ts'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { type Checked, type Line, onlyThese, type Taken, textOf, unusedColumns } from './table.ts'

type Writing = { decimal: '.' | ','; days: 'ymd' | 'dmy' | 'mdy' }
const DECIMALS = ['.', ','] as const
const DAYS = ['dmy', 'ymd', 'mdy'] as const

export interface MappingProps {
  schema: ObjectData
  checked: Checked
  columns: readonly string[]
  /** The first line that goes, so that whoever chooses a column sees what stands in it. */
  sample: Line | undefined
  taken: Taken
  draft: Draft
  /** What is wrong with what stands for every line, by the field. */
  problems: ReadonlyMap<string, string>
  isOff: boolean
  onTake(taken: Taken): void
  onDraft(draft: Draft): void
  onWriting(writing: Writing): void
  /** `Customer, Country` */
  nameOf(field: string): string
}

/** `-`: nothing. `=`: the same for every line. Else the number of a column, for a heading can be any text. */
const [NOTHING, ALWAYS] = ['-', '=']

export function Mapping({ schema, checked, columns, sample, taken, draft, problems, isOff, onTake, onDraft, onWriting, nameOf }: MappingProps) {
  const { t, language } = useTexts()
  const id = useId()
  const fields = checked.fields.filter(({ isFile, hasRows }) => !isFile && !hasRows)
  const beside = checked.fields.filter(({ isFile, hasRows }) => isFile || hasRows)
  const always = Object.keys(taken).filter((field) => taken[field] === 'always')
  const unused = unusedColumns(columns, taken)
  const isIn = (...types: string[]): boolean => fields.some((field) => types.includes(field.type) && typeof taken[field.id] === 'object')
  const list = (names: readonly string[]): string => new Intl.ListFormat(language).format(names.map((name) => t('runs.quoted', { text: visible(name) })))
  const choose = (field: string, value: string): void => {
    const { [field]: _, ...others } = taken
    onTake(value === NOTHING ? others : { ...others, [field]: value === ALWAYS ? 'always' : { column: columns[Number(value)]! } })
  }
  const chosen = (field: string): string => {
    const from = taken[field]
    return from === undefined ? NOTHING : from === 'always' ? ALWAYS : String(columns.indexOf(from.column))
  }
  const { writing } = checked
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3 text-label`}>
      <h2 id={id} className="text-label-lg font-semibold">{t('lists.fields')}</h2>
      <p className="text-secondary">{t('lists.fields.what')}</p>
      <Table label={t('lists.fields')} isInCard look="short" columns={[{ id: 'field', name: t('lists.fields.field'), className: 'w-2/5' }, { id: 'from', name: t('lists.fields.from') }, { id: 'first', name: t('lists.fields.first'), className: 'w-1/4' }]}>
        {fields.map((field) => {
          const from = taken[field.id]
          const lacks = checked.problems.some((one) => one.field === field.id) && from !== 'always'
          return (
            <Row key={field.id} data-taken={field.id}>
              <RowName><span className="font-medium">{visible(nameOf(field.id))}</span>{!field.required && <span className="text-secondary"> {t('inbox.field.optional')}</span>}</RowName>
              <Cell of="from">
                <select aria-label={t('lists.fields.from.of', { field: visible(nameOf(field.id)) })} aria-invalid={lacks} aria-describedby={lacks ? `${id}-lacks-${field.id}` : undefined} className={FIELD} value={chosen(field.id)} disabled={isOff} onChange={({ target }) => choose(field.id, target.value)}>
                  <option value={NOTHING}>{t('lists.fields.nothing')}</option>
                  <option value={ALWAYS}>{t('lists.fields.always')}</option>
                  <optgroup label={t('lists.fields.columns')}>{columns.map((column, at) => <option key={column} value={at}>{visible(column)}</option>)}</optgroup>
                </select>
                {lacks && <p id={`${id}-lacks-${field.id}`} className="mt-1 font-medium text-destructive">{t('lists.fields.missing')}</p>}
              </Cell>
              <Cell of="first">{typeof from === 'object' ? <bdi className="wrap-anywhere">{visible(textOf(sample?.cells[columns.indexOf(from.column)]))}</bdi> : null}</Cell>
            </Row>
          )
        })}
      </Table>
      {always.length > 0 && (
        <fieldset className="space-y-3 rounded-lg bg-sunken px-3 py-3" data-always>
          <legend className="float-start mb-2 w-full font-medium">{t('lists.fields.always.what')}</legend>
          <div className="clear-both space-y-4"><InputFields schema={onlyThese(schema, always)} draft={draft} onWrite={onDraft} problems={problems} isOff={isOff} forget={() => undefined} desk={null} /></div>
        </fieldset>
      )}
      {(isIn('decimal', 'integer') || isIn('date', 'date-time')) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {isIn('decimal', 'integer') && (
            <div>
              <label htmlFor={`${id}-decimal`} className="mb-1 block font-medium">{t('lists.writing.decimal')}</label>
              <select id={`${id}-decimal`} aria-describedby={writing.isSure.decimal ? undefined : `${id}-unsure`} className={FIELD} value={writing.decimal} disabled={isOff} onChange={({ target }) => onWriting({ decimal: target.value as Writing['decimal'], days: writing.days })}>
                {DECIMALS.map((one) => <option key={one} value={one}>{t(one === '.' ? 'lists.writing.point' : 'lists.writing.comma')}</option>)}
              </select>
            </div>
          )}
          {isIn('date', 'date-time') && (
            <div>
              <label htmlFor={`${id}-days`} className="mb-1 block font-medium">{t('lists.writing.days')}</label>
              <select id={`${id}-days`} aria-describedby={writing.isSure.days ? undefined : `${id}-unsure`} className={FIELD} value={writing.days} disabled={isOff} onChange={({ target }) => onWriting({ decimal: writing.decimal, days: target.value as Writing['days'] })}>
                {DAYS.map((one) => <option key={one} value={one}>{t(`lists.writing.${one}`)}</option>)}
              </select>
            </div>
          )}
        </div>
      )}
      {((!writing.isSure.decimal && isIn('decimal', 'integer')) || (!writing.isSure.days && isIn('date', 'date-time'))) && <div id={`${id}-unsure`}><Notice title={t('lists.writing.unsure')}>{t('lists.writing.unsure.what')}</Notice></div>}
      {unused.length > 0 && <p data-unused className="text-secondary wrap-anywhere">{t('lists.fields.unused', { count: unused.length, names: list(unused) })}</p>}
      {beside.length > 0 && <p className="text-secondary wrap-anywhere">{t(beside.some(({ required }) => required) ? 'lists.fields.beside.needed' : 'lists.fields.beside', { count: beside.length, names: list(beside.map(({ id: field }) => nameOf(field))) })}</p>}
    </section>
  )
}
