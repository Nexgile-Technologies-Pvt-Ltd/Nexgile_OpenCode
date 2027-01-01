/**
 * Send a phase back from a step (SGN-1 step 5): the phase stays open, and the reason (1 to 2,000 characters) becomes a
 * comment on the document. The people who approved, the spec's author and the ones who asked for review are told. What
 * happens to the approvals given before is the policy's (`earlierApprovals`), and the dialog says it.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, type EarlierApprovals } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { codeOf } from '../../shell/errors'
import { STEP_CHANGED, type ApprovalCallTarget } from './ApproveDialog'
import { NothingLeft } from './NothingLeft'
import { approvalProblem, type ApprovalProblem, type StepView } from './model'
import { useStillOpen } from './still-open'

/** What the dialog says of the approvals given before. */
export const EARLIER_WORDS: Record<EarlierApprovals, string> = {
  again_if_changed: 'specs.approvals.sendBack.againIfChanged',
  withdraw: 'specs.approvals.sendBack.withdraw',
  keep: 'specs.approvals.sendBack.keep',
}

export function SendBackDialog({ target, step, isOver = false, earlier, onClose, onDone, onStale }: { target: ApprovalCallTarget; step: StepView; isOver?: boolean; earlier: EarlierApprovals; onClose(): void; onDone(): void; onStale?(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const running = useRef(false)
  const title = t('specs.approvals.sendBack.title', { file: step.file })
  const { open, tellLeft } = useStillOpen(target.orgId, step.file, title, { label: t('specs.approvals.sendBack.reason'), text: reason })
  const trimmed = reason.trim()
  const fault = !trimmed ? 'specs.approvals.sendBack.reasonRequired' : trimmed.length > APPROVAL_LIMITS.noteChars ? 'specs.approvals.sendBack.reasonTooLong' : null

  async function sendBack() {
    setTouched(true)
    if (running.current || fault) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await target.client.call('specs.phases.sendBack', { params: { orgId: target.orgId, specId: target.specId, phase: step.phase }, body: { reason: trimmed } })
      if (open.current) onDone()
    } catch (error) {
      if (!open.current) return tellLeft(error)
      setProblem(approvalProblem(error))
      if (STEP_CHANGED.has(codeOf(error))) onStale?.()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  const shownFault = touched && fault ? t(fault, { max: APPROVAL_LIMITS.noteChars }) : null
  if (isOver && !busy) return <NothingLeft step={step} action="sendBack" written={reason} onClose={onClose} />
  return (
    <SettingsDialog
      name="send-back-phase"
      title={title}
      description={
        <>
          <p>{t('specs.approvals.sendBack.description', { file: step.file })}</p>
          <p className="text-foreground/70">{t(EARLIER_WORDS[earlier])}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void sendBack()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-send-back-confirm="">
            {busy ? t('specs.approvals.sendBack.busy') : t('specs.approvals.actions.sendBack')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.approvals.sendBack.reason')}</label>
        <textarea
          id={`${id}-reason`}
          rows={4}
          autoFocus
          value={reason}
          disabled={busy}
          maxLength={APPROVAL_LIMITS.noteChars + 100}
          aria-invalid={shownFault ? true : undefined}
          aria-describedby={shownFault ? `${id}-reason-error` : `${id}-reason-hint`}
          onChange={(event) => setReason(event.target.value)}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${shownFault ? 'border-destructive' : 'border-border'}`}
          data-send-back-reason=""
        />
        {shownFault
          ? <p id={`${id}-reason-error`} className="text-label-sm text-destructive">{shownFault}</p>
          : <p id={`${id}-reason-hint`} className="text-label-sm text-foreground/70">{t('specs.approvals.sendBack.reasonHint', { used: reason.length, max: APPROVAL_LIMITS.noteChars })}</p>}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
