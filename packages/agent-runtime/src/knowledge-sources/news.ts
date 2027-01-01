/**
 * What is new in a document system, within minutes (KNW-7, docs/agents/document-systems.md): asks the systems to send notices to this Runtime, keeps them coming, and asks a short question where
 * something may have changed. Whatever is new is read as always (`system.ts`), so the same rules, limits and rights hold for it.
 *
 * - With notices: one brings the next question forward (`notice-door.ts`). Nobody asks without one, and the schedule of the source stays for the notices that got lost.
 * - Without: the question comes every five minutes. For a system that cannot list what has changed, it asks for what was changed last.
 * - Several sources in one library share their notices, and several programs share this work: each step is claimed for a while, and another program does what was left behind.
 */
import { createHash } from 'node:crypto'
import { type NoticesOfSystem, NoticesRefused, placeOfNotices } from '@nexgile/document-systems/notices'
import { ConnectorError, type SourceChange } from '@nexgile/document-systems/connector'
import { BusyProblem, ConnectionProblem } from '@nexgile/document-systems/problems'
import type { Clock } from '../contracts/index.ts'
import type { Sealer } from '../content-checks/seal.ts'
import {
  addChannel, addMissingNews, type AreaTx, dropChannel, dropWatch, type DueLook, type DueWatch, endNewsLook, filesThere, foldersOfSource, getChannel, getSource, leaveChannels, LOOK_EVERY_MS, markerOfSource, newsIsDue, noteChannel, openReading, setNextWatch, setWatchOfSource, setWatchState, type Store,
  takeDueLooks, takeDueWatches, takeSourcesToTend, type WatchChannel, watchOf,
} from '../store/index.ts'
import { type OpensSystems, SystemProblem } from './document-system.ts'
import { madeBySource } from './finish.ts'
import { nodesOfSource } from './nodes.ts'
import { waitOf } from './system.ts'
import { aboutMarker, isAbout, isSystem, systemOf } from './there.ts'

/** Where the notices of each system go. One address for all areas: whoever opens it to the internet opens nothing else. */
export const NOTICES_AT = { sharepoint: '/api/v1/notices/sharepoint', google_drive: '/api/v1/notices/drive' } as const

/** What is claimed is done by another program after this time. */
const CLAIMED_MS = 2 * 60_000
const ASK_WITHIN_MS = 60_000
const AT_ONCE = 4
const TAKEN_AT_ONCE = 20
/** Somebody looks so often whether the system still has the notices, and asks again where it has refused them. */
const WATCH_EVERY_MS = 3_600_000
/** Google says with a first notice that it has reached the address. Without one after this time it has not. */
const FIRST_WORD_MS = 2 * 60_000
const LATER_MS = 10 * 60_000
/** A notice can come before the system lists what it is about. */
const LISTED_WITHIN_MS = 3 * 60_000
const ONCE_MORE_MS = 60_000
/** Of the time that notices last, so much is left when they are renewed. */
const LEFT_PART = 1 / 3
const MISSING_EVERY_MS = 60_000

/** - `off`, `paused`: it is not read by itself. - `no_notices`: the system sends none for this place. - `no_address`: this Runtime has no address that a system could reach. */
export type WhyNoWatch = 'off' | 'paused' | 'no_notices' | 'no_address'

/** When notices with this time are renewed by themselves. */
export const renewsAt = ({ askedAt, endsAt }: { askedAt: Date; endsAt: Date }): Date => new Date(endsAt.getTime() - (endsAt.getTime() - askedAt.getTime()) * LEFT_PART)

export interface NewsParts {
  store: Store
  clock: Pick<Clock, 'now'>
  systems: OpensSystems
  sealer: Pick<Sealer, 'seal' | 'open'>
  /** Under which address people and systems reach this Runtime, such as `https://agents.example.com`. */
  origin: string
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
}

