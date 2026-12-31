/** MCH-1: the machine of a thread as the platform answers it, for the unit tests. */
import type { ThreadMachine, ThreadMachineLoad } from '@nexgile/platform-client'

const GIB = 1024 ** 3
let next = 0
export const machineId = (): string => `00000000-0000-4000-8000-${(++next).toString(16).padStart(12, 'e0')}`

export const machine = (over: Partial<ThreadMachine> = {}): ThreadMachine => ({
  id: machineId(), threadId: 'thr_voucher', state: 'running', problem: null, retryAt: null, resourceClass: 'medium', cpus: 2, memoryMiB: 4096, diskGiB: 20, line: null, readySeconds: 21,
  ranSeconds: 300, costMicroUsd: 40_000, startedBy: null, createdAt: '2026-12-30T10:00:00.000Z', overAt: null, deleteAt: null, isKept: false, canChange: true, ...over,
})
export const load = (over: Partial<ThreadMachineLoad> = {}): ThreadMachineLoad => ({ cpuPercent: 71, memoryBytes: 2.9 * GIB, memoryMaxBytes: 4 * GIB, diskBytes: 6.1 * GIB, diskMaxBytes: 20 * GIB, ...over })
export const line = (over: Partial<NonNullable<ThreadMachine['line']>> = {}): NonNullable<ThreadMachine['line']> => ({ id: '00000000-0000-4000-8000-0000000000aa', place: 1, waiting: 2, aboutSeconds: 360, running: 3, max: 3, ...over })
