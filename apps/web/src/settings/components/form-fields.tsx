/**
 * The fields of the settings forms that `use-checked-form.ts` holds: a line, a text of several lines (a certificate, a
 * list), and a question with its answers as radio buttons. What is typed is never offered by the browser again.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { TextField } from '../../pages/page-parts'
import type { FieldProblems } from './use-checked-form'

const INPUT = 'rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface FormFieldsProps<F extends Record<K, string>, K extends string> {
  /** The start of the fields' ids; `<id>-<field>` is a field's. */
  id: string
  form: F
  /** The problems to show: a field's own once it was left, and the server's. */
  problems: FieldProblems<K>
  busy: boolean
  onChange(next: Partial<F>): void
  onLeave(field: K): void
}

export interface LineOptions {
  hint?: string
  type?: string
  placeholder?: string
  mono?: boolean
  maxLength?: number
  min?: string
}

/** Renders a line of the form: `line('name', label)`. */
export function useLine<F extends Record<K, string>, K extends string>({ id, form, problems, busy, onChange, onLeave }: FormFieldsProps<F, K>) {
  const { t } = useTranslation()
  return (field: K, label: string, opts: LineOptions = {}) => {
    const { mono = false, hint, ...rest } = opts
    const problem = problems[field]
    return (
      <TextField
        id={`${id}-${field}`}
        label={label}
        hint={hint}
        error={problem ? t(problem.key, problem.values) : null}
        value={form[field]}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        data-connection-field={field}
        onChange={event => onChange({ [field]: event.target.value } as Partial<F>)}
        onBlur={() => onLeave(field)}
        className={`${mono ? 'font-mono' : ''} ${opts.type === 'date' ? 'w-fit max-w-full' : 'w-full'}`}
        {...rest}
      />
    )
  }
}

export function TextArea<F extends Record<K, string>, K extends string>({ id, field, label, hint, rows, mono = true, isSecret = false, form, problems, busy, onChange, onLeave }: FormFieldsProps<F, K> & { field: K; label: string; hint: string; rows: number; mono?: boolean; isSecret?: boolean }) {
  const { t } = useTranslation()
  const at = `${id}-${field}`
  const problem = problems[field]
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={at} className="text-label-sm font-medium">{label}</label>
      <textarea
        id={at}
        rows={rows}
        value={form[field]}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${at}-hint ${at}-error` : `${at}-hint`}
        data-connection-field={field}
        data-is-secret={isSecret ? '' : undefined}
        onChange={event => onChange({ [field]: event.target.value } as Partial<F>)}
        onBlur={() => onLeave(field)}
        className={`py-2 ${mono ? 'font-mono' : ''} ${INPUT} ${problem ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
      />
      <p id={`${at}-hint`} className="text-label-sm text-foreground/65">{hint}</p>
      {problem && <p id={`${at}-error`} className="text-label-sm text-destructive [overflow-wrap:anywhere]">{t(problem.key, problem.values)}</p>}
    </div>
  )
}

/** A question with its answers as radio buttons. */
export function Choice<T extends string>({ legend, name, value, options, busy, onPick }: { legend: string; name: string; value: T | null; options: ReadonlyArray<{ value: T; label: string; hint?: string; disabled?: boolean }>; busy: boolean; onPick(value: T): void }) {
  const id = useId()
  return (
    <fieldset className="flex flex-col gap-2" disabled={busy}>
      <legend className="mb-1.5 text-label-sm font-medium">{legend}</legend>
      {options.map(option => (
        <div key={option.value} className="relative isolate flex items-start gap-2 text-label-sm max-sm:min-h-10 pointer-coarse:min-h-10">
          <input
            type="radio"
            id={`${id}-${option.value}`}
            name={`${id}-${name}`}
            value={option.value}
            checked={value === option.value}
            disabled={option.disabled}
            aria-describedby={option.hint ? `${id}-${option.value}-hint` : undefined}
            onChange={() => onPick(option.value)}
            className="relative z-1 mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
            data-choice={`${name}:${option.value}`}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            {/* a thumb hits the whole row, which lies under the round button */}
            <label htmlFor={`${id}-${option.value}`} className="cursor-pointer max-sm:after:absolute max-sm:after:inset-0 pointer-coarse:after:absolute pointer-coarse:after:inset-0">{option.label}</label>
            {option.hint && <span id={`${id}-${option.value}-hint`} className="text-secondary">{option.hint}</span>}
          </span>
        </div>
      ))}
    </fieldset>
  )
}