export const proofOf = (secret: string): string => createHash('sha256').update(secret).digest('hex')
/** What each notice brings back: the area, the channel and its secret. Microsoft takes 128 characters, and an area has no more than 63. */
export const noticeToken = (areaId: string, channel: string, secret: string): string => `${areaId}.${Buffer.from(channel.replaceAll('-', ''), 'hex').toString('base64url')}.${secret}`
export function readToken(token: string): { areaId: string; channel: string; secret: string } | null {
  const [, areaId, short, secret] = /^([a-z0-9-]{1,63})\.([\w-]{22})\.([\w-]{32})$/.exec(token) ?? []
  if (areaId === undefined || short === undefined || secret === undefined) return null
  const hex = Buffer.from(short, 'base64url').toString('hex')
  return { areaId, channel: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), secret }
}

const HERE: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])
/** Both systems want https. A program on the same machine is there for tests, and is the only one that takes another address. */
const canBeReached = (origin: string): boolean => ((url) => url !== null && (url.protocol === 'https:' ? !HERE.has(url.hostname) : HERE.has(url.hostname)))(URL.parse(origin))

type Why = { why: string; aboutWhy: string | null }

export class SourceNews {
  private readonly lastMissing = new Map<string, number>()

  constructor(private readonly parts: NewsParts) {}

  /** Everything that is due in an area now. True: there is a reading to begin. */
  async round(areaId: string, signal: AbortSignal): Promise<boolean> {
    const now = this.now()
    const due = await this.inArea(areaId, 'news_due', async (tx) => {
      if (now.getTime() - (this.lastMissing.get(areaId) ?? 0) >= MISSING_EVERY_MS) await addMissingNews(tx, now)
      return newsIsDue(tx, now)
    })
    if (now.getTime() - (this.lastMissing.get(areaId) ?? 0) >= MISSING_EVERY_MS) this.lastMissing.set(areaId, now.getTime())
    if (!due.tend && !due.watch && !due.look) return false
    await this.tend(areaId)
    const claimed = this.at(CLAIMED_MS)
    const watches = await this.inArea(areaId, 'watches', (tx) => takeDueWatches(tx, this.now(), claimed, TAKEN_AT_ONCE))
    await this.each(areaId, watches, signal, (watch) => this.keep(areaId, watch, claimed, signal))
    const looks = await this.inArea(areaId, 'looks', (tx) => takeDueLooks(tx, this.now(), this.at(CLAIMED_MS), TAKEN_AT_ONCE))
    const found = await this.each(areaId, looks, signal, (look) => this.look(areaId, look, signal))
    return found.includes(true)
  }

