/**
 * Looks after the boxes of one machine or one cluster (SBX-1): some wait warm, so many are at work at the same time, and the others stand in
 * a line. It runs nothing before its own trial from the inside has found every way out closed (`probe.ts`), and tries that again each day.
 */
import { BOX_LANGUAGES, type Boxes, type BoxCall, type BoxEnd, type BoxLanguage, type BoxLimits, type BoxState, type BoxTimes, type BoxTrial, BROWSER, type Clock, COMPUTER, READER, WORKBENCH } from '../contracts/index.ts'
import { type BoxMaker, type MadeFor, NoBox, NoRoom } from './maker.ts'
import { whyNoName } from './names.ts'
import { type ProbePlace, PROBE_PLACES, probeAnswer, probeCall } from './probe.ts'
import { BoxSession, GRACE_MS, type SessionEnd } from './session.ts'
import { SITE, type SitesOptions } from './sites.ts'

export interface KeeperOptions {
  maker: BoxMaker
  /** What its boxes are for: programs, or the browser, which has an image of its own, for one call or to stay open. Without it, programs. */
  runs?: BoxUse
  clock: Pick<Clock, 'now'>
  limits: BoxLimits
  /** So many work at the same time. */
  most: number
  /** So many wait warm. */
  warm: number
  /** So long a call stands in the line. */
  waitMs: number
  /** `authorities`: those of the company, as PEM. A program that may reach a site trusts them beside the usual ones. */
  sites?: SitesOptions & { authorities?: string }
  /** Places of this installation that no box may reach, beside those that nobody may: its database. */
  places?: readonly ProbePlace[]
  log: KeeperLog
  /** Between two looks when no box can be made. */
  againMs?: number
}

export type BoxUse = 'programs' | typeof BROWSER | typeof COMPUTER | typeof WORKBENCH | typeof READER

export interface KeeperLog {
  info(event: string, details: Record<string, string | number | boolean | null>): void
  warn(event: string, details: Record<string, string | number | boolean | null>): void
}

/** The largest program, in bytes. */
export const MOST_PROGRAM = 256 * 1024
export const MOST_SITES = 100
/** Of the web of an area: what it allows and what it never opens. */
const MOST_SITES_OF_BROWSER = 1_000
/** A line that is longer than this is answered later than anybody waits. */
const MOST_WAITING = 500
/** A box that has waited for so long is thrown away unused: what it was made from may be another one by now. */
const WARM_MS = 15 * 60_000
const DAY_MS = 86_400_000
/** What nobody has read before it runs. */
const WHOSE: Record<BoxUse, string> = { programs: 'code that an agent has written', browser: 'what a page of the web brings along', computer: 'what a page of the web brings along', reader: 'what a page of the web brings along', workbench: 'the commands of an agent' }
const STARTS = 200
type Refused = Extract<BoxEnd, { kind: 'refused' }>
const BUSY: Refused = { kind: 'refused', code: 'busy', message: 'All boxes are at work, and none became free in time.' }
const OVER: Refused = { kind: 'refused', code: 'no_box', message: 'The service of the boxes is ending.' }

/** A box that stays open. */
export interface HeldBox {
  /** For the standard input of its program. */
  input(bytes: Uint8Array): void
  /** Ends it and takes it away, however often it is asked. */
  end(): Promise<void>
}

interface WarmBox {
  session: BoxSession
  since: number
}

export class BoxKeeper implements Boxes {
  private readonly over = new AbortController()
  private working: Promise<void> = Promise.resolve()
  private readonly warm: WarmBox[] = []
  private warming = 0
  private atWork = 0
  private readonly line: Array<() => void> = []
  private readonly starts: number[] = []
  /** Null: it works. */
  private why: string | null = 'The boxes are tried out just now.'
  private trials: BoxTrial[] = []
  private triedAt: Date | null = null
  /** Whether the first trial is over, however it ended. Before, nobody knows yet whether boxes work here. */
  hasTried = false
  private readonly firstTrial = Promise.withResolvers<void>()
  /** Resolves with the first trial, however it ended, and at the end of the service. */
  readonly tried = this.firstTrial.promise
  /** Boxes that are being made or taken away: whoever ends waits for them. */
  private readonly leaving = new Set<Promise<unknown>>()

  constructor(private readonly options: KeeperOptions) {}

  start(): void {
    this.working = this.look()
  }

  async stop(): Promise<void> {
    this.over.abort()
    this.firstTrial.resolve()
    await this.working
    for (const { session } of this.warm.splice(0)) this.takeAway(session)
    // one that is being made just now is taken away when it is there, and that is waited for too
    while (this.leaving.size > 0) await Promise.all(this.leaving)
  }

