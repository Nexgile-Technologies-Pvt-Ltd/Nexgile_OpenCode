/**
 * The Plan page of a spec, `…/s/:specSlug/plan` (docs/specs/work-items.md, "Epic, story and task"): the tree at the left and
 * what is to be done with it at the right. Before `tasks.md` is approved it says what the approval is going to make, and opens
 * the approval itself (the workflow bar's dialog); afterwards how far the work is, and makes the items of new steps. A person
 * who may change work items chooses stories there and says who builds them (`BuildCard`).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FileText, ListChecks } from 'lucide-react'
import type { SpecWorkPlan, WorkPlanStory } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { navigateShell } from '../../shell/router'
import type { StepView } from '../approvals/model'
import { requestApprove } from '../approvals/store'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { workItemProblem, type WorkItemProblem } from '../items/errors'
import { tabStorage } from '../new-workspace'
import { specPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { specWorkItemsPath } from '../views/model/query-url'
import { BUILD_CARD_TITLE, BuildCard, type BuildPlace } from './BuildCard'
import { askedStories, BUILD_IN_PARAM, choosable, firstChosen, forgetBuild, keptBuild, PLAN_BUILD_PARAM, type KeptBuild } from './build-model'
import { totalsOf } from './model'
import { NoTickets, TicketsOption, TicketsView, useMakeTickets, usePlanTicketFields, useTicketsChoice } from './TicketsCard'
import { isRunning, thereNow, ticketsAt } from './tickets-model'
import { usePlanTickets } from './use-plan-tickets'
import { useWorkPlan } from './use-work-plan'
import { PlanProgressBar, PlanTickets, WorkPlanTree } from './WorkPlanTree'

export interface PlanTabProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectKey: string
  spec: { id: string; slug: string }
  /** The Tasks step of the workflow bar; null for a spec without approvals, and until they are read. */
  step: Pick<StepView, 'state' | 'actions' | 'file'> | null
  /** The person makes work items here, and says who works on them. */
  mayMake: boolean
  project: BuildPlace['project']
  me: string
  refreshKey?: unknown
}

/**
 * What the address asks for: the stories that the desktop app names, or, back from a new workspace's page, what was asked for
 * before, which is kept in the tab, once. The address itself loses both, so a reload or a bookmark starts nothing.
 */
function useAsked(specId: string): { kept: KeptBuild | null; stories: string[] } {
  const [asked] = useState(() => {
    if (typeof window === 'undefined') return { kept: null, stories: [] }
    const workspaceId = new URLSearchParams(window.location.search).get(BUILD_IN_PARAM)
    const kept = workspaceId ? keptBuild(tabStorage(), specId, workspaceId, serverNow()) : null
    return { kept, stories: kept?.body.stories ?? askedStories(window.location.search) }
  })
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has(BUILD_IN_PARAM)) forgetBuild(tabStorage())
    if (params.has(BUILD_IN_PARAM) || params.has(PLAN_BUILD_PARAM)) navigateShell(window.location.pathname, { replace: true })
  }, [])
  return asked
}

