/**
 * The error summary of the shell's forms (WEB-12 step 5). Each form already labels its fields, links an error to its
 * field (`aria-describedby`, `aria-invalid`) and moves focus to the first field in error when a submit fails. After
 * such a submit the summary is read out at once (`role="alert"`): how many fields need a change, and for each its
 * label and error, as a link that moves focus to the field. It goes when no field is in error any more.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { focusFault } from '@nexgile/ui/refused-field'

export interface FieldError {
  /** The id of the field's element, which the summary's link focuses */
  id: string
  label: string
  /** The error shown under the field; none when the field is fine */
  message: string | null | undefined
}

/** The errors of `errors` that are shown, in the form's order. */
export function fieldsInError(errors: readonly FieldError[]): { id: string; label: string; message: string }[] {
  return errors.flatMap(error => (error.message ? [{ id: error.id, label: error.label, message: error.message }] : []))
}

export function ErrorSummary({ errors }: { errors: readonly FieldError[] }) {
  const { t } = useTranslation()
  const shown = fieldsInError(errors)
  if (shown.length === 0) return null
  return (
    <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-error-summary="">
      <p className="font-medium">{t('web.forms.errorSummary', { count: shown.length })}</p>
      <ul className="mt-0.5 flex list-disc flex-col ps-5">
        {shown.map(error => (
          <li key={error.id} className="leading-6">
            {/* Not a hash link: an address's fragment can hold a token (an invitation's) */}
            <a
              href={`#${error.id}`}
              onClick={(event) => {
                event.preventDefault()
                focusFault(document.getElementById(error.id))
              }}
              className="block w-fit py-1 underline underline-offset-2 pointer-coarse:py-3"
            >
              {t('web.forms.errorItem', { label: error.label, message: error.message })}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * The summary of a form: `show()` after a submit that failed on a field (the form's own checks or the server's
 * answer); `summary` is then the element to render at the top of the form, until no field is in error. A form whose
 * errors show only from the next render (its fields marked as touched by the submit) passes `focusFirst`: the first
 * field in error then takes the focus once that render is on screen.
 */
export function useErrorSummary(errors: readonly FieldError[]): { show(focusFirst?: boolean): void; summary: ReactNode } {
  const [shown, setShown] = useState(false)
  const focusNext = useRef(false)
  const first = fieldsInError(errors)[0]?.id
  const any = first !== undefined
  // Reset in the render that finds no error, not in an effect after it: an error typed back before that effect's
  // update landed rendered with `shown` still set, and the summary came back without a submit (a macOS runner)
  if (shown && !any) setShown(false)
  useEffect(() => {
    if (!focusNext.current) return
    focusNext.current = false
    if (first) focusFault(document.getElementById(first))
  })
  return {
    show: (focusFirst = false) => {
      setShown(true)
      if (focusFirst) focusNext.current = true
    },
    summary: shown && any ? <ErrorSummary errors={errors} /> : null,
  }
}
