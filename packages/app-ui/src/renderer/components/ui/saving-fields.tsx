import * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * The fields of a dialog that closes once its thing is made. While that is on its way they take no words:
 * the answer closes the dialog, and what was typed since would be gone without a word (#2490). When it was
 * refused, the field that the person was in has the focus again.
 */
export function SavingFields({ saving, className, children }: { saving: boolean; className?: string; children: React.ReactNode }) {
  const fields = React.useRef<HTMLFieldSetElement>(null)
  const before = React.useRef<HTMLElement | null>(null)

  React.useLayoutEffect(() => {
    if (saving) {
      const focused = document.activeElement
      before.current = focused instanceof HTMLElement && fields.current?.contains(focused) ? focused : null
      return
    }
    if (document.activeElement === document.body) before.current?.focus()
    before.current = null
  }, [saving])

  return <fieldset ref={fields} disabled={saving} className={cn('min-w-0', className)}>{children}</fieldset>
}
