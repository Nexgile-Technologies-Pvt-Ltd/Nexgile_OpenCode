/** "Up to 20 US dollars once a week without asking" (CTL-2, docs/cloud/budgets.md, "Asking for more"): whoever manages budgets switches it, and says how much. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil } from 'lucide-react'
import type { BudgetRule } from '@nexgile/platform-client'
import { budgetAmount } from '@nexgile/shared/budgets'
import { PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { LoadFailed } from '../settings/components/LoadFailed'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { SettingsSwitch } from '../settings/components/SettingsSwitch'
import { useLoaded } from '../settings/components/use-loaded'
import type { SettingsProblem } from '../settings/settings-errors'
import { platform } from '../shell/platform'
import { amountProblem, askProblem } from './groups-model'
import { amountOf, amountText } from './model'
import { BOX, IconButton } from './parts'

export function RuleCard({ orgId, mayManage }: { orgId: string; mayManage: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { state, reload, set } = useLoaded<BudgetRule>(`budget-rule:${orgId}`, () => platform.call('budgets.rule', { params: { orgId } }))
  // what was pressed, until the answer says so
  const [pressed, setPressed] = useState<boolean | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [isOpen, setOpen] = useState(false)
  if (state.status === 'loading') return null
  if (state.status === 'error') return <div className={BOX}><LoadFailed error={state.error} onRetry={reload} name="budget-rule" /></div>
  const rule = state.data
  const isOn = pressed ?? rule.on
  const save = async (to: { on: boolean; amountUsd?: number }) => set(await platform.call('budgets.rule.set', { params: { orgId }, body: to }))
  const press = async (on: boolean) => {
    setPressed(on)
    setProblem(null)
    try {
      await save({ on })
    } catch (error) {
      setProblem(askProblem(error))
    }
    setPressed(null)
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-sunken p-4 text-label-sm" data-budget-rule={rule.on ? 'on' : 'off'}>
      {/* with very large letters the buttons get a line of their own, or a few pixels are left for the words */}
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <h3 id={id} className="min-w-0 flex-1 basis-40 font-semibold">{t('web.budgets.rule.title', { amount: budgetAmount(rule.amountUsd, locale) })}</h3>
        <span className="flex shrink-0 items-center gap-1">
          {mayManage && <IconButton label={t('web.budgets.rule.change')} onClick={() => setOpen(true)} data-budget-rule-change=""><Pencil aria-hidden="true" className="size-4" /></IconButton>}
          {mayManage ? <SettingsSwitch checked={isOn} disabled={pressed !== null} onChange={event => void press(event.target.checked)} aria-labelledby={id} aria-describedby={`${id}-hint`} /> : <span className="text-secondary">{t(rule.on ? 'web.budgets.rule.on' : 'web.budgets.rule.off')}</span>}
        </span>
      </div>
      <p id={`${id}-hint`} className="text-secondary">{t('web.budgets.rule.hint')}</p>
      {problem && !problem.silent && <ProblemNotice problem={problem} />}
      {isOpen && <AmountDialog rule={rule} onSave={async amountUsd => { await save({ on: rule.on, amountUsd }); setOpen(false) }} onClose={() => setOpen(false)} />}
    </section>
  )
}

function AmountDialog({ rule, onSave, onClose }: { rule: BudgetRule; onSave(amountUsd: number): Promise<void>; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState(amountText(rule.amountUsd))
  const [isAsked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const wrong = amountProblem(typed, i18n.language || 'en', true)
  const submit = async () => {
    setAsked(true)
    if (wrong) return document.getElementById(id)?.focus()
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await onSave(amountOf(typed)!)
    } catch (error) {
      setProblem(askProblem(error))
      setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="budget-rule"
      title={t('web.budgets.rule.change')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-budget-rule-save="">{t(busy ? 'web.budgets.form.saving' : 'web.budgets.form.save')}</PrimaryButton>
        </>
      }
    >
      <TextField id={id} label={t('web.budgets.form.amount')} hint={t('web.budgets.rule.hint')} value={typed} disabled={busy} inputMode="decimal" autoComplete="off" error={isAsked && wrong ? t(wrong.key, wrong.values) : undefined} onChange={event => setTyped(event.target.value)} data-budget-rule-amount="" />
      {problem && !problem.silent && <ProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
