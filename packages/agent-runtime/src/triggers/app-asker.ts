/**
 * Asks the ready connections for what has happened, for every start of the kind `app` (CNX-3). It asks again and again, also where the system
 * tells it by itself: an event can be lost, and then the run comes a few minutes later. What is known already starts nothing.
 *
 * A look goes back a little behind the last one, because a system may show something later than it happened. Nothing moves on before all of a
 * look has its runs, so a program that stops in the middle loses nothing: the next one asks for the same time again.
 */
import { startIn } from '@nexgile/agent-connectors/calls'
import { APPS } from '@nexgile/agent-connectors/all'
import { lengthOf } from '../interpreter/index.ts'
import { pause } from '../clock/index.ts'
import { type AppEntry, type AppStartWanted, type AskedForStart, type AskForStart, type Clock, DAY_USED_UP, type JsonObject } from '../contracts/index.ts'
import { addTrouble, type AppStartRow, deleteTrouble, dueAppStarts, endAppAsk, findTriggers, hasTrouble, holdAppStart, hurryAppStarts, listAppStarts, listTriggers, type NewTrouble, type ReadyTrigger, settleTroubles, type Store, takeAppStart, type TakenAppStart } from '../store/index.ts'
import { coveringStop, type StoredStops } from '../stops/index.ts'
import { nameOfError } from '../error-name.ts'
import { appStartOf } from './rows.ts'
import { isRefusedForGood, type Starts } from './starts.ts'

const PAUSE_MS = 1_000
/** Systems that are asked at the same time. One that is slow holds up no schedule, and the others a little at most. */
const AT_ONCE = 8
/** So long the work belongs to one program, which says again and again that it is still there. */
const LEASE_MS = 3 * 60_000
const HOLD_EVERY_MS = 30_000
/** So far a look goes back behind the last one. */
const OVERLAP_MS = 10 * 60_000
/** A Runtime that was off for months asks for one week after the other: no system answers for any length of time. */
const LONGEST_WINDOW_MS = 7 * 24 * 60 * 60_000
const SHORTEST_WINDOW_MS = 2_000
/** While a stop holds the work. */
const STOPPED_MS = 15_000
/** The time after a look that failed doubles each time, up to this. */
const LONGEST_REST_MS = 60 * 60_000
const USUAL_EVERY_MS = 5 * 60_000
/** After an event, a system whose answers are behind is asked again: the first time so soon, and then each time after four times as long. */
const SOONEST_AGAIN_MS = 4_000
/** One look that failed is no news. */
const TELL_AFTER = 2
/** What is wrong with the account of a connection, the operators read there (`connectors/area/ready.ts`). */
const OF_THE_ACCOUNT = new Set(['no_secret', 'sign_in_needed', 'right_missing'])
/** The operators read these at the connection: what is wrong with its account, and that its system takes no more calls today (`connectors/area/day-limit.ts`). */
const TOLD_THERE = new Set([...OF_THE_ACCOUNT, DAY_USED_UP])
/** The entry for operators, one for each start. */
export const ASK_TROUBLE = 'start.not_asked'
/** The system was asked to tell by itself what is new, and said no. */
export const TOLD_TROUBLE = 'start.not_told'

export interface AppAskerOptions {
  store: Store
  clock: Clock
  starts: Pick<Starts, 'newOf' | 'startByApp'>
  stops: Pick<StoredStops, 'open'>
  /** `Connectors.happened` */
  happened(ask: AskForStart, signal?: AbortSignal): Promise<AskedForStart>
  /** `ReadyConnections.look`: the operators read what is wrong with the account of a connection, and which rights it lacks. */
  lookAtAccount(areaId: string, connection: string, signal?: AbortSignal): Promise<unknown>
  /** Why no agent of this package may use this system of the catalogue, or null (ORG-3): then nobody asks it. */
  whyNotApp?(packageName: string, app: string): string | null
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  pauseMs?: number
}

/** How often a system is asked, as its description says. */
export function everyMsOf({ app, start, version }: Pick<AppStartWanted, 'app' | 'start' | 'version'>): number {
  const every = Object.hasOwn(APPS, app) ? startIn(APPS[app]!, { start, version })?.ask.every : undefined
  return every === undefined ? USUAL_EVERY_MS : lengthOf(every)
}

/** When to ask after a look that is over now. An event may be here before the system has what it tells in its answers, and nobody waits for the usual time then. */
function nextAfter(everyMs: number, behindMs: number | undefined, eventAt: Date | null, now: Date): number {
  const passed = eventAt === null ? Infinity : now.getTime() - eventAt.getTime()
  if (behindMs === undefined || passed >= behindMs) return everyMs
  return Math.min(everyMs, Math.min(Math.max(SOONEST_AGAIN_MS, passed * 4), behindMs + SOONEST_AGAIN_MS) - passed)
}

