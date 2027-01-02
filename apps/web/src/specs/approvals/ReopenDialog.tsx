/**
 * Reopen an approved phase (SPC-07 step 5) with a reason of 1 to 500 characters. The dialog names every later phase
 * that is approved too, since reopening a phase reopens them and withdraws their approvals; the people who had
 * approved are told. The reason is shown in the Approvals panel's history only.
 *
 * After a frozen version a project can ask for an accepted change request (SCP-3): the dialog offers those that name the
 * phase, and the open urgent fixes, which are never stopped. Without either it leads to the form of a new request, after
 * the requests that already wait for a decision. One that is named says why, so a reason of its own is not needed.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, type PhaseChangeRequests, type ReopenPhaseBody } from '@nexgile/platform-client'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { needsChangeRequest } from '../change-requests/model'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { changePath, newChangePath, projectOfPath } from '../paths'
import { shortened } from '../sources/model'
import { STEP_CHANGED, type ApprovalCallTarget } from './ApproveDialog'
import { BegunWork } from './BegunWork'
import { NothingLeft } from './NothingLeft'
import { approvalProblem, type ApprovalProblem, type StepView } from './model'
import { useStillOpen } from './still-open'

const LINK = 'w-fit rounded-sm text-label-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The files a reopen of `step` reopens with it: every later step that is approved. */
export function alsoReopened(steps: readonly StepView[], step: StepView): string[] {
  return steps.filter((s) => s.number > step.number && s.state === 'approved').map((s) => s.file)
}

/** The API contracts a reopen of `step` makes editable again (DSI-1): those of the Design phase, when it reopens. */
export function contractsReopened(steps: readonly StepView[], step: StepView): number {
  return steps.filter((s) => s.number === step.number || (s.number > step.number && s.state === 'approved')).reduce((n, s) => n + s.contracts.length, 0)
}

/** What the reopen is for, as the select has it: `request:12`, `fix:<id>`, or nothing. */
export function reopenBody(reason: string, rests: string): ReopenPhaseBody {
  const [kind, id] = [rests.slice(0, rests.indexOf(':')), rests.slice(rests.indexOf(':') + 1)]
  return {
    ...(reason.trim() ? { reason: reason.trim() } : {}),
    ...(kind === 'request' ? { changeRequest: Number(id) } : kind === 'fix' ? { urgentFixId: id } : {}),
  }
}

/** `null` while it is read. Without an answer the dialog works as it does without the setting, and the server decides. */
type Rests = PhaseChangeRequests | 'unknown' | null

