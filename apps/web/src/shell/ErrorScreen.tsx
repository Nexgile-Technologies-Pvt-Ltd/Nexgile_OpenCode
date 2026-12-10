/**
 * The shell's error screen (WEB-01): a connection or loading failure, with Retry. `children` adds
 * what helps to fix it (the development runner page puts its token field there). `focusRetry`
 * (WEB-05's connection screens) gives Retry the focus instead of the heading. `requestId`: the
 * failed answer's request id that `message` names; the screen keeps it as the tab's last one, so
 * the Help menu's "Report a problem" carries it (OPS-09, last-request-id.ts).
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { rememberRequestId } from './last-request-id'
import { usePageHeadingFocus } from './page-heading'

export function ErrorScreen({ title, message, requestId, onRetry, children, focusRetry = false }: {
  title?: string
  message?: string
  requestId?: string
  onRetry: () => void
  children?: ReactNode
  focusRetry?: boolean
}) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const retry = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focusRetry) retry.current?.focus()
  }, [focusRetry])
  useEffect(() => {
    if (requestId) rememberRequestId(requestId)
  }, [requestId])
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 font-sans">
      <div role="alert" className="flex max-w-md flex-col items-center gap-2 text-center">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold text-destructive outline-none">
          {title ?? t('web.shell.connectionFailed')}
        </h1>
        {message && <p className="text-label-sm text-foreground/70 break-words">{message}</p>}
      </div>
      {children}
      <button
        ref={retry}
        type="button"
        onClick={onRetry}
        className="mt-1 rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent"
      >
        {t('web.shell.retry')}
      </button>
    </div>
  )
}
