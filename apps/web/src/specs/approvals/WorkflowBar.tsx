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
 */
import { useTranslation } from 'react-i18next'
import type { SpecApprovals, SpecPhase } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { FLOW_KEYS, DESIGN_LEVEL_KEYS } from '../phase'
import { buildWords, readyToApprove, statusWords, stepsOf, stepWords, unwritten, type SpecItems, type StepAction, type StepView } from './model'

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
  /** How many of the spec's work items are done, once every phase is approved; null until that is known. */
  items?: SpecItems | null
  /** The document on the screen. */
  shown?: SpecPhase | null
  /** Dates as the page's language writes them. */
  formatDate(iso: string): string
}

const ACTION_KEYS: Record<StepAction, string> = {
  approve: 'specs.approvals.actions.approve',
  finish: 'specs.approvals.actions.finish',
  withdraw: 'specs.approvals.actions.withdraw',
  reopen: 'specs.approvals.actions.reopen',
  requestReview: 'specs.approvals.actions.requestReview',
}

const ACTION_LABEL_KEYS: Record<StepAction, string> = {
  approve: 'specs.approvals.actions.approveFile',
  finish: 'specs.approvals.actions.finishFile',
  withdraw: 'specs.approvals.actions.withdrawFile',
  reopen: 'specs.approvals.actions.reopenFile',
  requestReview: 'specs.approvals.actions.requestReviewFile',
}

const STATE_KEYS: Record<StepView['state'], string> = {
  waiting: 'specs.approvals.state.waiting',
  current: 'specs.approvals.state.current',
  inReview: 'specs.approvals.state.inReview',
  approved: 'specs.approvals.state.approved',
}

const MARKS: Record<StepView['state'], string> = { approved: '✓', current: '●', inReview: '●', waiting: '○' }

export function WorkflowBar({ approvals, hrefOf, busy = null, onAction, onManagePolicy, buildHref, items = null, shown, formatDate }: WorkflowBarProps) {
  const { t } = useTranslation()
  const someone = t('specs.approvals.someone')
  const steps = stepsOf(approvals, someone)
  const status = statusWords(approvals)
  const flow = approvals.workflow.flow
  const build = buildWords(items)
  const built = items !== null && items.total > 0 && items.done === items.total
  const level = flow === 'design-first' && approvals.workflow.designLevel ? DESIGN_LEVEL_KEYS[approvals.workflow.designLevel] : null
  return (
    <section
      aria-labelledby="spec-workflow-heading"
      className="flex flex-col gap-2 rounded-lg border border-border bg-background px-4 py-3"
      data-workflow-bar=""
      data-flow={flow}
      data-current-phase={approvals.currentPhase ?? ''}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="spec-workflow-heading" className="text-label font-medium">
          {t(FLOW_KEYS[flow])}
          {level && <span className="font-normal text-foreground/70"> · {t(level)}</span>}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-label-sm text-foreground/70" data-workflow-status="">{t(status.key, status.values)}</p>
          {approvals.gated && approvals.mayManagePolicy && onManagePolicy && (
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onManagePolicy} data-approval-policy-open="">
              {t('specs.approvals.policy.open')}
            </SecondaryButton>
          )}
        </div>
      </div>
      {steps.length > 0 && (
        <ol className="flex flex-col gap-1.5 md:flex-row md:items-stretch">
          {steps.map((step) => {
            const words = stepWords(step, formatDate)
            const highlighted = step.state === 'current' || step.state === 'inReview'
            return (
              <li
                key={step.phase}
                className={`flex min-w-0 flex-1 flex-col gap-1.5 rounded-md px-2.5 py-2 text-label-sm ${highlighted ? 'bg-accent/10 ring-1 ring-accent/40' : 'bg-foreground/[0.03]'}`}
                data-workflow-phase={step.phase}
                data-state={step.state}
                data-count={step.count}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 tabular-nums text-foreground/70">{step.number}.</span>
                  <span aria-hidden className={`shrink-0 ${step.state === 'approved' ? 'text-success' : highlighted ? 'text-accent' : 'text-foreground/50'}`}>{MARKS[step.state]}</span>
                  <ShellLink href={hrefOf(step.phase)} className="min-w-0 truncate font-mono text-foreground no-underline hover:underline">
                    {step.file}
                    <span className="sr-only"> {t(STATE_KEYS[step.state])}</span>
                  </ShellLink>
                </div>
                <p className="text-foreground/70" data-step-words="">{t(words.key, words.values)}</p>
                {shown !== undefined && step.phase !== shown && step.state === 'current' && unwritten(step) && (
                  <div><ShellLink href={hrefOf(step.phase)} className={`${PRIMARY_BUTTON_CLASS} h-7 px-2 text-label-sm`} data-step-open="">{t('specs.approvals.actions.openFile', { file: step.file })}</ShellLink></div>
                )}
                {step.actions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {step.actions.map((action) => {
                      // approving what nobody wrote is going on without it: the button says so
                      const skip = action === 'approve' && unwritten(step)
                      const Button = action === 'finish' || (action === 'approve' && readyToApprove(step)) ? PrimaryButton : SecondaryButton
                      return (
                        <Button
                          key={action}
                          className="h-7 px-2 text-label-sm"
                          disabled={busy !== null}
                          aria-label={t(skip ? 'specs.approvals.actions.skipFile' : ACTION_LABEL_KEYS[action], { file: step.file })}
                          onClick={() => onAction(action, step)}
                          data-step-action={action}
                        >
                          {t(skip ? 'specs.approvals.actions.skip' : ACTION_KEYS[action])}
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
      {buildHref && approvals.gated && !approvals.currentPhase && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-accent/10 px-2.5 py-2 ring-1 ring-accent/40" data-build-next="">
          <p className="text-label-sm" data-build-items={items ? `${items.done}/${items.total}` : undefined}>{t(build.key, build.values)}</p>
          <ShellLink href={buildHref} className={`${built ? SECONDARY_BUTTON_CLASS : PRIMARY_BUTTON_CLASS} h-8 px-3 text-label-sm`} data-build-open="">{t('specs.approvals.build.open')}</ShellLink>
        </div>
      )}
    </section>
  )
}
