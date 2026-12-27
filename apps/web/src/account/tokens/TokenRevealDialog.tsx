/**
 * The new token, shown once (WEB-15 step 9): a read-only, labelled field with the token, "Copy", and the warning
 * "Copy this token now. You will not see it again." Closing (the button or Escape) asks "Did you copy the token?"
 * first. The token is a prop of this dialog only: the tab drops it when the dialog closes, and it is never put in a
 * store, the address, browser storage, a log or a crash report.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'

export interface TokenRevealDialogProps {
  token: string
  name: string
  onClose(): void
  /** What is entered together with the token, under it (the address of the company's directory). */
  children?: ReactNode
}

export function TokenRevealDialog({ token, name, onClose, children }: TokenRevealDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const [confirming, setConfirming] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(token)
      setCopied('yes')
    } catch {
      // No clipboard (an insecure page, or refused): the text is selected so the person can copy it themselves
      field.current?.select()
      setCopied('no')
    }
  }

  // One dialog whose content changes, so the focus stays inside it: the step's first button takes it
  return (
    <SettingsDialog
      name={confirming ? 'token-reveal-confirm' : 'token-reveal'}
      wide
      title={confirming ? t('web.apiTokens.reveal.confirmTitle') : t('web.apiTokens.reveal.title', { name })}
      description={
        confirming ? <p>{t('web.apiTokens.reveal.confirmBody')}</p> : <p className="font-medium text-foreground" data-token-reveal-warning="">{t('web.apiTokens.reveal.warning')}</p>
      }
      onClose={() => setConfirming(!confirming)}
      actions={
        confirming ? (
          <>
            <SecondaryButton autoFocus onClick={() => setConfirming(false)} data-token-reveal-back="">{t('web.apiTokens.reveal.back')}</SecondaryButton>
            <PrimaryButton onClick={onClose} data-token-reveal-done="">{t('web.apiTokens.reveal.done')}</PrimaryButton>
          </>
        ) : (
          <PrimaryButton onClick={() => setConfirming(true)} data-token-reveal-close="">{t('web.apiTokens.reveal.close')}</PrimaryButton>
        )
      }
    >
      {!confirming && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-token`} className="text-label-sm font-medium">{t('web.apiTokens.reveal.label')}</label>
          <div className="flex gap-2">
            <input
              ref={field}
              id={`${id}-token`}
              readOnly
              autoFocus
              value={token}
              autoComplete="off"
              spellCheck={false}
              onFocus={event => event.currentTarget.select()}
              data-token-reveal-value=""
              className="h-9 min-w-0 flex-1 rounded-md border border-border bg-foreground/[0.03] px-3 font-mono text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            <SecondaryButton onClick={() => void copy()} data-token-reveal-copy="">{t('web.apiTokens.reveal.copy')}</SecondaryButton>
          </div>
          <p role="status" className="min-h-5 text-label-sm text-foreground/70">
            {copied === 'yes' ? t('web.apiTokens.reveal.copied') : copied === 'no' ? t('web.apiTokens.reveal.copyFailed') : ''}
          </p>
          {children}
        </div>
      )}
    </SettingsDialog>
  )
}
