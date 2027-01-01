/**
 * The schedules of an area, for the people who look after them (FLW-1, #2062): what comes next, what became of each start, and the buttons Pause, Go on
 * and Start now. When a schedule starts and with what is a setting of the area, `schedules.<name>`. docs/agents/schedules.md is the page.
 */
import { type AgentPackage, type ObjectData, type SafeAgain } from '@nexgile/agent-spec/schema'
import { choicesOfStart, choicesToSee, type ChoicesToSee, type ConnectionChoices } from '../connection-choices/index.ts'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type AreaSchedule, type AreaSchedules, type CallTrouble, isCallId, keyOfSchedule, placeOfSchedule, type ScheduleCall, troubleInWords } from '../schedules/index.ts'
import type { RunSeries, SeriesNow, TryAgainSetting } from '../series/index.ts'
import { coveringStop, type StoredStops } from '../stops/index.ts'
import {
  addScheduleStart, type AreaActor, type AreaTx, findTriggers, getTrigger, goOnWithSchedule, holdArea, holdSchedules, holdSettings, lastScheduleStarts, listAreaScheduleIds, listReleasesInUse, listScheduleCalls, listSchedules, listScheduleStarts, moveSchedule, pauseSchedule, putAreaSchedule, type ReadyTrigger, type ScheduleCallRow, type ScheduleStartToSee, type Store, type TriggerRow,
} from '../store/index.ts'
import { titleOf } from './list.ts'
import { areaPartOf, type CatchUp, followArea, isOwn, limitOf, putCallRelease, scheduleOf, whyNotByClock } from './rows.ts'
import { lastTime, nextTime, type Schedule, timesUntil } from './schedule.ts'
import { lookAtCall, lookAtSchedule, type ScheduleLook, type StartWrong, wrongAt } from './schedule-look.ts'
import type { Starts } from './starts.ts'
import type { StartResult } from './types.ts'

export interface ScheduleDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  releases: { load(areaId: string, releaseDigest: string): Promise<AgentPackage | null> }
  starts: Pick<Starts, 'startNow'>
  stops: Pick<StoredStops, 'open'>
  /** What the area has several of under one name (TOL-2). Left out: nothing. */
  choices?(areaId: string): ConnectionChoices
  /** The tries of the runs that failed. Left out: none is tried again. */
  series?: Pick<RunSeries, 'those' | 'open'>
  /** Why a schedule cannot call over this connection now. Null: it can. Left out: nothing is asked. */
  whyNoCall?(areaId: string, connection: string): CallTrouble | null
}

/** A start with the tries of its run. `series`: null when it is not tried again, whatever becomes of it. */
export type ScheduleStartWithTries = ScheduleStartToSee & { series: SeriesNow | null; /** Of a schedule that calls a web address: what came back, for each try that went out. */ calls: ScheduleCallRow[] }

/** `on`: the clock starts it. `stopped`: a stop holds its workflow, its release or the area. `gone`: no active release has its workflow any more. `no_connection`: the one that it calls is not there. */
export type ScheduleState = 'on' | 'paused' | 'stopped' | 'gone' | 'no_connection'

export interface ScheduleToSee {
  /** The start, as in `runs`: `refunds.refund.nightly`. */
  id: string
  /** Of its setting: `schedules.<name>`. */
  name: string
  title: string | null
  /** The area has made it. The others come with a package. */
  isOwn: boolean
  /** The area says something else than the package. */
  isChanged: boolean
  /** What its package says, whatever the area has made of it. Null: the area has made it, or no active release has it. */
  ofPackage: { title: string | null; at: string[]; timeZone: string; catchUp: CatchUp; tryAgain: TryAgainSetting | null; /** As the file has it, with its expressions. */ input: JsonObject } | null
  package: string
  workflow: string
  /** The web address that it calls, in place of a workflow of a package. `trouble`: why it cannot be called now, whatever its state is. */
  call: { calls: ScheduleCall; trouble: CallTrouble | null } | null
  /** As the active release says it. Null: there is none, or it cannot be read. */
  workflowTitle: string | null
  packageTitle: string | null
  version: string | null
  at: string[]
  timeZone: string
  leaveOut: NonNullable<Schedule['leaveOut']> | null
  catchUp: CatchUp
  whileRunning: NonNullable<AreaSchedule['whileRunning']>
  /** How often it is tried again when its run failed. Null: never. */
  tryAgain: TryAgainSetting | null
  /** How a try may begin although something was changed outside already, as its package says it. Null: it says nothing. */
  safeAgain: SafeAgain | null
  /** Which of several connections its runs work with, where the area says it: `{ supplier: 'south' }`. Null: the usual ones. */
  connections: Record<string, string> | null
  /** So many of its runs work at the same time, when the package limits it. */
  atOnce: number | null
  state: ScheduleState
  pausedAt: Date | null
  /** A person, or `key:<id>`. */
  pausedBy: string | null
  /** When it starts next. Null: it is paused or gone, or no day has its time. Over: a stop holds it. */
  nextAt: Date | null
  /** The times that have come since it was paused or stopped, and the last of them. */
  missed: { times: number; last: Date } | null
  /** Why its next time would begin nothing, whatever its state is. Null: nothing is wrong, or it is gone. */
  wrong: StartWrong | null
  /** What became of its last time. */
  last: ScheduleStartToSee | null
  /** When it last started a run, also before its history was kept. */
  lastAt: Date | null
}

