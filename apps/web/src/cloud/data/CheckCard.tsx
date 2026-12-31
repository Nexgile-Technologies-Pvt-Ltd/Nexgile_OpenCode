/** What the check of a database found (WIS-4), step by step in the order in which it went. Only a refusal to write is a proof that the account can only read. */
import { useTranslation } from 'react-i18next'
import { Check, CircleDashed, ShieldCheck, X } from 'lucide-react'
import type { DataConnection } from '@nexgile/platform-client'
import { formatDateTime, formatRelative } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useStep } from '../use-step'
import { Refused } from './parts'

const LOOKS = { yes: { Icon: Check, tone: 'text-success' }, no: { Icon: X, tone: 'text-destructive' }, not_tested: { Icon: CircleDashed, tone: 'text-secondary' } } as const

export function CheckCard({ connection, onCheck }: { connection: DataConnection; onCheck(): Promise<void> }) {
  const { t } = useTranslation()
  const { proof, isChecking, state } = connection
  const { busy, error, run } = useStep()
  const isBusy = busy || isChecking
  return (
    <SettingsCard
      id="data-check" title={t('web.data.check.title')} icon={ShieldCheck} subtitle={t('web.data.check.about')}
      toolbar={state === 'paused' ? undefined : <SecondaryButton disabled={isBusy} onClick={() => run(onCheck)} data-check-now="">{t(isBusy ? 'web.data.check.running' : 'web.data.check.now')}</SecondaryButton>}
    >
      <p role="status" className="sr-only">{isChecking ? t('web.data.check.running') : proof ? t(proof.onlyReads ? 'web.data.state.ready' : 'web.data.check.notProven') : ''}</p>
      {!proof && <p className="text-label text-secondary">{t('web.data.check.first')}</p>}
      {proof && (
        <>
          <ul className="flex min-w-0 flex-col gap-2.5">
            {proof.steps.map(({ name, state: answer, message }) => {
              const { Icon, tone } = LOOKS[answer]
              return (
                <li key={name} className="flex min-w-0 items-start gap-2.5" data-check={name} data-answer={answer}>
                  <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tone}`} />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-label">{t(`web.data.check.step.${name}`)} <span className={answer === 'yes' ? 'sr-only' : `text-label-sm ${tone}`}>{t(`web.data.check.answer.${answer}`)}</span></span>
                    {message !== '' && <span className="text-label-sm text-secondary wrap-anywhere">{message}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
          {proof.warnings.map((warning) => <p key={warning} className="text-label-sm text-info wrap-anywhere" data-check-warning="">{warning}</p>)}
          <p className="text-label-sm text-secondary wrap-anywhere"><time dateTime={proof.at} title={formatDateTime(proof.at)}>{t('web.data.check.at', { when: formatRelative(proof.at) })}</time>{proof.version && <> · <bdi>{proof.version}</bdi></>}</p>
        </>
      )}
      <Refused error={error} />
    </SettingsCard>
  )
}
