/** How runs begin in the program (RTM-7), and the part that brings each of them to the engine. */
import type { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import { eachOf, pause } from '@nexgile/agent-runtime/clock'
import type { HarmDesk, HidesInName, HoldsNotKept } from '@nexgile/agent-runtime/content-checks'
import type { Clock, ContentChecks } from '@nexgile/agent-runtime/contracts'
import { AddressDesk, AddressDoor } from '@nexgile/agent-runtime/event-addresses'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import { StoredAnswers } from '@nexgile/agent-runtime/gateway'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { Repeats } from '@nexgile/agent-runtime/repeats'
import type { AreaSecrets } from '@nexgile/agent-runtime/secrets'
import { RunSeries } from '@nexgile/agent-runtime/series'
import type { Store } from '@nexgile/agent-runtime/store'
import { AppAsker, type AppAskerOptions, AppEventDoor, type AppEventDoorOptions, EventDoor, type EventDoorOptions, ScheduleDesk, Schedules, type SchedulesOptions, SenderDesk, StartKeeper, Starts, type StartsOptions } from '@nexgile/agent-runtime/triggers'
import { choicesNow } from './area-settings/connection-choices.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { type ConnectionsNow, headersPassedOn, whyNoCallIn } from './connectors-part.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { FileDesk } from './files-part.ts'
import { mostOfAnEvent } from './http/event-size.ts'
import type { Workflows } from './interpreter-part.ts'
import { errorWords, type Log } from './log.ts'
import type { PartsInProgram } from './area-settings-part.ts'
import { AfterParts, onParts } from './new-parts/where-on.ts'
import { AREAS_AT_ONCE, type Part } from './parts.ts'
import type { Settings } from './settings.ts'
import type { Whole } from './whole-part.ts'

export interface StartsBase {
  settings: Pick<Settings, 'areas' | 'development' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  newParts: Pick<PartsInProgram, 'rests'>
  connectionsNow: ConnectionsNow
  store: Store
  classes: StartsOptions['classes']
  record: StoredRunRecord
  releases: StartsOptions['releases']
  content: ContentChecks
  hidesInName: HidesInName
  holdsNotKept: HoldsNotKept
  harm: HarmDesk
  engine: PostgresEngine
  workflows: Pick<Workflows, 'cancel'>
  stops: SchedulesOptions['stops']
  files: FileDesk
  secretsOf: EventDoorOptions['secretsOf']
  secrets: Pick<AreaSecrets, 'readBoth'>
  /** What the ready connections tell, when they are asked and by themselves. */
  apps: Pick<AppAskerOptions, 'happened' | 'lookAtAccount' | 'whyNotApp'> & Pick<AppEventDoorOptions, 'read' | 'answerTo'>
  /** Nobody asks a system in the tests of a package, where a test says what begins, and while a recording is played. */
  asks: boolean
  budgets: BudgetDesk
  ownData: NonNullable<StartsOptions['ownData']>
  dangers: NonNullable<StartsOptions['dangers']>
  wanted: NonNullable<StartsOptions['wanted']>
  /** The limits of the whole Runtime, where it has some. */
  whole: Pick<Whole, 'places' | 'hasRoom'> | null
  others: StartsOptions['others']
  clock: Clock
  log: Log
  onNew?: StartsOptions['onNew']
}

/** So often it is looked whether a program of the version before has taken a schedule from the clock. */
const LOOK_MS = 60_000

/** How a run gets to the engine whose rows are written, and how the keeper hears of one that has to wait for another. */
export type StartLine = Pick<StartsOptions, 'onReady' | 'onWaits'>

export function createStarts({ settings, areaSettings, newParts, connectionsNow, store, classes, record, releases, content, hidesInName, holdsNotKept, harm, engine, workflows, stops, files, secretsOf, secrets, apps, asks, budgets, ownData, dangers, wanted, whole, others, clock, log, onNew }: StartsBase): { part: Part; starts: Starts; senders: SenderDesk; schedules: ScheduleDesk; repeats: Repeats; series: RunSeries; line: StartLine; eventDoor: EventDoor; addressDoor: AddressDoor; eventAddresses: AddressDesk; appAsker: AppAsker; appEventDoor: AppEventDoor } {
  const isTest = settings.development !== null
  const keeper = new StartKeeper({ store, engine, clock, log, isTest, budgets, places: whole?.places, room: engine, cancel: (run) => workflows.cancel(run), startSchedules: (areaId) => schedules.startDue(areaId), tryAgain: (areaId) => series.round(areaId), openAnswers: () => starts.openAnswers })
  /** The pages and the clock of the tries belong to the part of the schedules, also for the runs that something else has started. */
  const triesAgain = (area: string): boolean => hasFeature(settings, area, 'schedules')
  const stopped = new AbortController()
  let loops: Array<Promise<void>> = []
  const after = new AfterParts({ clock, log, signal: stopped.signal })
  let forget = (): void => {}
  const line: StartLine = {
    // While the program stops, the engine takes nothing. The next program finds what was written down
    onReady: (start) => void (stopped.signal.aborted || keeper.give(start)),
    onWaits: () => keeper.wake(),
  }
  const answers = new StoredAnswers({ store, clock, log })
  const starts = new Starts({
    store,
    record,
    answers,
    classes,
    releases,
    content,
    hidesInName,
    harm,
    keys: settings.encryptionKeys,
    clock,
    files,
    passesOn: headersPassedOn(connectionsNow),
    choices: choicesNow(settings, areaSettings),
    ...line,
    budgets,
    ownData,
    dangers,
    wanted,
    room: whole ?? undefined,
    others,
    isTest,
    onNew,
    triesAgain,
  })
  const repeats: Repeats = new Repeats({ store, record, releases, content, clock, budgets, classes, room: whole ?? undefined, isTest, ...line, onRepeated: (tx, runs) => series.repeated(tx, runs) })
  const series = new RunSeries({ store, clock, repeats, releases, stops, isOn: triesAgain, log })
  const noCall = whyNoCallIn(connectionsNow)
  const schedules = new Schedules({ store, clock, starts, stops, keepsHistory: (area) => hasFeature(settings, area, 'schedules'), whyNoCall: noCall, log })
  const scheduleDesk = new ScheduleDesk({ store, clock, releases, starts, stops, series, whyNoCall: noCall, choices: choicesNow(settings, areaSettings) })
  const namedSecret = (area: string, trigger: string, secret: string): Promise<string[]> => secrets.readBoth(area, `eventAddresses.${trigger}`, { source: 'named', reference: secret }, 'its events are refused')
  const addressDoor = new AddressDoor({ store, clock, starts, keys: settings.encryptionKeys, hidesInName, holdsNotKept, secretsOf, namedSecret, mostOf: (area) => mostOfAnEvent(files.isOn(area)) })
  const eventAddresses = new AddressDesk({ store, clock, releases, door: addressDoor, content, keys: settings.encryptionKeys, hasSecretInFile: (area, trigger) => secretsOf(area, trigger).length > 0, namedSecret, choices: choicesNow(settings, areaSettings) })
  /** The settings file can say something else about a schedule or an address than when the program ran last, and a page of another copy at this moment. */
  const followSettings = async (area: string, isBack = false): Promise<void> => {
    for (let tries = 1; tries <= 10; tries++) {
      const number = areaSettings.numberOf(area)
      const leave = (id: string) => [...areaSettings.stored(area)].flatMap(([, { kind, not }]) => (kind?.id === id && not?.why === 'not_usable' ? [kind.key!] : []))
      // the part of the pages can rest too, and with it everything that was set there
      const keeps = (feature: AreaFeature): boolean => newParts.rests(area, feature) || newParts.rests(area, 'settings')
      const followed = [
        await scheduleDesk.follow(area, hasFeature(settings, area, 'schedules') ? areaSettings.of(area, 'schedules') : {}, { number, leave: leave('schedules'), isBack }),
        await eventAddresses.follow(area, hasFeature(settings, area, 'event_addresses') ? areaSettings.of(area, 'eventAddresses') : {}, { number, leave: leave('eventAddresses'), keepsSecrets: keeps('event_addresses') }),
      ]
      if (!followed.includes(null)) return
      await areaSettings.look()
    }
    // whoever changes a setting all the time writes a change of these two down for the clock and the door too
    log.warn('starts_not_followed', { area })
  }
  /** A program of the version before that starts meanwhile knows no calls of schedules, and takes them from the clock: here they come back. */
  const bringBack = async (signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      await pause(clock, LOOK_MS, signal).catch(() => {})
      for (const { id } of settings.areas) {
        if (signal.aborted || !hasFeature(settings, id, 'schedules')) continue
        try {
          if (!(await scheduleDesk.hasAll(id, areaSettings.of(id, 'schedules')))) await followSettings(id, true)
        } catch (err) {
          if (!signal.aborted) log.warn('schedules_not_looked_at', { area: id, ...errorWords(err) })
        }
      }
    }
  }
  const appAsker = new AppAsker({ store, clock, starts, stops, happened: apps.happened, lookAtAccount: apps.lookAtAccount, ...(apps.whyNotApp && { whyNotApp: apps.whyNotApp }), log })
  return {
    starts,
    senders: new SenderDesk({ store, clock, cancel: (run) => workflows.cancel(run), onWaits: line.onWaits }),
    schedules: scheduleDesk,
    addressDoor,
    eventAddresses,
    repeats,
    series,
    appAsker,
    appEventDoor: new AppEventDoor({ store, clock, starts, asker: appAsker, read: apps.read, answerTo: apps.answerTo }),
    line,
    eventDoor: new EventDoor({ store, clock, starts, secretsOf }),
    part: {
      name: 'starts',
      start: async () => {
        await eachOf(settings.areas, AREAS_AT_ONCE, ({ id }) => followSettings(id))
        forget = onParts(areaSettings, (area) => after.do(`starts ${area}`, () => followSettings(area)))
        loops = [keeper.run(stopped.signal), bringBack(stopped.signal), ...(asks ? [appAsker.run(stopped.signal)] : [])]
      },
      stop: async () => {
        forget()
        stopped.abort()
        await Promise.all([...loops, keeper.idle(), after.idle()])
        await answers.write()
      },
    },
  }
}
