/** RUL-9: what the comparison may cost, before the agent reads the first (or the next) file. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OLD_SPEC_LIMITS, type OldSpecPlan } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { describedBy, Field } from '../parity/parts'
import { amountOf, usd } from '../recovery/model'
import { budgetFault, budgetOffered, costWords, leftWords, oldSpecsProblem } from './model'

export function StartDialog({ client, params, plan, onClose, onStale, onStarted }: {
  client: SpecsClient
  params: { orgId: string; projectId: string; planId: string }
  plan: Pick<OldSpecPlan, 'state' | 'budgetUsd' | 'spentUsd' | 'estimate' | 'rules'>
  onClose(): void
  onStale(): void
  onStarted(plan: OldSpecPlan): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { busy, problem, send } = useSendOf(oldSpecsProblem, onStale)
  const [typed, setTyped] = useState(() => String(budgetOffered(plan)))
  const [touched, setTouched] = useState(false)
  const fault = budgetFault(typed, plan.spentUsd)
  const shown = !touched || fault === null ? null : fault === 'wrong' ? t('specs.recovery.budget.wrong', { min: usd(OLD_SPEC_LIMITS.budgetMinUsd), max: usd(OLD_SPEC_LIMITS.budgetMaxUsd) }) : t('specs.oldSpecs.start.belowSpent', { spent: usd(plan.spentUsd) })
  const { estimate } = plan
  const isUnpriced = useWithoutPrice(params.projectId)
  return (
    <SettingsDialog
      name="old-specs-start"
      title={t(plan.state === 'draft' ? 'specs.oldSpecs.start.title' : 'specs.oldSpecs.start.titleRest')}
      description={
        <>
          {estimate && <p>{leftWords(estimate, (count) => formatNumber(count, { locale })).map((w) => t(w.key, w.values)).join(' ')} {!isUnpriced && <>{t('specs.oldSpecs.now.cost', { count: estimate.runs, number: formatNumber(estimate.runs, { locale }), low: usd(estimate.lowUsd), high: usd(estimate.highUsd) })} {costWords(plan).map((key) => t(key)).join(' ')}</>}</p>}
          <p>{t('specs.oldSpecs.start.text')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => onStarted(await client.call('specs.oldSpecs.start', { params, body: { budgetUsd: amountOf(typed)! } })))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-old-specs-save="">{t(busy ? 'specs.oldSpecs.start.busy' : plan.state === 'draft' ? 'specs.oldSpecs.start.save' : 'specs.oldSpecs.start.continue')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.recovery.budget.label')} hint={plan.spentUsd > 0 ? t('specs.oldSpecs.start.hintSpent', { spent: usd(plan.spentUsd) }) : t('specs.oldSpecs.start.hint')} fault={shown}>
        <input id={id} inputMode="decimal" autoComplete="off" className={SPECS_FIELD} value={typed} disabled={busy} onChange={(event) => setTyped(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, true, shown !== null)} />
      </Field>
      {isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
