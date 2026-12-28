/**
 * The workflow bar of a spec (SPC-07 step 9), the desktop bar's layout (`SpecWorkflowBar` of app-ui) on the web: the
 * flow and where the spec stands, then one step per phase of the flow (`flowPhases` order): Waiting (an earlier phase
 * is not approved), Waiting for approval with "1 of 2" when more than one is needed, In review (the people asked), or
 * Approved by names on a date; and the buttons the server says the person may use (`stepsOf`). A Quick spec says
 * "Quick spec: no approval steps" and has no buttons. Each step links to its document; the last one, Build, to the plan.
 *
 * A document that still holds its template says "Not written yet" and offers neither Approve nor Request review; one with
 * suggestions says how many there are to review, and Approve stands out only once they are decided (`readyToApprove`). With every phase approved the bar leads on
 * to building the spec: the last step has its work items (`buildHref`) and how many are done (`items`). While another document is on
 * the screen than the one to write next (`shown`), its step leads there.
 *
 * TRC-2: a phase with sources that changed since somebody looked says how many, with a link to them.
 *
 * SGN-1: a phase whose policy has steps lists them in order with where each stands ("Legal ✓, Security: 1 of 2,
 * Business: waiting"), says to someone whose step waits what it waits for, and names the approvals given for an earlier
 * text. Owners and admins also see which steps the project's people cannot complete.
 * SGN-8: a deputy reads for whom they approve and until when, and the button says it ("Approve for Kim"); the person
 * reads who approved for them.
 *
 * On a page with the menu of a document (PGE-2, `isInMenu`) the buttons are entries of it (`stepEntry`) and the line of the
 * phases leads to the documents: here stands only what each phase waits for.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CornerUpLeft, LockOpen, MessageCircleQuestionMark, Settings2, Undo2, type LucideIcon } from 'lucide-react'
import type { SpecApprovals, SpecPhase } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES } from '@nexgile/spec-model/types'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { dayWords } from '../deputies/model'
import { DESIGN_LEVEL_KEYS, DOCUMENT_NAME_KEYS, FLOW_KEYS } from '../phase'
import { buildWords, groupWords, nameOf, readyToApprove, statusWords, stepsOf, stepWords, unwritten, type SpecItems, type StepAction, type StepView } from './model'
import { nameWords } from './name-words'
import { PlanStep, SpecLine, Step, StepList, type PlanPlace } from './SpecSteps'
import type { DocumentMenuEntry } from '../editor/document-menu'

export interface WorkflowBarProps {
  approvals: SpecApprovals
  /** The document tab of a phase. */
  hrefOf(phase: StepView['phase']): string
  /** DSI-1: the page of an API contract. */
  contractHref?(documentId: string): string
  /** The phase whose action is running (its buttons are disabled). */
  busy?: string | null
  onAction(action: StepAction, step: StepView): void
  onManagePolicy?(): void
  /** The spec's work items, where it is built from once every phase is approved. */
  buildHref?: string
  /** The page with the spec's stories and tasks: the way of the last step. */
  plan?: PlanPlace | null
  /** The type of the spec and the features it changes, for the line above the steps. */
  details?: ReactNode
  /** The steps of a Quick spec, which has no approvals. */
  without?: ReactNode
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
  isInMenu?: boolean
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

/** What the button of an action of a step says. */
function wordsOfAction(action: StepAction, step: StepView, someone: string): ReturnType<typeof actionWords> {
  return actionWords(action, {
    // approving what nobody wrote is going on without it: the button says so
    skip: action === 'approve' && unwritten(step),
    again: action === 'approve' && step.myOutdated !== null,
    forName: action === 'approve' && step.standsInFor ? nameOf(step.standsInFor.displayName, someone) : null,
    byName: step.approvedForMe,
  })
}

const ACTION_ICONS: Record<StepAction, LucideIcon> = { approve: CircleCheck, sendBack: CornerUpLeft, finish: CircleCheck, withdraw: Undo2, reopen: LockOpen, requestReview: MessageCircleQuestionMark }

