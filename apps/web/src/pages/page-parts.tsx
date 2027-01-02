/**
 * The pieces the shell's own pages share (WEB-03): a centred column, buttons, a labelled text field
 * whose error is linked by `aria-describedby`, and a message box. Plain elements with the shared
 * design tokens, so the sign-in page's first load stays small.
 */
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { keepOnLocked } from '@nexgile/ui/focus-soon'
import { LookFor } from '@nexgile/ui/look-for'
import { LegalLinks } from '../legal/LegalLinks'

const BUTTON = 'inline-flex items-center justify-center rounded-md px-4 py-1.5 text-label font-medium disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background'
export const PRIMARY_BUTTON_CLASS = `${BUTTON} bg-accent-solid text-on-accent`
export const SECONDARY_BUTTON_CLASS = `${BUTTON} border border-border bg-background text-foreground hover:bg-foreground/5`

export function PageColumn({ children, wide = false, className = '' }: { children: ReactNode; wide?: boolean; className?: string }) {
  return (
    <div className={`mx-auto flex w-full ${wide ? 'max-w-2xl' : 'max-w-md'} flex-col gap-4 px-4 py-10 font-sans text-foreground ${className}`}>
      {children}
    </div>
  )
}

/** What does nothing now, also when it still has the focus. For a page that looks for the next button. */
export const LOCKED = ':disabled, [aria-disabled="true"]'

/** Before the browser looks who has the focus. A page that is made without a browser has no such moment. */
const useAtOnce = typeof document === 'undefined' ? useEffect : useLayoutEffect

/**
 * A browser takes the focus from a button that is locked. One that is locked while its press is answered gets it back (`installFocusAfterLock`),
 * but "Save" stays locked when nothing is left to save, and so does "Send" at an empty field: whoever uses a screen reader was at the top of the
 * page after each of them. So a button that is locked while it has the focus keeps it until the person goes on, says that it is locked, and
 * does nothing. For a page that gives the focus to something better it counts as lost (`isFocusLost`).
 */
const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function Button({ className = '', type = 'button', disabled = false, onClick, onBlur, ...props }, ref) {
  const button = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => button.current!)
  const [keepsFocus, setKeepsFocus] = useState(false)
  useAtOnce(() => {
    if (!disabled || document.activeElement !== button.current) return
    setKeepsFocus(true)
    return keepOnLocked(button.current!)
  }, [disabled])
  const isKept = disabled && keepsFocus
  return (
    <button
      ref={button} type={type} className={`${className}${isKept ? ' cursor-not-allowed opacity-50' : ''}`} disabled={disabled && !isKept}
      {...props} {...(isKept && { 'aria-disabled': true })}
      onClick={(event) => {
        if (!isKept) return onClick?.(event)
        event.preventDefault()
        event.stopPropagation()
      }}
      onBlur={(event) => {
        // Another window can have the keyboard for a while, and the button still has the focus in this one
        if (document.activeElement !== button.current) setKeepsFocus(false)
        onBlur?.(event)
      }}
    />
  )
})

export const PrimaryButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function PrimaryButton({ className = '', ...props }, ref) {
  return <Button ref={ref} className={`${PRIMARY_BUTTON_CLASS} ${className}`} {...props} />
})

export const SecondaryButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function SecondaryButton({ className = '', ...props }, ref) {
  return <Button ref={ref} className={`${SECONDARY_BUTTON_CLASS} ${className}`} {...props} />
})

export const DangerButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function DangerButton({ className = '', ...props }, ref) {
  return <Button ref={ref} className={`${BUTTON} border border-destructive/40 bg-background text-destructive hover:bg-destructive/10 ${className}`} {...props} />
})

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string
  label: string
  inputPrefix?: ReactNode
  hint?: string
  error?: string | null
  /** Its error is read out when it comes: for a form of one field that has no other place for what went wrong, and whose button keeps the focus. */
  tellsError?: boolean
  /** In place of `onChange`, for a field that finds something in a long list on the page: its letters are there at once (`LookFor`). */
  onLook?(words: string): void
}

/** A labelled input; its hint and error are linked by `aria-describedby`, the error marks it invalid. */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField({ id, label, inputPrefix, hint, error, tellsError = false, className = '', onLook, ...props }, ref) {
  const described = [inputPrefix ? `${id}-prefix` : null, hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
  const given = {
    ref,
    id,
    // a name in Arabic is written from right to left; an address, a number and a date are not text
    dir: props.type === undefined || props.type === 'text' ? 'auto' : undefined,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': described,
    className: `h-9 rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-[color:var(--border-control)]'} ${inputPrefix ? 'prefixed-field min-w-0 flex-1 rounded-l-none' : ''} ${className}`,
    ...props,
  }
  const input = onLook ? <LookFor {...given} value={String(props.value ?? '')} onLook={onLook} /> : <input {...given} />
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium text-foreground">{label}</label>
      {inputPrefix ? (
        <div className="flex">
          <span id={`${id}-prefix`} className="flex max-w-[45%] items-center rounded-l-md border border-r-0 border-border bg-sunken px-3 text-label-sm text-tertiary">
            {inputPrefix}
          </span>
          {input}
        </div>
      ) : input}
      {hint && <p id={`${id}-hint`} className="break-words text-label-sm text-foreground/65">{hint}</p>}
      {error && <p id={`${id}-error`} role={tellsError ? 'alert' : undefined} className="text-label-sm text-destructive">{error}</p>}
    </div>
  )
})

/** "or" between two ways in. */
export function OrDivider({ children }: { children: string }) {
  return (
    <div className="or-divider flex items-center gap-3 text-label-sm text-foreground/65" role="separator">
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      {children}
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
    </div>
  )
}

/** A message about the page: `alert` for a problem (read out when it appears), `status` otherwise. */
export function Notice({ tone = 'error', children, id }: { tone?: 'error' | 'info'; children: ReactNode; id?: string }) {
  return (
    <div
      id={id}
      role={tone === 'error' ? 'alert' : 'status'}
      // what came of a press is brought into the window like why it was not done (`@nexgile/ui/answer-in-sight`)
      data-press-result={tone === 'info' ? '' : undefined}
      className={`wrap-anywhere rounded-md border px-3 py-2 text-label-sm ${tone === 'error' ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'border-border bg-foreground/[0.03] text-foreground'}`}
    >
      {children}
    </div>
  )
}

/** The bottom of the sign-in and sign-up pages: the links to the legal pages (OPS-14). */
export function AuthFooter() {
  return (
    <footer className="auth-footer mt-auto min-h-8 w-full pt-6" data-auth-footer="">
      <LegalLinks />
    </footer>
  )
}
