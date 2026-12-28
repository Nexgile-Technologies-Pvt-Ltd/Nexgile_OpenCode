/**
 * **Delete name and address** of somebody outside who sent feedback (FDB-3), because they asked for it: from this message and from
 * every other one of the same address in the project. It is asked once more, because it cannot be undone.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeedbackItem } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SPECS_LINK_ACTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { feedbackProblem, type FeedbackProblem } from './model'
import { FeedbackProblemNotice } from './parts'

/** Whether we know something of the sender that can be deleted. A member is somebody of the organisation. */
export const isForgettable = ({ submitter }: Pick<FeedbackItem, 'submitter'>): boolean => submitter.kind === 'external' && Boolean(submitter.name || submitter.email)

export function ForgetDialog({ hasAddress, isBusy, problem, onGive, onClose }: { hasAddress: boolean; isBusy: boolean; problem: FeedbackProblem | null; onGive(): void; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      title={t('specs.feedback.item.forgetTitle')}
      description={<p>{t(hasAddress ? 'specs.feedback.item.forgetText' : 'specs.feedback.item.forgetTextName')}</p>}
      name="forget-sender"
      busy={isBusy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton type="button" onClick={onClose} disabled={isBusy}>{t('specs.feedback.new.cancel')}</SecondaryButton>
          <DangerButton type="button" onClick={onGive} disabled={isBusy} aria-busy={isBusy || undefined} data-feedback-forget-give="">{t('specs.feedback.item.forgetGive')}</DangerButton>
        </>
      }
    >
      <FeedbackProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function ForgetSender({ client, orgId, item, onItem }: { client: SpecsClient; orgId: string; item: FeedbackItem; onItem(item: FeedbackItem): void }) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [forgotten, setForgotten] = useState<number | null>(null)
  if (forgotten !== null && forgotten > 0) return <div role="status" data-feedback-forgotten={forgotten}><Notice tone="info">{t('specs.feedback.item.forgotten', { count: forgotten, n: formatNumber(forgotten) })}</Notice></div>
  if (!isForgettable(item)) return null

  const give = () => {
    if (isBusy) return
    setIsBusy(true)
    setProblem(null)
    client.call('specs.feedback.forgetSender', { params: { orgId, itemId: item.id } }).then(
      (answer) => {
        setIsBusy(false)
        setIsOpen(false)
        setForgotten(answer.items)
        onItem(answer.item)
      },
      (error: unknown) => {
        setIsBusy(false)
        setProblem(feedbackProblem(error))
      },
    )
  }
  return (
    <>
      <button type="button" className={`${SPECS_LINK_ACTION} self-start text-label-sm text-secondary pointer-coarse:min-h-11`} onClick={() => { setProblem(null); setIsOpen(true) }} data-feedback-forget="">{t('specs.feedback.item.forget')}</button>
      {isOpen && <ForgetDialog hasAddress={item.submitter.kind === 'external' && Boolean(item.submitter.email)} isBusy={isBusy} problem={problem} onGive={give} onClose={() => setIsOpen(false)} />}
    </>
  )
}
