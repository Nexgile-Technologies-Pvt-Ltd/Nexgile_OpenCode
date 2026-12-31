/**
 * MCH-2: the line between a workspace and the machines of its threads (under PLT-15's rules for runner routes).
 *
 * GET  /internal/v1/runner/thread-machines         runner.threadMachines       the workspace: its threads' machines
 * POST /internal/v1/runner/thread-machines/start   runner.threadMachineStart   the workspace: a machine for a thread
 * POST /internal/v1/runner/thread-machines/rest    runner.threadMachineRest    the workspace: it sleeps, or its thread is over
 * POST /internal/v1/runner/thread-machines/call    runner.threadMachineCall    the workspace: asks a machine something
 * POST /internal/v1/runner/thread-home             runner.threadHome           the machine: tells its workspace something
 *
 * A machine and its workspace never reach each other: each says what it has to say to the platform, which knows from the credential
 * who speaks and which workspace belongs to which machine, and hands it on over the runner's own line (`machine:thread`, `machine:home`).
 * The platform reads none of it and keeps none of it: what a thread says and does is on the disks of the two machines alone.
 *
 * The person for whom the workspace asks counts with the role that they have in the workspace at that moment: the platform reads it and
 * tells it to the machine, whatever the workspace says.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { Id } from '../schemas/common.ts'
import { ThreadId, ThreadMachine } from '../schemas/thread-machines.ts'
import { PLAIN_RESOURCE_CLASS_NAMES } from '../schemas/workspaces.ts'

export const THREAD_MACHINES_ROUTE = 'thread-machines'
export const THREAD_HOME_ROUTE = 'thread-home'

/** The switch of machines for threads. */
export const THREAD_MACHINES_FLAG = 'cloud.thread_machines'

/** What one message between the two may weigh. A larger one is cut in parts by whoever sends it. */
export const THREAD_LINE_MAX_BYTES = 8 * 1024 * 1024
/** How long the answer may take: the longest that a thread does while somebody waits for it (its app starts, its worktree comes back). */
export const THREAD_LINE_MAX_MS = 330_000

export const RunnerThreadMachines = z.object({
  /** Whether a new thread may get a machine now. */
  isOn: z.boolean(),
  /** How many machines of the organisation may work at once, this workspace included; null: no limit. */
  max: z.number().int().min(0).nullable(),
  /** The sizes that the organisation's plan has, the smallest first, and the workspace's own, which a machine gets when nobody says one. A platform from before says neither. */
  sizes: z.array(z.enum(PLAIN_RESOURCE_CLASS_NAMES)).optional(),
  ownSize: z.enum(PLAIN_RESOURCE_CLASS_NAMES).optional(),
  items: z.array(ThreadMachine.loose()).max(100),
})
export type RunnerThreadMachines = z.infer<typeof RunnerThreadMachines>

/** Null where nobody is behind it, such as a scheduled task: then it counts as the owner of the workspace. */
const Person = Id.nullable()

export const RunnerThreadMachineStart = z.strictObject({
  threadId: ThreadId,
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES).optional(),
  userId: Person,
})
export type RunnerThreadMachineStart = z.infer<typeof RunnerThreadMachineStart>

/** `stop`: it sleeps with its disk. `over`: its thread is over, and its disk goes hours later. `now`: with its disk, at once. */
export const THREAD_MACHINE_RESTS = ['stop', 'over', 'now'] as const
export const RunnerThreadMachineRest = z.strictObject({ machineId: Id, how: z.enum(THREAD_MACHINE_RESTS), userId: Person })
export type RunnerThreadMachineRest = z.infer<typeof RunnerThreadMachineRest>

export const RunnerThreadMachineAnswer = z.object({ machine: ThreadMachine.loose() })
export type RunnerThreadMachineAnswer = z.infer<typeof RunnerThreadMachineAnswer>

const TimeoutMs = z.number().int().min(100).max(THREAD_LINE_MAX_MS)

export const RunnerThreadMachineCall = z.strictObject({
  machineId: Id,
  /** For whom it is done; null: for the thread itself, never what only a person may. */
  userId: Person,
  timeoutMs: TimeoutMs,
  message: z.unknown(),
})
export type RunnerThreadMachineCall = z.infer<typeof RunnerThreadMachineCall>

export const RunnerThreadHome = z.strictObject({
  /** The workspace starts for it when it sleeps, but not one that a person stopped. */
  wake: z.boolean(),
  timeoutMs: TimeoutMs,
  message: z.unknown(),
})
export type RunnerThreadHome = z.infer<typeof RunnerThreadHome>

export const RunnerThreadLineAnswer = z.object({ answer: z.unknown() })
export type RunnerThreadLineAnswer = z.infer<typeof RunnerThreadLineAnswer>

/**
 * `details.reason` of a refusal (409, or 503 for `away`) of `call` and `thread-home`:
 * - `asleep`: whoever should hear it does not run now.
 * - `away`: it runs, and did not answer.
 * - `refused`: it answered with an error; `details.code` is its code and the message its words.
 */
export const THREAD_LINE_REFUSALS = ['asleep', 'away', 'refused'] as const
export type ThreadLineRefusal = (typeof THREAD_LINE_REFUSALS)[number]