export interface WorkflowToSchedule {
  package: string
  packageTitle: string
  version: string
  workflow: string
  title: string
  description: string | null
  timeZone: string
  input: ObjectData
  /** What a schedule of it can say, where the area has several connections under one name. */
  connections: ChoicesToSee[]
  safeAgain: SafeAgain | null
  whyNot: Exclude<ReturnType<typeof whyNotByClock>, 'no_such_workflow'>
}

export type ScheduleChange = { kind: 'done'; schedule: ScheduleToSee } | { kind: 'not_there' } | { kind: 'gone' }
export type ScheduleActor = { kind: 'person' | 'access_key'; id: string }
const nameOfActor = ({ kind, id }: ScheduleActor): string => (kind === 'person' ? id : `key:${id}`)

/** People look at the list most when something is slow or away. */
const LONGEST_MS = 1_000

interface ActivePackage {
  pkg: AgentPackage | null
  releaseId: string
  version: string
}

export class ScheduleDesk {
  constructor(private readonly options: ScheduleDeskOptions) {}

  /** All of the area, by their titles. */
  async list(areaId: string): Promise<ScheduleToSee[]> {
    const { store, stops, clock } = this.options
    const [rows, last] = await store.inArea(areaId, async (tx) => {
      const found = await listSchedules(tx)
      return [found, await lastScheduleStarts(tx, found.map(({ id }) => id))] as const
    }, 'schedules.list')
    const packages = await this.packages(areaId, { isQuick: true })
    const now = clock.now()
    const open = await stops.open(areaId)
    const isStopped = ({ workflow, package: name, callRelease }: TriggerRow): boolean => coveringStop(open, { areaId, workflowId: workflow }, [{ runId: '', workflow, releaseId: callRelease ?? packages.get(name)?.releaseId ?? '' }]) !== null
    return rows.map((row) => toSee(row, packages.get(row.package), isStopped(row), this.troubleOf(areaId, row), last.get(row.id) ?? null, now, this.options.choices?.(areaId)))
  }

  async one(areaId: string, id: string): Promise<ScheduleToSee | null> {
    return (await this.list(areaId)).find((one) => one.id === id) ?? null
  }

  /** What became of these runs with all of their tries. Those that are not tried again are not in it. */
  async triesOf(areaId: string, runIds: readonly string[]): Promise<SeriesNow[]> {
    return [...((await this.options.series?.those(areaId, runIds))?.values() ?? [])]
  }

  /** The newest first. Null: there is no such schedule. */
  async history(areaId: string, id: string, page: { after?: { plannedAt: Date; id: string }; limit?: number }): Promise<ScheduleStartWithTries[] | null> {
    const { store, series } = this.options
    // whoever makes a call tries it before they keep it, and one that was taken away has its history still
    const isThere = async (tx: AreaTx): Promise<boolean> => (isCallId(id) ? (await getTrigger(tx, id)) !== null : (await listSchedules(tx, id)).length > 0)
    const starts = await store.inArea(areaId, async (tx) => ((await isThere(tx)) ? listScheduleStarts(tx, id, page) : null), 'schedules.history')
    if (!starts) return null
    const tries = await series?.those(areaId, starts.flatMap(({ runId }) => runId ?? []))
    const runsOf = ({ runId }: ScheduleStartToSee): string[] => (runId === null ? [] : [...new Set([runId, ...(tries?.get(runId)?.tries.map((one) => one.runId) ?? [])])])
    const calls = isCallId(id) ? await store.inArea(areaId, (tx) => listScheduleCalls(tx, starts.flatMap(runsOf)), 'schedules.calls') : null
    return starts.map((start) => ({ ...start, series: (start.runId !== null && tries?.get(start.runId)) || null, calls: runsOf(start).flatMap((run) => calls?.get(run) ?? []) }))
  }

