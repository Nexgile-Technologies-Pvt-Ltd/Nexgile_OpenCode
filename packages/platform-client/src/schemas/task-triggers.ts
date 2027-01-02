/**
 * AUT-2: what starts a task of a Cowork workspace besides its schedule, its address and an event of GitHub: something that happens in a project of
 * Specs, a push to a repository, an alarm, a ticket of a tracker, a message in a channel of a chat program, or a watched number of the company map. Every one of them stands in `trigger-catalogue.ts`. A task has up to ten.
 * Behind `cloud.task_starts`; the guide is docs/cloud/start-a-task.md.
 *
 * GET    …/workspaces/:workspaceId/tasks/:taskId/triggers/offer         tasks.triggers.offer    workspace.tasks.manage
 * GET    …/workspaces/:workspaceId/tasks/:taskId/triggers/choices       tasks.triggers.choices  workspace.tasks.manage
 * POST   …/workspaces/:workspaceId/tasks/:taskId/triggers/try           tasks.triggers.try      workspace.tasks.manage (starts nothing, changes nothing)
 * POST   …/workspaces/:workspaceId/tasks/:taskId/triggers               tasks.triggers.add      workspace.tasks.manage (201; Idempotency-Key)
 * PATCH  …/workspaces/:workspaceId/tasks/:taskId/triggers/:triggerId    tasks.triggers.update   workspace.tasks.manage
 * DELETE …/workspaces/:workspaceId/tasks/:taskId/triggers/:triggerId    tasks.triggers.remove   workspace.tasks.manage
 *
 * - A trigger hears for the person who made it: what they may not open in Specs starts nothing, and is offered to nobody who may not open it.
 *   Their rights are looked at when it is made and again at each event.
 * - One thing that happens starts a task once, however many of its triggers match. The run says which one, and which filters matched.
 * - It lives on the platform, not in a file of the workspace: nobody makes a task listen to a project by editing a file.
 */
import { z } from 'zod'
import { AutomationTrigger, AUTOMATION_LIMITS } from '../automations.ts'
import { defineRoute } from '../define.ts'
import {
  filterProblem, GIT_PLACES, isRepositoryEventType, REPOSITORY_EVENT_FIELDS, REPOSITORY_EVENT_TYPES, REPOSITORY_FILTER_OPS, REPOSITORY_FILTERS_MAX, type RepositoryEventType,
} from '../repository-events.ts'
import { TRIGGER_CATALOGUE, triggersOf, TRIGGER_SYSTEMS, type TriggerType } from '../trigger-catalogue.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { ALARM_TOOLS } from './specs-feedback-alarms.ts'

export const TASK_TRIGGER_LIMITS = {
  /** Triggers of one task. */
  perTask: 10,
  /** Values of one filter, and the characters of one. */
  values: 20,
  valueChars: 200,
  /** Choices that one question brings at most; a search finds the others. */
  choices: 50,
  /** Runs that the same ticket, document or work item starts of a task within an hour at most: more of them are a loop. */
  sameInAnHour: 10,
  /** The deepest chain of tasks and automations that start one another. */
  chain: AUTOMATION_LIMITS.maxChainDepth,
} as const

/** The triggers that stand on the platform: the others are the task's own settings. */
const OWN: readonly TriggerType[] = ['schedule', 'once', 'address', 'github_event']
export const TASK_TRIGGER_TYPES = triggersOf('cowork').filter((type) => !OWN.includes(type)) as TaskTriggerType[]

