import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import { Notice } from '../pages/page-parts'
import { isTransientError, useRequestToasts } from './request-toasts'

interface RequestProblem {
  key: string
  values?: Record<string, string | number>
  silent?: boolean
}

function SupportReference({ requestId }: { requestId: string }) {
  const { t } = useTranslation()
  const [result, setResult] = useState<'copied' | 'failed' | null>(null)
  const feedback = result === 'copied' ? t('common.copied') : result === 'failed' ? t('toast.copyFailed') : null
  return (
    <div className="web-error-reference flex items-center gap-2">
      <span className="sr-only">{t('web.common.supportReference')}</span>
      <code dir="ltr" className="min-w-0 select-all font-mono">{requestId}</code>
      <button
        type="button"
        className="inline-flex size-6 shrink-0 items-center justify-center rounded"
        aria-label={t('web.common.copyReference')}
        title={feedback ?? t('web.common.copyReference')}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(requestId)
            setResult('copied')
          } catch {
            setResult('failed')
          }
        }}
      >
        {result === 'copied' ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
      </button>
      <span role="status" className={result === 'failed' ? 'text-label-sm' : 'sr-only'}>{feedback}</span>
    </div>
  )
}

/** Failed actions use a toast. Validation, linked notices and recovery controls stay in the page. */
export function RequestError({ problem, alwaysToast = false }: { problem: RequestProblem; alwaysToast?: boolean }) {
  const { t } = useTranslation()
  const host = useRequestToasts()
  const anchor = useRef<HTMLSpanElement>(null)
  const [inDialog, setInDialog] = useState(false)
  const toast = !problem.silent && !inDialog && (alwaysToast || isTransientError(problem.key)) ? host : null
  const reference = problem.values?.requestId
  const requestId = typeof reference === 'string' && reference && (
    problem.key === 'web.common.unexpectedWithId' || problem.key === 'specs.project.errors.unexpectedWithId'
  ) ? reference : null
  const message = requestId ? t('web.common.unexpected') : t(problem.key, problem.values)

  useEffect(() => {
    if (!toast) return
    // A modal makes the document-level toaster inert and covers it with its backdrop.
    if (anchor.current?.closest('dialog, [role="dialog"], [role="alertdialog"]')) {
      setInDialog(true)
      return
    }
    // Strict Mode can immediately clean up and repeat an effect before the first paint.
    let cancelled = false
    let toastId: string | number | undefined
    queueMicrotask(() => {
      if (cancelled) return
      toastId = toast.error(message, {
        className: 'web-request-error',
        closeButton: true,
        duration: requestId ? 12000 : 7000,
        description: requestId ? <SupportReference requestId={requestId} /> : undefined,
      })
    })
    return () => {
      cancelled = true
      if (toastId !== undefined) toast.dismiss(toastId)
    }
  }, [toast, message, requestId])

  if (problem.silent) return null
  if (!toast) return <Notice>{t(problem.key, problem.values)}</Notice>
  return <span ref={anchor} hidden />
}
