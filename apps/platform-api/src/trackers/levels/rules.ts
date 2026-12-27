/**
 * The levels of a spec's plan in a tracker, as rules without a database and without the tracker: which types a level can
 * become, what is made next, what a new ticket is put under, and what the tickets of the spec and its requirements say.
 *
 * - **The spec is the epic, a requirement a story, a work item a task.** A task of no requirement stands under the epic.
 * - **What is there already is not made again**: a work item that has a ticket keeps it where it is. When the tickets of a
 *   requirement's tasks, or of the whole spec, have one ticket above them, that one is the story, or the epic.
 * - **What is over is not made**: a task that is done or canceled, a requirement whose tasks all are, and one that is
 *   "not now".
 * - **A part of a ticket** (Jira's sub-task) can only be under a story. A task without one becomes an ordinary ticket. In
 *   Jira a ticket that is no part cannot be under a story, which is on the same level, so it goes under the epic;
 *   Azure DevOps puts a task under a story as it is (`nests`).
 */
import type { PlanTicketTypes, TicketLevel, TrackerTypeTarget, WorkItemStatus, WorkItemType } from '@nexgile/platform-client'
import type { ParsedRequirementsMd } from '@nexgile/spec-model/ears'
import type { RequirementItem } from '@nexgile/spec-model/requirement-changes'
import { progressOf } from '@nexgile/spec-model/work-plan'
import type { ResolvedMapping } from '../mapping.ts'
import type { TicketAbove } from '../writer.ts'

export type LevelType = Pick<ResolvedMapping['types'][number], 'id' | 'name' | 'level' | 'to'>
export type LevelOptions = Record<TicketLevel, LevelType[]>

/** What differs between the trackers. */
export interface LevelWords {
  /** The names of the type that holds stories, the best one first. */
  epics: readonly string[]
  /** An ordinary ticket can be put under a story. */
  nests: boolean
}

// ── the types ────────────────────────────────────────────────────────────────

export function levelOptions(types: readonly LevelType[]): LevelOptions {
  const usable = types.filter((t) => t.to !== 'left_out')
  const items = usable.filter((t) => t.level === 'item')
  return { epic: usable.filter((t) => t.level === 'epic'), story: items, task: [...usable.filter((t) => t.level === 'part'), ...items] }
}

const named = (types: readonly LevelType[], names: readonly string[]) => names.flatMap((name) => types.filter((t) => t.name.toLowerCase() === name.toLowerCase()))[0]
const meaning = (types: readonly LevelType[], to: TrackerTypeTarget) => types.find((t) => t.to === to)

export function suggestedTypes(options: LevelOptions, words: LevelWords): PlanTicketTypes {
  const parts = options.task.filter((t) => t.level === 'part')
  const items = options.task.filter((t) => t.level === 'item')
  return {
    epic: (named(options.epic, words.epics) ?? options.epic[0])?.id ?? null,
    story: (named(options.story, ['User Story', 'Story', 'Feature']) ?? meaning(options.story, 'story') ?? options.story[0])?.id ?? null,
    task: (parts[0] ?? named(items, ['Task']) ?? meaning(items, 'task') ?? items[0])?.id ?? null,
  }
}

/** What was chosen last, for each level that still has that type; else the suggestion. */
export function chosenTypes(options: LevelOptions, last: PlanTicketTypes | null, suggested: PlanTicketTypes): PlanTicketTypes {
  const keep = (level: TicketLevel) => (last === null || (last[level] !== null && !options[level].some((t) => t.id === last[level])) ? suggested[level] : last[level])
  return { epic: keep('epic'), story: keep('story'), task: keep('task') }
}

/** The path of what is wrong with a choice, or null. */
export function wrongChoice(options: LevelOptions, chosen: PlanTicketTypes): { path: string; message: string } | null {
  for (const level of ['epic', 'story', 'task'] as const) if (chosen[level] !== null && !options[level].some((t) => t.id === chosen[level])) return { path: `types.${level}`, message: 'must be a type of this level in the project there' }
  if (chosen.epic === null && chosen.story === null && chosen.task === null) return { path: 'types', message: 'must name a type for one level at least' }
  if (chosen.story === null && options.task.find((t) => t.id === chosen.task)?.level === 'part') return { path: 'types.task', message: 'is a part of a story, so stories must be made too' }
  return null
}

