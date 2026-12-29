/**
 * The levels of a spec's plan as a tree (docs/specs/work-items.md, "Epic, story and task"): the epic, its stories, and under
 * each the tasks with their work items. Shown on the spec's Plan page and, epic by epic, among the project's work items.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, ChevronDown, Circle, CircleCheck, CircleDot, CirclePause, CircleSlash, GitPullRequest } from 'lucide-react'
import type { SpecWorkPlan, WorkItemStatus, WorkPlanItem, WorkPlanRun, WorkPlanStory, WorkPlanTask } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ItemLink } from '../items/ItemLink'
import { initialsOf } from '../items/model'
import { statusLabel } from '../items/statuses'
import { TicketLink } from '../items/ticket'
import { andMore, NAMED_IN_SENTENCE, someOf } from '../some-of'
import { leftOf, nobodyBuilds, runOf, runWord, waitsForReview } from './build-model'
import { openAtFirst, storyProgress, type Progress } from './model'
import type { TicketAt } from './tickets-model'
import './plan.css'

export interface PlanPlace {
  orgSlug: string
  projectKey: string
}

const STATUS_ICONS: Readonly<Record<WorkItemStatus, typeof Circle>> = { backlog: Circle, ready: Circle, blocked: CirclePause, in_progress: CircleDot, in_review: CircleDot, done: CircleCheck, canceled: CircleSlash }

/** "3 of 5 done", with a bar for the eye. */
export function PlanProgressBar({ progress }: { progress: Progress }) {
  const { t } = useTranslation()
  return (
    <span className="plan-progress" data-plan-progress={progress.state}>
      <i aria-hidden="true"><i style={{ inlineSize: `${progress.of === 0 ? 0 : Math.round((progress.done / progress.of) * 100)}%` }} /></i>
      {t('specs.plan.doneOf', { done: progress.done, count: progress.of })}
    </span>
  )
}

/** The tickets of an epic, a story or a task, each a link to its tracker. */
export function PlanTickets({ tickets }: { tickets: readonly TicketAt[] }) {
  const { t } = useTranslation()
  if (tickets.length === 0) return null
  return <span className="plan-tickets">{tickets.map(ticket => <TicketLink key={ticket.url} ticket={ticket}><span className="sr-only">{t('specs.plan.ticket')} </span>{ticket.key}</TicketLink>)}</span>
}

type TicketsOf = NonNullable<WorkPlanTreeProps['ticketsOf']>
const NO_TICKETS: TicketsOf = () => []

function Task({ task, place, ticketsOf }: { task: WorkPlanTask; place: PlanPlace; ticketsOf: TicketsOf }) {
  const { t } = useTranslation()
  const { item } = task
  const Icon = item ? STATUS_ICONS[item.status] : Circle
  const notes = [
    task.under && t('specs.plan.partOf', { step: `${/^\d/.test(task.under.id) ? `${task.under.id}. ` : ''}${task.under.title}` }),
    task.optional && t('specs.plan.optional'),
    task.line === null && t('specs.plan.noLine'),
  ].filter((note): note is string => !!note)
  return (
    <li data-plan-task={task.id} data-status={item?.status ?? 'none'}>
      <Icon aria-hidden="true" size={18} strokeWidth={1.8} />
      <div>
        <p>
          <span className="plan-kind">{t('specs.plan.task')}</span>{' '}
          {item ? <ItemLink orgSlug={place.orgSlug} projectKey={place.projectKey} itemKey={item.key}><span {...nameProps(item.title, 300)} /></ItemLink> : <span {...nameProps(task.title, 300)} />}
        </p>
        {notes.length > 0 && <small>{notes.join(' · ')}</small>}
      </div>
      <p className="plan-facts">
        {item && <span className="font-mono">{item.key}</span>}
        {item && <PlanTickets tickets={ticketsOf('task', item.key)} />}
        {item && item.waitsFor.length > 0 && item.status !== 'done' && <span data-plan-waits="">{t('specs.plan.waitsFor', { keys: item.waitsFor.join(', ') })}</span>}
        <span data-plan-status="">{item ? statusLabel(t, item) : t('specs.plan.noItem')}</span>
        {item?.assigneeName && <span className="plan-person" title={item.assigneeName}><span aria-hidden="true">{initialsOf(item.assigneeName)}</span><span className="sr-only">{t('specs.plan.doneBy', { name: item.assigneeName })}</span></span>}
      </p>
    </li>
  )
}

function Tasks({ tasks, place, ticketsOf }: { tasks: readonly WorkPlanTask[]; place: PlanPlace; ticketsOf: TicketsOf }) {
  return <ul className="plan-tasks">{tasks.map(task => <Task key={task.id} task={task} place={place} ticketsOf={ticketsOf} />)}</ul>
}

const RUN_WORDS: Readonly<Record<ReturnType<typeof runWord>, string>> = {
  waits: 'specs.plan.run.waits',
  heldByRuns: 'specs.plan.run.heldByRuns',
  heldByBudget: 'specs.plan.run.heldByBudget',
  starts: 'specs.plan.run.starts',
  works: 'specs.plan.run.works',
  asks: 'specs.plan.run.asks',
}

