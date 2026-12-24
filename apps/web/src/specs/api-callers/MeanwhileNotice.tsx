/**
 * Somebody else wrote what a person has open in a dialog. It stands above the buttons and takes the focus, so that nobody
 * replaces the other's words without having seen them. Saving again does replace them.
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** `children`: what is there now; without it, it was taken away. */
export function MeanwhileNotice({ words, children }: { words: string; children?: ReactNode }) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <div ref={box} role="alert" tabIndex={-1} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-api-meanwhile={children ? 'changed' : 'gone'}>
      <p className="font-medium">{words}</p>
      {children}
      {children && <p>{t('specs.apiCallers.saveOver')}</p>}
    </div>
  )
}
