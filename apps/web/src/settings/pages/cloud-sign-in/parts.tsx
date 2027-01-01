/** Small parts of the page "Cloud sign-in" (MCH-13): a text to be copied, and what a check said. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy } from 'lucide-react'
import type { CloudSignInCheck } from '@nexgile/platform-client'

/** What it is called is read out with the button. */
export function CopyIt({ name, value, children }: { name: string; value: string; children?: ReactNode }) {
  const { t } = useTranslation()
  const [isCopied, setCopied] = useState<boolean | null>(null)
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        className={`inline-flex items-center justify-center gap-1.5 rounded-md text-label-sm font-medium text-secondary outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11 ${children ? 'min-h-8 px-2.5' : 'size-8 max-sm:w-11 pointer-coarse:w-11'}`}
        aria-label={t('web.common.copyValueOf', { name })}
        title={t('web.common.copyValueOf', { name })}
        onClick={() => {
          const written = navigator.clipboard?.writeText(value) ?? Promise.reject(new Error('no clipboard'))
          written.then(() => setCopied(true), () => setCopied(false))
        }}
        data-copy={name}
      >
        <Copy aria-hidden="true" className="size-4 shrink-0" />
        {children}
      </button>
      <span role="status" className={isCopied === null ? 'sr-only' : 'text-label-sm text-secondary'}>{isCopied === null ? '' : t(isCopied ? 'web.common.valueCopied' : 'web.common.valueNotCopied')}</span>
    </span>
  )
}

/** One line with a value in the letters of code. */
export function Told({ name, value, id }: { name: string; value: string; id: string }) {
  return (
    <span className="flex min-w-0 items-start justify-between gap-2 rounded-md border border-border bg-sunken py-1.5 ps-3 pe-1.5" data-told={id}>
      <code dir="ltr" className="min-w-0 select-all self-center font-mono text-label-sm wrap-anywhere">{value}</code>
      <CopyIt name={name} value={value} />
    </span>
  )
}

const PILL = 'inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-caption font-medium'
const RESULTS: Readonly<Record<CloudSignInCheck['result'], { tone: string; key: string }>> = {
  works: { tone: 'bg-accent-tint text-accent', key: 'web.settings.cloudSignIn.result.works' },
  made: { tone: 'bg-info-tint text-info', key: 'web.settings.cloudSignIn.result.made' },
  refused: { tone: 'bg-destructive-tint text-destructive', key: 'web.settings.cloudSignIn.result.refused' },
  away: { tone: 'bg-kind-unclear-tint text-kind-unclear', key: 'web.settings.cloudSignIn.result.away' },
}
export function ResultPill({ result }: { result: CloudSignInCheck['result'] }) {
  const { t } = useTranslation()
  return <span className={`${PILL} ${RESULTS[result].tone}`} data-check-result={result}>{t(RESULTS[result].key)}</span>
}
