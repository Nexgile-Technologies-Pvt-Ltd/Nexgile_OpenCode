/**
 * The levels of a spec's plan as a tree (docs/specs/work-items.md, "Epic, story and task"): the epic, its stories, and under
 * each the tasks with their work items. Shown on the spec's Plan page and, epic by epic, among the project's work items.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Circle, CircleCheck, CircleDot, CirclePause, CircleSlash } from 'lucide-react'
import type { SpecWorkPlan, WorkItemStatus, WorkPlanStory, WorkPlanTask } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { initialsOf } from '../items/model'
import { statusLabel } from '../items/statuses'
import { workItemPath } from '../paths'
import { openAtFirst, storyProgress, type Progress } from './model'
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

function Task({ task, place }: { task: WorkPlanTask; place: PlanPlace }) {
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
          {item ? <ShellLink href={workItemPath(place.orgSlug, place.projectKey, item.key)}><span {...nameProps(item.title, 300)} /></ShellLink> : <span {...nameProps(task.title, 300)} />}
        </p>
        {notes.length > 0 && <small>{notes.join(' · ')}</small>}
      </div>
      <p className="plan-facts">
        {item && <span className="font-mono">{item.key}</span>}
        {item && item.waitsFor.length > 0 && item.status !== 'done' && <span data-plan-waits="">{t('specs.plan.waitsFor', { keys: item.waitsFor.join(', ') })}</span>}
        <span data-plan-status="">{item ? statusLabel(t, item) : t('specs.plan.noItem')}</span>
        {item?.assigneeName && <span className="plan-person" title={item.assigneeName}><span aria-hidden="true">{initialsOf(item.assigneeName)}</span><span className="sr-only">{t('specs.plan.doneBy', { name: item.assigneeName })}</span></span>}
      </p>
    </li>
  )
}

function Tasks({ tasks, place }: { tasks: readonly WorkPlanTask[]; place: PlanPlace }) {
  return <ul className="plan-tasks">{tasks.map(task => <Task key={task.id} task={task} place={place} />)}</ul>
}

function Story({ story, open, onToggle, place, lead }: { story: WorkPlanStory; open: boolean; onToggle(): void; place: PlanPlace; lead?: ReactNode }) {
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
        </div>
        {progress && <PlanProgressBar progress={progress} />}
        {story.tasks.length > 0 && (
          <button type="button" aria-expanded={open} aria-controls={`${id}-tasks`} aria-label={t('specs.plan.showTasks', { count: story.tasks.length, story: story.title || story.id })} onClick={onToggle}>
            <ChevronDown aria-hidden="true" size={18} />
          </button>
        )}
      </div>
      <div id={`${id}-tasks`} role="group" aria-labelledby={`${id}-name`} hidden={!open || story.tasks.length === 0}>
        {open && <Tasks tasks={story.tasks} place={place} />}
      </div>
    </li>
  )
}

export interface WorkPlanTreeProps {
  plan: SpecWorkPlan
  place: PlanPlace
  /** What stands before a story, such as a box that chooses it. */
  lead?(story: WorkPlanStory): ReactNode
}

/** The stories of a plan and the tasks that belong to none; what stands above them is the page's. */
export function WorkPlanTree({ plan, place, lead }: WorkPlanTreeProps) {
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
          {plan.stories.map(story => <Story key={story.id} story={story} open={isOpen(story.id)} onToggle={() => setTurned(now => new Map(now).set(story.id, !isOpen(story.id)))} place={place} lead={lead?.(story)} />)}
        </ol>
      )}
      {plan.others.length > 0 && (
        <section aria-labelledby={`${id}-others`} data-plan-others="">
          <h3 id={`${id}-others`}>{t('specs.plan.others')}</h3>
          <Tasks tasks={plan.others} place={place} />
        </section>
      )}
    </div>
  )
}
