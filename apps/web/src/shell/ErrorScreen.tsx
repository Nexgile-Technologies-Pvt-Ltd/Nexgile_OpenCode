/**
 * The shell's error screen (WEB-01): a connection or loading failure, with Retry. `children` adds
 * what helps to fix it (the development runner page puts its token field there).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from './page-heading'

export function ErrorScreen({ title, message, onRetry, children }: {
  title?: string
  message?: string
  onRetry: () => void
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 font-sans">
      <div role="alert" className="flex max-w-md flex-col items-center gap-2 text-center">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold text-destructive outline-none">
          {title ?? t('web.shell.connectionFailed')}
        </h1>
        {message && <p className="text-label-sm text-foreground/60 break-words">{message}</p>}
      </div>
      {children}
      <button
        type="button"
        onClick={onRetry}
        className="mt-1 rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent"
      >
        {t('web.shell.retry')}
      </button>
    </div>
  )
}