/** The type of a task's ticket; `inStory`: its requirement has one. */
export function taskType(options: LevelOptions, chosen: string, type: WorkItemType, inStory: boolean): LevelType | null {
  const picked = options.task.find((t) => t.id === chosen)
  if (!picked || picked.level !== 'part' || inStory) return picked ?? null
  return (type === 'bug' ? meaning(options.story, 'bug') : undefined) ?? named(options.story, ['Task']) ?? meaning(options.story, 'task') ?? options.story[0] ?? null
}

/**
 * The types of which tickets would be made. A task of no requirement gets an ordinary type where the chosen one is a part of a
 * story (`taskType`); as long as the plan has no work items yet, nobody knows whether there will be such a task.
 */
export function typesUsed(levels: LevelsHere, types: PlanTicketTypes, options: LevelOptions): string[] {
  const out = new Set<string>()
  if (types.epic !== null && levels.epic === null) out.add(types.epic)
  if (types.story !== null) out.add(types.story)
  if (types.task !== null) {
    out.add(types.task)
    const none = levels.others.length === 0 && levels.stories.every((s) => s.tasks.length === 0)
    for (const type of none ? (['feature'] as const) : levels.others.filter(isOpen).map((t) => t.type)) {
      const alone = taskType(options, types.task, type, false)
      if (alone) out.add(alone.id)
    }
  }
  return [...out]
}

// ── what is there, and what comes next ───────────────────────────────────────

/** A ticket above the work items. `lost`: the tracker was asked for it and nobody heard the answer yet. */
export interface AboveHere {
  id: string
  key: string
}
export interface TaskHere {
  itemId: string
  key: string
  title: string
  type: WorkItemType
  status: WorkItemStatus
  /** Of this tracker or of another one. */
  ticket: { key: string; url: string } | null
  lost: boolean
}
export interface StoryHere {
  /** The requirement. */
  id: string
  title: string
  notNow: boolean
  ticket: AboveHere | null
  lost: boolean
  tasks: TaskHere[]
}
export interface LevelsHere {
  epic: AboveHere | null
  lost: boolean
  stories: StoryHere[]
  others: TaskHere[]
}

export type Next = { level: 'epic' } | { level: 'story'; story: StoryHere } | { level: 'task'; task: TaskHere; story: StoryHere | null }

export const EPIC = 'epic'
/** By which a refusal is remembered. */
export const refOf = (next: Next): string => (next.level === 'epic' ? EPIC : next.level === 'story' ? `story:${next.story.id}` : `task:${next.task.itemId}`)

const isOpen = (task: TaskHere) => task.ticket === null && task.status !== 'done' && task.status !== 'canceled'

/**
 * Every ticket that is still to be made, each after the one it is put under. `waits`: one of them is on its way, or below one
 * that is. `without`: what the tracker refused; what would be below it is left out too.
 */
export function toMake(levels: LevelsHere, types: PlanTicketTypes, without: ReadonlySet<string> = new Set()): { next: Next[]; waits: boolean } {
  const next: Next[] = []
  let waits = false
  if (types.epic !== null && levels.epic === null) {
    if (without.has(EPIC)) return { next, waits }
    if (levels.lost) return { next, waits: true }
    next.push({ level: 'epic' })
  }
  const tasks = (of: readonly TaskHere[], story: StoryHere | null) => {
    if (types.task === null) return
    for (const task of of) {
      const one: Next = { level: 'task', task, story }
      if (!isOpen(task) || without.has(refOf(one))) continue
      if (task.lost) waits = true
      else next.push(one)
    }
  }
  for (const story of levels.stories) {
    if (story.notNow) continue
    if (types.story !== null && story.ticket === null && (story.tasks.length === 0 || story.tasks.some(isOpen))) {
      const one: Next = { level: 'story', story }
      if (without.has(refOf(one))) continue
      if (story.lost) {
        waits = true
        continue
      }
      next.push(one)
    }
    tasks(story.tasks, story)
  }
  tasks(levels.others, null)
  return { next, waits }
}

