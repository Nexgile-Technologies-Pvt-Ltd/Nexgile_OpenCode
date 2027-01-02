/** A field of a form that the page did not make: that of a question to a person, and that of the input of a workflow. */
import { useId } from 'react'
import { wordsOf, type FormField } from '@nexgile/agent-spec/answers'
import { isCheckedNumber } from '@nexgile/agent-spec/checked-numbers/plain'
import { numberKeys } from '@nexgile/ui/number-keys'
import type { Language, TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { FIELD } from './field.ts'
import { visible } from './outside.ts'
import { sizeOf } from './size.ts'
import { dayIn } from './time.ts'
import { useKeptFocus } from './use-kept-focus.ts'
import { Said } from './Voice.tsx'

interface FieldProps {
  field: FormField
  /** Its name in `data-field`, by which the page finds it. Without one, the name of the field. */
  place?: string
  value: string | readonly string[]
  /** The one that is chosen. */
  file?: { name: string; size: number } | null
  error: string | null
  isOff: boolean
  onWrite(value: string | readonly string[]): void
  /** Without it, the page takes no files. */
  onFile?(file: File): void
}

const INPUTS = { date: 'date', 'date-time': 'datetime-local', time: 'time', email: 'email', uri: 'url' } as const

export function Field({ field, place = field.name, value, file, error, isOff, onWrite, onFile }: FieldProps) {
  const { t, language } = useTexts()
  const id = useId()
  const fileInput = useKeptFocus<HTMLInputElement>(isOff)
  const { name, kind, title, description, isRequired, options, currency, least, most, types, maxBytes } = field
  const days = kind === 'date' && (least !== null || most !== null)
  const hint = [
    description && visible(description), days && t(least === null ? 'inbox.field.until' : most === null ? 'inbox.field.from' : 'inbox.field.between', { least: limitText(language, field, least ?? ''), most: limitText(language, field, most ?? '') }),
    types && t('inbox.field.types', { types: types.map(visible).join(', ') }), maxBytes !== null && t('inbox.field.size', { size: sizeOf(language, maxBytes) }), kind === 'decimal' && t('inbox.field.decimal'), isCheckedNumber(kind) && t('inbox.field.number'), kind === 'date-time' && t('inbox.field.zone', { zone: new Intl.DateTimeFormat().resolvedOptions().timeZone }),
  ].filter(Boolean).join(' ')
  const said = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  const label = (
    <>
      <span className="wrap-anywhere">{visible(title)}</span>
      {currency && ` (${currency})`} {!isRequired && <span className="font-normal text-secondary">{t('inbox.field.optional')}</span>}
    </>
  )
  const about = (
    <>
      {hint && (
        <p id={`${id}-hint`} className="mb-1 text-label break-words text-secondary">
          {hint}
        </p>
      )}
    </>
  )
  const wrong = error && (
    <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
      {error}
    </p>
  )
  const many = Array.isArray(value) ? (value as readonly string[]) : []
  if (kind === 'yes_no' || kind === 'many' || (kind === 'choice' && options.length <= 5)) {
    const all = kind === 'yes_no' ? (['yes', 'no'] as const).map((one) => ({ one, words: t(one === 'yes' ? 'runs.yes' : 'runs.no') })) : options.map((one) => ({ one, words: visible(wordsOf(field, one)) }))
    // a round button cannot be unchecked, so what is not needed has one to go back to
    const shown = kind === 'many' || isRequired ? all : [...all, { one: '', words: t('inbox.field.open') }]
    return (
      <fieldset data-field={place} aria-describedby={said} aria-invalid={error !== null}>
        <legend className="mb-1 text-label font-medium">{label}</legend>
        {about}
        {shown.map(({ one, words }) => (
          <label key={one} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input
              type={kind === 'many' ? 'checkbox' : 'radio'}
              name={`${id}-${name}`}
              className="size-4 shrink-0"
              checked={kind === 'many' ? many.includes(one) : value === one}
              onChange={(event) => onWrite(kind === 'many' ? (event.target.checked ? [...many, one] : many.filter((other) => other !== one)) : one)}
            />
            <span className="min-w-0 break-words">{words}</span>
          </label>
        ))}
        {wrong}
      </fieldset>
    )
  }
  const shared = { id, 'aria-describedby': said, 'aria-invalid': error !== null, 'aria-required': isRequired, className: FIELD }
  const text = typeof value === 'string' ? value : ''
  const write = (event: { target: { value: string } }): void => onWrite(event.target.value)
  return (
    <div data-field={place}>
      <label htmlFor={id} className="mb-1 block text-label font-medium wrap-anywhere">
        {label}
      </label>
      {about}
      {kind === 'file' ? (
        <>
          <input
            {...shared}
            type="file"
            accept={types?.join(',')}
            ref={fileInput}
            disabled={isOff}
            // the same file once more, after it did not arrive, is a choice too
            onClick={(event) => (event.currentTarget.value = '')}
            className="block w-full text-label file:me-3 file:min-h-8 file:rounded-md file:border file:border-control file:bg-paper file:px-3 pointer-coarse:file:min-h-11"
            onChange={(event) => {
              const chosen = event.target.files?.[0]
              if (chosen) onFile?.(chosen)
            }}
          />
          <Said when={file} className="mt-1 text-label break-words text-secondary">
            {file && t('inbox.field.given', { name: visible(file.name), size: sizeOf(language, file.size) })}
          </Said>
        </>
      ) : kind === 'choice' ? (
        <select {...shared} value={text} onChange={write}>
          <option value="">{t('inbox.field.choose')}</option>
          {options.map((one) => (
            <option key={one} value={one}>
              {visible(wordsOf(field, one))}
            </option>
          ))}
        </select>
      ) : kind === 'text' ? (
        <textarea {...shared} rows={Number(field.most ?? 1000) <= 256 ? 1 : 4} value={text} onChange={write} className={`${FIELD} py-1 ${Number(field.most ?? 1000) <= 256 ? 'field-sizing-content max-h-40' : ''}`} />
      ) : kind === 'integer' || kind === 'decimal' ? (
        <input {...shared} {...numberKeys({ isWhole: kind === 'integer', least })} autoComplete="off" value={text} onChange={write} />
      ) : isCheckedNumber(kind) ? (
        // a program of the browser that corrects words would change it
        <input {...shared} inputMode={kind === 'gtin' || kind === 'routing-number' ? 'numeric' : undefined} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={text} onChange={write} />
      ) : (
        <input {...shared} type={INPUTS[kind]} {...(kind === 'date' && { min: least ?? undefined, max: most ?? undefined })} value={text} onChange={write} />
      )}
      {wrong}
    </div>
  )
}

/**
 * What the Runtime says about a field in a word, in the words of the page. `says` is its sentence: of a text that a program has to read (SQL,
 * OpenAPI) only this one names the line, the place and what belongs there.
 */
export function fieldProblem({ t, language }: Pick<ReturnType<typeof useTexts>, 't' | 'language'>, code: string, field: FormField | undefined, says?: string): string {
  if (code === 'not_possible' && field?.kind === 'text' && says) return t('inbox.field.not_readable', { says: visible(says) })
  const limits = { least: limitText(language, field, field?.least ?? ''), most: limitText(language, field, field?.most ?? '20000') }
  if (field?.kind === 'date' && (code === 'too_small' || code === 'too_large')) return t(code === 'too_small' ? 'inbox.field.from' : 'inbox.field.until', limits)
  return t(`inbox.field.${code}` as TextKey, limits)
}

/** A day as the person reads days, and everything else as the form has it. */
const limitText = (language: Language, field: FormField | undefined, limit: string): string =>
  field?.kind === 'date' && limit !== '' ? dayIn(language, limit) : limit
