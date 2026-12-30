/**
 * Measures from outside how often the hosted Runtimes of an installation are there (RDY-8, #2134). It runs at two places or more, away from the Runtimes: docs/agents/hosted-runtime-operators.md#measure-from-two-places.
 *
 *   bun measure.ts run      measures until it is stopped
 *   bun measure.ts check    asks the platform and the addresses of others once, and says what is wrong
 *   bun measure.ts health   exits 0 while `run` works, for the container
 *
 * In every minute it asks each Runtime, through the address that people use, for its page of sign-in, its health and a small run, with three tries within half a minute. Then it sends one letter for each to the platform.
 * What it cannot send it keeps, also over a restart, for three days. When it does not reach the addresses of others either, it is itself cut off, and says so: such a minute counts for nothing.
 *
 * It is one file without a package, so that whoever wonders what it does can read it.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MINUTE = 60_000
/** When a try begins, from the full minute on, and how long one may take. */
const TRIES = [0, 10_000, 20_000]
const TRY_MS = 8_000
/** So long the list of the Runtimes is waited for. */
const LIST_MS = 1_000
/** Runtimes that are looked at together. */
const AT_ONCE = 200
/** As the platform takes them in one report. */
const RUNTIMES_IN_REPORT = 1_000
const MINUTES_IN_REPORT = 1_440
const LETTERS_IN_REPORT = 200_000
const KEPT_MS = 3 * 24 * 60 * MINUTE
/** A clock that is wrong by more would write minutes down that were others. */
const CLOCK_MS = 5_000

export interface Settings {
  /** Of the platform: `https://app.example.com`. */
  platform: string
  key: string
  /** Addresses of others, two at least, by which it knows whether it is itself in order. */
  others: string[]
  /** The folder in which it keeps what is not sent yet. */
  state: string
}

/** From the environment. Throws with every problem in one text. */
export function settingsOf(env: Record<string, string | undefined>, read = (path: string) => readFileSync(path, 'utf8')): Settings {
  const wrong: string[] = []
  const address = (name: string, value: string): string => {
    const url = URL.parse(value)
    const isHere = url?.protocol === 'http:' && /^(?:localhost|127\.0\.0\.1|.+\.localhost)$/.test(url.hostname)
    if (!url || (url.protocol !== 'https:' && !isHere) || url.username || url.password) wrong.push(`${name} is an https address`)
    return value
  }
  const platform = address('NEXGILE_MEASURE_PLATFORM', env.NEXGILE_MEASURE_PLATFORM?.trim() ?? '').replace(/\/+$/, '')
  let key = env.NEXGILE_MEASURE_KEY?.trim() ?? ''
  if (!key && env.NEXGILE_MEASURE_KEY_FILE) {
    try {
      key = read(env.NEXGILE_MEASURE_KEY_FILE).trim()
    } catch {
      wrong.push('NEXGILE_MEASURE_KEY_FILE cannot be read')
    }
  }
  if (!/^[\w-]{32,200}$/.test(key)) wrong.push('NEXGILE_MEASURE_KEY (or _KEY_FILE) is the key of this place: at least 32 letters, digits, - and _')
  const others = (env.NEXGILE_MEASURE_OTHERS ?? '').split(',').map((one) => one.trim()).filter(Boolean)
  for (const one of others) address('NEXGILE_MEASURE_OTHERS', one)
  if (new Set(others.map((one) => URL.parse(one)?.host)).size < 2) wrong.push('NEXGILE_MEASURE_OTHERS names at least two addresses of others, at different names, with commas between them')
  if (wrong.length > 0) throw new Error(wrong.join('\n'))
  return { platform, key, others, state: env.NEXGILE_MEASURE_STATE?.trim() || '/var/lib/nexgile-measure' }
}

