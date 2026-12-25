/**
 * Starts as `docs/agents/starts.md` describes them, in memory and with nothing that makes them fast or safe: one thing after the other, and
 * nothing stops in the middle. `any-order.integration.ts` compares the real ones with it.
 *
 * It shares no code with the real ones, also not for the times of a schedule. Where the page leaves a choice open, the sentence here says
 * which one the Runtime has made.
 */
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
/** What a program took a moment ago is still its own. After this time another one gives it to the engine. */
const LEFT_BEHIND = 5_000

export interface PlainTrigger {
  name: string
  kind: 'manual' | 'api' | 'event' | 'schedule'
  atOnce: number | null
  perHour: number | null
  /** Of a schedule. `hours`: null for every hour. */
  times?: { minutes: number[]; hours: number[] | null; zone: string }
  isNeverLate?: boolean
  /** What makes the key of its case: the day, a new one each time, or always the same. */
  key?: 'day' | 'run' | 'same'
}

/** A release of a package that has the workflow `returns`. */
export interface PlainRelease {
  id: string
  package: string
  zone: string
  /** For how long a case keeps its key. */
  keep: number
  needsPieces: boolean
  triggers: PlainTrigger[]
  isRevoked: boolean
  isRetired: boolean
}

export interface PlainRun {
  /** The real id, or for a schedule the name of the start and the planned time. */
  id: string
  /** Of the start: `orders.returns.desk`. */
  trigger: string
  release: string
  /** `(own)` when the id of the run is the key. */
  key: string
  by: string
  at: number
  deadline: number
  state: 'open' | 'done' | 'failed' | 'canceled' | 'overdue'
  begunAt: number | null
  /** It began only to end, because its time was over in the line. */
  wasOver: boolean
  engine: 'nothing' | 'has' | 'canceled'
  /** Nobody has to give it to the engine any more. */
  isSettled: boolean
}

interface Row {
  trigger: PlainTrigger
  package: string
  isGone: boolean
  nextAt: number | null
  lastAt: number | null
}

export interface PlainRequest {
  by: { kind: 'person' | 'api'; id: string }
  package?: string
  trigger?: string
  name?: string
  input: unknown
}

export interface PlainStop {
  id: string
  covers: 'workflow' | 'release' | 'area'
  target: string
}

