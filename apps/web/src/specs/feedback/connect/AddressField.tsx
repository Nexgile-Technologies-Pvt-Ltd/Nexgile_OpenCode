/** A field for one more address of an application, with what is wrong with what was typed (BTN-3). */
import { useId, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../../pages/page-parts'
import { SPECS_FIELD, SPECS_LABEL } from '../../components/specs-styles'
import type { Words } from './model'

/** Where the application runs. Without an address nothing is taken from it. `isAsked`: something waits for the answer, and the hint says what. */
export function AddressField({ label, hint, isAsked = false, typed, problem, busy = false, fieldRef, onType, onAdd }: { label: string; hint: string; isAsked?: boolean; typed: string; problem: Words | null; busy?: boolean; fieldRef?: RefObject<HTMLInputElement>; onType(typed: string): void; onAdd(): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <form
      className="flex min-w-0 flex-col gap-1.5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onAdd()
      }}
    >
      <label htmlFor={id} className={SPECS_LABEL}>{label}</label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          ref={fieldRef}
          id={id}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('specs.feedback.connect.address.example')}
          value={typed}
          onChange={(event) => onType(event.target.value)}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`}
          className={`${SPECS_FIELD} flex-1 basis-40`}
          data-connect-address=""
        />
        <SecondaryButton type="submit" className="rounded-lg !px-3 !text-label-sm" disabled={busy} data-connect-address-add="">{t('specs.feedback.connect.address.add')}</SecondaryButton>
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive wrap-anywhere">{t(problem.key, problem.values)}</p>}
      <p id={`${id}-hint`} className={`text-label-sm ${isAsked ? 'font-medium' : 'text-foreground/70'}`}>{hint}</p>
    </form>
  )
}
