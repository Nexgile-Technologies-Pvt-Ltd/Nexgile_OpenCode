/**
 * DOR-9: what one command in a pull request of a repository may cost, and for whom the commands of people work who may push at the code host and have no account
 * here. When somebody else saved meanwhile nothing is overwritten: their setting comes into the form, what was changed here stays on top, and the person saves
 * once more.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDollars } from '../format'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { apart } from '../shell/display'
import { platform } from '../shell/platform'
import { commandBody, commandForm, commandFormProblems, commandProblem, rebasedCommandForm, type CommandBounds, type CommandField, type CommandForm, type CommandProblem, type CommandSetting } from './command-repositories'
import { useLine } from './components/form-fields'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsDialog } from './components/SettingsDialog'
import { useCheckedForm } from './components/use-checked-form'

const LABEL_KEYS: Readonly<Record<CommandField, string>> = { budget: 'web.settings.git.commands.form.budget', actsFor: 'web.settings.git.commands.form.actsFor' }

export function CommandLimitsDialog({ orgId, repository, host, setting, bounds, readNow, onSaved, onClose }: {
  orgId: string
  repository: { id: string; fullName: string }
  /** What people call the code host. */
  host: string
  setting: CommandSetting
  bounds: CommandBounds
  /** The setting as it stands now; null when the repository is gone. */
  readNow(): Promise<CommandSetting | null>
  onSaved(saved: CommandSetting): void
  onClose(): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const base = useRef(setting)
  const checked = useCheckedForm<CommandForm, CommandField, CommandProblem>({
    initial: commandForm(setting),
    check: (form) => commandFormProblems(form, bounds.maxBudgetUsd, locale),
    labels: () => LABEL_KEYS,
    async send(form) {
      try {
        onSaved(await platform.call('commentCommands.repositories.update', { params: { orgId, repositoryId: repository.id }, body: commandBody(form, base.current) }))
      } catch (error) {
        const { reason } = commandProblem(error)
        // the people to choose from are read again too: one of them may have left
        if (reason === 'changed_meanwhile' || reason === 'person_not_possible') {
          const now = await readNow()
          if (now) {
            const next = rebasedCommandForm(form, base.current, now)
            base.current = now
            change(next)
          }
        }
        throw error
      }
    },
    describe: commandProblem,
    emptied: (form) => form,
  })
  const { fields, form, busy, refusal, waiting, change } = checked
  const line = useLine(fields)
  // named by somebody else, or no longer possible: the list says who it is all the same
  const named = base.current.actsFor
  const people = named && !bounds.people.some((p) => p.userId === named.userId) ? [named, ...bounds.people] : bounds.people
  const wrong = fields.problems.actsFor
  const id = `${fields.id}-actsFor`
  return (
    <SettingsDialog
      name="command-limits"
      wide
      title={t('web.settings.git.commands.form.title')}
      description={<p className="wrap-anywhere">{t('web.settings.git.commands.form.of', { name: apart(repository.fullName) })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void checked.submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={busy || waiting > 0} data-commands-save="">{t(busy ? 'web.settings.review.form.saving' : 'web.settings.review.form.save')}</PrimaryButton>
        </>
      }
    >
      {checked.summary}
      {refusal && !refusal.fieldProblems && <div data-commands-refused={refusal.reason ?? ''}><ProblemNotice problem={refusal} inline /></div>}
      {line('budget', t(LABEL_KEYS.budget), { hint: t('web.settings.git.commands.form.budgetHint', { amount: formatDollars(bounds.usualBudgetUsd, { locale, short: true }) }), maxLength: 12 })}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-label-sm font-medium">{t(LABEL_KEYS.actsFor)}</label>
        <select
          id={id}
          value={form.actsFor}
          disabled={busy}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={wrong ? `${id}-hint ${id}-error` : `${id}-hint`}
          onChange={(event) => change({ actsFor: event.target.value })}
          className={`h-9 w-full min-w-0 rounded-md border bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11 ${wrong ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          data-commands-field="actsFor"
        >
          <option value="">{t('web.settings.git.commands.form.nobody')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{apart(p.name)}</option>)}
        </select>
        <p id={`${id}-hint`} className="break-words text-label-sm text-foreground/65">{t('web.settings.git.commands.form.actsForHint', { host })}</p>
        {wrong && <p id={`${id}-error`} className="text-label-sm text-destructive">{t(wrong.key, wrong.values)}</p>}
      </div>
    </SettingsDialog>
  )
}
