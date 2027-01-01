/** One line for a terminal, with a button that copies it (CLI-1, CLI-4). */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../pages/page-parts'
import { copyText } from '../specs/components/copy-text'

export function Command({ line, name }: { line: string; name: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-terminal-command={name}>
      <pre dir="ltr" tabIndex={0} aria-label={t('web.account.terminal.command')} role="group" className="min-w-0 flex-1 basis-64 overflow-x-auto rounded-lg bg-[#14191b] px-4 py-2.5 font-mono text-label-sm text-[#e6eceb] outline-none [font-variant-ligatures:none] focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background">{line}</pre>
      <SecondaryButton onClick={() => void copyText(line).then(() => setCopied(true), () => setCopied(false))} aria-label={t('web.account.terminal.copyOf', { command: line })}>{t('web.account.terminal.copy')}</SecondaryButton>
      <span role="status" className="text-label-sm text-secondary">{copied === null ? '' : t(copied ? 'web.account.terminal.copied' : 'web.account.terminal.copyFailed')}</span>
    </div>
  )
}
