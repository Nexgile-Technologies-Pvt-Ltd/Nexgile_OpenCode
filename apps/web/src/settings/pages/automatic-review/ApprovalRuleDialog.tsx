/**
 * One rule (PRQ-9): which files, how many lines, whose, which checks, how many in a day, and what it does: watch, approve, or nothing. Any other condition begins
 * the days of watching again, so approving cannot be chosen in the same step. When somebody else saved meanwhile nothing is overwritten: their rule comes into the
 * form, what was changed here stays on top, and the person saves once more.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_WATCH_DAYS, type ApprovalRule, type ApprovalRuleState, type ReviewOverviewRepository, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { hostNameKey } from '../../../shell/git-host-name'
import { platform } from '../../../shell/platform'
import { Choice, TextArea, useLine } from '../../components/form-fields'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import { useCheckedForm } from '../../components/use-checked-form'
import { formatShortDateTime } from '../../format'
import { reportSettingsProblem } from '../../settings-crash'
import { approvalProblem, changedConditions, conditionsOfForm, newRuleForm, RULE_LABELS, rebasedRuleForm, ruleFormOf, ruleProblems, stateOfForm, type RuleField, type RuleForm } from './approval-model'
import type { ReviewSettingsProblem } from './review-model'

const SELECT = 'h-9 w-full min-w-0 rounded-md border bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11'

export interface ApprovalRuleDialogProps {
  orgId: string
  /** Null: a new one. */
  rule: ApprovalRule | null
  /** Repositories whose pull requests are reviewed, for a new rule. */
  repositories: readonly ReviewOverviewRepository[]
  /** The rule as it stands now; null when it is gone. */
  readNow(ruleId: string): Promise<ApprovalRule | null>
  onSaved(): void
  onDelete(rule: ApprovalRule): void
  onClose(): void
}

