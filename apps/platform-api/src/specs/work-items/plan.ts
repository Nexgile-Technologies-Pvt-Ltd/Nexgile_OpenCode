/**
 * The levels of a spec's plan (docs/specs/work-items.md, "Epic, story and task"), worked out on each read from the documents
 * and the items as they are now, so there is no second list that could say something else:
 * - `readWorkPlan` (`specs.workItems.plan`): one spec, its requirements as stories, and under each the tasks of `tasks.md` with
 *   their items. It answers before the plan is approved too, when no task has an item yet. An item that has no line (one whose
 *   line was removed, or one that was just made on the page) stands under its first requirement all the same.
 * - `listEpics` (`specs.workItems.epics`): the specs of a project with how many of their tasks are done, and what is in the
 *   backlog without a spec. An item with items under it is a heading and is not counted; a canceled one is not either.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_PLAN_LIMITS, type SpecWorkPlan, type WorkEpics } from '@nexgile/platform-client'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { withoutCodeSpans } from '@nexgile/spec-model/placeholders'
import { requirementItemsOf } from '@nexgile/spec-model/requirement-changes'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { parseTasksMd } from '@nexgile/spec-model/tasks-md'
import { workPlanOf, type PlanTask } from '@nexgile/spec-model/work-plan'
import type { z } from 'zod'
import { NOTHING_NOT_NOW, notNowOfSpec } from '../scope/not-now.ts'
import { keyOf } from './records.ts'
import { titleOf } from './tasks-doc.ts'

/** The plan without the runs, which are the hand-off's (`activeRunsOfSpec`). */
type Plan = Omit<z.input<typeof SpecWorkPlan>, 'runs'>
type Task = Plan['others'][number]

interface ItemRow {
  id: string
  projectKey: string
  number: number
  title: string
  status: NonNullable<Task['item']>['status']
  statusName: string | null
  type: NonNullable<Task['item']>['type']
  version: number
  assigneeId: string | null
  assigneeName: string | null
  parentId: string | null
  requirementIds: string[] | null
  taskId: string | null
  waitsFor: string[] | null
}

/** The items of a spec, each with the keys of those it waits for that are not finished. */
async function itemsOfSpec(tx: OrgTx, specId: string): Promise<ItemRow[]> {
  return tx.named('specs.work_items.plan_view')<ItemRow>`
    select i.id, p.key as "projectKey", i.number, i.title, i.status, s.name as "statusName", i.type, i.version, i.assignee_user_id as "assigneeId", u.display_name as "assigneeName",
           i.parent_id as "parentId", i.requirement_ids::text[] as "requirementIds", i.task_ref->>'taskId' as "taskId",
           (select array_agg(p.key || '-' || w.number order by w.number)
            from work_item_dependencies d join work_items w on w.org_id = d.org_id and w.id = d.waits_for_id
            where d.org_id = i.org_id and d.item_id = i.id and w.status not in ('done', 'canceled')) as "waitsFor"
    from work_items i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id
      left join spec_work_item_statuses s on s.org_id = i.org_id and s.id = i.status_id
      left join users u on u.id = i.assignee_user_id
    where i.org_id = ${tx.orgId} and i.spec_id = ${specId}
    order by (i.status = 'canceled'), i.number limit ${WORK_PLAN_LIMITS.tasks}`
}

const itemView = (row: ItemRow): NonNullable<Task['item']> => ({
  id: row.id,
  key: keyOf(row),
  title: row.title,
  status: row.status,
  statusName: row.statusName,
  type: row.type,
  version: Number(row.version),
  assigneeId: row.assigneeId,
  assigneeName: row.assigneeName,
  waitsFor: row.waitsFor ?? [],
})

interface Step {
  id: string
  parentId: string | null
  requirements: readonly string[]
  title: string
  line: number | null
  optional: boolean
  item: ItemRow | null
}

/** What the reader of `tasks.md` leaves among a task's other lines. */
const ITEM_LINE = /^_?\s*item\s*:\s*([A-Z0-9]+-\d+)/i

/**
 * The steps of `tasks.md`, each with its item: the one its `_Item:` line names, or the one that was made for it a moment ago.
 * The line of a canceled item is on its way out of the document, so it is no step any more.
 */
function stepsOf(markdown: string, all: readonly ItemRow[]): Step[] {
  const items = all.filter((item) => item.status !== 'canceled')
  const canceled = new Set(all.filter((item) => item.status === 'canceled').map(keyOf))
  const byKey = new Map(items.map((item) => [keyOf(item), item]))
  const byTask = new Map(items.flatMap((item) => (item.taskId ? [[item.taskId, item] as const] : [])))
  const taken = new Set<ItemRow>()
  const steps = parseTasksMd(markdown).tasks.flatMap((task): Step[] => {
    const written = task.details.flatMap((line) => ITEM_LINE.exec(line)?.[1]?.toUpperCase() ?? [])[0]
    if (written !== undefined && canceled.has(written) && task.childIds.length === 0) return []
    const named = written === undefined ? undefined : byKey.get(written)
    // a key that an earlier line has already is no key of this one (tasks-doc.ts's rule)
    const item = named && !taken.has(named) ? named : null
    if (item) taken.add(item)
    return [{ id: task.id, parentId: task.parentId ?? null, requirements: task.requirements, title: titleOf(task), line: task.line + 1, optional: task.optional, item }]
  })
  for (const step of steps) {
    const item = step.item ? undefined : byTask.get(step.id)
    if (item && !taken.has(item) && item.title === step.title) {
      taken.add(item)
      step.item = item
    }
  }
  // items without a line: under the same story by the requirements they name; one with items under it is a heading
  const parents = new Set(items.flatMap((item) => item.parentId ?? []))
  for (const item of items) {
    if (taken.has(item) || parents.has(item.id)) continue
    steps.push({ id: item.id, parentId: null, requirements: item.requirementIds ?? [], title: item.title, line: null, optional: false, item })
  }
  return steps
}

