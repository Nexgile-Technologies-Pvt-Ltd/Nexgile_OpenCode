/** Changes and takes away a limit. It is a setting of the area, so each change has a reason, stands in the list of changes, and may need a second administrator. */
import type { AreaOfMe } from '../../pages/index.ts'
import { type SettingButtonProps, useSending } from '../../settings/pages/SettingButtons.tsx'
import type { Setting } from '../../settings/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type BudgetDraft, draftOf } from '../form.ts'
import { nameOf, type OwnBudget, writtenAmount } from '../words.ts'
import { DraftFields, RulesOfLimit, useDraft } from './DraftFields.tsx'

/** The setting of a budget. */
export const settingOf = (id: string): string => `budgets.${id}`

export interface BudgetSettings extends Omit<SettingButtonProps, 'setting'> {
  settings: readonly Setting[]
}

export interface OneBudgetProps {
  area: AreaOfMe
  budget: OwnBudget
  setting: Setting
  rest: BudgetSettings
}

export function ChangeBudget({ area, budget, setting, rest }: OneBudgetProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  const first = (): BudgetDraft => draftOf(budget, writtenAmount(language, budget.limit))
  const form = useDraft(first)
  return (
    <ReasonDialog
      label={t('changes.change')}
      title={t('budgets.change.title', { name: nameOf(texts, budget, area.name) })}
      confirm={t('changes.change.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody wrote before stays, as long as it is about the same value
        if (sending.isNew || form.draft.amount === '') form.setDraft(first())
        form.forget()
        sending.open()
      }}
      isReady={form.isReady}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area: area.id, name: setting.name }, body: { value: form.value(), replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
    >
      <div ref={form.box} className="space-y-4">
        <DraftFields area={area} draft={form.draft} problems={form.problems} isNew={false} change={form.setDraft} />
        <RulesOfLimit isTwo={budget.twoPeople} />
      </div>
    </ReasonDialog>
  )
}

/** Only for one that was made in the Console: what stands in the settings file is taken away there. */
export function TakeAway({ area, budget, setting, rest }: OneBudgetProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { refresh, at } = rest
  const sending = useSending({ ...rest, setting })
  return (
    <ReasonDialog
      label={t('budgets.takeAway')}
      title={t('budgets.takeAway.title', { name: nameOf(texts, budget, area.name) })}
      confirm={t('budgets.takeAway.now')}
      offBecause={sending.offBecause}
      confirmLook="danger"
      leave={t('changes.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={sending.open}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area: area.id, name: setting.name }, body: { to: 0, replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() ? t('changes.said.waits') : t('budgets.takeAway.done'))}
      onDone={refresh}
      goesAway={!budget.twoPeople}
    >
      <p className="text-label">{t('budgets.takeAway.more')}</p>
      {budget.twoPeople && <p className="text-label">{t('changes.rule.second')}</p>}
    </ReasonDialog>
  )
}
