/** RUL-3.2: what waits for one person goes to another one, or waits for nobody any more. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PassedOnRuleChecks, RuleCheckAreas } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { Loaded } from '../../settings/components/use-loaded'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { checkProblem } from './model'
import { PEOPLE_SELECT, PersonOptions, type AskablePerson } from './people-parts'

export interface PassOnChecksDialogProps {
  /** Null: accounts that were deleted. */
  from: { id: string | null; name: string; waiting: number }
  people: Loaded<RuleCheckAreas>
  onRetry(): void
  onSend(to: string | null): Promise<PassedOnRuleChecks>
  onClose(): void
  /** After the change, with what it did. */
  onDone(result: PassedOnRuleChecks, to: string | null): void
}

/** Somebody of `people`, or `nobody`. */
export function PassOnTo({ people, value, busy, onChange }: { people: readonly AskablePerson[]; value: string; busy: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-label-sm font-medium">{t('specs.ruleChecks.passOn.to')}</span>
      <select value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} className={PEOPLE_SELECT} data-pass-on-to="">
        <option value="" disabled>{t('specs.ruleChecks.passOn.choose')}</option>
        <PersonOptions people={people} />
        <option value="nobody">{t('specs.ruleChecks.passOn.nobody')}</option>
      </select>
    </label>
  )
}

export function PassOnChecksDialog({ from, people, onRetry, onSend, onClose, onDone }: PassOnChecksDialogProps) {
  const { t } = useTranslation()
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const nobody = to === 'nobody'

  async function submit() {
    if (busy || to === '') return
    setBusy(true)
    setProblem(null)
    try {
      const target = nobody ? null : to
      onDone(await onSend(target), target)
    } catch (error) {
      setProblem(checkProblem(error))
      setBusy(false)
    }
  }

  const Submit = nobody ? DangerButton : PrimaryButton
  return (
    <SettingsDialog
      name="pass-on-checks"
      title={t('specs.ruleChecks.passOn.title', { count: from.waiting })}
      description={<p className="wrap-anywhere">{t('specs.ruleChecks.passOn.intro', { name: from.name })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <Submit type="submit" disabled={busy || to === ''} aria-disabled={busy || to === ''} data-pass-on-checks="">
            {t(busy ? 'specs.ruleChecks.passOn.busy' : nobody ? 'specs.ruleChecks.passOn.takeBack' : 'specs.ruleChecks.passOn.submit')}
          </Submit>
        </>
      }
    >
      {people.status === 'loading' && <SkeletonRows rows={1} label={t('specs.ruleChecks.send.loading')} />}
      {people.status === 'error' && <SpecsProblemNotice problem={checkProblem(people.error)} onRetry={onRetry} />}
      {people.status === 'ready' && <PassOnTo people={people.data.people.filter((p) => p.id !== from.id)} value={to} busy={busy} onChange={setTo} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
