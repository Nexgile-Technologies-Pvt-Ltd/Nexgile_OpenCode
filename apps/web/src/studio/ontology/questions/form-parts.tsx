/** Small fields that the forms for tables and numbers share (DAT-4): several words, and a condition over the rows of a table. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { FIELD, LABEL } from '../parts'
import { partsOf, PERSON_FIELDS, textOfParts, type ConditionPart, type ConditionValue } from './conditions'

export type Fields = Readonly<Record<string, unknown>>
export const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})
export const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
/** `content` with this field, or without it when there is nothing to say. */
export function withField(content: Fields, name: string, value: unknown): Record<string, unknown> {
  if (value !== undefined) return { ...content, [name]: value }
  const { [name]: _gone, ...others } = content
  return others
}

/** Without signs that nobody sees, in every text of it. */
export function cleaned(value: Fields): Record<string, unknown> {
  const clean = (one: unknown): unknown => (typeof one === 'string' ? withoutStrange(one) : Array.isArray(one) ? one.map(clean) : typeof one === 'object' && one !== null ? cleaned(one as Fields) : one)
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, clean(one)]))
}

export const INPUT = `${FIELD} h-9 w-full`
export const TEXT_BUTTON = 'w-fit rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:text-secondary disabled:no-underline'

export function Labelled({ label, hint, children }: { label: string; hint?: string; children(ids: { id: string; 'aria-describedby': string | undefined }): ReactNode }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      {children({ id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
    </div>
  )
}

const split = (text: string): string[] => [...new Set(text.split(/[,;\n]/).map((one) => one.trim()).filter((one) => one !== ''))]
const same = (one: readonly unknown[], other: readonly unknown[]): boolean => one.length === other.length && one.every((value, index) => String(value) === String(other[index]))

/** Several words with a comma between them. What is typed stays as it is typed. */
export function WordsField({ label, hint, value, disabled, onChange, name }: { label: string; hint?: string; value: readonly unknown[]; disabled: boolean; onChange(words: string[]): void; name: string }) {
  const [text, setText] = useState(() => value.map(String).join(', '))
  // somebody else wrote into it, for example a proposal that was taken
  useEffect(() => setText((now) => (same(split(now), value) ? now : value.map(String).join(', '))), [value])
  return (
    <Labelled label={label} hint={hint}>
      {(ids) => <input {...ids} type="text" dir="auto" value={text} disabled={disabled} onChange={({ target }) => { setText(target.value); onChange(split(target.value)) }} className={INPUT} data-words={name} />}
    </Labelled>
  )
}

// --- A condition ------------------------------------------------------------------------------------------------------------------------------

export interface ConditionColumn { name: string; title: string; type: 'string' | 'integer' | 'boolean'; choices: readonly string[]; /** Only compared with the person who asks: a value written out would stand in the package for everybody. */ isPersonal: boolean }
/** Columns that a line of a condition can compare. A time or an amount is compared in a text. */
export function comparable(fields: unknown, { withPerson = false }: { withPerson?: boolean } = {}): ConditionColumn[] {
  return Object.entries(fieldsOf(fields)).flatMap(([name, value]) => {
    const { type, format, title, enum: choices, examples, personal } = fieldsOf(value)
    const isPersonal = personal === true
    if (isPersonal && !(withPerson && type === 'string')) return []
    if (type !== 'integer' && type !== 'boolean' && (type !== 'string' || (format !== undefined && format !== 'email'))) return []
    return [{ name, title: textOf(title) || name, type, choices: [...new Set([...itemsOf(choices), ...itemsOf(examples)].map(String))], isPersonal }]
  })
}

const START: Record<ConditionColumn['type'], ConditionValue> = { string: { kind: 'text', text: '' }, integer: { kind: 'whole', text: '0' }, boolean: { kind: 'boolean', text: 'true' } }

export interface ConditionFieldProps {
  label: string
  value: string
  columns: readonly ConditionColumn[]
  disabled: boolean
  /** Also the person who asks can be the value. */
  withPerson?: boolean
  onChange(where: string): void
  name: string
}

/** A line for each comparison, or the condition as text when it says more than such lines can. */
export function ConditionField({ label, value, columns, disabled, withPerson = false, onChange, name }: ConditionFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const parts = partsOf(value)
  const isPossible = parts !== null && parts.every((part) => columns.some((one) => one.name === part.column && (part.value.kind === 'person' ? withPerson && one.type === 'string' : !one.isPersonal)))
  const [asText, setAsText] = useState(!isPossible)
  const write = (next: readonly ConditionPart[]) => onChange(textOfParts(next))
  const startOf = ({ type, isPersonal }: ConditionColumn): ConditionValue => (isPersonal ? { kind: 'person', field: 'email' } : START[type])
  if (asText || !isPossible) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <Labelled label={label} hint={t('studio.map.questions.condition.textHint')}>
          {(ids) => <input {...ids} type="text" dir="ltr" spellCheck={false} value={value} disabled={disabled} onChange={({ target }) => { setAsText(true); onChange(target.value) }} className={`${INPUT} font-mono text-label-sm`} data-condition={name} />}
        </Labelled>
        {isPossible && columns.length > 0 && <button type="button" disabled={disabled} onClick={() => setAsText(false)} className={TEXT_BUTTON}>{t('studio.map.questions.condition.asLines')}</button>}
      </div>
    )
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-condition={name}>
      <legend className={`${LABEL} mb-1`}>{label}</legend>
      {parts.map((part, index) => {
        const column = columns.find((one) => one.name === part.column)!
        const change = (next: Partial<ConditionPart>) => write(parts.map((one, at) => (at === index ? { ...one, ...next } : one)))
        const listId = `${id}-${index}`
        return (
          <div key={index} className="flex min-w-0 flex-wrap items-center gap-2" data-condition-line={index}>
            {index > 0 && <span className="text-label-sm text-secondary">{t('studio.map.questions.condition.and')}</span>}
            <select aria-label={t('studio.map.questions.condition.column')} value={part.column} disabled={disabled} onChange={({ target }) => { const next = columns.find((one) => one.name === target.value)!; change({ column: next.name, ...((next.type !== column.type || next.isPersonal !== column.isPersonal) && { op: '==', value: startOf(next) }) }) }} className={`${FIELD} h-9 max-w-full flex-1 basis-32`}>
              {columns.map((one) => <option key={one.name} value={one.name}>{one.title}</option>)}
            </select>
            <select aria-label={t('studio.map.questions.condition.how')} value={part.op} disabled={disabled} onChange={({ target }) => change({ op: target.value as ConditionPart['op'] })} className={`${FIELD} h-9`}>
              {(column.type === 'integer' ? (['==', '!=', '<', '<=', '>', '>='] as const) : (['==', '!='] as const)).map((op) => <option key={op} value={op}>{t(`studio.map.questions.condition.op.${OPS[op]}`)}</option>)}
            </select>
            {column.type === 'string' && withPerson && (
              <select aria-label={t('studio.map.questions.condition.valueOf')} value={part.value.kind === 'person' ? part.value.field : ''} disabled={disabled} onChange={({ target }) => { const field = PERSON_FIELDS.find((one) => one === target.value); change({ value: field ? { kind: 'person', field } : START.string }) }} className={`${FIELD} h-9 max-w-full`} data-condition-from="">
                {!column.isPersonal && <option value="">{t('studio.map.questions.condition.fixed')}</option>}
                {PERSON_FIELDS.map((field) => <option key={field} value={field}>{t(`studio.map.questions.condition.person.${field}`)}</option>)}
              </select>
            )}
            {part.value.kind === 'boolean' ? (
              <select aria-label={t('studio.map.questions.condition.value')} value={part.value.text} disabled={disabled} onChange={({ target }) => change({ value: { kind: 'boolean', text: target.value } })} className={`${FIELD} h-9`}>
                <option value="true">{t('studio.changes.value.yes')}</option>
                <option value="false">{t('studio.changes.value.no')}</option>
              </select>
            ) : part.value.kind !== 'person' && (
              <>
                <input
                  aria-label={t('studio.map.questions.condition.value')} type={column.type === 'integer' ? 'number' : 'text'} step={1} dir="auto" list={column.choices.length > 0 ? listId : undefined} value={part.value.text} disabled={disabled} className={`${FIELD} h-9 min-w-24 flex-1 basis-24`} data-condition-value=""
                  onChange={({ target }) => (column.type === 'integer' ? /^-?\d+$/.test(target.value) && change({ value: { kind: 'whole', text: target.value } }) : change({ value: { kind: 'text', text: target.value } }))}
                />
                {column.choices.length > 0 && <datalist id={listId}>{column.choices.map((one) => <option key={one} value={one} />)}</datalist>}
              </>
            )}
            <button type="button" aria-label={t('studio.map.questions.condition.remove')} disabled={disabled} onClick={() => write(parts.filter((_, at) => at !== index))} className="grid size-9 shrink-0 place-items-center rounded-lg text-secondary hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><Trash2 aria-hidden="true" className="size-4" /></button>
          </div>
        )
      })}
      <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        {columns[0] && <button type="button" disabled={disabled} onClick={() => write([...parts, { column: columns[0]!.name, op: '==', value: startOf(columns[0]!) }])} className={TEXT_BUTTON} data-condition-add="">{t(parts.length === 0 ? 'studio.map.questions.condition.first' : 'studio.map.questions.condition.another')}</button>}
        <button type="button" disabled={disabled} onClick={() => setAsText(true)} className={TEXT_BUTTON}>{t('studio.map.questions.condition.asText')}</button>
      </div>
    </fieldset>
  )
}
const OPS = { '==': 'is', '!=': 'isNot', '<': 'less', '<=': 'atMost', '>': 'more', '>=': 'atLeast' } as const
