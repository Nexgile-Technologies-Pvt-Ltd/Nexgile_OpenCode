/**
 * Values that a person carries to another system (JSY-2's webhook in Jira, RPO-3.3's service hooks in Azure DevOps): each
 * with its name there, selected with one click, and a button that copies it and says whether that worked. A secret among them
 * is shown once: the caller drops it when the person leaves, and this keeps nothing.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'

export function ToldValues({ children }: { children: ReactNode }) {
  return <dl className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background text-label-sm">{children}</dl>
}

export function ToldValue({ name, label, value, copy = false }: { name: string; label: string; value: string; copy?: boolean }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-told={name}>
      <dt className="basis-full text-caption text-foreground/70">{label}</dt>
      <dd className="min-w-0 flex-1 basis-56 select-all font-mono wrap-anywhere">{value}</dd>
      {copy && (
        <dd className="flex flex-wrap items-center gap-2">
          <SecondaryButton
            className="gap-1.5 !px-3 !text-label-sm"
            aria-label={t('web.common.copyValueOf', { name: label })}
            onClick={() => {
              const written = navigator.clipboard?.writeText(value) ?? Promise.reject(new Error('no clipboard'))
              written.then(() => setCopied(true), () => setCopied(false))
            }}
          >
            <Copy aria-hidden="true" className="size-4 shrink-0" />
            {t('web.common.copyValue')}
          </SecondaryButton>
          <span role="status">{copied === null ? '' : t(copied ? 'web.common.valueCopied' : 'web.common.valueNotCopied')}</span>
        </dd>
      )}
    </div>
  )
}