/** The entry of an action in the menu of the page. It names the file where another document is on the screen. */
export function stepEntry(action: StepAction, step: StepView, isShown: boolean, t: (key: string, values?: Record<string, unknown>) => string, onSelect: () => void): DocumentMenuEntry {
  const words = wordsOfAction(action, step, t('specs.approvals.someone'))
  return {
    id: `approval-${step.phase}-${action}`,
    group: 'work',
    order: isShown ? 10 : 20,
    icon: ACTION_ICONS[action],
    label: t(isShown ? words.key : words.label, { file: step.file, name: words.name }),
    data: { 'data-step-action': action, 'data-step-phase': step.phase },
    onSelect,
  }
}

const STATE_KEYS: Record<StepView['state'], string> = {
  waiting: 'specs.approvals.state.waiting',
  current: 'specs.approvals.state.current',
  inReview: 'specs.approvals.state.inReview',
  approved: 'specs.approvals.state.approved',
}

export function WorkflowBar({ approvals, hrefOf, contractHref, busy = null, onAction, onManagePolicy, buildHref, plan = null, details, without = null, sourcesHref, items = null, shown, formatDate, userId, isInMenu = false }: WorkflowBarProps) {
  const { t } = useTranslation()
  const steps = stepsOf(approvals, nameWords(t), userId)
  const short = approvals.shortSteps ?? []
  const flow = approvals.workflow.flow
  const level = flow === 'design-first' && approvals.workflow.designLevel ? DESIGN_LEVEL_KEYS[approvals.workflow.designLevel] : null
  const allApproved = approvals.gated && !approvals.currentPhase
  return (
    <section aria-labelledby="spec-workflow-heading" className="flex min-w-0 flex-col gap-2" data-workflow-bar="" data-flow={flow} data-current-phase={approvals.currentPhase ?? ''}>
      <SpecLine
        id="spec-workflow-heading"
        flow={level ? `${t(FLOW_KEYS[flow])} (${t(level)})` : t(FLOW_KEYS[flow])}
        status={statusWords(approvals)}
        details={details}
        action={approvals.gated && approvals.mayManagePolicy && onManagePolicy && !isInMenu && (
          <button type="button" onClick={onManagePolicy} data-approval-policy-open="">
            <Settings2 aria-hidden />
            {t('specs.approvals.policy.open')}
          </button>
        )}
      />
      {short.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-raised px-3 py-2 text-label-sm text-destructive" data-short-steps={short.length}>
          {short.map((s) => (
            <li key={`${s.phase}:${s.id}`} className="break-words">
              {t(s.people >= s.required ? 'specs.approvals.bar.stepShared' : 'specs.approvals.bar.stepShort', { file: SPEC_DOC_FILE_NAMES[s.phase], step: s.name, people: s.people, required: s.required })}
            </li>
          ))}
        </ul>
      )}
      {steps.length === 0 ? without : (
        <StepList>
          {steps.map((step) => (
            <PhaseStep key={step.phase} step={step} hrefOf={hrefOf} contractHref={contractHref} busy={busy} onAction={onAction} sourcesHref={sourcesHref} shown={shown} formatDate={formatDate} isInMenu={isInMenu} />
          ))}
          {allApproved && buildHref
            ? <BuildStep number={steps.length + 1} href={buildHref} plan={plan} items={items} />
            : plan && <PlanStep number={steps.length + 1} plan={plan} />}
        </StepList>
      )}
    </section>
  )
}