interface Runtime {
  id: string
  address: string
}
/** `u`, `n`, `p`, `h`, `c` and `x`, as docs/agents/hosted-runtime.md#uptime explains them. */
type Look = 'u' | 'n' | 'p' | 'h' | 'c' | 'x'
/** By the Runtime and the minute: what was seen, and in how many milliseconds the page came. */
type Kept = Map<string, Map<number, [look: Look, ms: number]>>

export interface World {
  fetch(address: string, init: RequestInit): Promise<Response>
  now(): number
  sleep(ms: number): Promise<void>
  log(level: 'info' | 'warn' | 'error', event: string, more?: Record<string, unknown>): void
}

const words = (err: unknown): string => (err instanceof Error ? `${err.name}: ${(err as { code?: string }).code ?? err.message}` : String(err)).slice(0, 200)

export class Measure {
  private readonly kept: Kept = new Map()
  private runtimes: Runtime[] = []
  /** Said once, and again when it changes. */
  private isClockRight = true
  private isReached = true

  constructor(private readonly settings: Settings, private readonly world: World) {
    mkdirSync(settings.state, { recursive: true })
    try {
      const { kept, runtimes } = JSON.parse(readFileSync(this.file('kept.json'), 'utf8')) as { kept: Array<[string, Array<[number, [Look, number]]>]>; runtimes: Runtime[] }
      for (const [id, minutes] of kept) this.kept.set(id, new Map(minutes))
      this.runtimes = runtimes
    } catch {
      // the first start, or a file that was cut off
    }
  }

  private file(name: string): string {
    return join(this.settings.state, name)
  }