  private now(): Date {
    return this.parts.clock.now()
  }
  private at(ms: number): Date {
    return new Date(this.now().getTime() + ms)
  }
  private inArea<T>(areaId: string, name: string, run: (tx: AreaTx) => Promise<T>): Promise<T> {
    return this.parts.store.inArea(areaId, run, `sources.${name}`)
  }
  /** What fails stays claimed for a while, and holds up nothing else. */
  private async each<T, R>(areaId: string, all: readonly T[], signal: AbortSignal, run: (one: T) => Promise<R>): Promise<R[]> {
    const [waiting, done] = [[...all], [] as R[]]
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, async () => {
      for (let one = waiting.shift(); one !== undefined && !signal.aborted; one = waiting.shift()) {
        try {
          done.push(await run(one))
        } catch (error) {
          signal.throwIfAborted()
          this.parts.log.warn('source_news_failed', { area: areaId, problem: error instanceof Error ? error.name : 'unknown', code: String((error as { code?: unknown } | null)?.code ?? '') })
        }
      }
    }))
    return done
  }

  // --- Which notices each source needs ------------------------------------------------------------------------------------------------------------

  private async tend(areaId: string): Promise<void> {
    const now = this.now()
    const sources = await this.inArea(areaId, 'to_tend', (tx) => takeSourcesToTend(tx, now, this.at(CLAIMED_MS), TAKEN_AT_ONCE))
    for (const { id } of sources) {
      await this.inArea(areaId, 'tend', async (tx) => {
        // as it is now, and not as it was when it was claimed
        const source = await getSource(tx, id, { holds: true })
        if (!source || !isSystem(source.kind)) return
        const { connection, settings } = systemOf(source.settings)
        const place = placeOfNotices(source.kind, settings)
        const why: WhyNoWatch | null = source.pausedAt !== null ? 'paused' : !source.atOnce || source.repeats === null ? 'off' : place === null ? 'no_notices' : !canBeReached(this.parts.origin) ? 'no_address' : null
        const watch = why !== null || place === null ? null : await watchOf(tx, { system: source.kind, connection, place }, now)
        // an administrator can give the Runtime another address
        await setWatchOfSource(tx, id, { watch, why, again: why === 'no_address' ? this.at(WATCH_EVERY_MS) : null }, now)
      })
    }
  }

  // --- The notices of a place ---------------------------------------------------------------------------------------------------------------------

  /** Asks for them, renews them, and sees whether they are still there. `claimed`: until then nobody else does. */
  private async keep(areaId: string, watch: DueWatch, claimed: Date, outer: AbortSignal): Promise<void> {
    const signal = AbortSignal.any([outer, AbortSignal.timeout(ASK_WITHIN_MS)])
    let next = this.at(WATCH_EVERY_MS)
    let system: Awaited<ReturnType<OpensSystems['open']>> | null = null
    try {
      system = await this.parts.systems.open(areaId, watch.connection, { signal, isByItself: true })
      const notices = system.system === watch.system ? system.notices() : null
      if (notices === null) throw new SystemProblem('places_closed', 'The connection leads to another system now.')
      next = await this.keepWith(areaId, watch, notices, signal)
    } catch (error) {
      if (outer.aborted) throw error
      const said = this.whyOf(error, system?.problem()?.code ?? null)
      if (said === null) throw error
      const { why, aboutWhy, isPassing, wait } = said
      const live = watch.channels.find(({ leavesAt, there }) => leavesAt === null && there !== null)
      // it is away for a moment, or wants to be left alone: what it has promised holds
      if (isPassing) next = this.at(wait ?? LATER_MS)
      if (!(isPassing && live && watch.state === 'arrive' && !this.isOver(live))) await this.setState(areaId, watch, 'none', { why, aboutWhy })
      if (watch.sources === 0) await this.forget(areaId, watch)
    }
    await this.inArea(areaId, 'next_watch', (tx) => setNextWatch(tx, watch.id, { claimed, next }))
  }

  private isYoung = ({ madeAt }: WatchChannel, ms: number): boolean => this.now().getTime() - madeAt.getTime() < ms
  private isOver = ({ endsAt }: WatchChannel): boolean => endsAt !== null && endsAt.getTime() <= this.now().getTime()

  /** When somebody looks at it again. */
  private async keepWith(areaId: string, watch: DueWatch, notices: NoticesOfSystem, signal: AbortSignal): Promise<Date> {
    const now = this.now()
    const live = watch.sources === 0 ? undefined : watch.channels.find(({ leavesAt }) => leavesAt === null)
    let isKept = false
    if (watch.sources > 0) {
      isKept = live !== undefined && live.address === this.addressOf(areaId, watch, live.id) && !this.isOver(live) && (await this.goesOn(areaId, watch, live, notices, signal))
      if (!isKept) await this.begin(areaId, watch, notices, signal)
    } else await this.inArea(areaId, 'leave', (tx) => leaveChannels(tx, watch.id, null, now))
    // the new ones are there, so the old ones can go
    const left = watch.channels.filter((channel) => channel.leavesAt !== null || (channel !== live ? true : !isKept))
    for (const channel of left) await this.end(areaId, channel, notices, signal)
    if (watch.sources === 0) await this.inArea(areaId, 'drop_watch', (tx) => dropWatch(tx, watch.id))
    const isWaiting = watch.system === 'google_drive' && watch.sources > 0 && (!isKept || (live?.begunAt === null && this.isYoung(live, FIRST_WORD_MS)))
    return this.at(isWaiting ? FIRST_WORD_MS + 5_000 : WATCH_EVERY_MS)
  }

  /** False: there has to be a new one. */
  private async goesOn(areaId: string, watch: DueWatch, live: WatchChannel, notices: NoticesOfSystem, signal: AbortSignal): Promise<boolean> {
    const now = this.now()
    let { there, endsAt } = live
    if (there === null || endsAt === null) {
      // a program was killed before it had heard the answer
      const found = notices.find ? await notices.find(live.address, { signal }) : null
      if (found === null) return false
      await this.inArea(areaId, 'channel', (tx) => noteChannel(tx, live.id, found))
      ;({ there, endsAt } = found)
    }
    const isLate = now >= renewsAt({ askedAt: live.askedAt, endsAt })
    const ask = isLate ? notices.renew : notices.look
    if (ask) {
      const until = await ask(there, { signal })
      if (until === null) {
        this.parts.log.warn('source_notices_ended', { area: areaId, watch: watch.id })
        await this.setState(areaId, watch, 'none', { why: 'ended', aboutWhy: null })
        return false
      }
      await this.inArea(areaId, 'channel', (tx) => noteChannel(tx, live.id, { there: there!, aboutThere: live.aboutThere, endsAt: until }, isLate ? now : null))
      await this.setState(areaId, watch, 'arrive')
      return true
    }
    // Google renews nothing, and does not say whether a channel is still there
    if (isLate || watch.why === 'lost') return false
    if (live.begunAt !== null) return watch.state === 'arrive' || (await this.setState(areaId, watch, 'arrive'), true)
    // its first word never came, and somebody has asked again since: Google tries it only once, so it takes a new one to see whether the address is open now
    if (watch.state === 'asked' && watch.since > live.madeAt) return false
    if (this.isYoung(live, FIRST_WORD_MS)) return true
    if (watch.state === 'asked') await this.setState(areaId, watch, 'none', { why: 'not_reached', aboutWhy: null })
    // the same without anybody who asks, once an hour
    return this.isYoung(live, WATCH_EVERY_MS)
  }

  private async begin(areaId: string, watch: DueWatch, notices: NoticesOfSystem, signal: AbortSignal): Promise<void> {
    const id = Bun.randomUUIDv7()
    const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url')
    const address = this.addressOf(areaId, watch, id)
    const madeAt = this.now()
    // both systems send something to the address before they answer
    await this.inArea(areaId, 'add_channel', async (tx) => {
      await addChannel(tx, watch.id, { id, proof: proofOf(secret), address }, madeAt)
      await leaveChannels(tx, watch.id, id, madeAt)
    })
    const ask = () => notices.begin(watch.place, { id, address, proof: noticeToken(areaId, id, secret) }, { signal })
    try {
      const channel = await ask().catch(async (error: unknown) => {
        if (!(error instanceof NoticesRefused && error.why === 'taken' && error.detail !== null)) throw error
        // it can be one of ours: the old one of this place, or one of which nobody here knows any more, such as after a database was brought back from a copy
        const old = watch.channels.find(({ there }) => there === error.detail)
        if (old) await this.end(areaId, old, notices, signal)
        else if (await this.isLeftBehind(areaId, watch, error.detail, notices, signal)) await notices.end({ there: error.detail, aboutThere: null }, { signal })
        else throw error
        return ask()
      })
      const isHere = await this.inArea(areaId, 'channel', (tx) => noteChannel(tx, id, channel))
      if (!isHere) return void (await notices.end(channel, { signal }))
    } catch (error) {
      // what the system has refused is nowhere. Of anything else nobody knows, and the next work looks for it
      if (error instanceof NoticesRefused) await this.inArea(areaId, 'drop_channel', (tx) => dropChannel(tx, id))
      throw error
    }
    this.parts.log.info('source_notices_asked', { area: areaId, watch: watch.id, system: watch.system })
    // Microsoft has reached the address before it answered. Google says so with its first notice, which can be here already
    // asked since the channel is there: whatever is later is somebody who asks once more (`goesOn`)
    if (notices.look) await this.setState(areaId, watch, 'arrive')
    else if (watch.state !== 'arrive' || watch.why === 'lost') await this.inArea(areaId, 'watch_asked', (tx) => setWatchState(tx, watch.id, { state: 'asked' }, madeAt, id))
  }

  /** It goes to this area, and no connection of it has it. */
  private async isLeftBehind(areaId: string, watch: DueWatch, there: string, notices: NoticesOfSystem, signal: AbortSignal): Promise<boolean> {
    const address = (await notices.goesTo?.(there, { signal })) ?? null
    const ours = this.addressOf(areaId, watch, '')
    return address !== null && address.startsWith(ours) && (await this.inArea(areaId, 'get_channel', (tx) => getChannel(tx, address.slice(ours.length)))) === null
  }

  /** It ends by itself some time, so what goes wrong here stops nothing. */
  private async end(areaId: string, channel: WatchChannel, notices: NoticesOfSystem, signal: AbortSignal): Promise<void> {
    if (channel.there !== null && !this.isOver(channel)) {
      try {
        await notices.end({ there: channel.there, aboutThere: channel.aboutThere }, { signal })
      } catch (error) {
        signal.throwIfAborted()
        const said = this.whyOf(error, null)
        if (said === null) throw error
        // it is tried again with the next work, as long as it lasts
        if (said.isPassing) return
      }
    }
    await this.inArea(areaId, 'drop_channel', (tx) => dropChannel(tx, channel.id))
  }

  /** Nobody wants it any more, and the system cannot be asked: its connection is deleted, or refused. */
  private async forget(areaId: string, watch: DueWatch): Promise<void> {
    await this.inArea(areaId, 'forget_watch', async (tx) => {
      for (const { id, endsAt, madeAt } of watch.channels) if (endsAt === null || this.now().getTime() - madeAt.getTime() > WATCH_EVERY_MS) await dropChannel(tx, id)
      await dropWatch(tx, watch.id)
    })
  }

  private setState(areaId: string, { id }: DueWatch, state: DueWatch['state'], { why, aboutWhy }: Partial<Why> = {}): Promise<void> {
    return this.inArea(areaId, 'watch_state', (tx) => setWatchState(tx, id, { state, why: why ?? null, aboutWhy: aboutWhy ?? null }, this.now()))
  }

  /** Area and channel stand in it, so that whoever did not hear an answer finds their own among all that the system has. They prove nothing. */
  private addressOf(areaId: string, { system }: DueWatch, channel: string): string {
    return `${this.parts.origin}${NOTICES_AT[system as keyof typeof NOTICES_AT]}?area=${encodeURIComponent(areaId)}&channel=${channel}`
  }

  /** Null: it is a mistake of ours. */
  private whyOf(error: unknown, said: string | null): (Why & { isPassing: boolean; wait: number | null }) | null {
    const passing = (why: string, wait: number | null = null) => ({ why, aboutWhy: said, isPassing: true, wait })
    if (error instanceof NoticesRefused) return { why: error.why === 'not_https' ? 'no_address' : error.why, aboutWhy: error.why === 'taken' ? null : error.detail, isPassing: false, wait: null }
    if (error instanceof BusyProblem) return passing('no_answer', waitOf(error.retryAfter, this.now()))
    if (error instanceof ConnectionProblem) return PASSING.has(error.code) ? passing('no_answer') : { why: 'connection', aboutWhy: error.code, isPassing: false, wait: null }
    if (error instanceof ConnectorError) {
      if (error.code === 'throttled') return passing('no_answer', waitOf(error.retryAfter, this.now()))
      return error.code === 'unauthorized' ? { why: 'connection', aboutWhy: said, isPassing: false, wait: null } : passing('no_answer')
    }
    return (error as { name?: unknown } | null)?.name === 'TimeoutError' ? passing('no_answer') : null
  }

  // --- Whether something is new -------------------------------------------------------------------------------------------------------------------

  /** True: something is, and a reading waits. */
  private async look(areaId: string, look: DueLook, outer: AbortSignal): Promise<boolean> {
    const { source, heard, heardAt } = look
    const signal = AbortSignal.any([outer, AbortSignal.timeout(ASK_WITHIN_MS)])
    let found: 'new' | 'same' | 'nobody_knows'
    let wait: number | null = null
    try {
      found = await this.isNew(areaId, look, signal)
    } catch (error) {
      if (outer.aborted) throw error
      const said = this.whyOf(error, null)
      if (said === null) throw error
      // what is wrong with the connection says the next reading, which its owner hears about
      this.parts.log.info('source_look_failed', { area: areaId, source: source.id, why: said.aboutWhy ?? said.why })
      wait = said.wait ?? LOOK_EVERY_MS
      found = 'same'
    }
    return this.inArea(areaId, 'end_look', async (tx) => {
      const now = this.now()
      if (found === 'new') {
        const held = await getSource(tx, source.id, { holds: true })
        if (!held || held.pausedAt !== null) return false
        const number = await openReading(tx, held, { askedBy: madeBySource(held.id), hosts: [`source:${held.id}`], because: heard > 0 ? 'notice' : 'look' }, now)
        return number !== null
      }
      const isWaitedFor = wait === null && heardAt !== null && now.getTime() - heardAt.getTime() < LISTED_WITHIN_MS
      await endNewsLook(tx, source.id, {
        claimed: heard, isDone: !isWaitedFor && wait === null,
        next: isWaitedFor ? new Date(now.getTime() + ONCE_MORE_MS) : wait !== null ? new Date(now.getTime() + wait) : found === 'nobody_knows' ? null : 'usual',
      }, now)
      return false
    })
  }

  private async isNew(areaId: string, { source, mark }: DueLook, signal: AbortSignal): Promise<'new' | 'same' | 'nobody_knows'> {
    const { connection, settings } = systemOf(source.settings)
    const system = await this.parts.systems.open(areaId, connection, { signal, isByItself: true })
    // its next reading says so
    if (system.system !== source.kind) return 'same'
    const reader = system.reader(settings, nodesOfSource(this.parts.store, areaId, source.id))
    const opened = (sealed: DueLook['mark']): string | null => {
      try {
        return sealed && this.parts.sealer.open(sealed, aboutMarker(areaId, source.id))
      } catch {
        // its key is gone
        return null
      }
    }
    if (reader.short) {
      const before = opened(mark)
      if (before === null) return (await reader.short.mark({ signal })) === null ? 'nobody_knows' : 'new'
      return (await reader.short.isNewer(before, { signal })) ? 'new' : 'same'
    }
    const marker = opened(await this.inArea(areaId, 'marker', (tx) => markerOfSource(tx, source.id)))
    if (marker === null) return 'new'
    try {
      const { items, more } = await reader.changes(marker, { runId: Bun.randomUUIDv7(), signal })
      return more || (await this.isAboutSource(areaId, source, items)) ? 'new' : 'same'
    } catch (error) {
      if (error instanceof ConnectorError && error.code === 'marker_expired') return 'new'
      throw error
    }
  }

  /** What is new in other folders of the library is none of this source. The next reading takes note of it. */
  private async isAboutSource(areaId: string, { id, settings }: DueLook['source'], items: readonly SourceChange[]): Promise<boolean> {
    const { topFolder } = systemOf(settings)
    if (items.length === 0 || topFolder === null) return items.length > 0
    const known = await this.inArea(areaId, 'files_there', async (tx) => ({ files: (await filesThere(tx, id)).map(({ there }) => there), folders: await foldersOfSource(tx, id) }))
    return isAbout(items, { files: known.files, folders: known.folders.map((folder) => ({ ...folder, isSharedAnew: false })), topFolder })
  }
}
const PASSING: ReadonlySet<string> = new Set(['unreachable', 'address_unknown', 'too_many_requests', 'held'])
