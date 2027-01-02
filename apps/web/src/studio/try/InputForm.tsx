/** What goes into a try (STU-10): a field for each value of the form that the package has, or all of it as JSON, typed or from a file. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseJson } from '@nexgile/agent-spec/json-text'
import { schemaAt } from '@nexgile/agent-spec/make-tests'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { numberKeys } from '@nexgile/ui/number-keys'
import { formatBytes } from '../../format'
import { Notice, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { FOCUS } from '../changes/parts'
import { FIELD, LABEL } from '../tests/parts'
import { typedValue, understood, type Field } from '../tests/values'
import { FilesField } from '../given/FilesField'
import { takesInField } from '../given/given'
import { useFileDesk } from '../given/kept-files'
import { asJson, draftOf, filesInField, LARGEST_INPUT, LONGEST_TYPED, mayStayEmpty, textInField, withFilesIn, withTyped, type FilesHere, type InputDraft, type ReadInput, type Wrong } from './input'
import { wrongWords } from './words'

interface InputFormProps {
  schema: ObjectData
  fields: readonly Field[]
  draft: InputDraft
  onChange(draft: InputDraft): void
  /** What did not fit when the person wanted to start. Null before that. */
  read: ReadInput | null
  disabled: boolean
  /** How the area takes files. */
  here?: FilesHere
  /** A list whose values are known has a box for each of them (LIB). */
  hasBoxes?: boolean
}

const TEXT_BUTTON = `w-fit min-h-6 rounded-sm font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`
const LINES = 12
/** A letter needs more room than a number of an invoice. */
const linesOf = (text: string): number => Math.min(LINES, text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 80)), 0))