  get state(): BoxState {
    const { maker, limits, most } = this.options
    const sorted = [...this.starts].sort((a, b) => a - b)
    return {
      way: this.why === null ? maker.way : null, why: this.why, limits, most,
      atWork: this.atWork, waiting: this.line.length,
      startMs: sorted.length === 0 ? null : Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]!),
      trials: this.trials, triedAt: this.triedAt?.toISOString() ?? null,
    }
  }

  /** Why a call gets no box now. Null: nothing stands against it. */
  private refusal(call: BoxCall): Refused | null {
    const { runs = 'programs', limits, maker } = this.options
    const wrong = whyNot(call, limits, runs)
    if (wrong) return { kind: 'refused', ...wrong }
    if (this.over.signal.aborted) return OVER
    if (this.why !== null) return { kind: 'refused', code: 'no_box', message: this.why }
    if (call.writtenBy === 'agent' && maker.way === 'container') return { kind: 'refused', code: 'too_weak', message: `The walls of the boxes on this server are not strong enough for ${WHOSE[runs]}. That needs gVisor.` }
    return null
  }

  async run(call: BoxCall, signal?: AbortSignal): Promise<BoxEnd> {
    signal?.throwIfAborted()
    const refused = this.refusal(call)
    if (refused) return refused
    const asked = performance.now()
    if (!(await this.enter(signal))) return BUSY
    try {
      const waitedMs = performance.now() - asked
      const first = await this.inBox(call, waitedMs, signal)
      // a box that ended before the program began has done nothing, so another one can take its place
      return first.kind === 'lost' && first.times.tookMs === 0 ? await this.inBox(call, waitedMs, signal) : first
    } finally {
      this.leave()
    }
  }

  /** A box that stays open and is spoken with (SBX-4), until somebody ends it, its program ends, or the time of the call is over. It has a place like any other box. */
  async hold(call: BoxCall, { output, ended, sites }: { output(piece: Uint8Array): void; ended(): void; /** For a place that has to know the end of a box when it begins one. */ keepSeconds?: number; /** What is different for this one. */ sites?: Partial<SitesOptions> }): Promise<HeldBox | Refused> {
    const refused = this.refusal(call)
    if (refused) return refused
    if (!(await this.enter())) return BUSY
    let session: BoxSession
    try {
      session = await (call.made ? this.make(undefined, { ...call.made, limits: call.limits }) : this.take())
    } catch (error) {
      this.leave()
      if (this.over.signal.aborted) return OVER
      if (error instanceof NoRoom) return { kind: 'refused', code: 'busy', message: error.message }
      if (!(error instanceof NoBox)) throw error
      this.doesNotWork(error.message)
      return { kind: 'refused', code: 'no_box', message: error.message }
    }
    const end = async (): Promise<void> => void (await this.takeAway(session))
    const time = setTimeout(end, call.limits.seconds * 1000 + GRACE_MS)
    const cancel = () => void end()
    this.over.signal.addEventListener('abort', cancel, { once: true })
    void session.run(call, { inside: [], ...this.options.sites, ...sites }, () => performance.now(), output).then(({ errors }) => {
      if (errors !== '') this.options.log.warn(`${call.language}_said`, { box: session.box.name, why: errors.slice(-1000) })
    }, () => {}).finally(async () => {
      clearTimeout(time)
      this.over.signal.removeEventListener('abort', cancel)
      ended()
      await end()
      this.leave()
    })
    return { input: (bytes) => session.input(bytes), end }
  }

  private async inBox(call: BoxCall, waitedMs: number, signal?: AbortSignal): Promise<BoxEnd> {
    const from = performance.now()
    let session: BoxSession
    try {
      session = await this.take(signal)
    } catch (error) {
      signal?.throwIfAborted()
      if (this.over.signal.aborted) return OVER
      if (error instanceof NoRoom) return { kind: 'refused', code: 'busy', message: error.message }
      if (!(error instanceof NoBox)) throw error
      this.doesNotWork(error.message)
      return { kind: 'refused', code: 'no_box', message: error.message }
    }
    let why: 'time' | 'canceled' | null = null
    const end = (reason: NonNullable<typeof why>) => {
      why ??= reason
      this.takeAway(session)
    }
    // from the first line of the program on, and before that as long as a box may take to begin
    const time = setTimeout(end, call.limits.seconds * 1000 + GRACE_MS, 'time')
    const cancel = () => end('canceled')
    const until = signal ? AbortSignal.any([signal, this.over.signal]) : this.over.signal
    until.addEventListener('abort', cancel, { once: true })
    try {
      const said = await session.run(call, this.options.sites ?? { inside: [] }, () => performance.now())
      signal?.throwIfAborted()
      const times: BoxTimes = { waitedMs: Math.round(waitedMs), startMs: Math.round((said.begunAt ?? said.endedAt) - from), tookMs: said.begunAt === null ? 0 : Math.max(1, Math.round(said.endedAt - said.begunAt)) }
      if (said.begunAt !== null) {
        this.starts.push(times.startMs)
        if (this.starts.length > STARTS) this.starts.shift()
      }
      // the time of the call may run out while the box is taken away, and that is not what ended it
      const wasEnded = why
      const { outOfMemory } = await this.takeAway(session, said.end === null && wasEnded === null)
      return endOf(said, times, wasEnded === 'time', outOfMemory)
    } finally {
      clearTimeout(time)
      until.removeEventListener('abort', cancel)
      this.takeAway(session)
    }
  }

  /** A box that is ready: a warm one, or a new one. */
  private async take(signal?: AbortSignal): Promise<BoxSession> {
    const warm = this.warm.shift()
    void this.fill()
    return warm ? warm.session : this.make(signal)
  }

  private make(signal?: AbortSignal, made?: MadeFor): Promise<BoxSession> {
    const making = this.makeOne(signal, made)
    const over = making.then(() => {}, () => {})
    this.leaving.add(over)
    void over.finally(() => this.leaving.delete(over))
    return making
  }

  private async makeOne(signal?: AbortSignal, made?: MadeFor): Promise<BoxSession> {
    const until = signal ? AbortSignal.any([signal, this.over.signal]) : this.over.signal
    const session = new BoxSession(await this.options.maker.make(until, made))
    if (until.aborted) {
      this.takeAway(session)
      until.throwIfAborted()
    }
    const stop = () => void this.takeAway(session)
    until.addEventListener('abort', stop, { once: true })
    try {
      const why = await session.whyNotReady()
      if (why === null) return session
      this.takeAway(session)
      until.throwIfAborted()
      throw new NoBox(why)
    } finally {
      until.removeEventListener('abort', stop)
    }
  }

  private async fill(): Promise<void> {
    const { warm, log } = this.options
    while (this.why === null && !this.over.signal.aborted && this.warm.length + this.warming < warm) {
      this.warming++
      try {
        this.warm.push({ session: await this.make(), since: performance.now() })
      } catch (error) {
        if (this.over.signal.aborted) return
        log.warn('box_not_made', { why: (error as Error).message })
        return
      } finally {
        this.warming--
      }
    }
  }

  private readonly gone = new WeakMap<BoxSession, Promise<{ outOfMemory: boolean }>>()
  private takeAway(session: BoxSession, isLost = false): Promise<{ outOfMemory: boolean }> {
    const known = this.gone.get(session)
    if (known) return known
    const going = session.box.remove(isLost).catch((error: unknown) => {
      this.options.log.warn('box_not_taken_away', { box: session.box.name, why: (error as Error).message })
      return { outOfMemory: false }
    })
    this.gone.set(session, going)
    this.leaving.add(going)
    void going.finally(() => this.leaving.delete(going))
    return going
  }

  /** Waits for a free place. False: there was none in time. */
  private async enter(signal?: AbortSignal): Promise<boolean> {
    if (this.atWork < this.options.most) {
      this.atWork++
      return true
    }
    if (this.line.length >= MOST_WAITING) return false
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const go = () => resolve(true)
    const giveUp = () => {
      const at = this.line.indexOf(go)
      if (at >= 0) {
        this.line.splice(at, 1)
        resolve(false)
      }
    }
    this.line.push(go)
    const time = setTimeout(giveUp, this.options.waitMs)
    signal?.addEventListener('abort', giveUp, { once: true })
    const isIn = await promise.finally(() => {
      clearTimeout(time)
      signal?.removeEventListener('abort', giveUp)
    })
    if (isIn && signal?.aborted) this.leave()
    signal?.throwIfAborted()
    return isIn
  }

  /** The place goes to the next one in the line, or it is free. */
  private leave(): void {
    const next = this.line.shift()
    if (next) next()
    else this.atWork--
  }

  private doesNotWork(why: string): void {
    // once for each reason, and at the first start too: the log is where an administrator looks first
    if (this.why !== why) this.options.log.warn('boxes_do_not_work', { why })
    this.why = why
    for (const { session } of this.warm.splice(0)) this.takeAway(session)
  }

  private isTried(): void {
    this.hasTried = true
    this.firstTrial.resolve()
  }

  /** Until the end: looks whether boxes can be made, tries them out, and keeps the warm ones fresh. */
  private async look(): Promise<void> {
    const { maker, clock, log, againMs = 15_000 } = this.options
    const { signal } = this.over
    let isClear = false
    while (!signal.aborted) {
      try {
        if (!isClear) {
          const left = await maker.clear(signal)
          if (left > 0) log.info('boxes_of_before_taken_away', { boxes: left })
          isClear = true
        }
        if (this.why !== null || this.triedAt === null || clock.now().getTime() - this.triedAt.getTime() >= DAY_MS) await this.tryOut()
        this.isTried()
        for (const old of this.warm.filter(({ since }) => performance.now() - since > WARM_MS)) {
          this.warm.splice(this.warm.indexOf(old), 1)
          this.takeAway(old.session)
        }
        await this.fill()
      } catch (error) {
        if (signal.aborted) return
        this.doesNotWork(error instanceof NoBox ? error.message : 'No box can be made.')
        this.isTried()
        if (!(error instanceof NoBox)) log.warn('box_broken', { why: String((error as Error).message) })
      }
      await new Promise<void>((resolve) => {
        const time = setTimeout(resolve, againMs)
        signal.addEventListener('abort', () => (clearTimeout(time), resolve()), { once: true })
      })
    }
  }

  /** Our own program tries to get out of a box. Rejects with `NoBox` when it could. */
  private async tryOut(): Promise<void> {
    const { maker, clock, limits, places = [], log } = this.options
    await maker.check(this.over.signal)
    const end = await this.inBox(probeCall(maker.way, [...PROBE_PLACES, ...places], { ...limits, seconds: Math.max(limits.seconds, 60) }), 0, this.over.signal)
    const found = end.kind === 'ended' && end.code === 0 ? probeAnswer(end.output) : null
    if (!found) throw new NoBox(end.kind === 'refused' ? end.message : `The trial of the box did not come to its end (${end.kind === 'ended' ? 'an error' : end.kind === 'broke_off' ? end.limit : 'lost'}).`)
    this.trials = found.trials
    this.triedAt = clock.now()
    const open = found.trials.filter(({ refused }) => !refused).map(({ what }) => what)
    if (open.length > 0) throw new NoBox(`The walls of the box have a hole. From the inside it could reach or do: ${open.join(', ')}.`)
    if (maker.way === 'gvisor' && !found.isGvisor) throw new NoBox('The boxes are said to run in gVisor, and they do not.')
    if (this.why !== null) log.info('boxes_work', { way: maker.way, trials: found.trials.length })
    this.why = null
  }
}