  /** The runs of this schedule that are tried again now. */
  async openTries(areaId: string, id: string): Promise<SeriesNow[]> {
    return (await this.options.series?.open(areaId, id)) ?? []
  }

  /** What would come of this value under this name. `value`: null for what the package says. */
  async look(areaId: string, name: string, value: AreaSchedule | null): Promise<ScheduleLook> {
    const place = placeOfSchedule(name)
    const { whyNoCall, clock } = this.options
    if (value?.call) return lookAtCall(name, { ...value, call: value.call }, whyNoCall?.(areaId, value.call.connection) ?? null, clock.now())
    return lookAtSchedule((await this.packages(areaId, { only: place.package })).get(place.package)?.pkg ?? null, name, value, this.options.clock.now(), this.options.choices?.(areaId))
  }

  /** The workflows for a new schedule, also those that the clock cannot start, with the reason. */
  async workflows(areaId: string): Promise<WorkflowToSchedule[]> {
    const all = [...(await this.packages(areaId))].flatMap(([name, { pkg, version }]) =>
      Object.values(pkg?.workflows ?? {}).filter(({ id }) => whyNotByClock(pkg!, id) !== 'no_such_workflow').map((workflow): WorkflowToSchedule => ({
        package: name, packageTitle: pkg!.manifest.title, version, workflow: workflow.id, title: workflow.title, description: workflow.description ?? null, timeZone: workflow.time_zone, input: workflow.input,
        connections: choicesToSee(choicesOfStart(this.options.choices?.(areaId) ?? {}, pkg!, { part: 'workflows', id: workflow.id }), 'area'), safeAgain: workflow.safe_again ?? null,
        whyNot: whyNotByClock(pkg!, workflow.id) as WorkflowToSchedule['whyNot'],
      })),
    )
    return all.toSorted((a, b) => a.title.localeCompare(b.title) || a.package.localeCompare(b.package))
  }

  /** The clock leaves it alone until somebody lets it go on. Paused already is as good as done. */
  pause(areaId: string, id: string, by: ScheduleActor): Promise<ScheduleChange> {
    return this.change(areaId, id, async (tx, row, now) => {
      if (await pauseSchedule(tx, row.id, { by: nameOfActor(by), at: now })) await this.note(tx, 'schedule.paused', by, { schedule: row.id })
    })
  }

  /** It starts at its next time from now on. What came in the meantime is over: `startNow` makes up for the last of it, when somebody asks for that. */
  goOn(areaId: string, id: string, by: ScheduleActor): Promise<ScheduleChange> {
    return this.change(areaId, id, async (tx, row, now) => {
      const nextAt = row.nextAt && row.nextAt > now ? row.nextAt : nextTime(scheduleOf(row), now)
      if (await goOnWithSchedule(tx, row.id, nextAt)) await this.note(tx, 'schedule.went_on', by, { schedule: row.id, pausedAt: row.pausedAt!.toISOString() })
    })
  }

  /** One run at once, as the clock would make it. `missed`: for the last time that came while it was paused, or that a stop held. Null: there is no such schedule, or nothing was missed. */
  async startNow(areaId: string, id: string, by: ScheduleActor, { idempotencyKey, missed = false }: { idempotencyKey?: string; missed?: boolean } = {}): Promise<StartResult | null> {
    const { store, starts, clock } = this.options
    const now = clock.now()
    const [row] = await store.inArea(areaId, (tx) => findTriggers(tx, { id }), 'schedules.start')
    if (row?.kind !== 'schedule') return null
    const refused = this.noConnection(areaId, row)
    if (refused) return refused
    const isBehind = row.nextAt !== null && row.nextAt <= now
    if (missed && !isBehind) return null
    const plannedAt = missed ? lastTime(scheduleOf(row), row.nextAt!, now) : now
    return starts.startNow({
      areaId, trigger: id, by: { kind: by.kind === 'person' ? 'person' : 'api', id: by.id }, plannedAt, ...(idempotencyKey !== undefined && { idempotencyKey }),
      async alsoWrite(tx, runId) {
        await addScheduleStart(tx, id, { id: Bun.randomUUIDv7(), plannedAt, at: now, outcome: 'started', why: null, times: 1, runId, by: nameOfActor(by) })
        // this time is done, so the clock does not come to it once more
        if (missed) await moveSchedule(tx, id, { from: row.nextAt!, lastAt: plannedAt, nextAt: nextTime(scheduleOf(row), now) })
      },
    })
  }

