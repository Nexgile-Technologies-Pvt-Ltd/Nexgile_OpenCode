/** What the forms of the recipes are made of (FLW-3): a question with its answer, and whether it is still open. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PANEL_LABEL } from '../edit/panel'

export interface PartProps {
  id: string
  label: string
  /** Nothing is chosen yet. */
  isOpen: boolean
  /** The person has pressed the button already, so what is missing is said louder. */
  isAsked: boolean
  problem?: string | null
  hint?: string
  children: ReactNode
}
const MISSING = 'rounded border px-1 text-[0.6875rem]'
export function Missing({ id, isAsked }: { id?: string; isAsked: boolean }) {
  const { t } = useTranslation()
  return <span id={id} className={`${MISSING} ${isAsked ? 'border-destructive text-destructive' : 'border-border text-secondary'}`}>{t('studio.form.isMissing')}</span>
}
export function Part({ id, label, isOpen, isAsked, problem, hint, children }: PartProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1" data-open-choice={isOpen || problem ? '' : undefined}>
      <div className="flex min-w-0 items-center gap-1"><label htmlFor={id} className={`${PANEL_LABEL} min-w-0 wrap-anywhere`}>{label}</label>{isOpen && <Missing isAsked={isAsked} />}</div>
      {children}
      <p id={`${id}-about`} role="status" dir="auto" className={`text-label-sm wrap-anywhere empty:sr-only ${problem ? 'text-destructive' : 'text-secondary'}`}>{problem ?? hint ?? ''}</p>
    </div>
  )
}
/** Several controls that answer one question. */
export function Parts({ id, label, isOpen, isAsked, children }: Omit<PartProps, 'problem' | 'hint'>) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" data-open-choice={isOpen ? '' : undefined} data-parts={id.split('-').at(-1)}>
      <legend className={`${PANEL_LABEL} mb-1 wrap-anywhere`}>{label}{isOpen && <> <Missing isAsked={isAsked} /></>}</legend>
      {children}
    </fieldset>
  )
}

export const SMALL = 'grid size-8 shrink-0 place-items-center rounded-md text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40'
export const OPTION = 'flex min-w-0 cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-label-sm hover:bg-fill-hover'
export const BOXES = 'mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1'
