/**
 * What a dialog of the workflow bar says once its step is over: the same person pressed the button in another tab or on their phone, or somebody
 * else was faster. A calm sentence and Close, instead of a button that the platform refuses. A reason that was typed stays readable.
 */
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StepAction, StepView } from './model'

/** Why `action` is not offered on the step any more. */
export function overWords(step: Pick<StepView, 'file' | 'state' | 'actions' | 'approvedForMe' | 'sentBack'>, action: StepAction): { key: string; values: { file: string; name?: string } } {
  const values = { file: step.file }
  if (action === 'reopen') return { key: step.state === 'approved' ? 'specs.approvals.over.changed' : 'specs.approvals.over.reopened', values }
  if (step.state === 'approved') return { key: 'specs.approvals.over.approved', values }
  if (action === 'approve' && step.approvedForMe !== null) return { key: 'specs.approvals.errors.alreadyApprovedForYou', values: { ...values, name: step.approvedForMe } }
  if (action === 'approve' && step.actions.includes('withdraw')) return { key: 'specs.approvals.over.mine', values }
  if (action === 'withdraw') return { key: 'specs.approvals.over.withdrawn', values }
  if (action === 'sendBack' && step.sentBack !== null) return { key: 'specs.approvals.over.sentBack', values }
  return { key: 'specs.approvals.over.changed', values }
}

/** The reason that somebody typed for nothing. */
export function Written({ text }: { text: string }) {
  const { t } = useTranslation()
  if (text.trim() === '') return null
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-nothing-left-written="">
      <p>{t('specs.approvals.over.written')}</p>
      <p dir="auto" className="min-w-0 rounded-md border border-border p-2 whitespace-pre-wrap wrap-anywhere select-text">{text}</p>
    </div>
  )
}

export function NothingLeft({ step, action, written = '', onClose }: { step: StepView; action: StepAction; written?: string; onClose(): void }) {
  const { t } = useTranslation()
  const words = overWords(step, action)
  return (
    <SettingsDialog
      name="nothing-left"
      title={t('specs.approvals.over.title')}
      description={<p data-nothing-left={action}>{t(words.key, words.values)}</p>}
      busy={false}
      onClose={onClose}
      onSubmit={onClose}
      actions={<SecondaryButton onClick={onClose} autoFocus>{t('specs.approvals.over.close')}</SecondaryButton>}
    >
      <Written text={written} />
    </SettingsDialog>
  )
}