function PhaseStep({ step, hrefOf, contractHref, busy, onAction, sourcesHref, shown, formatDate, isInMenu }: Pick<WorkflowBarProps, 'hrefOf' | 'contractHref' | 'onAction' | 'sourcesHref' | 'shown' | 'formatDate' | 'isInMenu'> & { step: StepView; busy: string | null }) {
  const { t, i18n } = useTranslation()
  const words = stepWords(step, formatDate)
  const showOpen = !isInMenu && shown !== undefined && step.phase !== shown && step.state === 'current' && unwritten(step)
  return (
    <Step
      number={step.number}
      name={t(DOCUMENT_NAME_KEYS[step.phase])}
      state={t(step.state === 'current' && unwritten(step) ? 'specs.approvals.state.toWrite' : STATE_KEYS[step.state])}
      href={isInMenu ? undefined : hrefOf(step.phase)}
      current={step.phase === shown}
      done={step.state === 'approved'}
      link={{ 'data-document-tab': step.phase, title: step.file }}
      data-workflow-phase={step.phase}
      data-state={step.state}
      data-count={step.count}
    >
      {/* the steps say what the phase waits for, so "Waiting for approval" is not said twice */}
      {(step.steps.length === 0 || words.key !== 'specs.approvals.step.current') && <p data-step-words="">{t(words.key, words.values)}</p>}
      {/* DSI-1: they are approved with the Design phase */}
      {step.contracts.length > 0 && <p data-step-contracts={step.contracts.length}>{t('specs.contracts.approval.with', { count: step.contracts.length })}</p>}
      {/* the screens of before have a tab for each of them */}
      {isInMenu && contractHref && step.contracts.map(({ documentId, name }) => (
        <ShellLink key={documentId} href={contractHref(documentId)} className="block w-fit max-w-full break-all font-mono underline underline-offset-2" data-contract-tab={name}>{name}</ShellLink>
      ))}
      {/* TRC-2: before an approval, and of an approved document too: nobody opens that one by the way */}
      {step.changedSources > 0 && (
        <p data-step-changed-sources={step.changedSources}>
          {sourcesHref ? (
            <ShellLink href={sourcesHref(step.contracts.length > 0 ? null : step.documentId)} className="font-medium underline underline-offset-2">
              {t('specs.approvals.step.changedSources', { count: step.changedSources })}
            </ShellLink>
          ) : t('specs.approvals.step.changedSources', { count: step.changedSources })}
        </p>
      )}
      {step.steps.length > 0 && <GroupList steps={step.steps} />}
      {step.waitsFor.length > 0 && <p data-step-waits="">{t('specs.approvals.step.yourTurnLater', { steps: step.waitsFor.join(', ') })}</p>}
      {step.outdatedNames.length > 0 && (
        <p data-step-outdated={step.outdatedNames.length}>
          {t(step.myOutdated ? 'specs.approvals.step.outdatedMine' : 'specs.approvals.step.outdated', { names: step.outdatedNames.join(', ') })}
        </p>
      )}
      {step.earlierNames.length > 0 && <p data-step-earlier={step.earlierNames.length}>{t('specs.approvals.step.earlierText', { names: step.earlierNames.join(', ') })}</p>}
      {step.standsInFor && (
        <p data-step-stands-in={step.standsInFor.userId}>
          {t('specs.deputies.approve.bar', { name: nameOf(step.standsInFor.displayName, t('specs.approvals.someone')), until: dayWords(step.standsInFor.until, i18n.language || 'en') })}
        </p>
      )}
      {step.approvedForMe !== null && <p data-step-for-me="">{t('specs.deputies.approve.forMe', { name: step.approvedForMe })}</p>}
      {(showOpen || (step.actions.length > 0 && !isInMenu)) && (
        <div className="spec-step-actions" data-step-actions="">
          {showOpen && (
            <ShellLink href={hrefOf(step.phase)} className={PRIMARY_BUTTON_CLASS} data-step-open="">{t('specs.approvals.actions.openFile', { file: step.file })}</ShellLink>
          )}
          {step.actions.map((action) => {
            const words = wordsOfAction(action, step, t('specs.approvals.someone'))
            const Button = action === 'finish' || (action === 'approve' && readyToApprove(step)) ? PrimaryButton : SecondaryButton
            return (
              <Button
                key={action}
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
    </Step>
  )
}

/** Every document is approved: how far building the spec is, and its work items. */
function BuildStep({ number, href, plan, items }: { number: number; href: string; plan: PlanPlace | null; items: SpecItems | null }) {
  const { t } = useTranslation()
  const words = buildWords(items)
  const built = items !== null && items.total > 0 && items.done === items.total
  return (
    <Step
      number={number}
      name={t('specs.approvals.build.name')}
      href={plan?.href ?? href}
      current={plan?.current ?? false}
      done={built}
      link={plan ? { 'data-plan-tab-link': '' } : undefined}
      data-build-next=""
    >
      <p data-build-items={items ? `${items.done}/${items.total}` : undefined}>{t(words.key, words.values)}</p>
      <div className="spec-step-actions">
        <ShellLink href={href} className={built ? SECONDARY_BUTTON_CLASS : PRIMARY_BUTTON_CLASS} data-build-open="">{t('specs.approvals.build.open')}</ShellLink>
      </div>
    </Step>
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