  /** How many minutes wait to be sent. */
  get waiting(): number {
    return [...this.kept.values()].reduce((sum, minutes) => sum + minutes.size, 0)
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const next = Math.floor(this.world.now() / MINUTE) * MINUTE + MINUTE
      await this.world.sleep(next - this.world.now())
      if (signal.aborted) return
      await this.minute(next).catch((err: unknown) => this.world.log('error', 'measure_failed', { problem: words(err) }))
      writeFileSync(this.file('alive'), String(this.world.now()))
    }
  }

  /** Everything of the minute that begins now. */
  async minute(at: number): Promise<void> {
    const asked = this.ask()
    // a platform that is slow or away must not move the time at which everybody is looked at: then it is the list of the minute before
    await Promise.race([asked, this.world.sleep(LIST_MS)])
    const seen = await this.look(at)
    await asked
    if (this.isClockRight) {
      for (const [id, one] of seen) {
        const minutes = this.kept.get(id) ?? new Map<number, [Look, number]>()
        this.kept.set(id, minutes.set(at, one))
      }
    }
    this.forget(at)
    this.keep()
    await this.send()
    this.keep()
  }

  // --- The platform ------------------------------------------------------------------------------------------------

  private call(path: string, init: RequestInit = {}): Promise<Response> {
    return this.world.fetch(`${this.settings.platform}/api/studio-hosted/places${path}`, {
      ...init, headers: { authorization: `Bearer ${this.settings.key}`, 'content-type': 'application/json' }, redirect: 'error', keepalive: false, signal: AbortSignal.timeout(TRY_MS),
    })
  }

  /** Which Runtimes there are. Those of before while nobody answers: then they are most likely not there either, and that is what has to be written down. */
  async ask(): Promise<boolean> {
    const began = this.world.now()
    let problem: string
    try {
      const answer = await this.call('/list')
      if (answer.ok) {
        const { at, runtimes } = (await answer.json()) as { at: string; runtimes: Runtime[] }
        // it was somewhere between the question and the answer
        const [early, late] = [began - Date.parse(at), Date.parse(at) - this.world.now()]
        const isRight = Math.max(early, late) <= CLOCK_MS
        if (isRight !== this.isClockRight) this.world.log(isRight ? 'info' : 'error', isRight ? 'measure_clock_right' : 'measure_clock_wrong', { behind_ms: late, ahead_ms: early })
        this.isClockRight = isRight
        this.runtimes = runtimes
        if (!this.isReached) this.world.log('info', 'measure_platform_there')
        return (this.isReached = true)
      }
      problem = `HTTP ${answer.status}`
      await answer.body?.cancel()
    } catch (err) {
      problem = words(err)
    }
    if (this.isReached) this.world.log('warn', 'measure_platform_away', { problem })
    return (this.isReached = false)
  }

  /** Sends what waits, the oldest first. What the platform did not take stays. */
  async send(): Promise<void> {
    while (this.kept.size > 0) {
      const runtimes: Array<{ id: string; from: string; looks: string; ms: number[] }> = []
      const sent: Array<[id: string, minute: number]> = []
      for (const [id, minutes] of this.kept) {
        if (runtimes.length === RUNTIMES_IN_REPORT || sent.length >= LETTERS_IN_REPORT) break
        const from = Math.min(...minutes.keys())
        const count = Math.min(MINUTES_IN_REPORT, (Math.max(...minutes.keys()) - from) / MINUTE + 1)
        const row = Array.from({ length: count }, (_, i) => minutes.get(from + i * MINUTE) ?? (['.', 0] as const))
        runtimes.push({ id, from: new Date(from).toISOString(), looks: row.map(([look]) => look).join(''), ms: row.map(([, ms]) => ms) })
        row.forEach(([look], i) => look !== '.' && sent.push([id, from + i * MINUTE]))
      }
      let status = 0
      let problem = ''
      try {
        const answer = await this.call('/results', { method: 'POST', body: JSON.stringify({ runtimes }) })
        status = answer.status
        problem = (await answer.text()).slice(0, 300)
      } catch (err) {
        problem = words(err)
      }
      const isTaken = status >= 200 && status < 300
      // it will never take these, and must not stand in the way of the next ones
      const isRefused = [400, 413, 422].includes(status)
      if (!isTaken) this.world.log(isRefused ? 'error' : 'warn', isRefused ? 'measure_refused' : 'measure_not_sent', { status, problem, minutes: sent.length })
      if (!isTaken && !isRefused) return
      for (const [id, minute] of sent) {
        const minutes = this.kept.get(id)
        minutes?.delete(minute)
        if (minutes?.size === 0) this.kept.delete(id)
      }
    }
  }

  // --- The Runtimes ------------------------------------------------------------------------------------------------

  private async look(at: number): Promise<Map<string, [Look, number]>> {
    const waiting = [...this.runtimes]
    const seen = new Map<string, [Look, number]>()
    // whether this place is in order is asked once in a minute, and only when something did not answer
    let self: Promise<boolean> | null = null
    await Promise.all(
      Array.from({ length: Math.min(AT_ONCE, waiting.length) }, async () => {
        for (let one = waiting.shift(); one; one = waiting.shift()) {
          const { look, ms } = await this.lookAt(one, at)
          seen.set(one.id, look === 'u' || look === 'n' || (await (self ??= this.isInOrder())) ? [look, ms] : ['x', 0])
        }
      }),
    )
    return seen
  }

  private async lookAt({ address }: Runtime, at: number): Promise<{ look: Look; ms: number }> {
    const began = Math.max(at, this.world.now())
    let [page, health, check]: [number | null, boolean, 'u' | 'n' | null] = [null, false, null]
    for (const wait of TRIES) {
      await this.world.sleep(began + wait - this.world.now())
      ;[page, health, check] = await Promise.all([page ?? this.page(address), health || this.health(address), check ?? this.check(address)])
      if (page !== null && health && check) return { look: check, ms: page }
    }
    return { look: page === null ? 'p' : health ? 'c' : 'h', ms: page ?? 0 }
  }

  private async of<T>(address: string, headers: Record<string, string>, read: (answer: Response) => Promise<T | null>): Promise<T | null> {
    try {
      // a new connection each time, as somebody who comes for the first time has it
      return await read(await this.world.fetch(address, { headers, redirect: 'manual', keepalive: false, signal: AbortSignal.timeout(TRY_MS) }))
    } catch {
      return null
    }
  }

  private async page(address: string): Promise<number | null> {
    const began = this.world.now()
    return this.of(`${address}/`, { accept: 'text/html' }, async (answer) => {
      await answer.arrayBuffer()
      return answer.status < 400 ? Math.max(0, Math.round(this.world.now() - began)) : null
    })
  }

  private async health(address: string): Promise<boolean> {
    return (await this.of(`${address}/health/ready`, {}, async (answer) => (await answer.arrayBuffer(), answer.status === 200 || null))) ?? false
  }

  private check(address: string): Promise<'u' | 'n' | null> {
    return this.of(`${address}/.nexgile/check`, { authorization: `Bearer ${this.settings.key}` }, async (answer) => {
      const said = await answer.text()
      // a Runtime of before there was such a run
      if (answer.status === 404) return 'n'
      if (answer.status !== 200) return null
      const { check } = JSON.parse(said) as { check?: string }
      return check === 'passed' ? 'u' : check === 'none' ? 'n' : null
    })
  }

  /** Whether one of the others answers. What it says does not matter. */
  async isInOrder(): Promise<boolean> {
    const answers = await Promise.all(this.settings.others.map((address) => this.of(address, {}, async (answer) => (await answer.body?.cancel(), true))))
    const isInOrder = answers.some((one) => one === true)
    if (!isInOrder) this.world.log('warn', 'measure_cut_off')
    return isInOrder
  }

  // --- What waits --------------------------------------------------------------------------------------------------

  private forget(now: number): void {
    let lost = 0
    for (const [id, minutes] of this.kept) {
      for (const minute of minutes.keys()) if (minute < now - KEPT_MS && minutes.delete(minute)) lost++
      if (minutes.size === 0) this.kept.delete(id)
    }
    if (lost > 0) this.world.log('error', 'measure_forgotten', { minutes: lost })
  }

  private keep(): void {
    try {
      const file = this.file('kept.json')
      writeFileSync(`${file}.new`, JSON.stringify({ kept: [...this.kept].map(([id, minutes]) => [id, [...minutes]]), runtimes: this.runtimes }), { mode: 0o600 })
      renameSync(`${file}.new`, file)
    } catch (err) {
      this.world.log('error', 'measure_not_kept', { problem: words(err) })
    }
  }
}

