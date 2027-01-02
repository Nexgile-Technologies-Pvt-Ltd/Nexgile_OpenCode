/** What the check of a database found (WIS-4), step by step in the order in which it went. Only a refusal to write is a proof that the account can only read. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleDashed, ShieldCheck, X } from 'lucide-react'
import { isDataApp, type DataConnection } from '@nexgile/platform-client'
import { formatDateTime, formatRelative } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { checkWords, systemTitle } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const LOOKS = { yes: { Icon: Check, tone: 'text-success' }, no: { Icon: X, tone: 'text-destructive' }, not_tested: { Icon: CircleDashed, tone: 'text-secondary' } } as const

interface CheckCardProps {
  connection: DataConnection
  onCheck(): Promise<void>
  /** Somebody looked at the account there, and says that it can only read. */
  onConfirm(): Promise<void>
}
export function CheckCard({ connection, onCheck, onConfirm }: CheckCardProps) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { proof, isChecking, state, confirmed } = connection
  const { busy, error, run } = useStep()
  const isBusy = busy || isChecking
  return (
    <SettingsCard
      id="data-check" title={t('web.data.check.title')} icon={ShieldCheck} subtitle={t(isDataApp(connection.system) ? 'web.data.check.aboutApp' : 'web.data.check.about')}
      toolbar={state === 'paused' ? undefined : <SecondaryButton disabled={isBusy} onClick={() => run(onCheck)} data-check-now="">{t(isBusy ? 'web.data.check.running' : 'web.data.check.now')}</SecondaryButton>}
    >
      <p role="status" className="sr-only">{isChecking ? t('web.data.check.running') : proof ? t(proof.onlyReads ? 'web.data.state.ready' : confirmed ? 'web.data.state.confirmed' : 'web.data.check.notProven') : ''}</p>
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
                    {message !== '' && <span className="text-label-sm text-secondary wrap-anywhere">{checkWords(message, t)}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
          {proof.warnings.map((warning) => <p key={warning} className="text-label-sm text-info wrap-anywhere" data-check-warning="">{checkWords(warning, t)}</p>)}
          <p className="text-label-sm text-secondary wrap-anywhere"><time dateTime={proof.at} title={formatDateTime(proof.at)}>{t('web.data.check.at', { when: formatRelative(proof.at) })}</time>{proof.version && <> · <bdi>{proof.version}</bdi></>}</p>
        </>
      )}
      {confirmed && <p className="text-label-sm text-secondary wrap-anywhere" data-confirmed="">{t('web.data.confirm.by', { name: confirmed.by.name ?? t('web.data.record.gone'), when: formatDateTime(confirmed.at) })}</p>}
      {state === 'confirm' && <Confirm connection={connection} onConfirm={onConfirm} />}
      <Refused error={error} />
    </SettingsCard>
  )
}

/** The system does not tell what its account may change there, so nobody asks it before a person looked at the account and said that it can only read. */
function Confirm({ connection, onConfirm }: Pick<CheckCardProps, 'connection' | 'onConfirm'>) {
  const { t } = useTranslation()
  const id = useId()
  const [hasLooked, setLooked] = useState(false)
  const { busy, error, run } = useStep()
  const system = systemTitle(connection)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col items-start gap-3 rounded-md border border-border p-3" data-confirm="">
      <h3 id={id} className="text-label font-semibold">{t('web.data.confirm.title')}</h3>
      <p className="text-label-sm text-secondary wrap-anywhere">{t('web.data.confirm.about', { system })}</p>
      <label className="flex min-w-0 cursor-pointer items-start gap-2 text-label pointer-coarse:py-2.5">
        <input type="checkbox" checked={hasLooked} disabled={busy} onChange={({ target }) => setLooked(target.checked)} className="mt-1 size-4 shrink-0 accent-accent-solid" data-has-looked="" />
        <span className="min-w-0 wrap-anywhere">{t('web.data.confirm.box', { system, account: connection.account ?? '' })}</span>
      </label>
      <Refused error={error} />
      <PrimaryButton disabled={!hasLooked || busy} onClick={() => run(onConfirm)} data-confirm-reading="">{t(busy ? 'web.data.form.saving' : 'web.data.confirm.button')}</PrimaryButton>
    </section>
  )
}
