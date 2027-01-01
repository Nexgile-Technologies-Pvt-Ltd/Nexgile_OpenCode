/**
 * The open door in the program (ADK-7): agents that were built with another kit reach the reads and actions of their area through the
 * gateway. This part ends their runs whose time is over, at the start of the program and every minute. And it holds an agent that asks too
 * often: each access key has so many requests in a minute as the settings of its area say.
 */
import type { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import { pause } from '@nexgile/agent-runtime/clock'
import type { HidesInName } from '@nexgile/agent-runtime/content-checks'
import type { ActionGateway, Clock } from '@nexgile/agent-runtime/contracts'
import { createDoorHandler, createStoredDoor, type DoorHandler } from '@nexgile/agent-runtime/open-door'
import type { PostgresApprovals } from '@nexgile/agent-runtime/people'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { StoredJournal } from '@nexgile/agent-runtime/runs'
import { listAreas, type Store, type WholeRoom } from '@nexgile/agent-runtime/store'
import { choicesNow } from './area-settings/connection-choices.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { DoorLimit } from './door-limit.ts'
import { HttpError } from './http/errors.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import { VERSION } from './version.ts'

const LOOK_EVERY_MS = 60_000

export interface DoorBase {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  store: Store
  record: StoredRunRecord
  gateway: ActionGateway
  approvals: PostgresApprovals
  releases: Pick<StoredReleases, 'load'>
  hidesInName: HidesInName
  budgets: BudgetDesk
  classes: Pick<ClassDesk, 'isOn'>
  room?: WholeRoom | undefined
  clock: Clock
  log: Log
}

export interface DoorInProgram {
  /** Answers a request, or throws the answer 429 when the key of the agent has asked too often in this minute. */
  door: DoorHandler
  part: Part
}

export function createDoor({ settings, areaSettings, store, record, gateway, approvals, releases, hidesInName, budgets, classes, room, clock, log }: DoorBase): DoorInProgram {
  const journal = new StoredJournal({ store, record, clock, hasClasses: (areaId) => classes.isOn(areaId) })
  const stored = createStoredDoor({ store, choices: choicesNow(settings, areaSettings), gateway, approvals, journal, releases, keys: settings.encryptionKeys, hidesInName, budgets, room, clock })
  // the words of an error can hold what a request said: the log gets its name and its words as every other error of the program
  const handler = createDoorHandler(stored.door, { version: VERSION, onError: (err) => log.warn('door_error', errorWords(err)) })
  const limit = new DoorLimit(clock)
  const door: DoorHandler = {
    async fetch(request, agent) {
      const most = areaSettings.of(agent.areaId, 'doorRequestsPerMinute')
      // before anything is read or written: a request that is sent back makes no case, no run and no line in a record
      const full = limit.take(agent.keyId, most)
      if (!full) return handler.fetch(request, agent)
      // one line for each key and minute: a line for each request would fill the log as fast as the agent asks
      if (full.first) log.warn('door_too_many_requests', { area: agent.areaId, key: agent.keyId, package: agent.package, agent: agent.agentId, mostInAMinute: most })
      throw new HttpError('too_many', `This access key has sent ${most} requests in this minute. That is the most for one key. Ask again in ${full.seconds} ${full.seconds === 1 ? 'second' : 'seconds'}.`, { reason: 'door_requests', headers: { 'retry-after': String(full.seconds) } })
    },
  }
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