/** What became of a look: when to ask again, and what is known now. */
interface Looked {
  nextMs: number
  askedUntil?: Date
  /** For the next look, when its system does not say when something came. */
  remember?: JsonObject
  problem: AppStartRow['problem']
}

export class AppAsker {
  private woken = new AbortController()
  private isWoken = false
  private readonly atWork = new Map<string, Promise<void>>()
  /** Starts whose system has said that it stops telling what is new. Another program that asks first does it when the time for it comes. */
  private readonly toRenew = new Set<string>()

  constructor(private readonly options: AppAskerOptions) {}

  /** Works until `signal` is aborted, and waits for the looks that have begun. */
  async run(signal: AbortSignal): Promise<void> {
    const { clock, log, pauseMs = PAUSE_MS } = this.options
    while (!signal.aborted) {
      this.woken = new AbortController()
      this.isWoken = false
      try {
        await this.begin(signal)
      } catch (error) {
        log.warn('app_starts.round_failed', { error: nameOfError(error) })
      }
      if (this.isWoken) continue
      await pause(clock, pauseMs, AbortSignal.any([signal, this.woken.signal])).catch(() => {})
    }
    await this.idle()
  }

  /** Until every look that has begun is over. */
  async idle(): Promise<void> {
    while (this.atWork.size > 0) await Promise.all(this.atWork.values())
  }

  /** Something is new there: these starts are asked for now, and not when their time comes. `toRenew`: those whose system stops telling it if nobody asks it to go on. */
  async hurry(areaId: string, triggers: readonly string[], toRenew: readonly string[] = []): Promise<void> {
    for (const trigger of toRenew) this.toRenew.add(JSON.stringify([areaId, trigger]))
    await this.options.store.inArea(areaId, (tx) => hurryAppStarts(tx, triggers, this.options.clock.now()), 'app_starts.hurry')
    this.isWoken = true
    this.woken.abort()
  }

  /** The same for all starts with this connection, such as when somebody has just connected its account. */
  async hurryConnection(areaId: string, connection: string): Promise<void> {
    const rows = await this.options.store.inArea(areaId, (tx) => listTriggers(tx), 'app_starts.of_connection')
    const mine = rows.filter((row) => appStartOf(row)?.connection === connection).map(({ id }) => id)
    if (mine.length > 0) await this.hurry(areaId, mine)
  }

  /** Begins the looks whose time has come, as far as there is a place for them. */
  async begin(signal?: AbortSignal): Promise<void> {
    const { store, clock, log } = this.options
    if (this.atWork.size >= AT_ONCE) return
    for (const { areaId, triggerId } of await store.asAdministrator((tx) => dueAppStarts(tx, clock.now(), AT_ONCE * 2), 'app_starts.due')) {
      const key = JSON.stringify([areaId, triggerId])
      if (signal?.aborted || this.atWork.size >= AT_ONCE) return
      if (this.atWork.has(key)) continue
      const work = this.lookAt(areaId, triggerId, signal)
        .catch((error: unknown) => log.warn('app_starts.look_failed', { area: areaId, trigger: triggerId, error: nameOfError(error) }))
        .finally(() => this.atWork.delete(key))
      this.atWork.set(key, work)
    }
  }

  // --- One start --------------------------------------------------------------------------------------------------------------------------

  private async lookAt(areaId: string, triggerId: string, signal?: AbortSignal): Promise<void> {
    const { store, clock, stops, lookAtAccount, log } = this.options
    const now = clock.now()
    const [taken, trigger] = await store.inArea(areaId, async (tx) => {
      const row = await takeAppStart(tx, triggerId, { now, until: new Date(now.getTime() + LEASE_MS) })
      return [row, row && ((await findTriggers(tx, { id: triggerId }))[0] ?? null)] as const
    }, 'app_starts.take')
    if (!taken) return
    const lease = new Lease(store, areaId, taken, clock)
    const wanted = trigger && appStartOf(trigger)
    const forbidden = trigger && wanted ? (this.options.whyNotApp?.(trigger.package, wanted.app) ?? null) : null
    let looked: Looked
    if (!trigger || !wanted) looked = { nextMs: LONGEST_REST_MS, problem: null }
    else if (this.isStopped(await stops.open(areaId), areaId, trigger, wanted)) looked = { nextMs: STOPPED_MS, problem: taken.problem }
    else if (forbidden !== null) looked = { nextMs: everyMsOf(wanted), problem: { code: 'not_allowed', message: forbidden } }
    else looked = await this.look(areaId, trigger, wanted, lease, signal)
    // another program goes on with it, or somebody wants it to be asked anew at once: what is known already starts nothing there
    if (!lease.isHeld) return
    if (signal?.aborted) looked = { ...looked, nextMs: 0, problem: taken.problem }
    const at = clock.now()
    const isWell = looked.problem === null
    const failed = isWell ? 0 : looked.problem === taken.problem ? taken.failed : taken.failed + 1
    const isMine = await store.inArea(areaId, (tx) => endAppAsk(tx, { ...taken, nextAt: lease.until }, {
      nextAt: new Date(at.getTime() + looked.nextMs), askedUntil: looked.askedUntil, askedAt: looked.askedUntil && at, remember: looked.remember, failed, problem: looked.problem,
    }), 'app_starts.end')
    if (!isMine) return
    if (!isWell || taken.problem !== null) await this.tell(areaId)
    // it is news once, and not each time that nobody can ask
    if (wanted && looked.problem && OF_THE_ACCOUNT.has(looked.problem.code) && looked.problem.code !== taken.problem?.code) {
      await lookAtAccount(areaId, wanted.connection, signal).catch((error: unknown) => signal?.aborted || log.warn('app_starts.account_not_looked_at', { area: areaId, connection: wanted.connection, error: nameOfError(error) }))
    }
  }