export function ReopenDialog({ target, projectId, step, isOver = false, also, contracts = 0, onClose, onDone, onStale }: { target: ApprovalCallTarget; projectId: string; step: StepView; isOver?: boolean; also: readonly string[]; contracts?: number; onClose(): void; onDone(): void; onStale?(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isAsked = useFlag('specs.change_requests', target.orgId)
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const [rests, setRests] = useState<Rests>(isAsked ? null : 'unknown')
  const [chosen, setChosen] = useState('')
  const running = useRef(false)
  const title = t('specs.approvals.reopen.title', { file: step.file })
  const { open, tellLeft } = useStillOpen(target.orgId, step.file, title, { label: t('specs.approvals.reopen.reason'), text: reason })
  const { client, orgId, specId } = target
  const readRests = useCallback(() => {
    client.call('specs.changeRequests.ofPhase', { params: { orgId, specId, phase: step.phase } }).then(
      (found) => open.current && setRests(found),
      () => open.current && setRests('unknown'),
    )
  }, [client, orgId, open, specId, step.phase])
  useEffect(() => {
    if (isAsked) readRests()
  }, [isAsked, readRests])

  const known = rests !== null && rests !== 'unknown' ? rests : null
  const choices = known ? [...known.requests.map((r) => ({ value: `request:${r.number}`, name: `${r.key}: ${r.title}` })), ...known.urgentFixes.map((f) => ({ value: `fix:${f.id}`, name: t('specs.changes.reopen.urgentFix', { text: f.text }) }))] : []
  const required = known?.required === true
  /** Nothing the phase can be reopened for: the way on is a new request. */
  const stopped = required && choices.length === 0
  const at = typeof window === 'undefined' ? null : projectOfPath(window.location.pathname)
  const form = at && known?.mayCreate !== false ? newChangePath(at.orgSlug, at.key, { specId, phase: step.phase }) : null

  const trimmed = reason.trim()
  const fault = !trimmed && !chosen ? 'specs.approvals.reopen.reasonRequired' : trimmed.length > APPROVAL_LIMITS.reasonChars ? 'specs.approvals.reopen.reasonTooLong' : null
  const isMissing = touched && required && !chosen

  async function reopen() {
    setTouched(true)
    if (running.current || rests === null || stopped) return
    if (required && !chosen) return document.getElementById(`${id}-for`)?.focus()
    if (fault) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.phases.reopen', { params: { orgId, specId, phase: step.phase }, body: reopenBody(reason, chosen) })
      if (open.current) onDone()
    } catch (error) {
      if (!open.current) return tellLeft(error)
      setProblem(approvalProblem(error))
      if (STEP_CHANGED.has(codeOf(error))) onStale?.()
      // the setting was turned on, or the request was used up, since the dialog was opened
      if (needsChangeRequest(error)) {
        setChosen('')
        readRests()
      }
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  const shownFault = touched && fault && !(required && !chosen) ? t(fault, { max: APPROVAL_LIMITS.reasonChars }) : null
  if (isOver && !busy) return <NothingLeft step={step} action="reopen" written={reason} onClose={onClose} />
  const formLink = form && <ShellLink href={form} className={LINK} data-reopen-new-request="">{t('specs.changes.reopen.write')}</ShellLink>
  return (
    <SettingsDialog
      name="reopen-phase"
      title={title}
      description={
        <>
          <p>{also.length > 0 ? t('specs.approvals.reopen.cascade', { file: step.file, files: also.join(', ') }) : t('specs.approvals.reopen.single', { file: step.file })}</p>
          {contracts > 0 && <p data-reopen-contracts={contracts}>{t('specs.contracts.approval.reopened', { count: contracts })}</p>}
          <BegunWork client={client} orgId={orgId} projectId={projectId} specId={specId} phase={step.phase} at="reopen" />
          <p className="text-foreground/70">{t('specs.approvals.reopen.told')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => void reopen()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          {!stopped && (
            <DangerButton type="submit" disabled={busy || rests === null} aria-disabled={busy || rests === null} data-reopen-confirm="">
              {busy ? t('specs.approvals.reopen.busy') : t('specs.approvals.actions.reopen')}
            </DangerButton>
          )}
        </>
      }
    >
      {rests === null && <SkeletonRows rows={1} label={t('specs.changes.loading')} />}
      {required && (
        <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-3 text-label-sm" data-reopen-required={stopped ? 'none' : 'choose'}>
          <p className="min-w-0 wrap-anywhere">{t(stopped ? 'specs.changes.reopen.none' : 'specs.changes.reopen.required', { release: known.release ?? '' })}</p>
          {known.waiting.length > 0 && (
            <>
              <p id={`${id}-waiting`}>{t('specs.changes.reopen.waiting')}</p>
              <ul className="flex min-w-0 flex-col gap-1.5" aria-labelledby={`${id}-waiting`} data-reopen-waiting={known.waiting.length}>
                {known.waiting.map((r) => (
                  <li key={r.number} dir="auto" className="min-w-0 wrap-anywhere">
                    {at ? <ShellLink href={changePath(at.orgSlug, at.key, r.number)} className={LINK}>{r.key}: {r.title}</ShellLink> : `${r.key}: ${r.title}`}
                  </li>
                ))}
              </ul>
            </>
          )}
          {formLink}
        </div>
      )}
      {choices.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-for`} className="text-label-sm font-medium">{t('specs.changes.reopen.for')}</label>
          <select
            id={`${id}-for`}
            autoFocus
            value={chosen}
            disabled={busy}
            aria-invalid={isMissing ? true : undefined}
            aria-describedby={isMissing ? `${id}-for-error` : undefined}
            onChange={(event) => setChosen(event.target.value)}
            className={`min-h-9 w-full min-w-0 rounded-md border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${isMissing ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
            data-reopen-for=""
          >
            <option value="">{t(required ? 'specs.changes.reopen.choose' : 'specs.changes.reopen.reasonOnly')}</option>
            {choices.map((c) => <option key={c.value} value={c.value}>{shortened(c.name, 120)}</option>)}
          </select>
          {isMissing && <p id={`${id}-for-error`} role="alert" className="text-label-sm text-destructive">{t('specs.changes.reopen.chooseMissing')}</p>}
        </div>
      )}
      {!stopped && rests !== null && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t(chosen ? 'specs.changes.reopen.reasonOptional' : 'specs.approvals.reopen.reason')}</label>
          <textarea
            id={`${id}-reason`}
            rows={3}
            autoFocus={choices.length === 0}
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
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