/** A word or a few of a filter: compared without regard to capital letters. */
const Value = z.string().trim().min(1).max(TASK_TRIGGER_LIMITS.valueChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Values = z
  .array(Value)
  .min(1)
  .max(TASK_TRIGGER_LIMITS.values)
  .refine((v) => new Set(v.map((one) => one.toLowerCase())).size === v.length, { message: 'names one value twice' })
const Words = Values.optional()

type SpecsTrigger = z.output<typeof AutomationTrigger>
/** The triggers of Specs that name nothing but their project. */
type InProject = Exclude<SpecsTrigger, { type: 'schedule' | 'once' | 'code_push' | 'work_item_labeled' }>
type Labeled = Omit<Extract<SpecsTrigger, { type: 'work_item_labeled' }>, 'startedBy'>
type Push = Extract<SpecsTrigger, { type: 'code_push' }>

const AlarmTrigger = z.strictObject({
  type: z.literal('alarm'),
  /** The project whose address the alarms come to. */
  projectId: Id,
  tools: z.array(z.enum(ALARM_TOOLS)).min(1).max(ALARM_TOOLS.length).optional(),
  severities: Values.optional(),
  services: Values.optional(),
  environments: Values.optional(),
  /** One of them stands in the alarm's title or text. */
  words: Words,
  /** Not when the same alarm comes back after it was over. */
  onlyNew: z.boolean().optional(),
})
const ofTicket = { trackerId: Id, /** The types of the tracker, by their names: `Bug`. */ types: Values.optional(), /** One of them stands in the ticket's title or text. */ words: Words }
const TicketLabeled = z.strictObject({ type: z.literal('ticket_labeled'), labels: Values, ...ofTicket })
/** `people`: to one of them, by the name in the tracker; left out: to anybody. */
const TicketAssigned = z.strictObject({ type: z.literal('ticket_assigned'), people: Values.optional(), ...ofTicket })
const TicketStatus = z.strictObject({ type: z.literal('ticket_status'), to: Values, from: Values.optional(), ...ofTicket })

/** The name of an emoji as a chat program gives it (`:bug:`), without its colons and the colour of its skin. */
const Mark = Value.overwrite((name) => name.replace(/^:+|:+$/g, '').split('::')[0]!.toLowerCase()).refine((name) => /^[\p{L}\p{M}\p{N}_+'.-]+$/u.test(name), { message: 'is not the name of an emoji, such as bug or eyes' })
/** `roomId`: a channel in which the bot is, as the settings of the chat programs know it. What names the bot is a task by itself, and starts nothing here. */
const ChatMessage = z.strictObject({
  type: z.literal('chat_message'),
  roomId: Id,
  words: Values,
  /** Also what other programs write there, such as one that tells of errors. */
  programs: z.boolean().optional(),
  /** Also answers in a thread. */
  replies: z.boolean().optional(),
})
const ChatMarked = z.strictObject({
  type: z.literal('chat_marked'),
  roomId: Id,
  marks: z.array(Mark).min(1).max(TASK_TRIGGER_LIMITS.values).refine((v) => new Set(v).size === v.length, { message: 'names one value twice' }),
  words: Words,
})
/** USE-6 (#2470): a number of the company map that whoever adds this start watches themselves (`company-map-watched-numbers.ts`). When it starts, and at which value, is said there. */
const NumberWatched = z.strictObject({ type: z.literal('number_watched'), watchId: Id })
/** AUT-3: something happened in a repository. Every filter has to fit. `requireWriteAccess`: only what somebody did who may write to the repository. */
const RepositoryFilterSchema = z.strictObject({
  field: z.enum(REPOSITORY_EVENT_FIELDS),
  op: z.enum(REPOSITORY_FILTER_OPS),
  value: z.string().trim().min(1).max(500).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
})
const RepositoryTrigger = z.strictObject({
  type: z.enum(REPOSITORY_EVENT_TYPES),
  repositoryId: Id,
  filters: z.array(RepositoryFilterSchema).max(REPOSITORY_FILTERS_MAX),
  requireWriteAccess: z.boolean(),
})
type RepositoryTriggerFields = Omit<z.output<typeof RepositoryTrigger>, 'type'>

/** In its project, with the settings that it has in Specs. */
export type TaskTrigger =
  | (InProject & { projectId: string })
  | (Labeled & { projectId: string })
  /** `projectId`: only for `linkedFilesOnly` and the branches of releases, which a project knows. */
  | (Push & { projectId?: string | undefined })
  | z.output<typeof AlarmTrigger>
  | z.output<typeof ChatMessage>
  | z.output<typeof ChatMarked>
  | z.output<typeof NumberWatched>
  | z.output<typeof TicketLabeled>
  | z.output<typeof TicketAssigned>
  | z.output<typeof TicketStatus>
  | { [T in RepositoryEventType]: RepositoryTriggerFields & { type: T } }[RepositoryEventType]
export type TaskTriggerType = TaskTrigger['type']
export type TaskTriggerOf<T extends TaskTriggerType> = Extract<TaskTrigger, { type: T }>

const OF_THE_TASK: readonly string[] = ['schedule', 'once']
const options = AutomationTrigger.options
  .filter((option) => !OF_THE_TASK.includes(option.shape.type.value))
  .map((option): z.ZodObject => {
    // who may put a label on is asked by an automation that builds the item; a run of a task has the rights of whoever made the trigger
    const { startedBy: _, ...shape } = option.shape as z.ZodRawShape & { startedBy?: unknown }
    return z.strictObject({ ...(shape as z.ZodRawShape), projectId: option.shape.type.value === 'code_push' ? Id.optional() : Id })
  })
type Union = z.ZodDiscriminatedUnion<[typeof AlarmTrigger, typeof TicketLabeled], 'type'>
export const TaskTrigger = z
  .discriminatedUnion('type', [...options, ChatMessage, ChatMarked, NumberWatched, AlarmTrigger, TicketLabeled, TicketAssigned, TicketStatus, RepositoryTrigger] as unknown as Union['options'])
  .superRefine((trigger, ctx) => {
    const push = trigger as unknown as TaskTrigger
    if (push.type === 'code_push' && !push.projectId && (push.linkedFilesOnly || push.releaseBranches?.ofReleases)) {
      ctx.addIssue({ code: 'custom', path: ['projectId'], message: 'is needed: the linked files and the branches of releases are those of a project of Specs' })
    }
    const event = trigger as unknown as TaskTrigger
    if (isRepositoryTrigger(event)) {
      for (const [i, filter] of event.filters.entries()) {
        const problem = filterProblem(event.type, filter)
        if (problem) ctx.addIssue({ code: 'custom', path: ['filters', i, problem], message: FILTER_PROBLEMS[problem] })
      }
    }
  }) as unknown as z.ZodType<TaskTrigger>

const FILTER_PROBLEMS = { field: 'is no field of this event', op: 'is no way to compare this field', value: 'holds nothing that this field can have' } as const
export type TaskRepositoryTrigger = TaskTriggerOf<RepositoryEventType>
export const isRepositoryTrigger = (trigger: TaskTrigger): trigger is TaskRepositoryTrigger => isRepositoryEventType(trigger.type)

/** A filter that matched, or did not: `found` is what the event had there. */
export const TaskTriggerCheck = z.strictObject({
  /** One of the catalogue's `filters`. */
  filter: z.string().max(64),
  found: z.array(z.string().max(TASK_TRIGGER_LIMITS.valueChars)).max(TASK_TRIGGER_LIMITS.values),
})
export type TaskTriggerCheck = z.infer<typeof TaskTriggerCheck>

/**
 * Why a trigger starts nothing now: the project, the repository or the tracker is gone (`gone`), whoever made it may not open it any more (`rights`)
 * or has left (`maker_left`), it is not connected any more (`not_connected`), the tracker or the chat program is paused (`paused`), or the operator
 * or the organisation switched it off (`off`). Of a channel also: the account of whoever made it is not connected there (`not_linked`), and the app
 * lacks a right that it needs to hear (`missing_right`).
 */
export const TASK_TRIGGER_PROBLEMS = ['gone', 'rights', 'maker_left', 'not_connected', 'paused', 'off', 'not_linked', 'missing_right'] as const
export type TaskTriggerProblem = (typeof TASK_TRIGGER_PROBLEMS)[number]

/** What it listens to, by name; null for a person who may not open it. `about`: the names of the ids in the trigger's filters. */
export const TaskTriggerSource = z.strictObject({
  name: z.string().max(300),
  /** The project of Specs, where that is not the source itself. */
  project: z.string().max(300).nullable(),
  system: z.enum(TRIGGER_SYSTEMS).nullable(),
  /** AUT-3: of a repository, the product where it lies. */
  place: z.enum(GIT_PLACES).optional(),
  about: z.record(z.string(), z.string().max(300)),
})
export type TaskTriggerSource = z.infer<typeof TaskTriggerSource>

/**
 * AUT-3: how the looks at a repository go. `problem`: the host refuses the connection (`about`: the right that it lacks, as the host calls it), does not show it the repository,
 * does not answer, or asks for patience. `missed`: a time that no look covers: what happened then started nothing.
 */
export const TASK_TRIGGER_LOOK_PROBLEMS = ['refused', 'gone', 'away', 'limited'] as const
export const TaskTriggerLook = z.strictObject({
  at: Timestamp.nullable(),
  problem: z.enum(TASK_TRIGGER_LOOK_PROBLEMS).nullable(),
  about: z.string().max(100).nullable(),
  missed: z.strictObject({ from: Timestamp, to: Timestamp }).nullable(),
})
export type TaskTriggerLook = z.infer<typeof TaskTriggerLook>

export const ShownTaskTrigger = z.strictObject({
  id: Id,
  type: z.enum(TASK_TRIGGER_TYPES as [TaskTriggerType, ...TaskTriggerType[]]),
  /** Null for a person who may not open what it listens to: they see that there is one. */
  trigger: TaskTrigger.nullable(),
  enabled: z.boolean(),
  source: TaskTriggerSource.nullable(),
  problem: z.enum(TASK_TRIGGER_PROBLEMS).nullable(),
  /** AUT-3: only of an event of a repository, once somebody looked. */
  look: TaskTriggerLook.optional(),
  madeAt: Timestamp,
  madeBy: z.strictObject({ id: Id, name: z.string().max(300) }).nullable(),
  /** When it last started something. */
  lastUsedAt: Timestamp.nullable(),
  /** Goes up with each change; a change names the one it was made from. */
  version: z.int().min(1),
})
export type ShownTaskTrigger = z.infer<typeof ShownTaskTrigger>

/** Which trigger started a run, and what of it matched. `id`: null for an event that the workspace saw by itself (**Also run on a GitHub event**, AUT-4). */
export const TaskMessageTrigger = z.strictObject({
  id: Id.nullable(),
  type: z.string().max(64),
  /** Its number among the triggers of the task now, from 1; null when it was removed. */
  number: z.int().min(1).nullable(),
  why: z.array(TaskTriggerCheck).max(12),
})
export type TaskMessageTrigger = z.infer<typeof TaskMessageTrigger>

/**
 * `ready`: there is something to listen to. `connect`: nothing is connected yet, and the person may do that. `ask`: somebody else has to.
 * `link`: a chat program is connected, and the person has not connected their own account there.
 */
export const TASK_TRIGGER_OFFERS = ['ready', 'connect', 'ask', 'link'] as const
export const TaskTriggerOffer = z.strictObject({
  type: z.enum(TASK_TRIGGER_TYPES as [TaskTriggerType, ...TaskTriggerType[]]),
  state: z.enum(TASK_TRIGGER_OFFERS),
  /** The systems of a team that are connected, of those that the catalogue names. */
  connected: z.array(z.enum(TRIGGER_SYSTEMS)).max(TRIGGER_SYSTEMS.length),
})
export type TaskTriggerOffer = z.infer<typeof TaskTriggerOffer>
/** `places`: where the repositories of the organisation lie; not every place has every event (`hasEvent`). */
export const TaskTriggerOffers = z.strictObject({ triggers: z.array(TaskTriggerOffer).max(100), left: z.int().min(0), places: z.array(z.enum(GIT_PLACES)).max(GIT_PLACES.length) })
export type TaskTriggerOffers = z.infer<typeof TaskTriggerOffers>

/**
 * What can be chosen: a project of Specs (`projects`; `alarms`: those that take alarms), a repository (with `system`: of this host), a tracker, a channel of a chat program in
 * which the bot is and that the person reads there too (`chat_rooms`; `chat_rooms_marks`: of those that say who marks a message); and in the one that was chosen
 * (`in`) the specs, phases, labels and themes of a project, the labels, statuses, types and people of a tracker, and the severities, services
 * and environments that its alarms had. `watched_numbers`: the numbers of the company map that the person watches, by the id of the watch.
 */
export const TASK_TRIGGER_CHOICES = [
  'projects', 'alarms', 'repositories', 'trackers', 'chat_rooms', 'chat_rooms_marks', 'watched_numbers',
  'specs', 'phases', 'labels', 'themes',
  'ticket_labels', 'ticket_statuses', 'ticket_types', 'ticket_people',
  'severities', 'services', 'environments',
] as const
export type TaskTriggerChoiceOf = (typeof TASK_TRIGGER_CHOICES)[number]
export const TaskTriggerChoice = z.strictObject({
  /** The id, or the word itself. */
  value: z.string().max(300),
  name: z.string().max(300),
  /** Beside it: the project of a tracker, the default branch of a repository, the workspace of a channel. */
  more: z.string().max(300).nullable(),
  system: z.enum(TRIGGER_SYSTEMS).nullable(),
  /** AUT-3: of a repository, the product where it lies. */
  place: z.enum(GIT_PLACES).optional(),
})
export type TaskTriggerChoice = z.infer<typeof TaskTriggerChoice>
export const TaskTriggerChoicesQuery = z.strictObject({ of: z.enum(TASK_TRIGGER_CHOICES), in: Id.optional(), q: z.string().trim().max(200).optional(), system: z.enum(TRIGGER_SYSTEMS).optional() })
export const TaskTriggerChoices = z.strictObject({ choices: z.array(TaskTriggerChoice).max(TASK_TRIGGER_LIMITS.choices), more: z.boolean() })
export type TaskTriggerChoices = z.infer<typeof TaskTriggerChoices>

export const TryTaskTriggerBody = z.strictObject({ trigger: TaskTrigger })
/** What the last event of that kind would have done. Nothing was started. */
export const TaskTriggerTried = z.strictObject({
  /** `event`: it happened, at `at`. `example`: there was none yet, so it is made up. */
  from: z.enum(['event', 'example']),
  at: Timestamp.nullable(),
  title: z.string().max(300),
  /** Whether it would start the task. */
  starts: z.boolean(),
  /** The filters that matched and those that did not. */
  matched: z.array(TaskTriggerCheck).max(12),
  missed: z.array(TaskTriggerCheck).max(12),
  /** What the run would get. */
  fields: z.array(z.strictObject({ name: z.string().max(200), value: z.string().max(4_000) })).max(200),
})
export type TaskTriggerTried = z.infer<typeof TaskTriggerTried>

export const AddTaskTriggerBody = z.strictObject({ trigger: TaskTrigger })
export const UpdateTaskTriggerBody = z.strictObject({ version: z.int().min(1), trigger: TaskTrigger.optional(), enabled: z.boolean().optional() })
export type UpdateTaskTriggerBody = z.infer<typeof UpdateTaskTriggerBody>

const TaskParams = z.strictObject({ orgId: Id, workspaceId: Id, taskId: z.string().min(1).max(100) })
const TriggerParams = TaskParams.extend({ triggerId: Id })
const PATH = '/api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/triggers'
const write = { auth: 'session_or_token', scopes: ['workspaces:write'], scope: 'org' } as const
const One = z.strictObject({ trigger: ShownTaskTrigger })

export const TASK_TRIGGER_ROUTES = {
  'tasks.triggers.offer': defineRoute({ id: 'tasks.triggers.offer', method: 'GET', path: `${PATH}/offer`, params: TaskParams, response: TaskTriggerOffers, ...write }),
  'tasks.triggers.choices': defineRoute({ id: 'tasks.triggers.choices', method: 'GET', path: `${PATH}/choices`, params: TaskParams, query: TaskTriggerChoicesQuery, response: TaskTriggerChoices, ...write }),
  'tasks.triggers.try': defineRoute({
    id: 'tasks.triggers.try', method: 'POST', path: `${PATH}/try`, params: TaskParams, body: TryTaskTriggerBody, response: TaskTriggerTried, ...write,
    idempotency: { refuse: 'It changes nothing, and its answer is about the last event of now.' },
  }),
  'tasks.triggers.add': defineRoute({ id: 'tasks.triggers.add', method: 'POST', path: PATH, params: TaskParams, body: AddTaskTriggerBody, response: One, status: 201, idempotency: 'supported', ...write }),
  'tasks.triggers.update': defineRoute({ id: 'tasks.triggers.update', method: 'PATCH', path: `${PATH}/:triggerId`, params: TriggerParams, body: UpdateTaskTriggerBody, response: One, ...write, idempotency: 'supported' }),
  'tasks.triggers.remove': defineRoute({ id: 'tasks.triggers.remove', method: 'DELETE', path: `${PATH}/:triggerId`, params: TriggerParams, response: z.strictObject({ deleted: z.literal(true) }), ...write, idempotency: 'supported' }),
} as const

/** The filters of a trigger that are set, by the names of the catalogue. */
export function filtersOf(trigger: TaskTrigger): string[] {
  const set = trigger as unknown as Record<string, unknown>
  return TRIGGER_CATALOGUE[trigger.type].filters.filter((name) => {
    const value = set[name]
    return value !== undefined && value !== false && !(Array.isArray(value) && value.length === 0)
  })
}
/** What it listens to: a project of Specs, a repository, a tracker, a channel, or a number that somebody watches. */
export const sourceIdOf = (trigger: TaskTrigger): string => ('trackerId' in trigger ? trigger.trackerId : 'roomId' in trigger ? trigger.roomId : 'watchId' in trigger ? trigger.watchId : 'repositoryId' in trigger ? trigger.repositoryId : trigger.projectId)