export function ApprovalRuleDialog({ orgId, rule, repositories, readNow, onSaved, onDelete, onClose }: ApprovalRuleDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const base = useRef(rule)
  const days = formatNumber(APPROVAL_WATCH_DAYS, { locale })
  const checked = useCheckedForm<RuleForm, RuleField, ReviewSettingsProblem>({
    initial: rule ? ruleFormOf(rule) : newRuleForm(repositories.length === 1 ? repositories[0]!.repositoryId : ''),
    check: (form) => ruleProblems(form, locale),
    labels: () => RULE_LABELS,
    async send(form) {
      const before = base.current
      if (!before) {
        await platform.call('reviews.approvals.rules.create', { params: { orgId }, body: { ...conditionsOfForm(form), repositoryId: form.repositoryId } })
        return onSaved()
      }
      const state = stateOfForm(form, before)
      const change = { ...changedConditions(form, before), ...(state === before.state ? {} : { state }) }
      if (Object.keys(change).length === 0) return onClose()
      try {
        await platform.call('reviews.approvals.rules.update', { params: { orgId, ruleId: before.id }, body: { ...change, version: before.version } })
        onSaved()
      } catch (error) {
        if (approvalProblem(error).reason === 'changed_meanwhile') {
          const now = await readNow(before.id)
          if (now) {
            const next = rebasedRuleForm(form, before, now)
            base.current = now
            checked.change(next)
          }
        }
        throw error
      }
    },
    describe(error) {
      const problem = approvalProblem(error)
      if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
      return problem
    },
    emptied: (form) => form,
  })
  const { fields, form, busy, refusal, waiting, change } = checked
  const line = useLine(fields)
  const now = base.current
  const provider = now?.repository.provider ?? repositories.find((r) => r.repositoryId === form.repositoryId)?.provider
  const wrong = fields.problems.repositoryId
  const isAnew = now !== null && Object.keys(changedConditions(form, now)).length > 0
  const approveHint =
    now === null || (now.state === 'approve' && !isAnew) ? 'web.settings.review.approvals.form.approveHint'
    : now.state === 'off' ? 'web.settings.review.approvals.form.approveOff'
    : isAnew ? 'web.settings.review.approvals.form.approveChanged'
    : now.waitsFor === 'days' ? 'web.settings.review.approvals.form.approveDays'
    : now.waitsFor === 'lock' ? 'web.settings.review.approvals.form.approveLock'
    : 'web.settings.review.approvals.form.approveHint'
  const list = (field: 'paths' | 'authors' | 'checks', hint: string) => <TextArea {...fields} field={field} rows={3} label={t(RULE_LABELS[field])} hint={hint} />
  return (
    <SettingsDialog
      name="review-approval-rule"
      wide="lg"
      title={rule ? t('web.settings.review.approvals.form.title', { name: rule.repository.fullName.split('/').at(-1)! }) : t('web.settings.review.approvals.form.newTitle')}
      description={<p className="wrap-anywhere">{t(rule ? 'web.settings.review.approvals.form.text' : 'web.settings.review.approvals.form.newText', { days })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void checked.submit()}
      actions={
        <>
          {rule && <DangerButton onClick={() => onDelete(base.current ?? rule)} disabled={busy} className="me-auto" data-approval-delete="">{t('web.settings.review.approvals.form.delete')}</DangerButton>}
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={busy || waiting > 0} data-approval-save="">
            {t(rule ? (busy ? 'web.settings.review.approvals.form.saving' : 'web.settings.review.approvals.form.save') : busy ? 'web.settings.review.approvals.form.creating' : 'web.settings.review.approvals.form.create')}
          </PrimaryButton>
        </>
      }
    >
      {checked.summary}
      {refusal && <div data-approval-refused={refusal.reason ?? ''}><ProblemNotice problem={refusal} inline /></div>}
      {!rule && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${fields.id}-repositoryId`} className="text-label-sm font-medium">{t(RULE_LABELS.repositoryId)}</label>
          <select id={`${fields.id}-repositoryId`} value={form.repositoryId} disabled={busy} onChange={(event) => change({ repositoryId: event.target.value })} onBlur={() => fields.onLeave('repositoryId')} aria-invalid={wrong ? true : undefined} aria-describedby={`${fields.id}-repositoryId-hint${wrong ? ` ${fields.id}-repositoryId-error` : ''}`} className={`${SELECT} ${wrong ? 'border-destructive' : 'border-[color:var(--border-control)]'}`} data-connection-field="repositoryId">
            <option value="">{t('web.settings.review.approvals.form.repositoryChoose')}</option>
            {repositories.map((r) => <option key={r.repositoryId} value={r.repositoryId}>{r.fullName}</option>)}
          </select>
          <p id={`${fields.id}-repositoryId-hint`} className="text-label-sm text-foreground/65">{t('web.settings.review.approvals.form.repositoryHint')}</p>
          {wrong && <p id={`${fields.id}-repositoryId-error`} className="text-label-sm text-destructive">{t(wrong.key, wrong.values)}</p>}
        </div>
      )}
      {rule && (
        <Choice<ApprovalRuleState>
          legend={t('web.settings.review.approvals.form.state')}
          name="state"
          value={now ? stateOfForm(form, now) : form.state}
          busy={busy}
          options={[
            { value: 'watch', label: t('web.settings.review.approvals.form.watch'), hint: t('web.settings.review.approvals.form.watchHint') },
            { value: 'approve', label: t('web.settings.review.approvals.form.approve'), hint: t(approveHint, { days, at: (now && formatShortDateTime(now.approvesFrom, locale)) ?? '' }), disabled: isAnew || now === null || now.state === 'off' || (now.state === 'watch' && now.waitsFor !== null) },
            { value: 'off', label: t('web.settings.review.approvals.form.off'), hint: t('web.settings.review.approvals.form.offHint') },
          ]}
          onPick={(state) => change({ state })}
        />
      )}
      {list('paths', t('web.settings.review.approvals.form.pathsHint'))}
      <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2 [&_input]:scroll-mb-24">
        {line('maxLines', t(RULE_LABELS.maxLines), { hint: t('web.settings.review.approvals.form.linesHint'), maxLength: 6 })}
        {line('maxPerDay', t(RULE_LABELS.maxPerDay), { hint: t('web.settings.review.approvals.form.perDayHint'), maxLength: 6 })}
      </div>
      {list('authors', provider ? t('web.settings.review.approvals.form.authorsHint', { host: t(hostNameKey(provider as SpecsRepositoryProvider)) }) : t('web.settings.review.approvals.form.authorsHintAny'))}
      {list('checks', t('web.settings.review.approvals.form.checksHint'))}
    </SettingsDialog>
  )
}
