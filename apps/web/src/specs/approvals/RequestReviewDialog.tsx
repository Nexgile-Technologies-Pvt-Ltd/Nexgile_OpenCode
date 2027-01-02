/**
 * Request review of the current phase (SPC-07 step 7): pick 1 to 20 of the people who may approve it (the server's
 * list, `approvers`); they are notified in the inbox and by email. A phase can be asked about once every 10 minutes:
 * the refusal says when to try again. SGN-8: whoever stands in for one of them is named beside them, and is told too.
 * RPO-12: whoever owns code that the spec speaks of comes first, with the owner's name; nobody is chosen for the person.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, type SpecApprovals } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reviewOwners } from '../code-owners/model'
import { useReviewOwners } from '../code-owners/useReviewOwners'
import { AddSomebody } from '../components/AddSomebody'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { dayWords } from '../deputies/model'
import { codeOf } from '../../shell/errors'
import { someOf } from '../some-of'
import { STEP_CHANGED, type ApprovalCallTarget } from './ApproveDialog'
import { NothingLeft } from './NothingLeft'
import { approvalProblem, approverName, nameOf, type ApprovalProblem, type StepView } from './model'
import { useStillOpen } from './still-open'
import { nameWords } from './name-words'
import { compareNames } from '../by-name'

export function RequestReviewDialog({ target, step, isOver = false, approvers, selfId, membersHref, onClose, onDone, onStale }: {
  target: ApprovalCallTarget
  step: StepView
  isOver?: boolean
  approvers: SpecApprovals['approvers']
  /** The person asking (listed last: asking oneself is allowed but rare). */
  selfId: string
  /** Where somebody is added to the project; null for whoever may not. */
  membersHref?: string | null
  onClose(): void
  onDone(): void
  onStale?(): void
}) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<string[]>([])
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApprovalProblem | null>(null)
  const running = useRef(false)
  const title = t('specs.approvals.review.title', { file: step.file })
  const { open, tellLeft } = useStillOpen(target.orgId, step.file, title)
  const words = nameWords(t)
  const owners = useReviewOwners(target.client, target.orgId, target.specId)
  const { owns, withoutPeople } = reviewOwners(owners ?? [])
  const people = [...approvers].sort((a, b) => Number(owns.has(b.userId)) - Number(owns.has(a.userId)) || Number(a.userId === selfId) - Number(b.userId === selfId) || compareNames(approverName(a, words), approverName(b, words)))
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
      if (!open.current) return tellLeft(error)
      setProblem(approvalProblem(error))
      if (STEP_CHANGED.has(codeOf(error))) onStale?.()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  if (isOver && !busy) return <NothingLeft step={step} action="requestReview" onClose={onClose} />
  if (!busy && approvers.every((p) => p.userId === selfId)) {
    return (
      <SettingsDialog
        name="request-review"
        title={title}
        description={
          <p data-review-nobody={approvers.length === 0 ? 'none' : 'you'}>
            {t(approvers.length === 0 ? 'specs.approvals.review.nobody' : 'specs.approvals.review.onlyYou')}
            {approvers.length > 0 && <AddSomebody href={membersHref} />}
          </p>
        }
        busy={false}
        onClose={onClose}
        onSubmit={onClose}
        actions={<SecondaryButton onClick={onClose} autoFocus>{t('specs.approvals.over.close')}</SecondaryButton>}
      />
    )
  }
  return (
    <SettingsDialog
      name="request-review"
      title={title}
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
      {owners === null ? <SkeletonRows rows={Math.min(people.length, 4)} label={t('specs.codeOwners.review.loading')} /> : (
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
                    {owns.has(person.userId) && <span className="block text-foreground/70 wrap-anywhere" data-review-owns="">{t('specs.codeOwners.review.owns', { owners: someOf(owns.get(person.userId)!, t, 3) })}</span>}
                    {person.deputies?.map((d) => <span key={d.userId} className="block text-foreground/70" data-review-deputy={d.userId}>{t('specs.deputies.review.also', { name: nameOf(d.displayName, words.someone), until: dayWords(d.until, i18n.language || 'en') })}</span>)}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
      {withoutPeople.length > 0 && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-review-owners-nobody={withoutPeople.length}>{t('specs.codeOwners.review.nobody', { count: withoutPeople.length, owners: someOf(withoutPeople, t) })}</p>}
      {touched && fault && <p id={`${id}-error`} className="text-label-sm text-destructive">{t(fault, { max: APPROVAL_LIMITS.reviewRequestPeople })}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
