/** An action worker for tests: its connection, what its key may offer, and calls that wait for it. */
import { putConnection, type OfferedFunction, type WorkerGrant } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'

export const WORKER_CONNECTION = 'prices'
export const OFFERED: OfferedFunction = { name: 'computeTax', version: '1.2', kind: 'read' }
export const GRANT: WorkerGrant = { connection: WORKER_CONNECTION, functions: ['computeTax', 'book'] }

export const workerConnection = ({ runtime: { store, clock } }: Program, area = 'finance', functions?: Record<string, { secrets: string[] }>): Promise<void> =>
  store.inArea(area, (tx) => putConnection(tx, { name: WORKER_CONNECTION, kind: 'worker', settings: functions ? { functions } : {}, by: 'test', at: clock.now() }))
