/**
 * The setting of one repository (PRQ-2): when a pull request is reviewed, what is never read, how strict it is, whether its check holds a merge back, and what it
 * may cost. It is saved as one. When somebody else saved meanwhile nothing is overwritten: their setting comes into the form, what was changed here stays on top,
 * and the person saves once more.
 */
import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { FINDING_SEVERITIES, type FindingSeverity, type ReviewOverviewRepository, type ReviewSettings } from '@nexgile/platform-client'
import { formatDollars } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { hostNameKey } from '../../../shell/git-host-name'
import { platform } from '../../../shell/platform'
import { Choice, TextArea, useLine } from '../../components/form-fields'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import { SettingsSwitch } from '../../components/SettingsSwitch'
import { useCheckedForm } from '../../components/use-checked-form'
import { reportSettingsProblem } from '../../settings-crash'
import { bodyOf, formOf, formProblems, hasForks, holdsKey, LABEL_KEYS, languageChoices, rebasedForm, reviewSettingsProblem, STRICTNESS_KEYS, type ReviewField, type ReviewForm, type ReviewSettingsProblem } from './review-model'

const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11'

export function SettingDialog({ orgId, repository, usualPrUsd, readNow, onSaved, onClose }: {
  orgId: string
  repository: ReviewOverviewRepository
  /** What one pull request may cost where nobody set a limit. */
  usualPrUsd: number
  /** The setting as it stands now; null when the repository is gone. */
  readNow(): Promise<ReviewSettings | null>
  onSaved(saved: ReviewSettings): void
  onClose(): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const base = useRef(repository.settings)
  const host = t(hostNameKey(repository.provider as 'github'))
  const checked = useCheckedForm<ReviewForm, ReviewField, ReviewSettingsProblem>({
    initial: formOf(repository.settings),
    check: (form) => formProblems(form, locale),
    labels: () => LABEL_KEYS,
    async send(form) {
      try {
        onSaved(await platform.call('reviews.repositories.update', { params: { orgId, repositoryId: repository.repositoryId }, body: bodyOf(form, base.current.version) }))
      } catch (error) {
        if (reviewSettingsProblem(error).reason === 'changed_meanwhile') {
          const now = await readNow()
          if (now) {
            const next = rebasedForm(form, base.current, now)
            base.current = now
            change(next)
          }
        }
        throw error
      }
    },
    describe(error) {
      const problem = reviewSettingsProblem(error)
      if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
      return problem
    },
    emptied: (form) => form,
  })
  const { fields, form, busy, refusal, waiting, change } = checked
  const line = useLine(fields)
  const tick = (field: 'drafts' | 'forks' | 'holdsMerge', label: string, hint?: string) => (
    <div className="flex items-start gap-2 text-label-sm">
      <input type="checkbox" id={`${id}-${field}`} checked={form[field]} disabled={busy} aria-describedby={hint ? `${id}-${field}-hint` : undefined} onChange={(event) => change({ [field]: event.target.checked })} className="mt-0.5 size-4 shrink-0 accent-accent" data-review-field={field} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={`${id}-${field}`} className="cursor-pointer">{label}</label>
        {hint && <span id={`${id}-${field}-hint`} className="text-secondary">{hint}</span>}
      </span>
    </div>
  )
  const list = (field: 'branches' | 'authors' | 'authorsNot' | 'pathsNot', hint: string) => <TextArea {...fields} field={field} rows={3} label={t(LABEL_KEYS[field])} hint={hint} />
  return (
    <SettingsDialog
      name="review-setting"
      wide="lg"
      title={t('web.settings.review.form.title', { name: repository.fullName.split('/').at(-1)! })}
      description={<p className="wrap-anywhere">{t('web.settings.review.form.of', { name: repository.fullName })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void checked.submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={busy || waiting > 0} data-review-save="">{busy ? t('web.settings.review.form.saving') : t('web.settings.review.form.save')}</PrimaryButton>
        </>
      }
    >
      {checked.summary}
      {refusal && <div data-review-refused={refusal.reason ?? ''}><ProblemNotice problem={refusal} inline /></div>}
      <label htmlFor={`${id}-on`} className="flex min-h-6 cursor-pointer items-center gap-3 text-label-sm font-medium">
        <SettingsSwitch id={`${id}-on`} checked={form.isOn} disabled={busy} onChange={(event) => change({ isOn: event.target.checked })} data-review-field="isOn" />
        {t('web.settings.review.form.on')}
      </label>

      <fieldset className="flex min-w-0 flex-col gap-4">
        <legend className="mb-3 text-label font-semibold">{t('web.settings.review.form.when')}</legend>
        {tick('drafts', t('web.settings.review.form.drafts'))}
        {hasForks(repository) && tick('forks', t('web.settings.review.form.forks'), t('web.settings.review.form.forksHint'))}
        {list('branches', t('web.settings.review.form.branchesHint'))}
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          {list('authors', t('web.settings.review.form.authorsHint', { host }))}
          {list('authorsNot', t('web.settings.review.form.authorsNotHint'))}
        </div>
      </fieldset>

      <fieldset className="flex min-w-0 flex-col gap-4">
        <legend className="mb-3 text-label font-semibold">{t('web.settings.review.form.how')}</legend>
        <Choice<FindingSeverity>
          legend={t('web.settings.review.form.strict')}
          name="strictness"
          value={form.strictness}
          busy={busy}
          options={FINDING_SEVERITIES.map((value) => ({ value, label: t(STRICTNESS_KEYS[value].long), hint: t(STRICTNESS_KEYS[value].hint) }))}
          onPick={(strictness) => change({ strictness })}
        />
        {list('pathsNot', t('web.settings.review.form.pathsNotHint'))}
        <label className="flex min-w-0 flex-col gap-1.5 text-label-sm">
          <span className="font-medium">{t('web.settings.review.form.language')}</span>
          <select value={form.language} disabled={busy} onChange={(event) => change({ language: event.target.value })} className={SELECT} data-review-field="language">
            <option value="">{t('web.settings.review.form.languageOfPullRequest')}</option>
            {languageChoices(form.language, locale).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        {tick('holdsMerge', t('web.settings.review.form.holds'), t(holdsKey(repository.provider), { host }))}
      </fieldset>

      <fieldset className="flex min-w-0 flex-col gap-4">
        <legend className="mb-1 text-label font-semibold">{t('web.settings.review.form.limits')}</legend>
        <p className="text-label-sm text-secondary">{t('web.settings.review.form.limitsHint')}</p>
        {/* the browser scrolls to a wrong amount: with room for what is said below it */}
        <div className="grid min-w-0 items-start gap-4 sm:grid-cols-3 [&_input]:scroll-mb-24">
          {line('limitPrUsd', t(LABEL_KEYS.limitPrUsd), { hint: t('web.settings.review.form.limitPrHint', { amount: formatDollars(usualPrUsd, { locale, short: true }) }), maxLength: 12 })}
          {line('limitDayUsd', t(LABEL_KEYS.limitDayUsd), { hint: t('web.settings.review.form.limitNoneHint'), maxLength: 12 })}
          {line('limitMonthUsd', t(LABEL_KEYS.limitMonthUsd), { hint: t('web.settings.review.form.limitNoneHint'), maxLength: 12 })}
        </div>
      </fieldset>
    </SettingsDialog>
  )
}