export type Counts = Record<TicketLevel, number>
export function countsOf(next: readonly Next[]): Counts {
  const out: Counts = { epic: 0, story: 0, task: 0 }
  for (const { level } of next) out[level]++
  return out
}
export const thereOf = (levels: LevelsHere): Counts => ({
  epic: levels.epic ? 1 : 0,
  story: levels.stories.filter((s) => s.ticket).length,
  task: [...levels.stories.flatMap((s) => s.tasks), ...levels.others].filter((t) => t.ticket).length,
})

/** What a new ticket is put under; null: nothing. */
export function aboveOf(next: Next, levels: LevelsHere, type: Pick<LevelType, 'level'>, nests: boolean): TicketAbove | null {
  const epic = levels.epic && { ...levels.epic, epic: true }
  if (next.level !== 'task') return next.level === 'epic' ? null : epic
  return next.story?.ticket && (type.level === 'part' || nests) ? { ...next.story.ticket, epic: false } : epic
}

/** The one ticket above all of these; null: they have none, or several. */
export function commonParent(parents: ReadonlyArray<string | null>): string | null {
  const above = new Set(parents.flatMap((p) => p ?? []))
  return above.size === 1 ? [...above][0]! : null
}

/**
 * Which row is which requirement: the same id and title; else the only one with its title, because the numbers move when
 * requirements are put in another order; else the same id, because somebody wrote another title.
 */
export function rowsOfStories<R extends { storyId: string; title: string }>(rows: readonly R[], stories: ReadonlyArray<{ id: string; title: string }>): Map<string, R> {
  const out = new Map<string, R>()
  const left = new Set(rows)
  const take = (find: (row: R, story: { id: string; title: string }) => boolean, only = false) => {
    for (const story of stories) {
      if (out.has(story.id)) continue
      const found = [...left].filter((row) => find(row, story))
      if (found.length === 0 || (only && found.length > 1)) continue
      out.set(story.id, found[0]!)
      left.delete(found[0]!)
    }
  }
  take((row, story) => row.storyId === story.id && row.title === story.title)
  take((row, story) => story.title !== '' && row.title === story.title, true)
  take((row, story) => row.storyId === story.id)
  return out
}

// ── what the tickets say ─────────────────────────────────────────────────────

const HEADINGS = /#{2,6}\s.*$/s
const blankOrHint = (text: string) => text.trim() === '' || /^<.*>$/s.test(text.trim())
const linked = (words: string, url: string) => `[${words.replace(/[\\[\]]/g, '\\$&')}](${url})`

export function epicText(spec: { title: string; introduction: string }, url: string): string {
  const { introduction } = spec
  return `${blankOrHint(introduction) ? '' : `${introduction.trim()}\n\n`}${linked(`The spec “${spec.title}” in Nexgile`, url)}`
}

/** The user story, what else is written there, and the acceptance criteria. */
export function storyText(requirement: Pick<RequirementItem, 'id' | 'text' | 'criteria'>, parsed: ParsedRequirementsMd['requirements'][number] | undefined, spec: { title: string }, url: string): string {
  const said = (parsed ? [parsed.userStory ?? '', ...parsed.notes] : [requirement.text.replace(HEADINGS, '')]).map((t) => t.trim()).filter((t) => !blankOrHint(t))
  const criteria = requirement.criteria.map((c, i) => `${i + 1}. ${c.text}`)
  return [...said, ...(criteria.length > 0 ? ['**Acceptance criteria**', criteria.join('\n')] : []), linked(`Requirement ${requirement.id} of the spec “${spec.title}” in Nexgile`, url)].join('\n\n')
}

const STAGE: Readonly<Record<WorkItemStatus, 'todo' | 'doing' | 'done'>> = { backlog: 'todo', ready: 'todo', blocked: 'todo', in_progress: 'doing', in_review: 'doing', done: 'done', canceled: 'done' }

/**
 * The status of a story or an epic, by those of its tasks; null: nothing is known, so nothing is said. A ticket that is in the
 * same stage already stays in the status that somebody chose there. `whole` is false while something of it has no task yet.
 */
export function statusOf(statuses: readonly WorkItemStatus[], ticket: WorkItemStatus, whole = true): WorkItemStatus | null {
  const { state, of } = progressOf(statuses)
  if (of === 0) return null
  const stage = state === 'done' && !whole ? 'doing' : state
  if (STAGE[ticket] === stage && ticket !== 'canceled') return ticket
  return stage === 'done' ? 'done' : stage === 'doing' ? 'in_progress' : 'backlog'
}
