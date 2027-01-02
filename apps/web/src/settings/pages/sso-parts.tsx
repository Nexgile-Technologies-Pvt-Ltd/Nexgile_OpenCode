/** What the cards of the single sign-on page share: a value to copy, and one write with its refusal's words. */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import type { SettingsProblem } from '../settings-errors'
import { ssoProblem } from './sso-model'

/** A value to give someone else (a DNS record, an address for the identity provider), with a Copy button. */
export function CopyValue({ label, hint, value, name }: { label: string; hint?: string; value: string; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (state !== 'copied') return
    const timer = setTimeout(() => setState('idle'), 3_000)
    return () => clearTimeout(timer)
  }, [state])
  return (
    <div className="flex flex-col gap-1" data-sso-copy={name}>
      <span id={id} className="text-label-sm font-medium">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-foreground/[0.03] px-2 py-1 font-mono text-label-sm">{value}</code>
        <SecondaryButton
          aria-describedby={id}
          onClick={() => {
            Promise.resolve()
              .then(() => navigator.clipboard.writeText(value))
              .then(() => setState('copied'), () => setState('failed'))
          }}
        >
          {t('web.sso.copy')}
        </SecondaryButton>
        <span role="status" className="text-label-sm text-secondary">
          {state === 'copied' ? t('cloud.common.copied') : state === 'failed' ? t('cloud.common.copyFailed') : ''}
        </span>
      </div>
      {hint && <span className="text-label-sm text-secondary">{hint}</span>}
    </div>
  )
}

/** Runs one write of the page: busy while it runs, the refusal's words after. */
export function useWrite() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const run = async (write: () => Promise<unknown>, after: () => void, describe = ssoProblem) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await write()
      after()
    } catch (error) {
      setProblem(describe(error))
    } finally {
      setBusy(false)
    }
  }
  return { busy, problem, run }
}
