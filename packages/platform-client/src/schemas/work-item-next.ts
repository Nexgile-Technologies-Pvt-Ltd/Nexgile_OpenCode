/**
 * CWK-8 (#1922): the next work item to build, for the button in the list, the run's page and the agents' tools. The rule is one
 * function of platform-api (`src/specs/work-items/next-rule.ts`); this is what it answers.
 */
import { z } from 'zod'
import { WORK_ITEM_PRIORITIES } from './specs-work-items.ts'

/** Why this one: nothing stands before it in its phase; it is more urgent than what does; or what does cannot start. */
export const WORK_ITEM_NEXT_PLACES = ['first', 'priority', 'free'] as const
export type WorkItemNextPlace = (typeof WORK_ITEM_NEXT_PLACES)[number]

/** What the item that holds the others up waits for. */
export const WORK_ITEM_NEXT_HELD_BY = [
  /** Nothing: it is in another phase and can start. */
  'free',
  /** Somebody has to read its pull request. */
  'review',
  /** Nothing says when it is done. */
  'criteria',
  /** It and others wait for each other. */
  'circle',
  'blocked',
  /** It is somebody else's, who has not begun. */
  'person',
  /** Cowork builds it. */
  'running',
  /** Somebody works on it. */
  'started',
  /** It waits for another project. */
  'elsewhere',
] as const
export type WorkItemNextHeldBy = (typeof WORK_ITEM_NEXT_HELD_BY)[number]

const Named = z.strictObject({ id: z.uuid(), name: z.string() })
const Item = { id: z.uuid(), key: z.string(), title: z.string(), phase: Named.nullable() }

/** The item that can start now. */
export const WorkItemNextItem = z.strictObject({
  ...Item,
  priority: z.enum(WORK_ITEM_PRIORITIES),
  /** It is assigned to whoever asks; else it is nobody's. */
  isMine: z.boolean(),
  place: z.enum(WORK_ITEM_NEXT_PLACES),
  /** What it waited for and is done, the last one first, at most three. */
  after: z.array(z.string()).max(3),
})
export type WorkItemNextItem = z.infer<typeof WorkItemNextItem>

/** Why nothing can start, as the shortest way out: the item to look at. */
export const WorkItemNextWay = z.strictObject({
  ...Item,
  heldBy: z.enum(WORK_ITEM_NEXT_HELD_BY),
  /** Whose it is, where somebody has it; `isMe`: whoever asks. */
  person: z.strictObject({ name: z.string().nullable(), isMe: z.boolean() }).nullable(),
  /** Why it is blocked. */
  reason: z.string().nullable(),
  /** What it waits for in other projects. */
  elsewhere: z.array(z.string()).max(3),
  /** So many items of the phase wait for it. */
  holds: z.number().int().min(0),
  /** Everything else of the phase does. */
  isAll: z.boolean(),
})
export type WorkItemNextWay = z.infer<typeof WorkItemNextWay>

/** `item` null: nothing can start, and `way` says why; both null: nothing is left to do. */
export const WorkItemNext = z.strictObject({ item: WorkItemNextItem.nullable(), way: WorkItemNextWay.nullable() })
export type WorkItemNext = z.infer<typeof WorkItemNext>

export const WORK_ITEM_NEXT_PHASES_MAX = 10

export const WorkItemNextAnswer = z.strictObject({
  next: WorkItemNext,
  /** The same for each phase that work goes on in (null: what has no phase). */
  phases: z.array(z.strictObject({ phaseId: z.uuid().nullable(), next: WorkItemNext })).max(WORK_ITEM_NEXT_PHASES_MAX),
})
export type WorkItemNextAnswer = z.infer<typeof WorkItemNextAnswer>