const taskView = ({ step, under }: PlanTask<Step>): Task => ({
  id: step.id,
  title: step.title,
  line: step.line,
  optional: step.optional,
  under: under ? { id: under.id, title: under.title } : null,
  item: step.item ? itemView(step.item) : null,
})

const HINT = /<\p{L}[^<>\n]*>/gu
/** The `<…>` blanks that requirements.md and bugfix.md start with, in every language a project can write in. */
const BLANKS = new Set(SPEC_LANGUAGES.flatMap((language) => [
  ...(buildStarterDocument('requirements', '', undefined, 'feature', undefined, undefined, { language }).match(HINT) ?? []),
  ...(buildStarterDocument('bugfix', '', undefined, 'bugfix', undefined, undefined, { language }).match(HINT) ?? []),
]))
/** What a requirement is called; empty while its line still holds a blank of the starter text. */
const nameOf = (text: string): string => ((withoutCodeSpans(text).match(HINT) ?? []).some((hint) => BLANKS.has(hint)) ? '' : text.slice(0, WORK_PLAN_LIMITS.titleChars))

/** See the file comment; null when the spec is gone. */
export async function readWorkPlan(tx: OrgTx, specId: string, opts: { scope: boolean }): Promise<Plan | null> {
  const [spec] = await tx.named('specs.work_items.plan_spec')<{ id: string; projectId: string; slug: string; title: string; type: 'feature' | 'bugfix' }>`
    select id, project_id as "projectId", slug, title, type from specs where org_id = ${tx.orgId} and id = ${specId} and deleted_at is null`
  if (!spec) return null
  const documents = await tx.named('specs.work_items.plan_documents')<{ id: string; kind: string; markdown: string }>`
    select id, kind, markdown from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind in ('requirements', 'bugfix', 'tasks') and deleted_at is null order by created_at`
  const of = (...kinds: string[]) => documents.find((d) => kinds.includes(d.kind))
  const source = of('requirements', 'bugfix')
  const tasks = of('tasks')
  const notNow = opts.scope ? await notNowOfSpec(tx, specId) : NOTHING_NOT_NOW
  // the behaviour that a bug report describes as it is today (C1) is nothing to build
  const requirements = source ? requirementItemsOf(source.markdown, source.kind).filter((r) => source.kind !== 'bugfix' || !/^C\d/.test(r.id)) : []
  const steps = stepsOf(tasks?.markdown ?? '', await itemsOfSpec(tx, specId))
  const plan = workPlanOf(requirements, steps, spec.slug)
  return {
    spec: { id: spec.id, projectId: spec.projectId, slug: spec.slug, title: spec.title, type: spec.type },
    // one that nobody wrote yet is there only when a task names it
    stories: plan.stories.map(({ requirement, tasks: own }) => ({
      id: requirement.id,
      title: nameOf(requirement.title || requirement.text),
      criteria: requirement.criteria.length,
      notNow: notNow.ids.has(requirement.id),
      tasks: own.slice(0, WORK_PLAN_LIMITS.tasks).map(taskView),
    })).filter((story) => story.title !== '' || story.tasks.length > 0).slice(0, WORK_PLAN_LIMITS.stories),
    others: plan.others.slice(0, WORK_PLAN_LIMITS.tasks).map(taskView),
  }
}

type Epics = z.input<typeof WorkEpics>

/** See the file comment. The specs with open work come first, then the others, each by when they last changed. */
export async function listEpics(tx: OrgTx, projectId: string): Promise<Epics> {
  const rows = await tx.named('specs.work_items.epics')<{ specId: string | null; slug: string | null; title: string | null; type: 'feature' | 'bugfix' | null; todo: number; doing: number; done: number; updated: string | null }>`
    with leaves as (
      select i.spec_id, i.status from work_items i
      where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.status <> 'canceled'
        and not exists (select 1 from work_items c where c.org_id = i.org_id and c.parent_id = i.id and c.status <> 'canceled')),
    counts as (
      select spec_id, (count(*) filter (where status in ('backlog', 'ready', 'blocked')))::int as todo,
             (count(*) filter (where status in ('in_progress', 'in_review')))::int as doing, (count(*) filter (where status = 'done'))::int as done
      from leaves group by spec_id)
    select s.id as "specId", s.slug, s.title, s.type, coalesce(c.todo, 0) as todo, coalesce(c.doing, 0) as doing, coalesce(c.done, 0) as done, s.updated_at::text as updated
    from specs s left join counts c on c.spec_id = s.id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
    union all
    select null, null, null, null, c.todo, c.doing, c.done, null from counts c where c.spec_id is null
    order by updated desc nulls last, "specId"`
  const open = (row: { todo: number; doing: number }) => row.todo + row.doing > 0
  const specs = rows.flatMap(({ specId, slug, title, type, todo, doing, done }) => (specId === null ? [] : [{ specId, slug: slug!, title: title!, type: type!, todo, doing, done }]))
  const alone = rows.find((row) => row.specId === null)
  return {
    epics: [...specs.filter(open), ...specs.filter((row) => !open(row))].slice(0, WORK_PLAN_LIMITS.epics),
    withoutSpec: { todo: alone?.todo ?? 0, doing: alone?.doing ?? 0, done: alone?.done ?? 0 },
  }
}
