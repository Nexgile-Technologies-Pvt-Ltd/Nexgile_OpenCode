/**
 * The workflow bar of a spec (SPC-07 step 9), the desktop bar's layout (`SpecWorkflowBar` of app-ui) on the web: the
 * flow and where the spec stands, then one step per phase of the flow (`flowPhases` order): Waiting (an earlier phase
 * is not approved), Waiting for approval with "1 of 2" when more than one is needed, In review (the people asked), or
 * Approved by names on a date; and the buttons the server says the person may use (`stepsOf`). A Quick spec says
 * "Quick spec: no approval steps" and has no buttons. Each file name links to its document's tab.
 *
 * A document that still holds its template says "Not written yet" and offers neither Approve nor Request review; one with
 * suggestions says how many there are to review, and Approve stands out only once they are decided (`readyToApprove`). With every phase approved the bar leads on
 * to building the spec: its work items (`buildHref`), and says how many are done (`items`). While another document is on
 * the screen than the one to write next (`shown`), its step leads there.
 *
 * TRC-2: a phase with sources that changed since somebody looked says how many, with a link to them.
 *
 * SGN-1: a phase whose policy has steps lists them in order with where each stands ("Legal ✓, Security: 1 of 2,
 * Business: waiting"), says to someone whose step waits what it waits for, and names the approvals given for an earlier
 * text. Owners and admins also see which steps the project's people cannot complete.
 * SGN-8: a deputy reads for whom they approve and until when, and the button says it ("Approve for Kim"); the person
 * reads who approved for them.
 */
import { useTranslation } from 'react-i18next'
import { Check, ListChecks, Settings2 } from 'lucide-react'
import type { SpecApprovals, SpecPhase } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES } from '@nexgile/spec-model/types'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { dayWords } from '../deputies/model'
import { FLOW_KEYS, DESIGN_LEVEL_KEYS } from '../phase'
import { buildWords, groupWords, nameOf, readyToApprove, statusWords, stepsOf, stepWords, unwritten, type SpecItems, type StepAction, type StepView } from './model'
import { nameWords } from './name-words'

export interface WorkflowBarProps {
  approvals: SpecApprovals
  /** The document tab of a phase. */
  hrefOf(phase: StepView['phase']): string
  /** The phase whose action is running (its buttons are disabled). */
  busy?: string | null
  onAction(action: StepAction, step: StepView): void
  onManagePolicy?(): void
  /** The spec's work items, where it is built from once every phase is approved. */
  buildHref?: string
  /** TRC-2: the page of the sources to check, of one document or (null) of the project. */
  sourcesHref?(documentId: string | null): string
  /** How many of the spec's work items are done, once every phase is approved; null until that is known. */
  items?: SpecItems | null
  /** The document on the screen. */
  shown?: SpecPhase | null
  /** Dates as the page's language writes them. */
  formatDate(iso: string): string
  /** Who looks (their own approval of an earlier text). */
  userId?: string
}

const ACTION_KEYS: Record<StepAction, string> = {
  approve: 'specs.approvals.actions.approve',
  sendBack: 'specs.approvals.actions.sendBack',
  finish: 'specs.approvals.actions.finish',
  withdraw: 'specs.approvals.actions.withdraw',
  reopen: 'specs.approvals.actions.reopen',
  requestReview: 'specs.approvals.actions.requestReview',
}

const ACTION_LABEL_KEYS: Record<StepAction, string> = {
  approve: 'specs.approvals.actions.approveFile',
  sendBack: 'specs.approvals.actions.sendBackFile',
  finish: 'specs.approvals.actions.finishFile',
  withdraw: 'specs.approvals.actions.withdrawFile',
  reopen: 'specs.approvals.actions.reopenFile',
  requestReview: 'specs.approvals.actions.requestReviewFile',
}

/** The words of a button and of its label for a screen reader. */
function actionWords(action: StepAction, { skip, again, forName, byName }: { skip: boolean; again: boolean; forName: string | null; byName: string | null }): { key: string; label: string; name: string } {
  if (skip) return { key: 'specs.approvals.actions.skip', label: 'specs.approvals.actions.skipFile', name: '' }
  if (forName !== null) return { key: 'specs.deputies.approve.action', label: 'specs.deputies.approve.actionFile', name: forName }
  if (again) return { key: 'specs.approvals.actions.approveAgain', label: 'specs.approvals.actions.approveAgainFile', name: '' }
  if (action === 'withdraw' && byName !== null) return { key: 'specs.deputies.approve.withdraw', label: 'specs.deputies.approve.withdrawFile', name: byName }
  return { key: ACTION_KEYS[action], label: ACTION_LABEL_KEYS[action], name: '' }
}