  /**
   * One call at once, as a form says it: also before somebody keeps it, or before they keep what they have changed. The clock goes by what is kept.
   * It is a run like every other one of this schedule, and stands in the history under this name.
   */
  async callNow(areaId: string, name: string, value: AreaSchedule & { call: ScheduleCall }, by: ScheduleActor, { idempotencyKey }: { idempotencyKey?: string } = {}): Promise<StartResult> {
    const { store, starts, clock } = this.options
    const place = placeOfSchedule(name)
    const now = clock.now()
    const row = await store.inArea(areaId, async (tx): Promise<ReadyTrigger> => {
      const release = await putCallRelease(tx, value.call, now)
      const [there] = await holdSchedules(tx, { id: place.id })
      // what nobody has kept is in no list, and the clock does not know it
      if (!there) await putAreaSchedule(tx, { ...place, byArea: null, nextAt: null, goneAt: now, callRelease: null, at: now })
      const row = there ?? { ...place, kind: 'schedule', settings: {}, byArea: null, nextAt: null, lastAt: null, pausedAt: null, pausedBy: null, goneAt: null, callRelease: null }
      return { ...row, byArea: value as unknown as JsonObject, callRelease: release.id, releaseId: release.id, releaseDigest: release.digest, releaseState: release.state }
    }, 'schedules.call')
    const refused = this.noConnection(areaId, row)
    if (refused) return refused
    return starts.startNow({
      areaId, trigger: place.id, by: { kind: by.kind === 'person' ? 'person' : 'api', id: by.id }, plannedAt: now, row, ...(idempotencyKey !== undefined && { idempotencyKey }),
      alsoWrite: async (tx, runId) => void (await addScheduleStart(tx, place.id, { id: Bun.randomUUIDv7(), plannedAt: now, at: now, outcome: 'started', why: null, times: 1, runId, by: nameOfActor(by) })),
    })
  }

  private troubleOf(areaId: string, row: TriggerRow): CallTrouble | null {
    const connection = areaPartOf(row)?.call?.connection
    return connection === undefined ? null : (this.options.whyNoCall?.(areaId, connection) ?? null)
  }

  /** A run that cannot call anything would only fail. */
  private noConnection(areaId: string, row: TriggerRow): StartResult | null {
    const trouble = this.troubleOf(areaId, row)
    return trouble && { kind: 'refused', reason: 'no_connection', message: `This schedule calls nothing now: ${troubleInWords(areaPartOf(row)!.call!.connection, trouble)}.` }
  }

  /**
   * Brings what the settings of the area say to the clock, when the program starts: the settings file can say something else than before, and the part can
   * be off now. A change on a page does that by itself. `leave`: names whose value this version cannot read, so it takes nothing away. `number`: of the
   * newest change that is in `wanted`. `isBack`: what comes back was away by mistake, so its times since then count. Null: somebody has changed a setting since then, so it has to be asked for again.
   */
  async follow(areaId: string, wanted: AreaSchedules, { number, leave = [], isBack = false }: { number: number; leave?: readonly string[]; isBack?: boolean }): Promise<number | null> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const place = await holdSettings(tx)
      if (!place) return 0
      if (place.next !== number + 1) return null
      const rows = (await holdSchedules(tx, 'all')).filter(({ byArea }) => byArea !== null)
      const now = clock.now()
      let changed = 0
      for (const row of rows) if (!Object.hasOwn(wanted, keyOfSchedule(row.id)) && !leave.includes(keyOfSchedule(row.id))) changed += Number(await followArea(tx, row, null, now))
      for (const [name, value] of Object.entries(wanted)) changed += Number(await followArea(tx, placeOfSchedule(name), value, now, { isBack }))
      return changed
    }, 'schedules.follow')
  }

  /**
   * Whether the clock has every schedule that the settings of the area name. While a new version is put in place, a program of the version before can start
   * again: a name that it does not know is nothing to it, so it takes that schedule from the clock (`follow`). The new one looks now and then, and brings it back.
   */
  async hasAll(areaId: string, wanted: AreaSchedules): Promise<boolean> {
    const names = Object.keys(wanted)
    if (names.length === 0) return true
    const there = new Set(await this.options.store.inArea(areaId, listAreaScheduleIds, 'schedules.has_all'))
    return names.every((name) => there.has(placeOfSchedule(name).id))
  }

  private async change(areaId: string, id: string, act: (tx: AreaTx, row: TriggerRow, now: Date) => Promise<void>): Promise<ScheduleChange> {
    const kind = await this.options.store.inArea(areaId, async (tx) => {
      // the area first, as whoever brings its settings here does: otherwise the two wait for each other
      await holdArea(tx)
      const [row] = await holdSchedules(tx, { id })
      if (!row || (row.goneAt && !row.byArea)) return 'not_there'
      if (row.goneAt) return 'gone'
      await act(tx, row, this.options.clock.now())
      return 'done'
    }, 'schedules.change')
    if (kind !== 'done') return { kind }
    const schedule = await this.one(areaId, id)
    return schedule ? { kind, schedule } : { kind: 'not_there' }
  }

  private async note(tx: AreaTx, type: string, actor: AreaActor, details: Record<string, string>): Promise<void> {
    await addAreaEvent(tx, this.options.clock, { type, v: 1, actor, details })
  }

  /** `isQuick`: a list does not wait for the store of the packages, and shows ids in place of titles then. */
  private async packages(areaId: string, { only, isQuick = false }: { only?: string; isQuick?: boolean } = {}): Promise<Map<string, ActivePackage>> {
    const { store, releases } = this.options
    const active = (await store.inArea(areaId, listReleasesInUse, 'schedules.packages')).filter((one) => one.isActive && (only === undefined || one.package === only))
    const { promise: tooLate, resolve } = Promise.withResolvers<null>()
    const timer = isQuick ? setTimeout(() => resolve(null), LONGEST_MS) : undefined
    const load = (digest: string): Promise<AgentPackage | null> => (isQuick ? Promise.race([releases.load(areaId, digest).catch(() => null), tooLate]) : releases.load(areaId, digest))
    try {
      return new Map(await Promise.all(active.map(async ({ id, package: name, version, digest }): Promise<[string, ActivePackage]> => [name, { pkg: await load(digest), releaseId: id, version }])))
    } finally {
      clearTimeout(timer)
    }
  }
}

