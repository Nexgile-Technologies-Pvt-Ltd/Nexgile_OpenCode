import * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * The fields of a dialog that closes once its thing is made. While that is on its way they take no words:
 * the answer closes the dialog, and what was typed since would be gone without a word (#2490). When it was
 * refused, the field that the person was in has the focus again.
 */
export function SavingFields({ saving, className, children }: { saving: boolean; className?: string; children: React.ReactNode }) {
  // Not asked of the page once the fields are locked: Chrome took the focus away in that moment until version 153, later
  // versions do so a frame after it
  const focused = React.useRef<HTMLElement | null>(null)

  React.useLayoutEffect(() => {
    if (!saving && document.activeElement === document.body) focused.current?.focus()
  }, [saving])

  return (
    <fieldset
      disabled={saving}
      className={cn('min-w-0', className)}
      onFocus={({ target }) => { focused.current = target }}
      onBlur={({ currentTarget }) => { if (!currentTarget.disabled) focused.current = null }}
    >
      {children}
    </fieldset>
  )
}
