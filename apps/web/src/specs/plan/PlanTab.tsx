/**
 * The Plan page of a spec, `…/s/:specSlug/plan` (docs/specs/work-items.md, "Epic, story and task"): the tree at the left and
 * what is to be done with it at the right. Before `tasks.md` is approved it says what the approval is going to make, and opens
 * the approval itself (the workflow bar's dialog); afterwards how far the work is, and makes the items of new steps.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FileText, ListChecks } from 'lucide-react'
import type { SpecWorkPlan } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { StepView } from '../approvals/model'
import { requestApprove } from '../approvals/store'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { workItemProblem, type WorkItemProblem } from '../items/errors'
import { specPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { specWorkItemsPath } from '../views/model/query-url'
import { totalsOf } from './model'
import { useWorkPlan } from './use-work-plan'
import { PlanProgressBar, WorkPlanTree } from './WorkPlanTree'

export interface PlanTabProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectKey: string
  spec: { id: string; slug: string }
  /** The Tasks step of the workflow bar; null for a spec without approvals, and until they are read. */
  step: Pick<StepView, 'state' | 'actions' | 'file'> | null
  /** The person makes work items here. */
  mayMake: boolean
  refreshKey?: unknown
}

export function PlanTab({ client, orgId, spec, refreshKey, ...rest }: PlanTabProps) {
  const { t } = useTranslation()
  const { state, reload } = useWorkPlan(client, orgId, spec.id, refreshKey)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<WorkItemProblem | null>(null)
  if (state.status === 'loading') return <SkeletonRows rows={8} label={t('specs.plan.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} />
  const make = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.workItems.generate', { params: { orgId, specId: spec.id } })
      await reload()
    } catch (error) {
      setProblem(workItemProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return <PlanView {...rest} plan={state.value} busy={busy} problem={problem} onMake={() => void make()} onApprove={() => requestApprove(spec.id, 'tasks')} />
}

export type PlanViewProps = Pick<PlanTabProps, 'orgSlug' | 'projectKey' | 'step' | 'mayMake'> & {
  plan: SpecWorkPlan
  busy: boolean
  problem: WorkItemProblem | null
  onMake(): void
  onApprove(): void
}

/** What the page shows of a plan (unit tests render it with `react-dom/server`). */
export function PlanView({ orgSlug, projectKey, step, mayMake, plan, busy, problem, onMake, onApprove }: PlanViewProps) {
  const { t } = useTranslation()
  const totals = totalsOf(plan)
  const place = { orgSlug, projectKey }
  const requirements = specPath(orgSlug, projectKey, plan.spec.slug, plan.spec.type === 'bugfix' ? 'bugfix' : 'requirements')
  const tasksDocument = specPath(orgSlug, projectKey, plan.spec.slug, 'tasks')
  const nothing = plan.stories.length === 0 && totals.tasks === 0
  // before the first approval the items are made by it; without approvals, and for steps that came later, by hand
  const waits = step !== null && step.state !== 'approved' && totals.withoutItem > 0
  return (
    <div className="plan" data-spec-plan="">
      <section className="plan-card" aria-labelledby="plan-epic">
        <div className="plan-epic">
          <span className="plan-kind" data-kind="epic">{t('specs.plan.epic')}</span>
          <h2 id="plan-epic" {...nameProps(plan.spec.title, 200)} />
          {totals.progress && <PlanProgressBar progress={totals.progress} />}
        </div>
        {nothing
          ? <p className="p-5 text-label text-secondary" data-plan-empty="">{t('specs.plan.empty')} <ShellLink href={requirements} className="font-medium underline underline-offset-2">{t('specs.plan.emptyLink')}</ShellLink></p>
          : <WorkPlanTree plan={plan} place={place} />}
      </section>
      <aside className="plan-card plan-side" aria-label={t('specs.plan.aboutLabel')} data-first={totals.withoutItem > 0 || undefined}>
        <div>
          <h2>{t(totals.progress ? 'specs.plan.follows' : 'specs.plan.becomes')}</h2>
          <p>{t(totals.progress ? 'specs.plan.followsHint' : 'specs.plan.becomesHint')}</p>
        </div>
        <dl>
          <div><dt><FileText aria-hidden="true" size={17} strokeWidth={1.7} />{t('specs.plan.theSpec')}</dt><dd>{t('specs.plan.epic')}</dd></div>
          <div><dt><ListChecks aria-hidden="true" size={17} strokeWidth={1.7} />{t(plan.spec.type === 'bugfix' ? 'specs.plan.aBugLine' : 'specs.plan.aRequirement')}</dt><dd>{t('specs.plan.story')}</dd></div>
          <div><dt><Check aria-hidden="true" size={17} strokeWidth={1.7} />{t('specs.plan.aStep')}</dt><dd>{t('specs.plan.task')}</dd></div>
        </dl>
        {waits && step.actions.includes('approve') && <PrimaryButton onClick={onApprove} data-plan-approve="">{t('specs.plan.approve')}</PrimaryButton>}
        {waits && !step.actions.includes('approve') && <p data-plan-waits-approval="">{t('specs.plan.waitsApproval', { file: step.file })}</p>}
        {!waits && totals.withoutItem > 0 && (mayMake
          ? (
              <div className="grid gap-2">
                <p data-plan-new={totals.withoutItem}>{t('specs.plan.newTasks', { count: totals.withoutItem })}</p>
                <SecondaryButton onClick={onMake} disabled={busy} aria-busy={busy} data-plan-make="">{t(busy ? 'specs.workItems.bar.creating' : 'specs.workItems.bar.create')}</SecondaryButton>
              </div>
            )
          : <p>{t('specs.plan.newTasksRead', { count: totals.withoutItem })}</p>)}
        {problem && <RequestError problem={problem} />}
        {!nothing && <p className="plan-total" data-plan-total="">{t('specs.plan.total', { stories: t('specs.plan.stories', { count: totals.stories }), tasks: t('specs.plan.tasks', { count: totals.tasks }) })}</p>}
        {totals.empty > 0 && totals.tasks > 0 && <p data-plan-uncovered={totals.empty}>{t('specs.plan.uncovered', { count: totals.empty })}</p>}
        {totals.tasks === 0 && !nothing && <p data-plan-no-tasks="">{t('specs.plan.noTasks')}</p>}
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <ShellLink href={tasksDocument}>{t('specs.plan.openDocument')}</ShellLink>
          {totals.progress && <ShellLink href={specWorkItemsPath(orgSlug, projectKey, plan.spec.id)}>{t('specs.plan.openItems')}</ShellLink>}
        </p>
      </aside>
    </div>
  )
}