/** No tries at all are as good as nothing said. */
const triedAgain = (said: TryAgainSetting | undefined): TryAgainSetting | null => (said && said.times > 0 ? said : null)

function toSee(row: TriggerRow, active: ActivePackage | undefined, isStopped: boolean, trouble: CallTrouble | null, last: ScheduleStartToSee | null, now: Date, choices: ConnectionChoices | undefined): ScheduleToSee {
  const schedule = scheduleOf(row)
  const { cron, timeZone, leaveOut, catchUp } = schedule
  const isBehind = (row.pausedAt !== null || isStopped || trouble !== null) && row.goneAt === null && row.nextAt !== null && row.nextAt <= now
  const own = areaPartOf(row)
  const pkg = active?.pkg
  const said = scheduleOf({ ...row, byArea: null })
  const workflow = pkg && Object.hasOwn(pkg.workflows, row.workflow) ? pkg.workflows[row.workflow]! : undefined
  const saidByPackage = row.settings.tryAgain as TryAgainSetting | undefined
  const trigger = workflow?.triggers.find(({ id }) => id === placeOfSchedule(keyOfSchedule(row.id)).name)
  return {
    ofPackage: isOwn(row) || row.goneAt ? null : { title: titleOf({ ...row, byArea: null }), at: [String(said.cron)], timeZone: said.timeZone, catchUp: said.catchUp, tryAgain: triedAgain(saidByPackage), input: (trigger?.kind === 'schedule' ? (trigger.input ?? {}) : {}) as JsonObject },
    id: row.id, name: keyOfSchedule(row.id), title: titleOf(row), isOwn: isOwn(row), isChanged: own !== null && !isOwn(row), package: row.package, workflow: row.workflow, call: own?.call ? { calls: own.call, trouble } : null,
    workflowTitle: workflow?.title ?? null, packageTitle: pkg?.manifest.title ?? null, version: active?.version ?? null,
    at: typeof cron === 'string' ? [cron] : [...cron], timeZone, leaveOut: leaveOut ?? null, catchUp, whileRunning: own?.whileRunning ?? 'start', tryAgain: triedAgain(own?.tryAgain ?? saidByPackage), safeAgain: workflow?.safe_again ?? null, connections: own?.connections ?? null, atOnce: limitOf(row).atOnce,
    state: row.goneAt ? 'gone' : row.pausedAt ? 'paused' : trouble ? 'no_connection' : isStopped ? 'stopped' : 'on', pausedAt: row.pausedAt, pausedBy: row.pausedBy, nextAt: row.pausedAt || row.goneAt ? null : row.nextAt,
    missed: isBehind ? { times: timesUntil(schedule, row.nextAt!, now, 1).all, last: lastTime(schedule, row.nextAt!, now) } : null, last, lastAt: row.lastAt,
    wrong: pkg && !row.goneAt ? wrongAt(pkg, row, row.nextAt && row.nextAt > now ? row.nextAt : now, choices) : null,
  }
}
