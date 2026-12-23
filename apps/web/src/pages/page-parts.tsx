/**
 * The pieces the shell's own pages share (WEB-03): a centred column, buttons, a labelled text field
 * whose error is linked by `aria-describedby`, and a message box. Plain elements with the shared
 * design tokens, so the sign-in page's first load stays small.
 */
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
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

export const PrimaryButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function PrimaryButton({ className = '', type = 'button', ...props }, ref) {
  return <button ref={ref} type={type} className={`${PRIMARY_BUTTON_CLASS} ${className}`} {...props} />
})

export const SecondaryButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function SecondaryButton({ className = '', type = 'button', ...props }, ref) {
  return <button ref={ref} type={type} className={`${SECONDARY_BUTTON_CLASS} ${className}`} {...props} />
})

export const DangerButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function DangerButton({ className = '', type = 'button', ...props }, ref) {
  return <button ref={ref} type={type} className={`${BUTTON} border border-destructive/40 bg-background text-destructive hover:bg-destructive/10 ${className}`} {...props} />
})

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string
  label: string
  inputPrefix?: ReactNode
  hint?: string
  error?: string | null
}

/** A labelled input; its hint and error are linked by `aria-describedby`, the error marks it invalid. */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField({ id, label, inputPrefix, hint, error, className = '', ...props }, ref) {
  const described = [inputPrefix ? `${id}-prefix` : null, hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
  const input = (
    <input
      ref={ref}
      id={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={described}
      className={`h-9 rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-border'} ${inputPrefix ? 'min-w-0 flex-1 rounded-l-none' : ''} ${className}`}
      {...props}
    />
  )
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium text-foreground">{label}</label>
      {inputPrefix ? (
        <div className="flex">
          <span id={`${id}-prefix`} className="flex max-w-[45%] items-center rounded-l-md border border-r-0 border-border bg-sunken px-3 text-label-sm text-tertiary">
            {inputPrefix}
          </span>
          {input}
        </div>
      ) : input}
      {hint && <p id={`${id}-hint`} className="break-words text-label-sm text-foreground/60">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
    </div>
  )
})

/** A message about the page: `alert` for a problem (read out when it appears), `status` otherwise. */
export function Notice({ tone = 'error', children, id }: { tone?: 'error' | 'info'; children: ReactNode; id?: string }) {
  return (
    <div
      id={id}
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-md border px-3 py-2 text-label-sm ${tone === 'error' ? 'border-destructive/40 bg-destructive/5 text-destructive' : 'border-border bg-foreground/[0.03] text-foreground'}`}
    >
      {children}
    </div>
  )
}

/** The bottom of the sign-in and sign-up pages: the links to the legal pages (OPS-14). */
export function AuthFooter() {
  return (
    <footer className="mt-auto min-h-8 w-full pt-6" data-auth-footer="">
      <LegalLinks />
    </footer>
  )
}
