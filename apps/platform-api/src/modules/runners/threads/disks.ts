/**
 * What the reconciler asks about the machine of a thread (MCH-1): what its disk is made from, how long it may be tried, and
 * what is written down on the way. Only rows and one job; `copies.ts` takes the copies.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { ThreadMachineProblem } from '@nexgile/platform-client'
import type { WorkspaceRow } from '../store.ts'
import { VolumeCopyError } from '../volume-copies.ts'
import { copyRow, insertCopy, lockCopies, openCopy, setThreadMachine, threadMachine } from './store.ts'

/** Takes one copy of a workspace's disk (`copies.ts`), payload `{ copy_id }`. */
export const COPY_JOB = 'runner.thread_copy'
/** Looks after everything that no job was queued for: machines and copies that go, and what a worker left behind (`machines.ts`). */
export const THREADS_JOB = 'runner.threads'
/** What is not there now may be there in a while: a thread's machine is tried so long before it gives up. */
export const THREAD_START_LIMIT_MS = 30 * 60_000
/** A runner that finds no copy on its disk, or cannot tell, ends with this before it does anything (apps/cloud-runner EXIT_CONFIG). */
export const NOT_A_COPY_EXIT = 78

type Queue = Pick<JobQueue, 'enqueue'>

export type Disk =
  /** The copy is being taken: the reconciler hears of it when it is done. */
  | { state: 'waiting' }
  /** Take the next step now: no lock of the copies is held while a provider works. */
  | { state: 'again' }
  | { state: 'ready'; copyRef: string }
  | { state: 'failed'; problem: ThreadMachineProblem }

export async function queueCopy(queue: Queue, tx: OrgTx, copyId: string, runAt?: Date): Promise<void> {
  await queue.enqueue({ kind: COPY_JOB, payload: { copy_id: copyId }, maxAttempts: 3, ...(runAt && { runAt }), dedupeKey: `${COPY_JOB}:${copyId}:${Bun.randomUUIDv7()}` }, tx)
}

/**
 * The copy that the disk of this machine is made from. One that others wait for is shared while its moment has not come: so
 * a thread finds everything that was on the disk when its machine was free for it, and twenty threads need one copy.
 */
export async function diskFor(tx: OrgTx, queue: Queue, ws: Pick<WorkspaceRow, 'id' | 'threadOf'>, at: Date): Promise<Disk> {
  const parentId = ws.threadOf!
  const attached = async () => {
    const id = (await threadMachine(tx, ws.id))?.copyId
    return id ? copyRow(tx, id) : null
  }
  // It stays as long as this machine should run and has no disk (`copyIsNeeded`).
  const taken = await attached()
  if (taken?.state === 'ready') return { state: 'ready', copyRef: taken.copyRef! }
  await lockCopies(tx, parentId)
  let copy = await attached()
  if (!copy || copy.state === 'deleting') {
    copy = await openCopy(tx, parentId)
    if (!copy) {
      copy = await insertCopy(tx, parentId, at)
      await queueCopy(queue, tx, copy.id)
    }
    await setThreadMachine(tx, ws.id, { copyId: copy.id })
  }
  if (copy.state === 'ready') return { state: 'again' }
  return copy.state === 'failed' ? { state: 'failed', problem: copy.problem ?? 'copy_failed' } : { state: 'waiting' }
}

/** There is a free machine for the thread: another try from the beginning, with another copy. */
export async function threadBegins(tx: OrgTx, workspaceId: string, at: Date): Promise<void> {
  await setThreadMachine(tx, workspaceId, { copyId: null, problem: null, beganAt: at })
}

/** The host does not have the copy any more: the next step gets another one. */
export const copyIsLost = (error: unknown): boolean => causeOf(error) instanceof VolumeCopyError && (causeOf(error) as VolumeCopyError).code === 'copy_missing'

const causeOf = (error: unknown): unknown => (error instanceof Error && error.cause !== undefined ? error.cause : error)

/** Whether a provider says that it has no place for the machine or its disk now, in the words of each one. */
export function hasNoRoom(error: unknown): boolean {
  const cause = causeOf(error)
  if (cause instanceof VolumeCopyError) return cause.code === 'no_space'
  if ((cause as { code?: unknown } | null)?.code === 'quota') return true
  return /no space left|insufficient (cpu|memory|resources|capacity|ephemeral)|not enough (memory|cpu|space|capacity)|cannot allocate memory|no capacity|out of capacity/i.test(cause instanceof Error ? cause.message : String(cause))
}