export function PlanTab({ client, orgId, spec, refreshKey, project, me, ...rest }: PlanTabProps) {
  const { t, i18n } = useTranslation()
  const { state, reload } = useWorkPlan(client, orgId, spec.id, refreshKey)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<WorkItemProblem | null>(null)
  const { kept, stories: asked } = useAsked(spec.id)
  /** What the person chose; null until they did, when the next story stands there. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(() => (asked.length > 0 ? new Set(asked) : null))
  const [done, setDone] = useState<ReactNode>(null)
  const plan = state.status === 'ready' ? state.value : null
  const chosen = useMemo(() => {
    if (!plan) return []
    const wanted = picked ?? new Set(firstChosen(plan))
    return choosable(plan).filter(story => wanted.has(story.id))
  }, [plan, picked])
  const place = useMemo((): BuildPlace => ({ client, orgId, orgSlug: rest.orgSlug, projectKey: rest.projectKey, project, me }), [client, orgId, rest.orgSlug, rest.projectKey, project, me])
  const handedOver = useCallback((message: ReactNode, all = true) => {
    setDone(message)
    if (all) setPicked(new Set())
    void reload()
  }, [reload])
  const again = useCallback(() => void reload(), [reload])

  const { tickets, reload: reloadTickets, show: showTickets } = usePlanTickets(client, orgId, spec.id, refreshKey)
  const choice = useTicketsChoice(tickets)
  const asking = useMakeTickets(client, orgId, spec.id, i18n.language || 'en', showTickets)
  const ticketsOf = useMemo(() => ticketsAt(tickets), [tickets])
  /** Their tickets are made with the work items; `made`: the person pressed the button that makes these. */
  const [also, setAlso] = useState(false)
  const made = useRef(false)
  const allMade = plan !== null && totalsOf(plan).withoutItem === 0
  const { target, types } = choice
  const { make: ask } = asking
  // who makes the work items chooses the tickets with them; the card on its own is for what comes afterwards
  const withoutItem = plan ? totalsOf(plan).withoutItem : 0
  const waits = rest.step !== null && rest.step.state !== 'approved'
  const together = withoutItem > 0 && (waits ? rest.step!.actions.includes('approve') : rest.mayMake)
  const option = together && target?.sending === true && !isRunning(target)
  const later = rest.mayMake && !option && !(waits && withoutItem > 0 && target?.sending === true)
  const mayAsk = target?.sending === true && !isRunning(target) && (option ? also : later && thereNow({ there: target.missing }) > 0)
  const fields = usePlanTicketFields(client, orgId, spec.id, choice, mayAsk)
  /** What was said of them when the button was pressed: the work items come first, and then the page has read everything again. */
  const said = useRef<ReturnType<typeof fields.check>>(null)
  useEffect(() => {
    if (!allMade || !also || !made.current || !target || !types) return
    made.current = false
    setAlso(false)
    void ask(target, types, said.current?.fields)
  }, [allMade, also, target, types, ask])
  if (state.status === 'loading') return <SkeletonRows rows={8} label={t('specs.plan.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} />
  const make = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.workItems.generate', { params: { orgId, specId: spec.id } })
      made.current = true
      await reload()
      await reloadTickets()
    } catch (error) {
      setProblem(workItemProblem(error))
    } finally {
      setBusy(false)
    }
  }
  const free = rest.mayMake ? choosable(state.value) : []
  /** False: a field of the tickets is still empty, and the form says which. */
  const ready = (): boolean => {
    said.current = option && also ? fields.check() : {}
    return said.current !== null
  }
  const shared = target && types && {
    targets: tickets?.targets ?? [],
    target,
    types,
    fields,
    onTarget: (trackerId: string) => {
      asking.clear()
      choice.pick(trackerId)
    },
    onTypes: (next: typeof types) => {
      asking.clear()
      choice.change(next)
    },
  }
  const choose = (story: string, on: boolean) => {
    setDone(null)
    const next = new Set(chosen.map(one => one.id))
    if (on) next.add(story)
    else next.delete(story)
    setPicked(next)
  }
  return (
    <PlanView
      {...rest}
      plan={state.value}
      busy={busy}
      problem={problem}
      onMake={() => void (ready() && make())}
      onApprove={() => {
        if (!ready()) return
        made.current = true
        requestApprove(spec.id, 'tasks')
      }}
      ticketsOf={ticketsOf}
      {...(shared && option ? { option: <TicketsOption {...shared} chosen={also} tasks={withoutItem} disabled={busy} onChoose={setAlso} />, hold: also && fields.state === 'reading' } : {})}
      tickets={shared
        ? (!option || thereNow(target) > 0 || target.run !== null) && <TicketsView {...shared} place={rest} mayMake={later} busy={asking.busy} problem={asking.problem} onMake={() => {
            const now = fields.check()
            if (now) void ask(target, types, now.fields)
          }} />
        : tickets?.connect && rest.mayMake && <NoTickets place={rest} />}
      {...(free.length > 0 ? { choice: { free: new Set(free.map(story => story.id)), chosen, onChoose: choose } } : {})}
      done={done}
    >
      {free.length > 0 && <BuildCard place={place} plan={state.value} chosen={chosen} waiting={kept} onDone={handedOver} onPlanChanged={again} />}
    </PlanView>
  )
}

/** Apart from a sentence: high enough for a finger. */
const TO_TASKS = 'pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

/** With more stories than this the way to the card stands under them on a wide screen, too. */
const LONG_PLAN = 8

/** Which stories the person chose, and which they can. */
export interface StoryChoice {
  free: ReadonlySet<string>
  chosen: readonly WorkPlanStory[]
  onChoose(story: string, on: boolean): void
}

