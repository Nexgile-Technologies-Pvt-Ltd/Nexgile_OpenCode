/** How runs begin in the program (RTM-7), and the part that brings each of them to the engine. */
import type { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import type { HarmDesk, HidesInName } from '@nexgile/agent-runtime/content-checks'
import type { Clock, ContentChecks } from '@nexgile/agent-runtime/contracts'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { Repeats } from '@nexgile/agent-runtime/repeats'
import type { Store } from '@nexgile/agent-runtime/store'
import { AppAsker, type AppAskerOptions, AppEventDoor, type AppEventDoorOptions, EventDoor, type EventDoorOptions, Schedules, type SchedulesOptions, StartKeeper, Starts, type StartsOptions } from '@nexgile/agent-runtime/triggers'
import { type ConnectionsNow, headersPassedOn } from './connectors-part.ts'
import type { FileDesk } from './files-part.ts'
import type { Workflows } from './interpreter-part.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface StartsBase {
  settings: Pick<Settings, 'areas' | 'development' | 'encryptionKeys'>
  connectionsNow: ConnectionsNow
  store: Store
  record: StoredRunRecord
  releases: StartsOptions['releases']
  content: ContentChecks
  hidesInName: HidesInName
  harm: HarmDesk
  engine: PostgresEngine
  workflows: Pick<Workflows, 'cancel'>
  stops: SchedulesOptions['stops']
  files: FileDesk
  secretsOf: EventDoorOptions['secretsOf']
  /** What the ready connections tell, when they are asked and by themselves. */
  apps: Pick<AppAskerOptions, 'happened' | 'lookAtAccount' | 'whyNotApp'> & Pick<AppEventDoorOptions, 'read'>
  /** Nobody asks a system in the tests of a package, where a test says what begins, and while a recording is played. */
  asks: boolean
  budgets: BudgetDesk
  clock: Clock
  log: Log
  onNew?: StartsOptions['onNew']
}

/** How a run gets to the engine whose rows are written, and how the keeper hears of one that has to wait for another. */
export type StartLine = Pick<StartsOptions, 'onReady' | 'onWaits'>

export function createStarts({ settings, connectionsNow, store, record, releases, content, hidesInName, harm, engine, workflows, stops, files, secretsOf, apps, asks, budgets, clock, log, onNew }: StartsBase): { part: Part; starts: Starts; repeats: Repeats; line: StartLine; eventDoor: EventDoor; appAsker: AppAsker; appEventDoor: AppEventDoor } {
  const isTest = settings.development !== null
  const keeper = new StartKeeper({ store, engine, clock, log, isTest, budgets, cancel: (run) => workflows.cancel(run), startSchedules: (areaId) => schedules.startDue(areaId), openAnswers: () => starts.openAnswers })
  const stopped = new AbortController()
  let loops: Array<Promise<void>> = []
  const line: StartLine = {
    // While the program stops, the engine takes nothing. The next program finds what was written down
    onReady: (start) => void (stopped.signal.aborted || keeper.give(start)),
    onWaits: () => keeper.wake(),
  }
  const starts = new Starts({
    store,
    releases,
    content,
    hidesInName,
    harm,
    keys: settings.encryptionKeys,
    clock,
    files,
    passesOn: headersPassedOn(connectionsNow),
    ...line,
    budgets,
    isTest,
    onNew,
  })
  const schedules = new Schedules({ store, clock, starts, stops, log })
  const appAsker = new AppAsker({ store, clock, starts, stops, happened: apps.happened, lookAtAccount: apps.lookAtAccount, ...(apps.whyNotApp && { whyNotApp: apps.whyNotApp }), log })
  return {
    starts,
    repeats: new Repeats({ store, record, releases, content, clock, budgets, isTest, ...line }),
    appAsker,
    appEventDoor: new AppEventDoor({ store, clock, starts, asker: appAsker, read: apps.read }),
    line,
    eventDoor: new EventDoor({ store, clock, starts, secretsOf }),
    part: {
      name: 'starts',
      start: async () => {
        loops = [keeper.run(stopped.signal), ...(asks ? [appAsker.run(stopped.signal)] : [])]
      },
      stop: async () => {
        stopped.abort()
        await Promise.all([...loops, keeper.idle()])
      },
    },
  }
}
