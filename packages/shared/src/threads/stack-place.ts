/**
 * PRQ-10: what the record of a thread and the chat of a workstream keep about a stack of pull requests. The rules are in `stacks.ts`.
 *
 * Pure and browser-safe, and apart from the rules because `types.ts` needs it.
 */
import { z } from 'zod'

const text = z.string().min(1)
const commit = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)

/** How the part below came into the branch that it goes into, or what a person decided about one that was closed. */
export const STACK_LANDINGS = ['merge', 'squash', 'rebase', 'along', 'without'] as const
export type StackLanding = (typeof STACK_LANDINGS)[number]

/** Lines of a part's own change: what it adds to the part below it. */
export const stackSizeSchema = z.object({ added: z.number().int().nonnegative(), removed: z.number().int().nonnegative() })
export type StackSize = z.infer<typeof stackSizeSchema>

export const stackPlaceSchema = z.object({
  /** The thread whose branch this one stands on. The lowest part has none. */
  on: text.optional(),
  /** The newest commit of the branch below that this branch holds: its own change counts from there. */
  holds: commit.optional(),
  /** Of a branch that was taken apart: the commit that its own branch begins with. */
  start: commit.optional(),
  /** What was below has landed, or a person let go of it: this branch stands on `base` now (`origin/main`). */
  landed: z.object({ base: text, how: z.enum(STACK_LANDINGS), at: text }).optional(),
  /**
   * A move away from the part below that has begun: onto `base`, or onto the part `on`. It is done once the branch has `commit`, which is absent while nobody
   * worked out where to. One that was cut off goes on from here.
   */
  moving: z.object({ base: text.optional(), on: text.optional(), commit: commit.optional(), how: z.enum(STACK_LANDINGS), at: text }).optional(),
  /** Its worktree goes from one commit to the next. `remote`: what the Git server had of a branch that was written anew. Noted before, so that nothing half done stays. */
  work: z.object({ from: commit, to: commit, remote: commit.optional() }).optional(),
  /** What the app pushed there last, where checks run on it: **Merge when ready** waits until those of this commit have begun. */
  pushed: z.object({ commit, at: text }).optional(),
  /** What its thread was asked to take in: `commit`, which brings `onto`. With `files` it conflicts in them; without, a push is asked about first. */
  conflict: z.object({ commit: text, onto: commit, files: z.array(z.string()).max(200), at: text, isTold: z.literal(true).optional() }).optional(),
  /** The part below has all of it: nothing of its own is left. */
  isEmpty: z.literal(true).optional(),
  /** The branch its pull request goes into at the Git host, where that is neither a part of this stack nor the branch the stack goes into: nobody touches it. */
  elsewhere: z.string().optional(),
  /** Its host closed its pull request because the branch below was deleted, with no merge. */
  isClosedWithBase: z.literal(true).optional(),
  /** What keeps it from being brought up to date, as Git or the host said it. It is tried again. */
  problem: z.string().optional(),
  size: stackSizeSchema.optional(),
})
export type StackPlace = z.infer<typeof stackPlaceSchema>

export const STACK_NEWS = ['moved', 'updated', 'conflict', 'closed_below', 'empty', 'elsewhere', 'reopened', 'let_go', 'merging', 'merge_stopped'] as const

/** What happened to a part, for the line in the chat. Requests as their host writes them: `#221`, `!221`. */
export const stackNewsSchema = z.object({
  what: z.enum(STACK_NEWS),
  request: z.string().optional(),
  below: z.string().optional(),
  how: z.enum(STACK_LANDINGS).optional(),
  onto: z.string().optional(),
  files: z.array(z.string()).max(20).optional(),
  count: z.number().int().optional(),
  by: z.string().optional(),
  /** What the line is about, so that a run that was cut off does not say it twice. */
  key: z.string().optional(),
})
export type StackNews = z.infer<typeof stackNewsSchema>

/** What a Plan card of a stack has beside its threads. */
export const plannedStackSchema = z.object({
  /** The large branch that its parts were made from, and that they are together, as Git says. */
  source: z.object({
    branch: text,
    /** The branch that it was going into. */
    base: text,
    commit,
    /** Where it left its base: the lowest part begins there. */
    from: commit,
    tree: commit,
    files: z.number().int().nonnegative(),
    size: stackSizeSchema,
  }).optional(),
  /** The repository's folder, where the workstream has several. */
  repository: text.optional(),
  /** The thread that the lowest part of the card stands on, where the stack goes on from one that is there already. */
  on: text.optional(),
})
export type PlannedStack = z.infer<typeof plannedStackSchema>