  private isStopped(open: Awaited<ReturnType<StoredStops['open']>>, areaId: string, { workflow, releaseId }: ReadyTrigger, { connection }: AppStartWanted): boolean {
    return coveringStop(open, { areaId, workflowId: workflow, connection }, [{ runId: '', workflow, releaseId }]) !== null
  }

  private async look(areaId: string, trigger: ReadyTrigger, wanted: AppStartWanted, lease: Lease, signal?: AbortSignal): Promise<Looked> {
    const { clock, happened, starts, store } = this.options
    const { taken } = lease
    const every = everyMsOf(wanted)
    const end = clock.now()
    let from = new Date(Math.max(taken.since.getTime(), taken.askedUntil.getTime() - OVERLAP_MS))
    let longest = LONGEST_WINDOW_MS
    let known: Pick<Looked, 'askedUntil' | 'remember'> = {}
    const key = JSON.stringify([areaId, trigger.id])
    for (;;) {
      let until = new Date(Math.min(end.getTime(), from.getTime() + longest))
      await lease.hold()
      // what the system says about it during this look is for the next one
      const renew = this.toRenew.delete(key)
      const asked = await happened({ areaId, ...wanted, since: from, until, remembered: known.remember ?? taken.remembered, ...(renew && { renew }) }, signal).catch((error: unknown) => {
        if (renew) this.toRenew.add(key)
        throw error
      })
      if (!asked.ok && renew) this.toRenew.add(key)
      if (!asked.ok) return { ...known, nextMs: Math.min(LONGEST_REST_MS, every * 2 ** taken.failed), problem: { code: asked.code, message: asked.message } }
      const length = until.getTime() - from.getTime()
      const { remember } = asked
      // it sees what is there now, whatever the time is, and tells the rest when it is asked again
      const hasRest = remember !== undefined && asked.more && asked.entries.length > 0
      if (remember !== undefined) until = end
      else if (asked.more && asked.hasUntil && length > SHORTEST_WINDOW_MS) {
        // too much for one look: the first half of this time alone
        longest = Math.ceil(length / 2)
        continue
      }
      // a system may leave out the parts of a second, or the seconds too
      const cut = asked.wholeMinutes ? 60_000 : 1000
      const entries = asked.entries.filter(({ at }) => at >= taken.since || (at.getTime() % cut === 0 && at.getTime() >= Math.floor(taken.since.getTime() / cut) * cut))
      const stands = await this.startAll(areaId, trigger.id, await starts.newOf(areaId, trigger.id, entries), lease, signal)
      if (stands) return { ...known, nextMs: Math.min(every, 60_000 * 2 ** Math.min(taken.failed, 5)), problem: stands }
      if (asked.toldByItself !== undefined) await this.tellOfEvents(areaId, trigger.id, asked.system, asked.toldByItself, clock.now())
      await this.tellLost(areaId, trigger.id, { ...asked, more: asked.more && !hasRest }, clock.now())
      known = { ...known, ...(remember !== undefined && { remember }), ...(!hasRest && { askedUntil: until }) }
      if (until >= end && !hasRest) return { ...known, nextMs: nextAfter(every, asked.behindMs, taken.eventAt, clock.now()), problem: null }
      if (!hasRest) from = until
      longest = Math.min(LONGEST_WINDOW_MS, longest * 2)
      await store.inArea(areaId, (tx) => lease.moveOn(tx, known, clock.now()), 'app_starts.move_on')
      if (signal?.aborted || !lease.isHeld) return { ...known, nextMs: 0, problem: null }
    }
  }

