/**
 * A number that a person types (#2524): a text field with the keyboard for numbers, which reads `2,5` and `2.5` as one. What cannot be read is said below it at once, and
 * goes into the form as `UNREADABLE`, never as nothing. A number field of the browser makes 250 out of `2,50`, so there is none in the app.
 */
import { useEffect, useId, type InputHTMLAttributes } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { numberProblemWords, readTypedNumber, useNumberInput, type NumberInputOptions } from '@nexgile/ui/typed-number'
import { formatNumber } from '../format'
import { TextField, type TextFieldProps } from '../pages/page-parts'

/** The sentence about `1,500`, for a form that reads its texts itself. Null: it is clear, or no number at all. */
export function twoWaysWords(t: TFunction, typed: string): string | null {
  if (readTypedNumber(typed).is !== 'two_ways') return null
  const { key, values } = numberProblemWords('two_ways', typed)
  return t(key, values)
}

/** What the field needs, and the sentence about what is wrong with it. Null: nothing. */
export function useNumberWords(options: NumberInputOptions) {
  const { t } = useTranslation()
  const { input, problem, text } = useNumberInput(options)
  const words = problem === null ? null : numberProblemWords(problem, text, { ...options, format: formatNumber })
  return { input, said: words && t(words.key, words.values) }
}

/** What is said while somebody types comes into sight: on a phone the field stands just above the bar, and its sentence behind it. */
export function useInSight(said: string | null | undefined, id: string) {
  useEffect(() => {
    if (said && document.activeElement?.getAttribute('aria-describedby')?.split(' ').includes(id)) document.getElementById(id)?.scrollIntoView({ block: 'nearest' })
  }, [said, id])
}

type Given = keyof NumberInputOptions | 'type' | 'inputMode' | 'autoComplete' | 'min' | 'max' | 'step' | 'onKeyDown' | 'onBlur'
/** `error`: what the form says about it. One sentence stands below the field: what cannot be read is said first. */
export type NumberInputProps = NumberInputOptions & Omit<InputHTMLAttributes<HTMLInputElement>, Given> & { error?: string | undefined }

export function NumberInput({ value, onChange, isWhole, least, most, error, ...props }: NumberInputProps) {
  const id = useId()
  const { input, said: unread } = useNumberWords({ value, onChange, isWhole, least, most })
  const said = unread ?? error
  useInSight(unread, id)
  return (
    <>
      <input
        {...props} {...input} aria-invalid={input['aria-invalid'] ?? (error ? true : props['aria-invalid'])}
        aria-describedby={[props['aria-describedby'], said && id].filter(Boolean).join(' ') || undefined}
      />
      <p id={id} role="alert" className="text-label-sm text-destructive wrap-anywhere empty:hidden" data-number-problem="">{said}</p>
    </>
  )
}

/** The same with its name above it, as `TextField`. What cannot be read is said before the `error` of the form. */
export function NumberField({ value, onChange, isWhole, least, most, error, ...props }: NumberInputOptions & Omit<TextFieldProps, Given | 'onLook'>) {
  const { input: { 'aria-invalid': _, ...input }, said } = useNumberWords({ value, onChange, isWhole, least, most })
  useInSight(said, `${props.id}-error`)
  return <TextField {...props} {...input} dir="ltr" error={said ?? error} />
}
