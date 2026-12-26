/** What goes into a try (STU-10): a field for each value of the form that the package has, or all of it as JSON, typed or from a file. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { formatBytes } from '../../format'
import { Notice, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { FOCUS } from '../changes/parts'
import { FIELD, LABEL } from '../tests/parts'
import { understood, type Field } from '../tests/values'
import { asJson, draftOf, LARGEST_INPUT, LONGEST_TYPED, mayStayEmpty, type InputDraft, type ReadInput, type Wrong } from './input'
import { wrongWords } from './words'

interface InputFormProps {
  schema: ObjectData
  fields: readonly Field[]
  draft: InputDraft
  onChange(draft: InputDraft): void
  /** What did not fit when the person wanted to start. Null before that. */
  read: ReadInput | null
  disabled: boolean
}

const TEXT_BUTTON = `w-fit rounded-sm font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`
const LINES = 12
/** A letter needs more room than a number of an invoice. */
const linesOf = (text: string): number => Math.min(LINES, text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 80)), 0))

export function InputForm({ schema, fields, draft, onChange, read, disabled }: InputFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [refused, setRefused] = useState<string | null>(null)
  const other = read && !read.ok ? read.other : []

  async function take(chosen: File) {
    setRefused(null)
    if (chosen.size > LARGEST_INPUT) return setRefused(t('studio.try.input.fileTooLarge', { name: chosen.name, max: formatBytes(LARGEST_INPUT) }))
    let text: string
    try {
      text = await chosen.text()
    } catch {
      return setRefused(t('studio.try.input.fileUnreadable', { name: chosen.name }))
    }
    try {
      const value: unknown = JSON.parse(text)
      onChange(text.length > LONGEST_TYPED ? { as: 'file', name: chosen.name, bytes: chosen.size, value } : { as: 'json', text })
    } catch {
      setRefused(t('studio.try.input.fileNotJson', { name: chosen.name }))
    }
  }
  /** Back to the fields, when they can hold what the JSON says. */
  const inFields = (): InputDraft | null => {
    if (draft.as === 'fields') return null
    try {
      const next = draftOf(fields, draft.as === 'file' ? draft.value : JSON.parse(draft.text), '')
      return next.as === 'fields' ? next : null
    } catch {
      return draft.as === 'json' && draft.text.trim() === '' ? { as: 'fields', typed: {} } : null
    }
  }
  const back = inFields()

  if (Object.keys(schema.properties).length === 0) return <p className="text-secondary" data-no-input="">{t('studio.try.input.none')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-try-input={draft.as}>
      {draft.as === 'fields' && fields.map((field) => (
        <InputField
          key={field.id} id={`${id}-${field.id}`} field={field} canStayEmpty={mayStayEmpty(schema, field.id)} value={draft.typed[field.id] ?? ''} disabled={disabled} wrong={read && !read.ok ? read.fields.get(field.id) ?? null : null}
          onChange={(value) => onChange({ as: 'fields', typed: { ...draft.typed, [field.id]: value } })}
        />
      ))}
      {draft.as === 'json' && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-json`} className={LABEL}>{t('studio.try.input.json')}</label>
          <textarea
            id={`${id}-json`} dir="ltr" spellCheck={false} rows={Math.max(6, linesOf(draft.text))} value={draft.text} disabled={disabled} onChange={(event) => onChange({ as: 'json', text: event.target.value })}
            aria-invalid={other.length > 0 || undefined} aria-describedby={other.length > 0 ? `${id}-other` : undefined} className={`${FIELD} w-full py-1.5 font-mono text-[0.75rem] leading-5`} data-try-json=""
          />
        </div>
      )}
      {draft.as === 'file' && <p className="wrap-anywhere" data-try-file={draft.bytes}>{t('studio.try.input.file', { name: draft.name, size: formatBytes(draft.bytes) })}</p>}
      {other.length > 0 && (
        <Notice id={`${id}-other`}>
          {other.length === 1 ? <span dir="auto" className="wrap-anywhere">{wrongWords(t, other[0]!)}</span> : <ul className="flex list-disc flex-col gap-1 ps-4">{other.slice(0, 10).map((one, index) => <li key={index} dir="auto" className="wrap-anywhere">{wrongWords(t, one)}</li>)}</ul>}
        </Notice>
      )}
      {refused !== null && <Notice>{refused}</Notice>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
        {draft.as === 'fields' && <button type="button" disabled={disabled} className={TEXT_BUTTON} onClick={() => onChange({ as: 'json', text: asJson(fields, draft) })} data-as-json="">{t('studio.try.input.asJson')}</button>}
        {back && <button type="button" disabled={disabled} className={TEXT_BUTTON} onClick={() => onChange(back)} data-as-fields="">{t('studio.try.input.asFields')}</button>}
        {draft.as === 'file' && !back && <SecondaryButton disabled={disabled} onClick={() => onChange({ as: 'fields', typed: {} })} data-drop-file="">{t('studio.try.input.dropFile')}</SecondaryButton>}
        {draft.as !== 'fields' && (
          <label className={`${SECONDARY_BUTTON_CLASS} cursor-pointer focus-within:ring-2 focus-within:ring-accent`}>
            {t('studio.try.input.chooseFile')}
            <input
              type="file" accept=".json,application/json" disabled={disabled} className="sr-only" data-try-choose=""
              onChange={(event) => {
                const chosen = event.target.files?.[0]
                event.target.value = ''
                if (chosen) void take(chosen)
              }}
            />
          </label>
        )}
      </div>
    </div>
  )
}

const KINDS: Readonly<Record<string, string>> = { date: 'date', time: 'time', email: 'email', uri: 'url' }

function InputField({ id, field, canStayEmpty, value, wrong, disabled, onChange }: { id: string; field: Field; canStayEmpty: boolean; value: string; wrong: Wrong | null; disabled: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  const { type, values, title } = field
  const choices = type === 'boolean' ? [['true', t('studio.tests.value.yes')], ['false', t('studio.tests.value.no')]] : values.map((one) => [one, one])
  const isList = type === 'array' || type === 'object'
  const isFile = type === 'file'
  const isText = (type === 'string' && choices.length === 0) || isFile
  const described = [(isList || isFile) && `${id}-hint`, wrong && `${id}-wrong`].filter(Boolean).join(' ') || undefined
  const common = { id, disabled, 'aria-invalid': wrong ? true : undefined, 'aria-required': !canStayEmpty || undefined, 'aria-describedby': described, 'data-input-field': field.id } as const
  const change = (event: { target: { value: string } }) => onChange(event.target.value)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={`${LABEL} wrap-anywhere`}><span dir="auto">{title}</span>{canStayEmpty && <span className="font-normal"> {t('studio.try.input.optional')}</span>}</label>
      {isList && <p id={`${id}-hint`} className="text-label-sm text-secondary">{t(type === 'array' ? 'studio.try.input.list' : 'studio.try.input.group')}</p>}
      {isFile && <p id={`${id}-hint`} className="text-label-sm text-secondary" data-no-file="">{t('studio.try.input.noFile')}</p>}
      {choices.length > 0 ? (
        <select {...common} value={value} onChange={change} className={`${FIELD} h-9 w-full`}>
          <option value="">{t('studio.tests.value.choose')}</option>
          {choices.map(([one, words]) => <option key={one} value={one}>{words}</option>)}
        </select>
      ) : isText || isList ? (
        <textarea {...common} dir={isList ? 'ltr' : 'auto'} rows={linesOf(value)} value={value} onChange={change} className={`${FIELD} w-full resize-y py-1.5`} />
      ) : (
        <input {...common} type={KINDS[type] ?? 'text'} inputMode={type === 'integer' ? 'numeric' : type === 'decimal' ? 'decimal' : undefined} dir="auto" autoComplete="off" value={value} onBlur={() => { if (understood(field, value) !== value) onChange(understood(field, value)) }} onChange={change} className={`${FIELD} h-9 w-full`} />
      )}
      {wrong && <p id={`${id}-wrong`} className="text-label-sm text-destructive wrap-anywhere">{wrongWords(t, wrong, type)}</p>}
    </div>
  )
}