  /** One after the other, as they happened. Gives what stands in the way of one of them for now: nothing moves on then. */
  private async startAll(areaId: string, trigger: string, entries: readonly AppEntry[], lease: Lease, signal?: AbortSignal): Promise<AppStartRow['problem']> {
    for (const entry of entries) {
      if (signal?.aborted) return { code: 'stopped', message: 'The program stopped in the middle of it.' }
      if (!(await lease.hold())) return { code: 'busy', message: 'Another program goes on with it.' }
      const { result, trouble } = await this.options.starts.startByApp({ areaId, trigger, entry })
      if (result.kind === 'refused' && !isRefusedForGood(result.reason)) return { code: result.reason, message: trouble?.message ?? result.message }
    }
    return null
  }

  /** What nobody can start a run with: entries that do not have what the catalogue says, and more at once than anybody reads. */
  private async tellLost(areaId: string, trigger: string, { system, unread, more }: Extract<AskedForStart, { ok: true }>, at: Date): Promise<void> {
    const troubles: NewTrouble[] = []
    if (unread > 0) troubles.push({ code: 'start.refused', about: { trigger, reason: 'unread' }, message: `"${trigger}" could not start a run for ${unread} ${unread === 1 ? 'entry' : 'entries'} of ${system}: something is missing that the catalogue says is always there. Look there by hand.`, at })
    if (more) troubles.push({ code: 'start.refused', about: { trigger, reason: 'too_many' }, message: `More happened in ${system} at the same time than "${trigger}" can read at once. Some of it has no run. Look there by hand, and let the start wait for less, such as for one project.`, at })
    if (troubles.length > 0) await this.options.store.inArea(areaId, async (tx) => { for (const one of troubles) await addTrouble(tx, one) }, 'app_starts.lost')
  }

  /** `why`: the system does not tell by itself what is new. Null: it does, so what was said about it before is over. */
  private async tellOfEvents(areaId: string, trigger: string, system: string, why: string | null, at: Date): Promise<void> {
    const code = TOLD_TROUBLE
    const about = { trigger }
    await this.options.store.inArea(areaId, async (tx) => {
      if (why === null) return deleteTrouble(tx, { code, about })
      // it is tried again with each look, and is news once
      if (!(await hasTrouble(tx, { code, about }))) await addTrouble(tx, { code, about, message: `"${trigger}" starts its runs a little later than it could: ${system} does not tell by itself what is new. ${why} Nothing is lost: the Runtime asks for it again and again.`, at })
    }, 'app_starts.tell_of_events')
  }

  /** The operators read which starts nobody can ask for, and it goes from their list when it works again. */
  private async tell(areaId: string): Promise<void> {
    const { store, clock } = this.options
    await store.inArea(areaId, async (tx) => {
      const bad = (await listAppStarts(tx)).filter(({ problem, failed }) => problem !== null && failed >= TELL_AFTER && !TOLD_THERE.has(problem.code))
      await settleTroubles(tx, ASK_TROUBLE, bad.map(({ triggerId, problem }) => ({ about: { trigger: triggerId }, message: `"${triggerId}" starts no runs now, because nobody can ask what is new. ${problem!.message} What happens until then is not lost: it starts its runs as soon as this works again.` })), clock.now())
    }, 'app_starts.tell')
  }
}

/** That this program does the work, and no other one. */
class Lease {
  until: Date
  isHeld = true
  private last: number

  constructor(private readonly store: Store, private readonly areaId: string, readonly taken: TakenAppStart, private readonly clock: Clock) {
    this.until = taken.nextAt
    this.last = clock.now().getTime()
  }

  /** Now and then says that the work goes on. False: another program has it, the start is another one now, or it has to begin anew at once. */
  async hold(): Promise<boolean> {
    const now = this.clock.now().getTime()
    if (!this.isHeld || now - this.last < HOLD_EVERY_MS) return this.isHeld
    const until = new Date(now + LEASE_MS)
    this.isHeld = await this.store.inArea(this.areaId, (tx) => holdAppStart(tx, { ...this.taken, nextAt: this.until }, until), 'app_starts.hold')
    if (this.isHeld) [this.until, this.last] = [until, now]
    return this.isHeld
  }

  /** What is known now stays known, also when the program stops before the end. */
  async moveOn(tx: Parameters<typeof endAppAsk>[0], { askedUntil, remember }: Pick<Looked, 'askedUntil' | 'remember'>, at: Date): Promise<void> {
    const until = new Date(at.getTime() + LEASE_MS)
    this.isHeld = await endAppAsk(tx, { ...this.taken, nextAt: this.until }, { nextAt: until, askedUntil, askedAt: at, remember, failed: this.taken.failed, problem: this.taken.problem })
    if (this.isHeld) [this.until, this.last] = [until, at.getTime()]
  }
}