const STATE_KEYS: Record<StepView['state'], string> = {
  waiting: 'specs.approvals.state.waiting',
  current: 'specs.approvals.state.current',
  inReview: 'specs.approvals.state.inReview',
  approved: 'specs.approvals.state.approved',
}

export function WorkflowBar({ approvals, hrefOf, busy = null, onAction, onManagePolicy, buildHref, sourcesHref, items = null, shown, formatDate, userId }: WorkflowBarProps) {
  const { t, i18n } = useTranslation()
  const steps = stepsOf(approvals, nameWords(t), userId)
  const short = approvals.shortSteps ?? []
  const status = statusWords(approvals)
  const flow = approvals.workflow.flow
  const build = buildWords(items)
  const built = items !== null && items.total > 0 && items.done === items.total
  const level = flow === 'design-first' && approvals.workflow.designLevel ? DESIGN_LEVEL_KEYS[approvals.workflow.designLevel] : null
  return (
    <section
      aria-labelledby="spec-workflow-heading"
      className="flex flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1"
      data-workflow-bar=""
      data-flow={flow}
      data-current-phase={approvals.currentPhase ?? ''}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id="spec-workflow-heading" className="flex items-center gap-2 text-label font-semibold">
          <ListChecks aria-hidden className="size-5 shrink-0 text-accent" />
          {t(FLOW_KEYS[flow])}
          {level && <span className="font-normal text-foreground/70"> · {t(level)}</span>}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-label-sm text-foreground/70" data-workflow-status="">{t(status.key, status.values)}</p>
          {approvals.gated && approvals.mayManagePolicy && onManagePolicy && (
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onManagePolicy} data-approval-policy-open="">
              <Settings2 aria-hidden className="size-3.5" />
              {t('specs.approvals.policy.open')}
            </SecondaryButton>
          )}
        </div>
      </div>
      {steps.length > 0 && (
        <ol className="flex flex-col gap-4 md:flex-row md:items-stretch">
          {steps.map((step) => {
            const words = stepWords(step, formatDate)
            const highlighted = step.state === 'current' || step.state === 'inReview'
            const showOpen = shown !== undefined && step.phase !== shown && step.state === 'current' && unwritten(step)
            return (
              <li
                key={step.phase}
                className={`relative flex min-w-0 flex-1 flex-col gap-1.5 rounded-xl border p-3 text-label-sm ${highlighted ? 'border-accent/40 bg-accent-tint' : 'border-border bg-sunken'}`}
                data-workflow-phase={step.phase}
                data-state={step.state}
                data-count={step.count}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full text-caption font-semibold ${step.state === 'approved' ? 'bg-success-tint text-success' : highlighted ? 'bg-accent-solid text-on-accent' : 'border border-border bg-raised text-muted-foreground'}`}>
                    {step.state === 'approved' ? <Check className="size-4" /> : step.number}
                  </span>
                  <ShellLink href={hrefOf(step.phase)} className="min-w-0 truncate font-mono font-semibold text-foreground no-underline hover:underline">
                    {step.file}
                    <span className="sr-only"> {t(step.state === 'current' && unwritten(step) ? 'specs.approvals.state.toWrite' : STATE_KEYS[step.state])}</span>
                  </ShellLink>
                </div>
                {/* the steps say what the phase waits for, so "Waiting for approval" is not said twice */}
                {(step.steps.length === 0 || words.key !== 'specs.approvals.step.current') && <p className="text-foreground/70" data-step-words="">{t(words.key, words.values)}</p>}
                {/* DSI-1: they are approved with the Design phase */}
                {step.contracts.length > 0 && <p className="text-foreground/70" data-step-contracts={step.contracts.length}>{t('specs.contracts.approval.with', { count: step.contracts.length })}</p>}
                {/* TRC-2: before an approval, and of an approved document too: nobody opens that one by the way */}
                {step.changedSources > 0 && (
                  <p data-step-changed-sources={step.changedSources}>
                    {sourcesHref ? (
                      <ShellLink href={sourcesHref(step.contracts.length > 0 ? null : step.documentId)} className="rounded-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                        {t('specs.approvals.step.changedSources', { count: step.changedSources })}
                      </ShellLink>
                    ) : t('specs.approvals.step.changedSources', { count: step.changedSources })}
                  </p>
                )}
                {step.steps.length > 0 && <GroupList steps={step.steps} />}
                {step.waitsFor.length > 0 && <p className="text-foreground/70" data-step-waits="">{t('specs.approvals.step.yourTurnLater', { steps: step.waitsFor.join(', ') })}</p>}
                {step.outdatedNames.length > 0 && (
                  <p className="break-words text-foreground/70" data-step-outdated={step.outdatedNames.length}>
                    {t(step.myOutdated ? 'specs.approvals.step.outdatedMine' : 'specs.approvals.step.outdated', { names: step.outdatedNames.join(', ') })}
                  </p>
                )}
                {step.earlierNames.length > 0 && <p className="break-words text-foreground/70" data-step-earlier={step.earlierNames.length}>{t('specs.approvals.step.earlierText', { names: step.earlierNames.join(', ') })}</p>}
                {step.standsInFor && (
                  <p className="break-words text-foreground/70" data-step-stands-in={step.standsInFor.userId}>
                    {t('specs.deputies.approve.bar', { name: nameOf(step.standsInFor.displayName, t('specs.approvals.someone')), until: dayWords(step.standsInFor.until, i18n.language || 'en') })}
                  </p>
                )}
                {step.approvedForMe !== null && <p className="break-words text-foreground/70" data-step-for-me="">{t('specs.deputies.approve.forMe', { name: step.approvedForMe })}</p>}
                {(showOpen || step.actions.length > 0) && (
                  <div className="mt-auto flex flex-wrap items-center gap-2" data-step-actions="">
                    {showOpen && (
                      <ShellLink href={hrefOf(step.phase)} className={`${PRIMARY_BUTTON_CLASS} h-7 px-2 text-label-sm`} data-step-open="">{t('specs.approvals.actions.openFile', { file: step.file })}</ShellLink>
                    )}
                    {step.actions.map((action) => {
                      // approving what nobody wrote is going on without it: the button says so
                      const skip = action === 'approve' && unwritten(step)
                      const again = action === 'approve' && step.myOutdated !== null
                      const forName = action === 'approve' && step.standsInFor ? nameOf(step.standsInFor.displayName, t('specs.approvals.someone')) : null
                      const words = actionWords(action, { skip, again, forName, byName: step.approvedForMe })
                      const Button = action === 'finish' || (action === 'approve' && readyToApprove(step)) ? PrimaryButton : SecondaryButton
                      return (
                        <Button
                          key={action}
                          className="h-7 px-2 text-label-sm"
                          disabled={busy !== null}
                          aria-label={t(words.label, { file: step.file, name: words.name })}
                          onClick={() => onAction(action, step)}
                          data-step-action={action}
                        >
                          {t(words.key, { name: words.name })}
                        </Button>
                      )
                    })}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {short.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-short-steps={short.length}>
          {short.map((s) => (
            <li key={`${s.phase}:${s.id}`} className="break-words">
              {t(s.people >= s.required ? 'specs.approvals.bar.stepShared' : 'specs.approvals.bar.stepShort', { file: SPEC_DOC_FILE_NAMES[s.phase], step: s.name, people: s.people, required: s.required })}
            </li>
          ))}
        </ul>
      )}
      {buildHref && approvals.gated && !approvals.currentPhase && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-accent/10 px-2.5 py-2 ring-1 ring-accent/40" data-build-next="">
          <p className="text-label-sm" data-build-items={items ? `${items.done}/${items.total}` : undefined}>{t(build.key, build.values)}</p>
          <ShellLink href={buildHref} className={`${built ? SECONDARY_BUTTON_CLASS : PRIMARY_BUTTON_CLASS} h-8 px-3 text-label-sm`} data-build-open="">{t('specs.approvals.build.open')}</ShellLink>
        </div>
      )}
    </section>
  )
}

/** The policy's steps of a phase, one after the other as a sentence that wraps, so that five of them fit a phone. */
function GroupList({ steps }: { steps: StepView['steps'] }) {
  const { t } = useTranslation()
  return (
    <ol aria-label={t('specs.approvals.step.groups')} className="flex min-w-0 flex-wrap gap-x-1.5 gap-y-0.5" data-step-groups={steps.length}>
      {steps.map((step, index) => {
        const words = groupWords(step)
        return (
          <li key={step.id} className={`min-w-0 break-words ${step.state === 'open' ? 'font-medium text-foreground' : 'text-foreground/70'}`} data-step-group={step.id} data-group-state={step.state} data-group-count={step.count}>
            {t(words.key, words.values)}
            {step.state === 'done' && <span className="sr-only"> {t('specs.approvals.state.approved')}</span>}
            {index < steps.length - 1 && ','}
          </li>
        )
      })}
    </ol>
  )
}
