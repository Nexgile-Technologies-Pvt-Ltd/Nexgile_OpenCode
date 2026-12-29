/** What stands below a list of starts: one of them, or the form for a new one. */
import { type ReactNode, useEffect, useRef } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'

/** `id`: of its heading. */
export function Box({ id, title, close, className = '', children }: { id: string; title: string; close(): void; className?: string; children: ReactNode }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const heading = useRef<HTMLHeadingElement>(null)
  // whoever opens it from the list goes on in it. Whoever comes by a link begins at the top of the page
  useEffect(() => {
    if (address.hasMoved) heading.current?.focus()
  }, [])
  return (
    <section aria-labelledby={id} className={`min-w-0 rounded-lg border bg-paper p-4 ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} id={id} className="min-w-0 flex-1 text-title wrap-anywhere">
          {title}
        </h2>
        <Button onClick={close}>{t('schedules.close')}</Button>
      </div>
      {children}
    </section>
  )
}
