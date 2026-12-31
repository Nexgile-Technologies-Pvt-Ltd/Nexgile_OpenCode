/**
 * DOR-9: whether commands in the comments of pull requests count for a repository, in its row of Settings › Git, with what differs from the usual: the budget of
 * one command, and the person for whom the commands of people work who have no account here. Owners and admins change it (`git.installation.manage`); everybody
 * else reads whether it is on. While a press is saved the switch keeps the focus (`aria-disabled`, not `disabled`).
 */
import { useTranslation } from 'react-i18next'
import { SlidersHorizontal } from 'lucide-react'
import { formatDollars } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import { apart } from '../shell/display'
import type { CommandSetting } from './command-repositories'
import { SettingsSwitch } from './components/SettingsSwitch'

export function CommandSwitch({ repository, setting, canEdit, isBusy, onTurn, onOpen }: {
  repository: { fullName: string; archived: boolean }
  /** Null: not known yet. */
  setting: CommandSetting | null
  canEdit: boolean
  isBusy: boolean
  onTurn(isOn: boolean): void
  /** Opens the budget and the person. */
  onOpen(): void
}) {
  const { t, i18n } = useTranslation()
  // nobody comments in a repository that is archived
  if (!setting || repository.archived) return null
  if (!canEdit) return <span data-commands={setting.isOn ? 'on' : 'off'}>{t(setting.isOn ? 'web.settings.git.review.on' : 'web.settings.git.review.off')}</span>
  const name = apart(repository.fullName)
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-commands={setting.isOn ? 'on' : 'off'}>
      <div className="flex flex-wrap items-center gap-2">
        <SettingsSwitch checked={setting.isOn} aria-disabled={isBusy} aria-label={t('web.settings.git.commands.switchOf', { name })} onChange={(event) => onTurn(event.target.checked)} data-commands-switch={repository.fullName} />
        {setting.isOn && (
          <SecondaryButton className="gap-1.5 !px-2" onClick={onOpen} aria-label={t('web.settings.git.commands.limitsOf', { name })} data-commands-limits={repository.fullName}>
            <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0" />
            {t('web.settings.git.commands.limits')}
          </SecondaryButton>
        )}
      </div>
      {setting.isOn && (setting.budgetUsd !== null || setting.actsFor) && (
        <p className="flex min-w-0 flex-col text-caption text-secondary" data-commands-set="">
          {setting.budgetUsd !== null && <span>{t('web.settings.git.commands.atMost', { amount: formatDollars(setting.budgetUsd, { locale: i18n.language || 'en', short: true }) })}</span>}
          {setting.actsFor && <span className="wrap-anywhere">{t('web.settings.git.commands.others', { name: apart(setting.actsFor.name) })}</span>}
        </p>
      )}
    </div>
  )
}
