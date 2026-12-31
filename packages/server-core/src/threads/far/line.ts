/** What the platform offers a workspace, and the machine of a thread (MCH-2): the runner gives it (apps/cloud-runner/src/thread-machine.ts), tests make one up. */
import type { ThreadMachineSize, ThreadMachinesOffer } from '@nexgile/shared/threads'
import type { HomeMessage, MachineMessage } from './protocol'

/** A machine as the platform sees it (`ThreadMachine` of packages/platform-client). */
export interface SeenMachine {
  id: string
  threadId: string
  state: 'waiting' | 'copying' | 'starting' | 'running' | 'stopping' | 'stopped' | 'failed' | 'deleting'
  problem: string | null
  size?: ThreadMachineSize
  /** All machines of the organisation work, and it waits for one. */
  line?: { place: number; running: number; max: number | null } | null
}

export interface WorkspaceLine {
  /** `isOn`: a new thread may get a machine. `max`: how many of the organisation's may work at once, this workspace included; null: no limit. */
  machines(): Promise<ThreadMachinesOffer & { isOn: boolean; items: SeenMachine[] }>
  /** A machine for a thread, or the one that it has: it starts, or waits for a place. The same call again does nothing more. */
  start(input: { threadId: string; size?: ThreadMachineSize; userId: string | null }): Promise<SeenMachine>
  /** `stop`: it sleeps. `over`: its thread is over, and its disk goes hours later. `now`: with its disk, at once. */
  rest(machineId: string, how: 'stop' | 'over' | 'now', userId: string | null): Promise<void>
  call(machineId: string, message: MachineMessage, options: { userId: string | null; timeoutMs: number }): Promise<unknown>
}

export interface MachineLine {
  /** `wake`: the workspace starts for it when it sleeps, but not one that a person stopped. */
  home(message: HomeMessage, options: { wake: boolean; timeoutMs: number }): Promise<unknown>
}

/**
 * - `asleep`: whoever should hear it does not run.
 * - `away`: it runs and did not answer, or the platform did not.
 * - `refused`: it answered with an error, whose code and words these are.
 * - `not_offered`: no machine for this thread, now and later: the switch is off, the plan has none, the person may not.
 */
export class LineError extends Error {
  constructor(readonly reason: 'asleep' | 'away' | 'refused' | 'not_offered', message: string, readonly code?: string) {
    super(message)
    this.name = 'LineError'
  }
}

export const lineReason = (error: unknown): LineError['reason'] => (error instanceof LineError ? error.reason : 'away')