/** Said once and read out: the focus goes there, because the button that was pressed may be gone. */
function Done({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  return <div ref={box} tabIndex={-1} role="status" className="plan-done" data-plan-done=""><Check aria-hidden="true" size={18} strokeWidth={2} /><p>{children}</p></div>
}

export type PlanViewProps = Pick<PlanTabProps, 'orgSlug' | 'projectKey' | 'step' | 'mayMake'> & {
  plan: SpecWorkPlan
  busy: boolean
  problem: WorkItemProblem | null
  onMake(): void
  onApprove(): void
  choice?: StoryChoice
  /** What was handed over just now. */
  done?: ReactNode
  /** Who builds the chosen stories. */
  children?: ReactNode
  /** The tickets of the epic, of a story and of a task. */
  ticketsOf?: ReturnType<typeof ticketsAt>
  /** Whether the tickets are made with the work items: it stands above the button that makes them. */
  option?: ReactNode
  /** The page is still finding out what the tracker wants of them. */
  hold?: boolean
  /** What the tracker has of the plan, and what can be made there. */
  tickets?: ReactNode
}

/** What the page shows of a plan (unit tests render it with `react-dom/server`). */
export function PlanView({ orgSlug, projectKey, step, mayMake, plan, busy, problem, onMake, onApprove, choice, done, children, ticketsOf, option, hold = false, tickets }: PlanViewProps) {
  const { t } = useTranslation()
  const totals = totalsOf(plan)
  const place = { orgSlug, projectKey }
  const requirements = specPath(orgSlug, projectKey, plan.spec.slug, plan.spec.type === 'bugfix' ? 'bugfix' : 'requirements')
  const tasksDocument = specPath(orgSlug, projectKey, plan.spec.slug, 'tasks')
  const nothing = plan.stories.length === 0 && totals.tasks === 0
  // before the first approval the items are made by it; without approvals, and for steps that came later, by hand
  const waits = step !== null && step.state !== 'approved' && totals.withoutItem > 0
  return (
    <div className="plan-room">
      <div className="plan" data-spec-plan="">
        <section className="plan-card" aria-labelledby="plan-epic">
          <div className="plan-epic">
            <span className="plan-kind" data-kind="epic">{t('specs.plan.epic')}</span>
            <h2 id="plan-epic" {...nameProps(plan.spec.title, 200)} />
            {ticketsOf && <PlanTickets tickets={ticketsOf('epic')} />}
            {totals.progress && <PlanProgressBar progress={totals.progress} />}
          </div>
          {nothing
            ? <p className="p-5 text-label text-secondary" data-plan-empty="">{t('specs.plan.empty')} <ShellLink href={requirements} className="font-medium underline underline-offset-2">{t('specs.plan.emptyLink')}</ShellLink></p>
            : (
                <>
                  {choice && (
                    <div className="plan-ask">
                      <h3>{t('specs.plan.build.which')}</h3>
                      <p>{t('specs.plan.build.whichHint')}</p>
                    </div>
                  )}
                  <WorkPlanTree
                    plan={plan}
                    place={place}
                    {...(ticketsOf ? { ticketsOf } : {})}
                    {...(choice ? { lead: story => <input type="checkbox" checked={choice.chosen.some(one => one.id === story.id)} disabled={!choice.free.has(story.id)} onChange={event => choice.onChoose(story.id, event.target.checked)} aria-label={t('specs.plan.build.choice', { story: story.title || story.id })} data-build-story={story.id} /> } : {})}
                  />
                  {choice && choice.chosen.length > 0 && (
                    <button type="button" className="plan-next" data-long={plan.stories.length > LONG_PLAN || undefined} onClick={() => document.getElementById(BUILD_CARD_TITLE)?.focus()} data-plan-next="">
                      <span>{t('specs.plan.build.who', { count: choice.chosen.length })}</span>
                    </button>
                  )}
                </>
              )}
        </section>
        <div className="plan-column">
          {done && <Done>{done}</Done>}
          {children}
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
            {option}
            {waits && step.actions.includes('approve') && <PrimaryButton onClick={onApprove} disabled={hold} data-plan-approve="">{t('specs.plan.approve')}</PrimaryButton>}
            {waits && !step.actions.includes('approve') && <p data-plan-waits-approval="">{t('specs.plan.waitsApproval', { file: step.file })}</p>}
            {!waits && totals.withoutItem > 0 && (mayMake
              ? (
                  <div className="grid gap-2">
                    <p data-plan-new={totals.withoutItem}>{t('specs.plan.newTasks', { count: totals.withoutItem })}</p>
                    <SecondaryButton onClick={onMake} disabled={busy || hold} aria-busy={busy} data-plan-make="">{t(busy ? 'specs.workItems.bar.creating' : 'specs.workItems.bar.create')}</SecondaryButton>
                  </div>
                )
              : <p>{t('specs.plan.newTasksRead', { count: totals.withoutItem })}</p>)}
            {problem && <RequestError problem={problem} />}
            {!nothing && <p className="plan-total" data-plan-total="">{t('specs.plan.total', { stories: t('specs.plan.stories', { count: totals.stories }), tasks: t('specs.plan.tasks', { count: totals.tasks }) })}</p>}
            {totals.empty > 0 && totals.tasks > 0 && <p data-plan-uncovered={totals.empty}>{t('specs.plan.uncovered', { count: totals.empty })}</p>}
            {totals.tasks === 0 && !nothing && <p data-plan-no-tasks="">{t('specs.plan.noTasks')}</p>}
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <ShellLink href={tasksDocument} className={TO_TASKS}>{t('specs.plan.openDocument')}</ShellLink>
              {totals.progress && <ShellLink href={specWorkItemsPath(orgSlug, projectKey, plan.spec.id)} className={TO_TASKS}>{t('specs.plan.openItems')}</ShellLink>}
            </p>
          </aside>
          {tickets}
        </div>
      </div>
    </div>
  )
}
