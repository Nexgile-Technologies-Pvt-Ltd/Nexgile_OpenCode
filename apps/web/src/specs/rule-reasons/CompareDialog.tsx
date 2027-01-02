/** SOU-5: what is asked before tickets and change requests are compared: what it may cost, and whether it goes on with what is new. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RULE_REASON_REVIEW_LIMITS, type RuleReasons } from '@nexgile/platform-client'
import { amountText } from '../typed-numbers'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { describedBy, Field } from '../parity/parts'
import { amountOf, usd } from '../recovery/model'
import { budgetOffered, ruleReasonProblem } from './model'
import type { ReasonParams } from './use-rule-reasons'

const L = RULE_REASON_REVIEW_LIMITS

export function CompareDialog({ client, params, reasons, onClose, onStale, onStarted }: { client: SpecsClient; params: ReasonParams; reasons: RuleReasons; onClose(): void; onStale(): void; onStarted(reasons: RuleReasons): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { check, estimate } = reasons
  const { busy, problem, send } = useSendOf(ruleReasonProblem, onStale)
  const [budget, setBudget] = useState(() => amountText(budgetOffered(reasons)))
  const [follows, setFollows] = useState(check?.follows ?? false)
  const [touched, setTouched] = useState(false)
  const isUnpriced = useWithoutPrice(params.projectId)
  const amount = amountOf(budget)
  const isWrong = amount === null || amount < L.budgetMinUsd || amount > L.budgetMaxUsd
  const fault = touched && isWrong ? t('specs.recovery.budget.wrong', { min: usd(L.budgetMinUsd), max: usd(L.budgetMaxUsd) }) : null
  return (
    <SettingsDialog
      name="rule-reasons-compare"
      title={t(check === null ? 'specs.ruleReasons.compare.title' : 'specs.ruleReasons.compare.titleAgain')}
      description={
        <>
          <p>{t(check === null ? 'specs.ruleReasons.compare.text' : 'specs.ruleReasons.compare.textAgain')}</p>
          {estimate && !isUnpriced && <p data-reasons-estimate="">{t(estimate.measured ? 'specs.ruleReasons.compare.measured' : 'specs.ruleReasons.compare.estimate', { low: usd(estimate.lowUsd), high: usd(estimate.highUsd) })}</p>}
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (isWrong) return void document.getElementById(id)?.focus()
        void send(async () => onStarted(await client.call('specs.ruleReasons.compare', { params, body: { budgetUsd: amount, follows } })))
      }}
      scrollBody
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-reasons-begin="">{t(busy ? 'specs.ruleReasons.compare.busy' : 'specs.ruleReasons.compare.save')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.recovery.budget.label')} hint={t('specs.ruleReasons.compare.hint')} fault={fault}>
        <input id={id} inputMode="decimal" autoComplete="off" className={SPECS_FIELD} value={budget} disabled={busy} onChange={(event) => setBudget(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, true, fault !== null)} data-reasons-budget="" />
      </Field>
      {isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <label className="flex min-h-11 min-w-0 items-start gap-2 py-1.5 text-label-sm">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]" checked={follows} disabled={busy} onChange={(event) => setFollows(event.target.checked)} data-reasons-follow="" />
        <span className="min-w-0 wrap-anywhere">{t('specs.ruleReasons.compare.follow')}</span>
      </label>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
