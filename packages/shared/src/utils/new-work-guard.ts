/**
 * A check the engine runs before it starts new work, so a host can refuse it with a reason.
 *
 * The cloud runner sets it (RUN-09 step 6, `apps/cloud-runner/src/disk-watch.ts`) while its volume is full:
 * the refusal is `DISK_FULL`, and existing sessions keep working so a person can free space. Nothing else
 * sets it, so the desktop starts work as before.
 *
 * Where it is asked: a thread start (`server-core` `threads/coordinator.ts`), and the runner's own check of
 * `sessions:create`. RUN-03's clone asks it with `clone`.
 */

export type NewWorkKind = 'session' | 'thread' | 'clone'

type Guard = (kind: NewWorkKind) => Error | null

let guard: Guard | null = null

/** Install the check (null removes it). */
export function setNewWorkGuard(next: Guard | null): void {
  guard = next
}

/** The error to refuse this kind of new work with, or null to go ahead. A guard that throws refuses. */
export function newWorkRefusal(kind: NewWorkKind): Error | null {
  if (!guard) return null
  try {
    return guard(kind)
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}