/** What the agent in the cloud does with the story, or that a person is to look at what is built. The page of the task says the rest. */
function StoryNow({ story, run, alone, place }: { story: WorkPlanStory; run: WorkPlanRun | null; alone: readonly WorkPlanItem[]; place: PlanPlace }) {
  const { t } = useTranslation()
  if (!run && !waitsForReview(story)) return null
  const word = run ? runWord(run) : 'review'
  const key = run ? run.itemKeys[0] : leftOf(story)[0]?.key
  const words = run ? t(RUN_WORDS[runWord(run)], { keys: someOf(run.waitsFor, t), count: run.waitsFor.length }) : t('specs.plan.run.review')
  const Icon = run ? Bot : GitPullRequest
  return (
    <>
      <p className="plan-run" data-plan-run={word}>
        <Icon aria-hidden="true" size={16} strokeWidth={1.7} />
        {key ? <ItemLink orgSlug={place.orgSlug} projectKey={place.projectKey} itemKey={key}>{words}</ItemLink> : words}
      </p>
      {/* #1834: what it waits for belongs to no story and nobody builds it, so the agent would never start */}
      {word === 'waits' && alone.length > 0 && (
        <p className="plan-run" data-plan-run-nobody="">
          {/* one piece of text: the line is a row of pieces, and the keys would stand beside the sentence */}
          <span>
            {t('specs.plan.run.nobody', { count: alone.length })}{' '}
            {alone.slice(0, NAMED_IN_SENTENCE).map((task, n) => <span key={task.key}>{n > 0 && ', '}<ItemLink orgSlug={place.orgSlug} projectKey={place.projectKey} itemKey={task.key}>{task.key}</ItemLink></span>)}{andMore(alone.length, NAMED_IN_SENTENCE, t)}
          </span>
        </p>
      )}
    </>
  )
}

function Story({ story, open, onToggle, place, lead, run, alone, ticketsOf }: { story: WorkPlanStory; open: boolean; onToggle(): void; place: PlanPlace; lead?: ReactNode; run: WorkPlanRun | null; alone: readonly WorkPlanItem[]; ticketsOf: TicketsOf }) {
  const { t } = useTranslation()
  const id = useId()
  const progress = storyProgress(story)
  return (
    <li data-plan-story={story.id} data-not-now={story.notNow || undefined}>
      <div className="plan-story">
        {lead}
        <span className="plan-kind" data-kind="story">{t('specs.plan.story')}</span>
        <div>
          <h3 id={`${id}-name`}>{story.title ? <span {...nameProps(story.title, 300)} /> : t('specs.plan.unnamed', { id: story.id })}</h3>
          <small>
            {[
              story.criteria > 0 ? t('specs.plan.fromWithCriteria', { id: story.id, count: story.criteria }) : t('specs.plan.from', { id: story.id }),
              story.notNow && t('specs.plan.notNow'),
              !story.notNow && story.tasks.length === 0 && t('specs.plan.noTask'),
            ].filter(Boolean).join(' · ')}
          </small>
          <PlanTickets tickets={ticketsOf('story', story.id)} />
          <StoryNow story={story} run={run} alone={alone} place={place} />
        </div>
        {progress && <PlanProgressBar progress={progress} />}
        {story.tasks.length > 0 && (
          <button type="button" aria-expanded={open} aria-controls={`${id}-tasks`} aria-label={t('specs.plan.showTasks', { count: story.tasks.length, story: story.title || story.id })} onClick={onToggle}>
            <ChevronDown aria-hidden="true" size={18} />
          </button>
        )}
      </div>
      <div id={`${id}-tasks`} role="group" aria-labelledby={`${id}-name`} hidden={!open || story.tasks.length === 0}>
        {open && <Tasks tasks={story.tasks} place={place} ticketsOf={ticketsOf} />}
      </div>
    </li>
  )
}

export interface WorkPlanTreeProps {
  plan: SpecWorkPlan
  place: PlanPlace
  /** What stands before a story, such as a box that chooses it. */
  lead?(story: WorkPlanStory): ReactNode
  /** The tickets of a story, by its id, and of a task, by the key of its work item. */
  ticketsOf?(level: 'story' | 'task', of: string): readonly TicketAt[]
}

/** The stories of a plan and the tasks that belong to none; what stands above them is the page's. */
export function WorkPlanTree({ plan, place, lead, ticketsOf = NO_TICKETS }: WorkPlanTreeProps) {
  const { t } = useTranslation()
  const id = useId()
  // what a person opened or closed stays so when the plan is read again
  const [turned, setTurned] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [first] = useState(() => openAtFirst(plan))
  const isOpen = (story: string) => turned.get(story) ?? first.has(story)
  return (
    <div className="plan-tree" data-plan-tree={plan.spec.slug}>
      {plan.stories.length > 0 && (
        <ol>
          {plan.stories.map(story => { const run = runOf(plan, story); return <Story key={story.id} story={story} open={isOpen(story.id)} onToggle={() => setTurned(now => new Map(now).set(story.id, !isOpen(story.id)))} place={place} lead={lead?.(story)} run={run} alone={run ? nobodyBuilds(plan, run.waitsFor) : []} ticketsOf={ticketsOf} /> })}
        </ol>
      )}
      {plan.others.length > 0 && (
        <section aria-labelledby={`${id}-others`} data-plan-others="">
          <h3 id={`${id}-others`}>{t('specs.plan.others')}</h3>
          <Tasks tasks={plan.others} place={place} ticketsOf={ticketsOf} />
        </section>
      )}
    </div>
  )
}