function endOf(said: SessionEnd, times: BoxTimes, wasEnded: boolean, outOfMemory: boolean): BoxEnd {
  const { end, output, errors, files } = said
  if (end) return end.broke === null ? { kind: 'ended', code: end.code, signal: end.signal, output, errors, files, times } : { kind: 'broke_off', limit: end.broke, output, errors, times }
  if (wasEnded) return { kind: 'broke_off', limit: 'time', output, errors, times }
  if (outOfMemory) return { kind: 'broke_off', limit: 'memory', output, errors, times }
  return { kind: 'lost', message: 'The box ended before the program was done.', times }
}

/** Why a call is no call for these boxes. */
function whyNot({ language, program, files, sites, never = [], limits }: BoxCall, most: BoxLimits, runs: BoxUse): { code: 'too_large' | 'bad_call'; message: string } | null {
  const bad = (message: string) => ({ code: 'bad_call' as const, message })
  const large = (message: string) => ({ code: 'too_large' as const, message })
  const isBrowser = runs !== 'programs'
  if (isBrowser ? language !== runs : !BOX_LANGUAGES.includes(language as BoxLanguage)) return bad(runs === WORKBENCH ? 'This box is a workbench, and runs no single program.' : isBrowser ? 'This box has a browser, and runs no program.' : 'There are boxes for Python and for JavaScript.')
  for (const [name, value] of Object.entries(most) as Array<[keyof BoxLimits, number]>) {
    const asked = limits[name]
    if (!Number.isFinite(asked) || asked <= 0) return bad(`The limit ${name} is no number above 0.`)
    if (asked > value) return large(`The limit ${name} is higher than this server allows (${value}).`)
  }
  if (Buffer.byteLength(program) > MOST_PROGRAM) return large(`The program has more than ${MOST_PROGRAM / 1024} KB.`)
  if (sites.length + never.length > (isBrowser ? MOST_SITES_OF_BROWSER : MOST_SITES) || [...sites, ...never].some((site) => !SITE.test(site))) return bad('A site is written like prices.example.com or *.example.com.')
  const seen = new Set<string>()
  for (const { name } of files) {
    const why = whyNoName(name)
    if (why) return bad(`The name of a file ${why}.`)
    if (seen.has(name)) return bad('Two files have the same name.')
    seen.add(name)
  }
  if (files.reduce((sum, { bytes }) => sum + bytes.byteLength, 0) > limits.disk) return large('The files of the call are larger than its folder.')
  return null
}
