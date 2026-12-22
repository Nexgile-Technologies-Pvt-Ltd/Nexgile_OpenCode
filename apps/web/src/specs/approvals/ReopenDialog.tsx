/**
 * Reopen an approved phase (SPC-07 step 5) with a reason of 1 to 500 characters. The dialog names every later phase
 * that is approved too, since reopening a phase reopens them and withdraws their approvals; the people who had
 * approved are told. The reason is shown in the Approvals panel's history only.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS } from '@nexgile/platform-client'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { ApprovalCallTarget } from './ApproveDialog'
import { approvalProblem, type ApprovalProblem, type StepView } from './model'

/** The files a reopen of `step` reopens with it: every later step that is approved. */
export function alsoReopened(steps: readonly StepView[], step: StepView): string[] {
  return steps.filter((s) => s.number > step.number && s.state === 'approved').map((s) => s.file)
}

/** The API contracts a reopen of `step` makes editable again (DSI-1): those of the Design phase, when it reopens. */
export function contractsReopened(steps: readonly StepView[], step: StepView): number {
  return steps.filter((s) => s.number === step.number || (s.number > step.number && s.state === 'approved')).reduce((n, s) => n + s.contracts.length, 0)
}

export function ReopenDialog({ target, step, also, contracts = 0, onClose, onDone }: { target: ApprovalCallTarget; step: StepView; also: readonly string[]; contracts?: number; onClose(): void; onDone(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const trimmed = reason.trim()
  const fault = !trimmed ? 'specs.approvals.reopen.reasonRequired' : trimmed.length > APPROVAL_LIMITS.reasonChars ? 'specs.approvals.reopen.reasonTooLong' : null

  async function reopen() {
    setTouched(true)
    if (running.current || fault) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await target.client.call('specs.phases.reopen', { params: { orgId: target.orgId, specId: target.specId, phase: step.phase }, body: { reason: trimmed } })
      if (open.current) onDone()
    } catch (error) {
      if (open.current) setProblem(approvalProblem(error))
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  const shownFault = touched && fault ? t(fault, { max: APPROVAL_LIMITS.reasonChars }) : null
  return (
    <SettingsDialog
      name="reopen-phase"
      title={t('specs.approvals.reopen.title', { file: step.file })}
      description={
        <>
          <p>{also.length > 0 ? t('specs.approvals.reopen.cascade', { file: step.file, files: also.join(', ') }) : t('specs.approvals.reopen.single', { file: step.file })}</p>
          {contracts > 0 && <p data-reopen-contracts={contracts}>{t('specs.contracts.approval.reopened', { count: contracts })}</p>}
          <p className="text-foreground/70">{t('specs.approvals.reopen.told')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void reopen()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-reopen-confirm="">
            {busy ? t('specs.approvals.reopen.busy') : t('specs.approvals.actions.reopen')}
          </DangerButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.approvals.reopen.reason')}</label>
        <textarea
          id={`${id}-reason`}
          rows={3}
          autoFocus
          value={reason}
          disabled={busy}
          maxLength={APPROVAL_LIMITS.reasonChars + 50}
          aria-invalid={shownFault ? true : undefined}
          aria-describedby={shownFault ? `${id}-reason-error` : `${id}-reason-hint`}
          onChange={(event) => setReason(event.target.value)}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${shownFault ? 'border-destructive' : 'border-border'}`}
          data-reopen-reason=""
        />
        {shownFault
          ? <p id={`${id}-reason-error`} className="text-label-sm text-destructive">{shownFault}</p>
          : <p id={`${id}-reason-hint`} className="text-label-sm text-foreground/70">{t('specs.approvals.reopen.reasonHint', { used: reason.length, max: APPROVAL_LIMITS.reasonChars })}</p>}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