/** Whether `run` finished a minute within the last three. */
export function isAlive(state: string, now: number): boolean {
  try {
    return now - statSync(join(state, 'alive')).mtimeMs < 3 * MINUTE
  } catch {
    return false
  }
}

if (import.meta.main) {
  const world: World = {
    fetch: (address, init) => fetch(address, init), now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms))),
    log: (level, event, more = {}) => console.log(JSON.stringify({ ts: new Date().toISOString(), level, event, ...more })),
  }
  const [what = 'run'] = process.argv.slice(2)
  let settings: Settings
  try {
    settings = settingsOf(process.env)
  } catch (err) {
    console.error((err as Error).message)
    process.exit(2)
  }
  if (what === 'health') process.exit(isAlive(settings.state, Date.now()) ? 0 : 1)
  if (what === 'check') {
    const measure = new Measure(settings, world)
    const [isReached, isInOrder] = [await measure.ask(), await measure.isInOrder()]
    console.log(isReached && isInOrder ? 'Everything is in order.' : 'Something is wrong: the lines above say what.')
    process.exit(isReached && isInOrder ? 0 : 1)
  }
  if (what !== 'run') {
    console.error('Say run, check or health.')
    process.exit(2)
  }
  const stopped = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => (stopped.abort(), process.exit(0)))
  rmSync(join(settings.state, 'alive'), { force: true })
  world.log('info', 'measure_started', { platform: settings.platform, others: settings.others.length })
  await new Measure(settings, world).run(stopped.signal)
}
