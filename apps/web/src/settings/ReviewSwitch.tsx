/**
 * PRQ-1: the automatic review of one repository, in its row of Settings › Git. Owners and admins switch it (`git.installation.manage`); everybody else reads
 * whether it is on. Pull requests from forks are asked for only where it is on: whoever opens one there is a stranger, and each review costs money.
 * While a change is saved the switch keeps the focus (`aria-disabled`, not `disabled`); the next press waits for the answer.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { apart } from '../shell/display'
import { SettingsSwitch } from './components/SettingsSwitch'
import type { ReviewChoice } from './review-repositories'

export function ReviewSwitch({ repository, hasForks = true, choice, canEdit, isBusy, onChange }: {
  repository: { fullName: string; archived: boolean }
  /** Whether the code host lets the commits of a fork be read. */
  hasForks?: boolean
  /** Null: not known yet. */
  choice: ReviewChoice | null
  canEdit: boolean
  isBusy: boolean
  onChange(next: ReviewChoice): void
}) {
  const { t } = useTranslation()
  const id = useId()
  if (!choice) return null
  // nobody opens a pull request in a repository that is archived
  if (repository.archived && !choice.isOn) return null
  if (!canEdit) return <span data-review={choice.isOn ? 'on' : 'off'}>{t(choice.isOn ? 'web.settings.git.review.on' : 'web.settings.git.review.off')}</span>
  const name = apart(repository.fullName)
  return (
    <div className="flex flex-col gap-2" data-review={choice.isOn ? 'on' : 'off'}>
      <SettingsSwitch checked={choice.isOn} aria-disabled={isBusy} aria-label={t('web.settings.git.review.switchOf', { name })} onChange={event => onChange({ ...choice, isOn: event.target.checked })} data-review-switch={repository.fullName} />
      {choice.isOn && hasForks && (
        <label htmlFor={`${id}-forks`} className="flex min-h-6 cursor-pointer items-center gap-2 text-caption text-secondary">
          <input id={`${id}-forks`} type="checkbox" className="size-4 shrink-0 accent-accent" checked={choice.forks} aria-disabled={isBusy} aria-label={t('web.settings.git.review.forksOf', { name })} onChange={event => onChange({ ...choice, forks: event.target.checked })} data-review-forks={repository.fullName} />
          {t('web.settings.git.review.forks')}
        </label>
      )}
    </div>
  )
}
