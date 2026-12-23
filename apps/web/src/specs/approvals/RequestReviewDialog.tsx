/**
 * Request review of the current phase (SPC-07 step 7): pick 1 to 20 of the people who may approve it (the server's
 * list, `approvers`); they are notified in the inbox and by email. A phase can be asked about once every 10 minutes:
 * the refusal says when to try again. SGN-8: whoever stands in for one of them is named beside them, and is told too.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, type SpecApprovals } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { dayWords } from '../deputies/model'
import type { ApprovalCallTarget } from './ApproveDialog'
import { approvalProblem, approverName, nameOf, type ApprovalProblem, type StepView } from './model'
import { nameWords } from './name-words'

export function RequestReviewDialog({ target, step, approvers, selfId, onClose, onDone }: {
  target: ApprovalCallTarget
  step: StepView
  approvers: SpecApprovals['approvers']
  /** The person asking (listed last: asking oneself is allowed but rare). */
  selfId: string
  onClose(): void
  onDone(): void
}) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<string[]>([])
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
  const words = nameWords(t)
  const people = [...approvers].sort((a, b) => Number(a.userId === selfId) - Number(b.userId === selfId) || approverName(a, words).localeCompare(approverName(b, words)))
  const fault = chosen.length === 0 ? 'specs.approvals.review.pickOne' : chosen.length > APPROVAL_LIMITS.reviewRequestPeople ? 'specs.approvals.review.tooMany' : null

  async function send() {
    setTouched(true)
    if (running.current || fault) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await target.client.call('specs.phases.requestReview', { params: { orgId: target.orgId, specId: target.specId, phase: step.phase }, body: { userIds: chosen } })
      if (open.current) onDone()
    } catch (error) {
      if (open.current) setProblem(approvalProblem(error))
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="request-review"
      title={t('specs.approvals.review.title', { file: step.file })}
      description={<p>{t('specs.approvals.review.description')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void send()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-request-review-confirm="">
            {busy ? t('specs.approvals.review.sending') : t('specs.approvals.review.send')}
          </PrimaryButton>
        </>
      }
    >
      {people.length === 0
        ? <p className="text-label-sm text-foreground/70">{t('specs.approvals.review.nobody')}</p>
        : (
            <fieldset className="flex max-h-64 flex-col gap-1 overflow-y-auto" aria-describedby={touched && fault ? `${id}-error` : undefined}>
              <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.review.people')}</legend>
              {people.map((person) => (
                <label key={person.userId} className="flex items-start gap-2 text-label-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 shrink-0"
                    checked={chosen.includes(person.userId)}
                    disabled={busy}
                    onChange={(event) => setChosen((now) => (event.target.checked ? [...now, person.userId] : now.filter((p) => p !== person.userId)))}
                    data-review-person={person.userId}
                  />
                  <span>{approverName(person, words)}{person.userId === selfId && <span className="text-foreground/70"> {t('specs.approvals.review.you')}</span>}
                    {person.deputies?.map((d) => <span key={d.userId} className="block text-foreground/70" data-review-deputy={d.userId}>{t('specs.deputies.review.also', { name: nameOf(d.displayName, words.someone), until: dayWords(d.until, i18n.language || 'en') })}</span>)}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
      {touched && fault && <p id={`${id}-error`} className="text-label-sm text-destructive">{t(fault, { max: APPROVAL_LIMITS.reviewRequestPeople })}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
