/**
 * "Copy link" (WEB-04: the editor's "Ask an owner or admin" and the start-up view's "Waiting for the workspace's
 * owner"): copies the page's address so the person can send it to whoever can act. Says "Copied" for a moment, and
 * what to do when the browser refuses the clipboard (`failedKey`: WEB-07's invitation link says to select the link).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'

export function CopyLinkButton({ url = () => window.location.href, write = text => navigator.clipboard.writeText(text), failedKey = 'cloud.common.copyFailed', label }: { label?: string; url?: () => string; write?: (text: string) => Promise<void>; failedKey?: string }) {
  const { t } = useTranslation()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (state !== 'copied') return
    const timer = setTimeout(() => setState('idle'), 3_000)
    return () => clearTimeout(timer)
  }, [state])
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SecondaryButton
        onClick={() => {
          Promise.resolve()
            .then(() => write(url()))
            .then(() => setState('copied'), () => setState('failed'))
        }}
      >
        {label ?? t('cloud.common.copyLink')}
      </SecondaryButton>
      <span role="status" className="text-label-sm text-foreground/70">
        {state === 'copied' ? t('cloud.common.copied') : state === 'failed' ? t(failedKey) : ''}
      </span>
    </div>
  )
}