export function InputForm({ schema, fields, draft, onChange, read, disabled, here = null, hasBoxes = false }: InputFormProps) {
  const { t } = useTranslation()
  const desk = useFileDesk()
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
      const value: unknown = parseJson(text)
      onChange(text.length > LONGEST_TYPED ? { as: 'file', name: chosen.name, bytes: chosen.size, value } : { as: 'json', text })
    } catch {
      setRefused(t('studio.try.input.fileNotJson', { name: chosen.name }))
    }
  }
  /** Back to the fields, when they can hold what the JSON says. */
  const inFields = (): InputDraft | null => {
    if (draft.as === 'fields') return null
    try {
      const next = draftOf(schema, fields, draft.as === 'file' ? draft.value : parseJson(draft.text), '')
      return next.as === 'fields' ? next : null
    } catch {
      return draft.as === 'json' && draft.text.trim() === '' ? { as: 'fields', typed: {} } : null
    }
  }
  const back = inFields()

  if (Object.keys(schema.properties).length === 0) return <p className="text-secondary" data-no-input="">{t('studio.try.input.none')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-try-input={draft.as}>
      {draft.as === 'fields' && fields.map((field) => {
        const takes = desk && here !== null && here !== 'texts' ? takesInField(schema, field.id) : null
        const wrong = read && !read.ok ? read.fields.get(field.id) ?? null : null
        const canStayEmpty = mayStayEmpty(schema, field.id)
        if (desk && takes) {
          const at = `${id}-${field.id}`
          return (
            <fieldset key={field.id} className="flex min-w-0 flex-col" data-input-field={field.id}>
              <legend className={`${LABEL} mb-1 wrap-anywhere`}><span dir="auto">{field.title}</span>{canStayEmpty && <span className="font-normal"> {t('studio.try.input.optional')}</span>}</legend>
              <FilesField desk={desk} field={field.id} title={field.title} takes={takes} value={filesInField(draft, field.id)} onChange={(files) => onChange(withFilesIn(draft, field.id, files))} disabled={disabled} isWrong={wrong !== null} describedBy={wrong ? `${at}-wrong` : undefined} />
              {/* what is wrong with a file stands in its own row */}
              {wrong && !('file' in wrong) && <p id={`${at}-wrong`} className="mt-1 text-label-sm text-destructive wrap-anywhere">{wrongWords(t, wrong)}</p>}
            </fieldset>
          )
        }
        const choices = hasBoxes ? choicesIn(schema, field, textInField(draft, field.id)) : null
        if (choices) return (
          <Choices
            key={field.id} id={`${id}-${field.id}`} field={field} canStayEmpty={canStayEmpty} choices={choices} value={textInField(draft, field.id)} disabled={disabled} wrong={wrong}
            onChange={(value) => onChange(withTyped(draft, field.id, value))}
          />
        )
        return (
          <InputField
            key={field.id} id={`${id}-${field.id}`} field={field} canStayEmpty={canStayEmpty} value={textInField(draft, field.id)} least={leastOf(schema, field)} disabled={disabled} wrong={wrong} mayTakeFiles={here === 'texts'}
            onChange={(value) => onChange(withTyped(draft, field.id, value))}
          />
        )
      })}
      {draft.as === 'json' && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-json`} className={LABEL}>{t('studio.try.input.json')}</label>
          {here !== null && here !== 'texts' && fields.some((field) => takesInField(schema, field.id)) && <p className="text-label-sm text-secondary wrap-anywhere" data-file-in-json="">{t('studio.files.inJson')}</p>}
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
        {draft.as === 'fields' && <button type="button" disabled={disabled} className={TEXT_BUTTON} onClick={() => onChange({ as: 'json', text: asJson(schema, fields, draft, here) })} data-as-json="">{t('studio.try.input.asJson')}</button>}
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

/** More of them are easier to type than to look through. */
const MOST_CHOICES = 24
/** The values that a list can hold, when its shape names them, so that nobody has to write JSON. Null for every other field, and for a list that holds something else now. */
function choicesIn(schema: ObjectData, field: Field, text: string): readonly string[] | null {
  if (field.type !== 'array') return null
  const shape = schemaAt(schema, field.id.split('.'))
  const values = shape?.type === 'array' && shape.items.type === 'string' ? (shape.items.enum ?? []) : []
  if (values.length === 0 || values.length > MOST_CHOICES) return null
  return text.trim() === '' || chosenIn(field, text).every((one) => (values as readonly unknown[]).includes(one)) ? values : null
}
/** The smallest number that a field takes, where its shape says one. */
function leastOf(schema: ObjectData, field: Field): string | number | undefined {
  const shape = schemaAt(schema, field.id.split('.'))
  return shape?.type === 'integer' || (shape?.type === 'string' && shape.format === 'decimal') ? shape.minimum : undefined
}
const chosenIn = (field: Field, text: string): readonly unknown[] => {
  const value = typedValue(field, text)
  return Array.isArray(value) ? value : text.trim() === '' ? [] : [undefined]
}

/** A list whose values are known: a box for each. */
function Choices({ id, field, canStayEmpty, choices, value, wrong, disabled, onChange }: { id: string; field: Field; canStayEmpty: boolean; choices: readonly string[]; value: string; wrong: Wrong | null; disabled: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  const chosen = chosenIn(field, value)
  const isEmptyList = value.trim() !== '' && chosen.length === 0
  return (
    <fieldset className="flex min-w-0 flex-col" aria-describedby={wrong ? `${id}-wrong` : undefined} data-input-field={field.id} data-choices={chosen.length}>
      <legend className={`${LABEL} mb-1 wrap-anywhere`}><span dir="auto">{field.title}</span>{canStayEmpty && <span className="font-normal"> {t('studio.try.input.optional')}</span>}</legend>
      <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
        {choices.map((one, index) => (
          <label key={one} className="flex min-h-7 min-w-0 items-center gap-2">
            <input
              type="checkbox" className="size-4 shrink-0" checked={chosen.includes(one)} disabled={disabled} aria-invalid={wrong && index === 0 ? true : undefined}
              onChange={() => {
                const next = choices.filter((other) => chosen.includes(other) !== (other === one))
                // a list that has to be there can be an empty one, and every other one is then left out
                onChange(next.length === 0 && canStayEmpty ? '' : JSON.stringify(next))
              }}
            />
            <span dir="auto" className="min-w-0 wrap-anywhere">{one}</span>
          </label>
        ))}
      </div>
      {isEmptyList && <p className="mt-1 text-label-sm text-secondary" data-empty-list="">{t('studio.try.input.emptyList')}</p>}
      {wrong && <p id={`${id}-wrong`} className="mt-1 text-label-sm text-destructive wrap-anywhere">{wrongWords(t, wrong, field.type)}</p>}
    </fieldset>
  )
}

const KINDS: Readonly<Record<string, string>> = { date: 'date', time: 'time', email: 'email', uri: 'url' }

function InputField({ id, field, canStayEmpty, value, least, wrong, disabled, mayTakeFiles, onChange }: { id: string; field: Field; canStayEmpty: boolean; value: string; least: string | number | undefined; wrong: Wrong | null; disabled: boolean; /** Another area may take files. */ mayTakeFiles: boolean; onChange(value: string): void }) {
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
      {isFile && <p id={`${id}-hint`} className="text-label-sm text-secondary" data-no-file="">{t(mayTakeFiles ? 'studio.files.notInArea' : 'studio.try.input.noFile')}</p>}
      {choices.length > 0 ? (
        <select {...common} value={value} onChange={change} className={`${FIELD} h-9 w-full`}>
          <option value="">{t('studio.tests.value.choose')}</option>
          {choices.map(([one, words]) => <option key={one} value={one}>{words}</option>)}
        </select>
      ) : isText || isList ? (
        <textarea {...common} dir={isList ? 'ltr' : 'auto'} rows={linesOf(value)} value={value} onChange={change} className={`${FIELD} w-full resize-y py-1.5`} />
      ) : (
        <input {...common} type={KINDS[type] ?? 'text'} {...((type === 'integer' || type === 'decimal') && numberKeys({ isWhole: type === 'integer', least }))} dir="auto" autoComplete="off" value={value} onBlur={() => { if (understood(field, value) !== value) onChange(understood(field, value)) }} onChange={change} className={`${FIELD} h-9 w-full`} />
      )}
      {wrong && <p id={`${id}-wrong`} className="text-label-sm text-destructive wrap-anywhere">{wrongWords(t, wrong, type)}</p>}
    </div>
  )
}