const walls = new Map<string, { format: Intl.DateTimeFormat; known: Map<number, { day: string; hour: number; minute: number }> }>()
/** What a clock on the wall shows. */
export function wallOf(zone: string, at: number): { day: string; hour: number; minute: number } {
  let wall = walls.get(zone)
  if (!wall) walls.set(zone, (wall = { format: new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' }), known: new Map() }))
  let found = wall.known.get(at)
  if (!found) {
    const [day, time] = wall.format.format(at).split(' ') as [string, string]
    const [hour, minute] = time.split(':').map(Number) as [number, number]
    wall.known.set(at, (found = { day, hour, minute }))
  }
  return found
}

/** Whether a schedule has this minute. Asked for each one, so it needs no rule for how to find the next. */
function isTime({ minutes, hours, zone }: NonNullable<PlainTrigger['times']>, at: number): boolean {
  const now = wallOf(zone, at)
  if (!minutes.includes(now.minute)) return false
  if (hours === null) return true
  const before = wallOf(zone, at - HOUR)
  // the clock showed this an hour ago too: it comes twice, and the first time counts
  if (hours.includes(now.hour)) return before.hour !== now.hour
  // the hour before this one was left out, and what was planned for it comes now
  return before.hour === now.hour - 2 && hours.includes(now.hour - 1)
}
/** All times of the schedules here are at a full ten minutes. */
const STEP = 10 * MINUTE
function nextTime(times: NonNullable<PlainTrigger['times']>, after: number): number {
  let at = Math.floor(after / STEP) * STEP + STEP
  while (!isTime(times, at)) at += STEP
  return at
}
function lastTime(times: NonNullable<PlainTrigger['times']>, due: number, now: number): number {
  let at = Math.floor(now / STEP) * STEP
  while (at > due && !isTime(times, at)) at -= STEP
  return Math.max(at, due)
}

/** One spelling of a key: the sender may write a space more. */
const spelled = (text: string): string => text.trim().replace(/\s+/g, ' ')

export class PlainStarts {
  now = 0
  releases: PlainRelease[] = []
  /** By the package. */
  active: Record<string, string> = {}
  rows: Record<string, Row> = {}
  runs: PlainRun[] = []
  /** By the package and the key: who holds it, and until when. */
  cases: Record<string, { run: string; until: number }> = {}
  /** The names of senders, by the start, the sender and the name. */
  names: Record<string, { run: string; input: string | null; at: number }> = {}
  troubles: Record<string, number> = {}
  stops: PlainStop[] = []

  copy(): PlainStarts {
    const { now, releases, active, rows, runs, cases, names, troubles, stops } = this
    return Object.assign(new PlainStarts(), structuredClone({ now, releases, active, rows, runs, cases, names, troubles, stops }))
  }

  run = (id: string): PlainRun => this.runs.find((one) => one.id === id)!
  release = (id: string): PlainRelease => this.releases.find((one) => one.id === id)!

  // ---- who starts something

  /** A person or a program. */
  start({ by, package: ofPackage, trigger: named, name, input }: PlainRequest, id: string): string {
    const kind = by.kind === 'person' ? 'manual' : 'api'
    const fits = (trigger: string): boolean => (ofPackage === undefined || trigger.startsWith(`${ofPackage}.`)) && (named === undefined || trigger.endsWith(`.${named}`))
    const digest = JSON.stringify(input)
    if (name !== undefined) {
      // The same request again gives the same run, whatever has become of the release in the meantime
      const before = Object.entries(this.names).filter(([key, { at }]) => {
        const [trigger, sender, own] = key.split(' | ')
        return fits(trigger!) && sender === by.id && own === name && this.now <= at + 30 * DAY
      })
      if (before.length === 1) return this.again(before[0]![1], digest)
    }
    const all = Object.entries(this.rows).filter(([, { isGone }]) => !isGone).filter(([trigger]) => ofPackage === undefined || trigger.startsWith(`${ofPackage}.`))
    if (all.length === 0) return 'no_such_workflow'
    const fitting = all.filter(([trigger, row]) => fits(trigger) && row.trigger.kind === kind)
    if (fitting.length === 0) return 'not_started_this_way'
    if (fitting.length > 1) return 'say_which'
    return this.begin(fitting[0]![0], { id, by: by.id, isPerson: by.kind === 'person', input, sender: name === undefined ? null : `${by.id} | ${name}`, digest })
  }

  /** An event of another system, whose signature is right. */
  event(trigger: string, event: string, input: unknown, id: string): string {
    const row = this.rows[trigger]
    if (row?.trigger.kind !== 'event') return 'not_proven'
    const before = this.names[`${trigger} | shop | ${event}`]
    // Whether it says the same as before does not matter: a sender may write the time of the new attempt into it
    if (before && this.now <= before.at + 30 * DAY) return this.again(before, null)
    if (row.isGone) return this.refused(trigger, 'no_such_workflow', false)
    // A release that nobody trusts is not even asked what its input is
    if (this.release(this.active[row.package]!).isRevoked) return this.refused(trigger, 'release_revoked', false)
    if (input === null || typeof input !== 'object') return this.refused(trigger, 'input_wrong', false)
    const { order, pieces } = input as { order?: unknown; pieces?: unknown }
    return this.begin(trigger, { id, by: trigger, isPerson: false, input: { ...(order !== undefined && { order }), ...(pieces !== undefined && { pieces }) }, sender: `shop | ${event}`, digest: null })
  }

  private again(before: { run: string; input: string | null }, digest: string | null): string {
    return before.input !== null && before.input !== digest ? 'other_input' : `old ${before.run}`
  }

  private refused(trigger: string, reason: string, isPerson: boolean): string {
    if (!isPerson) this.trouble(`start.refused ${trigger} ${reason}`)
    return reason
  }

  private trouble(what: string): void {
    this.troubles[what] = (this.troubles[what] ?? 0) + 1
  }

  private begin(trigger: string, { id, by, isPerson, input, sender, digest, planned }: { id: string; by: string; isPerson: boolean; input: unknown; sender: string | null; digest: string | null; planned?: number }): string {
    const row = this.rows[trigger]!
    const release = this.release(this.active[row.package]!)
    // A sender may have given one name to several starts, and only now it is clear which one is meant
    const before = sender === null ? undefined : this.names[`${trigger} | ${sender}`]
    if (before && this.now <= before.at + 30 * DAY) return this.again(before, digest)
    if (release.isRevoked) return this.refused(trigger, 'release_revoked', isPerson)
    let key: string
    if (planned === undefined) {
      if (!isRight(input, release)) return this.refused(trigger, 'input_wrong', isPerson)
      key = spelled((input as { order: string }).order)
      if (key === '') return this.refused(trigger, 'no_case_key', isPerson)
    } else key = { day: wallOf(release.zone, planned).day, same: 'all returns', run: '(own)' }[row.trigger.key!]
    const place = `${row.package} | ${key}`
    const held = key === '(own)' ? undefined : this.cases[place]
    const isNew = !held || held.until <= this.now
    const run = isNew ? id : held.run
    if (sender !== null) this.names[`${trigger} | ${sender}`] = { run, input: digest, at: this.now }
    if (!isNew) return `old ${run}`
    this.cases[key === '(own)' ? `${row.package} | ${id}` : place] = { run, until: this.now + release.keep }
    const waits = row.trigger.atOnce !== null || row.trigger.perHour !== null
    this.runs.push({ id, trigger, release: release.id, key, by, at: this.now, deadline: this.now + DAY, state: 'open', begunAt: waits ? null : this.now, wasOver: false, engine: 'nothing', isSettled: false })
    return `new ${id}`
  }

  // ---- what programs do by themselves

  /** The program that answered brings the run to its engine, when that one takes something. */
  brings(answer: string): void {
    const run = answer.startsWith('new ') ? this.run(answer.slice(4)) : undefined
    if (run && run.begunAt !== null) this.give(run)
  }

  private give(run: PlainRun): void {
    run.engine = run.state === 'canceled' ? 'canceled' : 'has'
    run.isSettled = true
    // It looks at the time before the first step
    this.engineLooks()
  }

  /** What the engine has ends when its time is over. */
  engineLooks(): void {
    for (const run of this.runs) if (run.engine === 'has' && run.state === 'open' && this.now >= run.deadline) run.state = 'overdue'
  }

  /** `between`: what happens at the same moment, after so many of the schedules that are due, or one more: when the lines have moved. */
  round(engineAnswers: boolean, between?: { after: number; does(): void }): void {
    const due = this.dueSchedules().length
    this.schedules(engineAnswers, between)
    const lines = new Set(this.runs.filter(({ begunAt, isSettled }) => begunAt === null && !isSettled).map(({ trigger }) => trigger))
    const now: PlainRun[] = []
    for (const trigger of lines) now.push(...this.moveLine(trigger))
    if (between?.after === due + 1) between.does()
    if (!engineAnswers) return
    for (const run of now) this.give(run)
    for (const run of this.runs) if (!run.isSettled && run.begunAt !== null && run.begunAt <= this.now - LEFT_BEHIND) this.give(run)
  }

  private moveLine(trigger: string): PlainRun[] {
    const waiting = this.runs.filter((run) => run.trigger === trigger && run.begunAt === null && !run.isSettled)
    for (const run of waiting) if (run.state !== 'open') run.isSettled = true
    const open = waiting.filter(({ state }) => state === 'open').sort((a, b) => a.at - b.at)
    // Whose time is over does nothing but end, so it takes no place
    const over = open.filter(({ deadline }) => deadline <= this.now)
    for (const run of over) Object.assign(run, { begunAt: this.now, wasOver: true })
    const row = this.rows[trigger]!
    const { atOnce, perHour } = row.isGone ? { atOnce: null, perHour: null } : row.trigger
    const begun = this.runs.filter((run) => run.trigger === trigger && run.begunAt !== null && !run.wasOver)
    const free = Math.min(
      atOnce === null ? Infinity : atOnce - begun.filter(({ state }) => state === 'open').length,
      perHour === null ? Infinity : perHour - begun.filter(({ begunAt }) => begunAt! > this.now - HOUR).length,
    )
    const now = open.filter((run) => !over.includes(run)).slice(0, Math.max(0, free))
    for (const run of now) run.begunAt = this.now
    return [...over, ...now]
  }

  dueSchedules(): Array<[trigger: string, due: number]> {
    const due = Object.entries(this.rows).flatMap(([trigger, { nextAt }]): Array<[string, number]> => (nextAt !== null && nextAt <= this.now ? [[trigger, nextAt]] : []))
    return due.sort(([a, one], [b, other]) => one - other || (a < b ? -1 : 1))
  }

  private schedules(engineAnswers: boolean, between?: { after: number; does(): void }): void {
    const [stops, active] = [[...this.stops], { ...this.active }]
    const all = this.dueSchedules()
    for (const [at, [trigger, due]] of all.entries()) {
      if (between?.after === at) between.does()
      const row = this.rows[trigger]!
      if (stops.some(({ covers, target }) => covers === 'area' || (covers === 'workflow' ? target === 'returns' : target === active[row.package]))) continue
      // A release that came at this very moment may have other times
      if (row.nextAt !== due) continue
      const times = row.trigger.times!
      const planned = lastTime(times, due, this.now)
      if (this.now - planned <= MINUTE || !row.trigger.isNeverLate) {
        const answer = this.plan(trigger, planned)
        if (/^(new|old) /.test(answer)) row.lastAt = planned
        if (engineAnswers) this.brings(answer)
      }
      row.nextAt = nextTime(times, this.now)
    }
    if (between?.after === all.length) between.does()
  }

  private plan(trigger: string, planned: number): string {
    const name = new Date(planned).toISOString()
    const answer = this.begin(trigger, { id: `${trigger}@${name}`, by: trigger, isPerson: false, input: null, sender: `clock | ${name}`, digest: null, planned })
    // Its key is always the same: somebody should know that this schedule starts nothing any more
    if (answer.startsWith('old ')) {
      const run = this.run(answer.slice(4))
      if (run.by === trigger && run.at < planned) this.trouble(`schedule.same_case ${trigger}`)
    }
    return answer
  }

  /** Names are kept for 30 days. */
  cleanUp(): void {
    for (const [key, { at }] of Object.entries(this.names)) if (this.now > at + 30 * DAY) delete this.names[key]
  }

  // ---- releases, stops, and what becomes of a run

  activate(release: PlainRelease): string {
    if (release.isRevoked) return 'release_revoked'
    if (!this.releases.some(({ id }) => id === release.id)) this.releases.push(release)
    release.isRetired = false
    if (this.active[release.package] === release.id) return 'active'
    this.active[release.package] = release.id
    for (const trigger of release.triggers) {
      const name = `${release.package}.returns.${trigger.name}`
      const before = this.rows[name]
      const isSame = before !== undefined && !before.isGone && before.trigger.kind === 'schedule' && Bun.deepEquals(before.trigger.times, trigger.times)
      this.rows[name] = {
        trigger, package: release.package, isGone: false, lastAt: before?.lastAt ?? null,
        nextAt: trigger.kind !== 'schedule' ? null : isSame ? before.nextAt : nextTime(trigger.times!, this.now),
      }
    }
    this.end(release.package, release.triggers.map(({ name }) => name))
    return 'active'
  }

  retire(id: string): string {
    const release = this.release(id)
    if (release.isRevoked) return 'release_revoked'
    if (this.active[release.package] === id) {
      delete this.active[release.package]
      this.end(release.package, [])
    }
    release.isRetired = true
    return 'retired'
  }

  private end(ofPackage: string, stay: string[]): void {
    for (const row of Object.values(this.rows)) if (row.package === ofPackage && !stay.includes(row.trigger.name)) Object.assign(row, { isGone: true, nextAt: null })
  }

  /** The run comes to its end, or somebody lets it go again. False: it was in another state. */
  move(id: string, from: PlainRun['state'][], to: PlainRun['state']): string {
    const run = this.run(id)
    if (!from.includes(run.state)) return 'not moved'
    run.state = to
    this.engineLooks()
    return 'moved'
  }
}

function isRight(input: unknown, { needsPieces }: PlainRelease): boolean {
  if (input === null || typeof input !== 'object') return false
  const { order, pieces, ...others } = input as Record<string, unknown>
  if (typeof order !== 'string' || Object.keys(others).length > 0) return false
  return pieces === undefined ? !needsPieces : Number.isInteger(pieces) && Number(pieces) >= 1
}
