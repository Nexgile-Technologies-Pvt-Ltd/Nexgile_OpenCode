/**
 * The open door in the program (ADK-7): agents that were built with another kit reach the reads and actions of their area through the
 * gateway. This part ends their runs whose time is over, at the start of the program and every minute.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { ActionGateway, Clock } from '@nexgile/agent-runtime/contracts'
import { createDoorHandler, createStoredDoor, type DoorHandler } from '@nexgile/agent-runtime/open-door'
import type { PostgresApprovals } from '@nexgile/agent-runtime/people'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { StoredJournal } from '@nexgile/agent-runtime/runs'
import { listAreas, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import { VERSION } from './version.ts'

const LOOK_EVERY_MS = 60_000

export interface DoorBase {
  store: Store
  record: StoredRunRecord
  gateway: ActionGateway
  approvals: PostgresApprovals
  releases: Pick<StoredReleases, 'load'>
  clock: Clock
  log: Log
}

export interface DoorInProgram {
  door: DoorHandler
  part: Part
}

export function createDoor({ store, record, gateway, approvals, releases, clock, log }: DoorBase): DoorInProgram {
  const journal = new StoredJournal({ store, record, clock })
  const stored = createStoredDoor({ store, gateway, approvals, journal, releases, clock })
  // the words of an error can hold what a request said: the log gets its name and its words as every other error of the program
  const door = createDoorHandler(stored.door, { version: VERSION, onError: (err) => log.warn('door_error', errorWords(err)) })
  const stopped = new AbortController()
  let loop = Promise.resolve()

  const look = async (): Promise<void> => {
    for (const { id } of await store.asAdministrator((tx) => listAreas(tx), 'door.areas')) {
      if (stopped.signal.aborted) return
      // what goes wrong in one area does not stop the others
      try {
        const ended = await stored.endOverdue(id)
        if (ended > 0) log.info('door_runs_overdue', { area: id, runs: ended })
      } catch (err) {
        log.warn('door_runs_not_ended', { area: id, ...errorWords(err) })
      }
    }
  }

  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      await look().catch((err: unknown) => log.warn('door_runs_not_ended', errorWords(err)))
      await pause(clock, LOOK_EVERY_MS, stopped.signal).catch(() => {})
    }
  }

  return {
    door,
    part: {
      name: 'door',
      async start() {
        loop = run()
      },
      async stop() {
        stopped.abort()
        await loop
      },
    },
  }
}
