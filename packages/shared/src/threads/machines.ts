/**
 * Where a thread works (MCH-2, issue #2327): on the machine of its workspace, or on a machine of its own.
 *
 * **Threads work on** is a setting of the workstream (`threadSettings.worksOn`), and the person may choose otherwise for one thread until it
 * starts (`ThreadRecord.worksOn`). A thread that starts on a machine of its own has `ThreadRecord.machine` from then on, for as long as it is
 * there: its chat, its folder, its app and its terminal are on that machine, and the workspace shows what the machine told it.
 *
 * Only a cloud workspace has machines for threads (`cloud.thread_machines`). Elsewhere the setting is hidden, and one that is there anyway
 * is not read.
 *
 * Pure and browser-safe.
 */
import { z } from 'zod'

const isoTime = z.string().refine(value => !Number.isNaN(Date.parse(value)), 'not a time')

/** The sizes of a machine, as the platform calls them (`RESOURCE_CLASS_NAMES` in packages/platform-client, compared by a test). */
export const THREAD_MACHINE_SIZES = ['small', 'medium', 'large'] as const
export type ThreadMachineSize = (typeof THREAD_MACHINE_SIZES)[number]

export const threadWorksOnSchema = z.object({
  /** A machine of its own; false: the machine of the workspace. */
  own: z.boolean(),
  /** Absent: the size of the workspace. */
  size: z.enum(THREAD_MACHINE_SIZES).optional(),
}).strict()
export type ThreadWorksOn = z.infer<typeof threadWorksOnSchema>

export const threadMachineSchema = z.object({
  /** When it was asked for. */
  at: isoTime,
  size: z.enum(THREAD_MACHINE_SIZES).optional(),
  /** The platform's id of the machine; absent until the platform gave one. One that was deleted is not named here any more. */
  id: z.string().min(1).optional(),
  /** Since when the thread itself is there. Until then it waits for its machine, and is Queued. */
  since: isoTime.optional(),
  /** When the workspace last heard from it. */
  heardAt: isoTime.optional(),
  /** The machine does not run: the workspace shows what it heard last, and wakes it for a message. */
  asleep: z.boolean().optional(),
  /** All machines of the organisation work: its place in their line, how many work, and how many may. */
  line: z.object({ place: z.number().int().positive(), running: z.number().int().min(0), max: z.number().int().min(0).nullable() }).optional().catch(undefined),
  /** Why there is no machine for it, in the platform's word (`ThreadMachineProblem`), or `refused` with its words. */
  problem: z.object({ code: z.string().min(1), text: z.string().optional(), at: isoTime }).optional().catch(undefined),
  /** It sleeps, and all that is on it is in the workspace. */
  settled: z.boolean().optional(),
  /** Its last report came with no change in its folder. */
  nothingChanged: z.boolean().optional(),
  /** The work that is in the workspace's repository: the branch, where it left its base, and what was not committed. */
  handedOver: z.object({ at: isoTime, commit: z.string().min(1), base: z.string().min(1).optional(), changes: z.string().min(1).optional() }).optional().catch(undefined),
})
export type ThreadMachineRecord = z.infer<typeof threadMachineSchema>

/** What a workspace may offer its threads. */
export interface ThreadMachinesOffer {
  /** How many machines of the organisation may work at once, the one of the workspace included; null: no limit. */
  max: number | null
  /** The sizes to choose from, and the workspace's own, which a thread gets when nobody chooses. */
  sizes: readonly ThreadMachineSize[]
  ownSize?: ThreadMachineSize
}

/** The most threads that a workstream can let work at once: with machines of their own as many as its organisation may have. */
export function threadsAtOnceMax(usual: number, offer: Pick<ThreadMachinesOffer, 'max'> | undefined, worksOn: ThreadWorksOn): number {
  return worksOn.own ? Math.max(1, Math.min(usual, offer?.max ?? usual)) : usual
}

/** MCH-2: a note that a thread on a machine of its own wrote into the memory of its workstream. A person says whether it stays. */
export const threadMemoryNoteSchema = z.object({ id: z.string().min(1), at: isoTime, heading: z.string(), text: z.string() })
export type ThreadMemoryNote = z.infer<typeof threadMemoryNoteSchema>
export const WANTS_TO_REMEMBER_MAX = 50

type Placed = { machine?: ThreadMachineRecord; worksOn?: ThreadWorksOn; sessionId?: string }

/** Whether a thread works on a machine of its own: what it does happens there, and not in this workspace. */
export function onOwnMachine(thread: Pick<Placed, 'machine'>): thread is { machine: ThreadMachineRecord } {
  return !!thread.machine
}

/** Whether a thread was given a machine and is not there yet: it waits for one, or its machine starts. */
export function waitsForMachine(thread: Placed): boolean {
  return !!thread.machine && !thread.machine.since
}

/** Where a thread will work: as the person chose for it, else as its workstream says. */
export function threadWorksOn(thread: Pick<Placed, 'worksOn'>, workstream: ThreadWorksOn): ThreadWorksOn {
  return thread.worksOn ?? workstream
}

/** Whether the person may still choose where a thread works: it did not start, and has no machine yet. */
export function mayChooseMachine(thread: Placed & { resolvedAt?: string }): boolean {
  return !thread.sessionId && !thread.machine && !thread.resolvedAt
}

/**
 * The fields of a thread's record that its workspace says, whatever its machine says: what the person set in the workspace, and what follows
 * from other threads. `pr` belongs to both: the machine finds it, and the workspace watches it from then on.
 */
export const THREAD_FIELDS_OF_WORKSPACE = [
  'id', 'title', 'fromEntryId', 'askedBy', 'createdAt', 'waitsFor', 'waitFailed', 'labels', 'pinned', 'snoozed', 'color', 'unread', 'resolvedAt', 'resolvedBy',
  'insights', 'attempt', 'workItem', 'cloudTask', 'scheduled', 'outside', 'machine', 'worksOn', 'wantsToRemember', 'movedFromChat', 'movedToFolderAt',
] as const
