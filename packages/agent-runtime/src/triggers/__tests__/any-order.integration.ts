/**
 * Everything that starts runs, in random order: people, programs that send a request again, signed events and schedules, with equal keys, lines
 * and their limits, releases that change, are retired or are trusted no more, stops, an engine that does not answer, two programs on one
 * database, weeks in which nobody looks, and two things at the same moment. After each step the rows, the refusals that an operator reads and
 * what the engine has got are what `plain-starts.ts` says. Of two things at the same moment, one of the two orders has to be true.
 *
 * Each order has a number. To repeat one: `ANY_ORDER=17 bun run test:platform triggers/__tests__/any-order`; to try more: `ANY_ORDER=1000-2000`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type Random, randomFrom } from '../../testing/random.ts'
import { addStop, deleteOldTriggerEvents, endStop, listLines, moveRun, type RunState } from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import type { EventResult } from '../index.ts'
import { packageTest } from '../testing/index.ts'
import { DAY, HOUR, MINUTE, type PlainRelease, type PlainRequest, type PlainRun, PlainStarts, type PlainStop, type PlainTrigger, wallOf } from './plain-starts.ts'
import { SECRET, StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : 40] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
const STEPS = 70
const PACKAGES = ['orders', 'orders', 'orders', 'letters']
/** In one of these nights the clock goes forward, in one it goes back, and in the others nothing happens. */
const BEGINS = ['2027-01-04T12:00:00Z', '2027-03-27T20:10:00Z', '2027-10-30T17:20:00Z', '2027-03-13T23:00:00Z']
const CRONS: ReadonlyArray<{ cron: string; minutes: number[]; hours: number[] | null }> = [
  { cron: '30 2 * * *', minutes: [30], hours: [2] },
  { cron: '30 2 * * *', minutes: [30], hours: [2] },
  { cron: '0 8,20 * * *', minutes: [0], hours: [8, 20] },
  { cron: '10 * * * *', minutes: [10], hours: null },
  { cron: '*/20 * * * *', minutes: [0, 20, 40], hours: null },
]
const KEYS = { day: 'today()', run: '${run.id}', same: "lower('All Returns')" } as const

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

/** Something that happens: in the Runtime, and in the plain starts. Both give what whoever did it hears. */
interface Deed {
  says: string
  /** `id`: of the new run or release, when there is one. */
  real(): Promise<{ heard: string; id?: string }>
  plain(starts: PlainStarts, id: string): string
  /** What comes of it when it had looked at `seen` before the other thing happened, and does not go on with that. */
  late?(starts: PlainStarts, seen: PlainStarts): string | null
  /** It does several things one after the other, and what happens at the same moment can come between them. */
  around?(starts: PlainStarts, between: { after: number; does(): void }): string
  /** The program that looks. */
  program?: TestProgram
}

class Story {
  private plain = new PlainStarts()
  private readonly told: string[] = []
  private readonly random: Random
  private area!: TestArea
  private programs: TestProgram[] = []
  /** What programs that are gone had given to the engine. */
  private readonly before: Array<Pick<TestProgram, 'given' | 'canceled'>> = []
  /** The real runs of schedules, by their plain names. */
  private ids = new Map<string, string>()
  private count = 0

  constructor(readonly number: number) {
    this.random = randomFrom(number)
  }

  async play(): Promise<void> {
    const { random } = this
    this.area = await world.area(new ManualClock(random.pick(BEGINS)))
    this.area.isForTests = true
    this.area.secrets.set('letters.returns.shop', [() => Promise.resolve(SECRET)])
    this.programs = [this.area.program, this.area.newProgram({ isNewProcess: true })]
    this.plain.now = this.now
    try {
      await this.alone('', this.activates('orders'))
      for (let step = 0; step < STEPS; step++) await this.step(`${step}. `)
      await this.end()
    } catch (error) {
      throw new Error(`Order ${this.number}, after:\n${this.told.join('\n')}\n\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    } finally {
      // A program looks after every area, and the next story has a clock of its own
      await world.sql`update triggers set next_at = null where area_id = ${this.area.id}`
      await world.sql`update starts set given_at = now(), begun_at = coalesce(begun_at, now()) where area_id = ${this.area.id} and given_at is null`
    }
  }

  private get now(): number {
    return this.area.clock.now().getTime()
  }

  // ---- what can happen

  private deed(): Deed {
    const { random } = this
    const some = random.below(100)
    if (some < 30) return this.asks()
    if (some < 45) return this.sends()
    if (some < 62) return this.looks()
    if (some < 80 && this.plain.runs.length > 0) return this.moves()
    if (some < 90) return this.activates(random.pick(PACKAGES))
    if (some < 93) return this.retires()
    if (some < 95) return this.trustsNoMore()
    return this.stops()
  }

  private input(): unknown {
    const day = wallOf('Europe/Berlin', this.now + this.random.pick([0, DAY])).day
    return this.random.pick<unknown>([
      { order: 'A-1' }, { order: 'A-1' }, { order: ' A-1 ' }, { order: 'A-1', pieces: 2 }, { order: 'A-2' }, { order: 'A-2', pieces: 1 }, { order: 'A\u00a0 3', pieces: 1 }, { order: 'A 3' },
      { order: `B-${++this.count}` }, { order: `B-${++this.count}`, pieces: 3 }, { order: day }, { order: 'all returns' }, { order: '  ' }, { order: 'A-1', pieces: 0 }, { pieces: 1 }, { order: 'A-4', color: 'red' },
    ])
  }

  private asks(): Deed {
    const { random } = this
    const by: PlainRequest['by'] = random.pick([{ kind: 'person', id: 'mia' }, { kind: 'person', id: 'ben' }, { kind: 'api', id: 'key-1' }, { kind: 'api', id: 'key-1' }, { kind: 'api', id: 'key-2' }] as const)
    const request: PlainRequest = {
      by, input: this.input(),
      ...(random.below(3) > 0 && { package: random.pick(PACKAGES) }),
      ...(random.below(3) === 0 && { trigger: random.pick(by.kind === 'person' ? ['desk'] : ['from-shop', 'from-app']) }),
      ...(random.below(2) === 0 && { name: `letter-${random.below(4)}` }),
    }
    const { package: ofPackage, trigger, name, input } = request
    const program = random.pick(this.programs)
    return {
      says: `${by.id} asks for a run: ${JSON.stringify({ package: ofPackage, trigger, name, input })}`,
      real: () => this.brought(program, program.starts.start({ areaId: this.area.id, workflow: 'returns', input, by, package: ofPackage, trigger, idempotencyKey: name })),
      plain: (starts, id) => this.brings(starts, program, starts.start(request, id)),
    }
  }

  private sends(): Deed {
    const { random } = this
    const [trigger, id, input] = [`${random.pick(PACKAGES)}.returns.shop`, `evt-${random.below(6)}`, random.below(12) === 0 ? 'nothing' : this.input()]
    const program = random.pick(this.programs)
    return {
      says: `the shop sends ${id} to ${trigger}: ${JSON.stringify(input)}`,
      real: () => this.brought(program, program.eventDoor.take({ ...this.area.signed(JSON.stringify(input), { id }), trigger })),
      plain: (starts, run) => this.brings(starts, program, starts.event(trigger, id, input, run)),
    }
  }

  private async brought(program: TestProgram, answer: Promise<EventResult>): Promise<{ heard: string; id?: string }> {
    const result = await answer
    await program.keeper.idle()
    await this.engineLooks()
    if (result.kind === 'not_proven') return { heard: 'not_proven' }
    if (result.kind === 'refused') return { heard: result.reason }
    return { heard: `${result.isNew ? 'new' : 'old'} ${await this.nameOf(result.runId)}`, id: result.runId }
  }

  private brings(starts: PlainStarts, program: TestProgram, answer: string): string {
    if (!program.isAway) starts.brings(answer)
    return answer
  }

  private looks(program = this.random.pick(this.programs)): Deed {
    return {
      program,
      says: `program ${this.programs.indexOf(program) + 1} looks`,
      real: async () => {
        await program.keeper.round()
        await program.keeper.idle()
        await this.engineLooks()
        return { heard: 'looked' }
      },
      plain: (starts) => (starts.round(!program.isAway), 'looked'),
      around: (starts, between) => (starts.round(!program.isAway, between), 'looked'),
    }
  }

  private moves(): Deed {
    const { random, plain } = this
    const open = plain.runs.filter(({ state }) => state === 'open')
    const run = open.length > 0 && random.below(5) > 0 ? random.pick(open) : random.pick(plain.runs)
    const states = ['queued', 'running', 'waiting'] as const
    if (run.engine === 'has' && run.state === 'failed') return this.move(run, `somebody lets ${run.id} try again`, ['failed'], 'running', ['failed'], 'open')
    if (run.engine === 'has' && random.below(3) > 0) {
      const to = random.pick(['done', 'done', 'failed'] as const)
      return this.move(run, `${run.id} is ${to}`, states, to, ['open'], to)
    }
    return this.move(run, `somebody cancels ${run.id}`, states, 'canceled', ['open'], 'canceled')
  }

  private move({ id }: PlainRun, says: string, from: readonly RunState[], to: RunState, plainFrom: PlainRun['state'][], plainTo: PlainRun['state']): Deed {
    return {
      says,
      real: async () => {
        const isMoved = await this.area.inArea((tx) => moveRun(tx, this.ids.get(id) ?? id, { from, to, at: this.area.clock.now() }))
        await this.engineLooks()
        return { heard: isMoved ? 'moved' : 'not moved' }
      },
      plain: (starts) => starts.move(id, plainFrom, plainTo),
    }
  }

  private newRelease(ofPackage: string): { release: PlainRelease; files: Record<string, string> } {
    const { random } = this
    const zone = random.pick(['Europe/Berlin', 'Europe/Berlin', 'America/New_York'])
    const [keepText, keep] = random.pick([['1h', HOUR], ['1d', DAY], ['', 30 * DAY], ['', 30 * DAY]] as const)
    const needsPieces = random.below(4) === 0
    const triggers: PlainTrigger[] = []
    const lines: string[] = []
    const add = (name: string, kind: PlainTrigger['kind'], often: number, more: Partial<PlainTrigger> = {}, text = ''): void => {
      if (random.below(100) >= often) return
      const [atOnce, perHour] = [random.below(5) < 2 ? 1 + random.below(3) : null, random.below(5) === 0 ? 1 + random.below(3) : null]
      const limit = [atOnce !== null && `at_once: ${atOnce}`, perHour !== null && `per_hour: ${perHour}`].filter(Boolean)
      triggers.push({ name, kind, atOnce, perHour, ...more })
      lines.push(`- { id: ${name}, kind: ${kind}${text}${limit.length > 0 ? `, limit: { ${limit.join(', ')} }` : ''} }`)
    }
    add('desk', 'manual', 90)
    add('from-shop', 'api', 85)
    add('from-app', 'api', 30)
    add('shop', 'event', 85, {}, ', proof: signature')
    for (const name of ['nightly', 'hourly']) {
      const { cron, minutes, hours } = random.pick(CRONS)
      const [ownZone, isNeverLate, key] = [random.pick([null, null, 'America/New_York']), random.below(4) === 0, random.pick(['day', 'day', 'run', 'run', 'same'] as const)]
      const input = `{ order: "\${run.startedAt}"${needsPieces ? ', pieces: 1' : ''} }`
      add(name, 'schedule', name === 'nightly' ? 75 : 35, { times: { minutes, hours, zone: ownZone ?? zone }, isNeverLate, key }, `, cron: "${cron}", case_key: "${KEYS[key]}", input: ${input}${ownZone ? `, time_zone: ${ownZone}` : ''}${isNeverLate ? ', when_missed: never' : ''}`)
    }
    if (triggers.length === 0) add('desk', 'manual', 100)
    const files = {
      ...workflow({ zone, keep: keepText, triggers: lines.join('\n  '), needs: needsPieces ? 'order, pieces' : 'order' }),
      ...packageTest('returns', '{ order: "A-1", pieces: 1 }'),
    }
    return { release: { id: '', package: ofPackage, zone, keep, needsPieces, triggers, isRevoked: false, isRetired: false }, files }
  }

  private activates(ofPackage: string): Deed {
    const { random, area } = this
    const old = this.plain.releases.filter((one) => one.package === ofPackage)
    if (old.length > 0 && random.below(3) === 0) {
      const { id } = random.pick(old)
      return {
        says: `release ${id} of ${ofPackage} is active again`,
        real: async () => {
          const result = await area.releases.activate({ areaId: area.id, releaseId: id, actor: { kind: 'person', id: 'olga' }, reason: 'As before' })
          return { heard: result.kind === 'refused' ? result.reason : 'active' }
        },
        plain: (starts) => starts.activate(starts.releases.find((one) => one.id === id)!),
        // also when somebody retires the very release: whoever wants it decides again
        late: (starts, seen) => ((starts.active[ofPackage] !== seen.active[ofPackage] && starts.active[ofPackage] !== id) || (starts.release(id).isRetired && !seen.release(id).isRetired) ? 'another_is_active' : null),
      }
    }
    const { release, files } = this.newRelease(ofPackage)
    const short = release.triggers.map(({ name, atOnce, perHour, times, key, isNeverLate }) => `${name}${atOnce ? ` ${atOnce} at once` : ''}${perHour ? ` ${perHour} an hour` : ''}${times ? ` ${JSON.stringify(times)} ${key}${isNeverLate ? ' never late' : ''}` : ''}`)
    return {
      says: `a new release of ${ofPackage}: ${short.join('; ')}; keeps ${release.keep / HOUR} h, ${release.zone}${release.needsPieces ? ', needs pieces' : ''}`,
      real: async () => {
        try {
          return { heard: 'active', id: await area.activate(files, { name: ofPackage }) }
        } catch (error) {
          if (String(error).includes('Somebody else has')) return { heard: 'another_is_active' }
          throw error
        }
      },
      plain: (starts, id) => starts.activate({ ...release, id }),
      late: (starts, seen) => (starts.active[ofPackage] !== seen.active[ofPackage] ? 'another_is_active' : null),
    }
  }

  private aRelease(): PlainRelease {
    const active = Object.values(this.plain.active)
    const id = active.length > 0 && this.random.below(4) > 0 ? this.random.pick(active) : this.random.pick(this.plain.releases).id
    return this.plain.releases.find((one) => one.id === id)!
  }

  private retires(): Deed {
    const { id } = this.aRelease()
    return {
      says: `release ${id} is retired`,
      real: async () => {
        const result = await this.area.releases.retire({ areaId: this.area.id, releaseId: id, actor: { kind: 'person', id: 'olga' }, reason: 'Not needed' })
        return { heard: result.kind === 'refused' ? result.reason : 'retired' }
      },
      plain: (starts) => starts.retire(id),
    }
  }

  private trustsNoMore(): Deed {
    const { id } = this.aRelease()
    return {
      says: `nobody trusts the key of release ${id} any more`,
      real: async () => (await world.sql`update releases set state = 'revoked' where id = ${id}`, { heard: 'revoked' }),
      plain: (starts) => ((starts.releases.find((one) => one.id === id)!.isRevoked = true), 'revoked'),
    }
  }

  private stops(): Deed {
    const { random, area, plain } = this
    if (plain.stops.length > 0 && random.below(3) > 0) {
      const { id, covers, target } = random.pick(plain.stops)
      return {
        says: `the stop of ${covers} ${target} is lifted`,
        real: async () => (await area.inArea((tx) => endStop(tx, id, { by: 'olga', reason: 'All is well', at: area.clock.now() })), { heard: 'lifted' }),
        plain: (starts) => ((starts.stops = starts.stops.filter((one) => one.id !== id)), 'lifted'),
      }
    }
    const id = `stop ${++this.count} of ${area.id}`
    const stop: PlainStop = random.below(4) === 0 ? { id, covers: 'area', target: '' } : random.below(2) === 0 ? { id, covers: 'workflow', target: random.pick(['returns', 'returns', 'others']) } : { id, covers: 'release', target: this.aRelease().id }
    return {
      says: `a stop of ${stop.covers} ${stop.target}`,
      real: async () => (await area.inArea((tx) => addStop(tx, { ...stop, form: 'pause', reason: 'Odd', by: 'olga', at: area.clock.now() })), { heard: 'stopped' }),
      plain: (starts) => (starts.stops.push(stop), 'stopped'),
    }
  }

  // ---- one step

  private async step(step: string): Promise<void> {
    const { random } = this
    const some = random.below(100)
    if (some < 22) return await this.passes(step, random.pick([1000, 6000, 6000, 20 * MINUTE, HOUR, 7 * HOUR, 7 * HOUR, 25 * HOUR, 3 * DAY, 31 * DAY]))
    if (some < 26) {
      const program = random.pick(this.programs)
      program.isAway = !program.isAway
      this.told.push(`${step}the engine ${program.isAway ? 'does not answer' : 'answers again to'} program ${this.programs.indexOf(program) + 1}`)
      return
    }
    if (some < 28) {
      const at = random.below(this.programs.length)
      this.told.push(`${step}program ${at + 1} is started anew`)
      this.before.push(this.programs[at]!)
      this.programs[at] = this.area.newProgram({ isNewProcess: true })
      return
    }
    if (some < 70) return await this.alone(step, this.deed())
    const [one, other] = [this.deed(), random.below(4) === 0 ? this.looks() : this.deed()]
    // Of two programs that look, each brings to its engine what it has started. With one engine that answers, which run that is nobody can say
    if (one.around && other.around && new Set(this.programs.map(({ isAway }) => isAway)).size > 1) return await this.alone(step, one)
    await this.together(step, one, other)
  }

  private async passes(step: string, ms: number): Promise<void> {
    this.told.push(`${step}${ms / MINUTE} minutes go by`)
    await this.area.clock.advance(ms)
    this.plain.now = this.now
    // The program does this once a day
    await this.area.inArea((tx) => deleteOldTriggerEvents(tx, new Date(this.now - 30 * DAY)))
    this.plain.cleanUp()
    await this.engineLooks()
    this.plain.engineLooks()
    await this.compare()
  }

  /** The engine ends what it has when its time is over. */
  private async engineLooks(): Promise<void> {
    const at = this.area.clock.now()
    const has = [...this.engine()].filter(([, what]) => what === 'has').map(([id]) => id)
    if (has.length > 0) await world.sql`update runs set state = 'overdue', ended_at = ${at} where area_id = ${this.area.id} and ended_at is null and deadline_at <= ${at} and id in ${world.sql(has)}`
  }

  private async alone(step: string, deed: Deed): Promise<void> {
    this.told.push(`${step}${deed.says}`)
    const { heard, id } = await deed.real()
    this.told.push(`      ${heard}`)
    expect(heard).toBe(deed.plain(this.plain, id ?? 'nothing new'))
    await this.compare()
  }

  private async together(step: string, one: Deed, other: Deed): Promise<void> {
    this.told.push(`${step}at the same moment: ${one.says}`, `      and ${other.says}`)
    const ends = await Promise.allSettled([one.real(), other.real()])
    const [first, second] = ends.map((end) => {
      if (end.status === 'rejected') throw end.reason
      return end.value
    }) as [Awaited<ReturnType<Deed['real']>>, Awaited<ReturnType<Deed['real']>>]
    this.told.push(`      ${first.heard}`, `      ${second.heard}`)
    // A round passes over what somebody else holds at that moment, and the same program finds it the next time
    const last = this.looks(one.program ?? other.program ?? this.programs[0])
    await last.real()
    const [heard, real] = [[first.heard, second.heard], await this.real()]
    const deeds = [one, other]
    const does = (starts: PlainStarts, at: number): string => deeds[at]!.plain(starts, [first, second][at]!.id ?? 'nothing new')
    const count = this.plain.dueSchedules().length
    const ways = [[0, 1], [1, 0]].flatMap(([before, after]) => {
      const { late, around } = deeds[after!]!
      const inOrder = (starts: PlainStarts, says: string[]) => void ((says[before!] = does(starts, before!)), (says[after!] = does(starts, after!)))
      const looksFirst = (starts: PlainStarts, says: string[]) => void ((says[before!] = does(starts, before!)), (says[after!] = late?.(starts, this.plain) ?? does(starts, after!)))
      const inBetween = (cut: number) => (starts: PlainStarts, says: string[]) => void (says[after!] = around!(starts, { after: cut, does: () => void (says[before!] = does(starts, before!)) }))
      return [inOrder, ...(late ? [looksFirst] : []), ...(around ? Array.from({ length: count + 1 }, (_, cut) => inBetween(cut + 1)) : [])]
    }).map((plays) => {
      const [starts, says] = [this.plain.copy(), [] as string[]]
      plays(starts, says)
      last.plain(starts, '')
      return { starts, says, stands: standsIn(starts) }
    })
    const way = ways.find(({ says, stands }) => Bun.deepEquals([says, stands], [heard, real]))
    if (!way) {
      // the better one of the two is what the message shows
      const near = ways.find(({ says }) => Bun.deepEquals(says, heard)) ?? ways[0]!
      expect([heard, real]).toEqual([near.says, near.stands])
    }
    this.plain = way!.starts
  }

  /** Everything answers again and nobody starts anything: each run that was accepted gets to the engine or was canceled before, and is given once. */
  private async end(): Promise<void> {
    for (const program of this.programs) program.isAway = false
    await world.sql`update triggers set next_at = null where area_id = ${this.area.id}`
    for (const row of Object.values(this.plain.rows)) row.nextAt = null
    for (let hours = 0; hours < 30; hours++) {
      await this.passes('end. ', HOUR)
      await this.alone('end. ', this.looks())
    }
    expect(this.plain.runs.filter(({ isSettled, engine, state }) => !isSettled || (engine === 'nothing' && state !== 'canceled'))).toEqual([])
    expect(await this.area.inArea(listLines)).toEqual([])
  }

  // ---- what is there

  private async compare(): Promise<void> {
    expect(await this.real()).toEqual(standsIn(this.plain))
  }

  private engine(): Map<string, 'has' | 'canceled'> {
    const all = [...this.before, ...this.programs]
    return new Map([...all.flatMap(({ given }) => given.map(({ scope }) => [scope.runId, 'has'] as const)), ...all.flatMap(({ canceled }) => canceled.map((id) => [id, 'canceled'] as const))])
  }

  /** The run of a schedule has the name of its time, because nobody hears its id. */
  private async nameOf(runId: string): Promise<string> {
    await this.readIds()
    return [...this.ids].find(([, id]) => id === runId)?.[0] ?? runId
  }

  private async readIds(): Promise<void> {
    const rows = (await world.sql`
      select distinct on (r.id) r.id, e.trigger_id || '@' || e.key as name from runs r join trigger_events e on e.area_id = r.area_id and e.run_id = r.id and e.trigger_id = r.started_by
      where r.area_id = ${this.area.id} and r.started_by_kind = 'schedule' order by r.id, e.received_at, e.id`) as Array<{ id: string; name: string }>
    const known = new Set(this.ids.values())
    for (const { id, name } of rows) if (!known.has(id)) this.ids.set(name, id)
  }

  private async real(): Promise<Record<string, unknown>> {
    await this.readIds()
    const { sql } = world
    const { id: area } = this.area
    const names = new Map([...this.ids].map(([name, id]) => [id, name]))
    const nameOf = (id: string): string => names.get(id) ?? id
    const engine = this.engine()
    type Run = { id: string; trigger: string; release: string; key: string; by: string; at: Date; deadline: Date; state: string; begunAt: Date | null; isSettled: boolean }
    const runs = (await sql`
      select r.id, s.trigger_id as trigger, r.release_id as release, c.key, r.started_by as by, r.created_at as at, r.deadline_at as deadline, r.state, s.begun_at as "begunAt", s.given_at is not null as "isSettled"
      from runs r join starts s on s.area_id = r.area_id and s.run_id = r.id join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${area}`) as Run[]
    const triggers = (await sql`select id, kind, gone_at is not null as "isGone", next_at as "nextAt", last_at as "lastAt" from triggers where area_id = ${area}`) as Array<{ id: string; kind: string; isGone: boolean; nextAt: Date | null; lastAt: Date | null }>
    const cases = (await sql`select package, key, run_id as run, key_until as until from cases where area_id = ${area}`) as Array<{ package: string; key: string; run: string; until: Date }>
    const events = (await sql`select trigger_id as trigger, run_id as run from trigger_events where area_id = ${area}`) as Array<{ trigger: string; run: string }>
    const releases = (await sql`select r.id, r.state, a.release_id is not null as "isActive" from releases r left join active_releases a on a.area_id = r.area_id and a.release_id = r.id where r.area_id = ${area}`) as Array<Record<'id' | 'state', string> & { isActive: boolean }>
    return {
      releases: releases.filter(isTold).sort(byId),
      runs: runs.map(({ id, key, at, deadline, state, begunAt, ...run }) => ({
        id: nameOf(id), ...run, key: key === id ? '(own)' : key, at: at.getTime(), deadline: deadline.getTime(), state: ['queued', 'running'].includes(state) ? 'open' : state, begunAt: begunAt?.getTime() ?? null, engine: engine.get(id) ?? 'nothing',
      })).sort(byId),
      triggers: triggers.map(({ nextAt, lastAt, ...row }) => ({ ...row, nextAt: nextAt?.toISOString() ?? null, lastAt: lastAt?.toISOString() ?? null })).sort(byId),
      cases: cases.map(({ package: of, key, run, until }) => `${of} ${nameOf(key)} ${nameOf(run)} ${until.toISOString()}`).sort(),
      names: events.map(({ trigger, run }) => `${trigger} ${nameOf(run)}`).sort(),
      troubles: (await this.area.troubles()).map(({ code, about, times }) => {
        const { trigger, reason } = about as { trigger: string; reason?: string }
        return `${[code, trigger, reason].filter(Boolean).join(' ')}: ${times}`
      }).sort(),
    }
  }
}

function standsIn({ active, releases, runs, rows, cases, names, troubles }: PlainStarts): Record<string, unknown> {
  const time = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString())
  const isActive = new Set(Object.values(active))
  return {
    releases: releases.map(({ id, isRevoked, isRetired }) => ({ id, state: isRevoked ? 'revoked' : isRetired ? 'retired' : 'installed', isActive: isActive.has(id) })).filter(isTold).sort(byId),
    runs: runs.map(({ wasOver: _, ...run }) => run).sort(byId),
    triggers: Object.entries(rows).map(([id, { trigger, isGone, nextAt, lastAt }]) => ({ id, kind: trigger.kind, isGone, nextAt: time(nextAt), lastAt: time(lastAt) })).sort(byId),
    cases: Object.entries(cases).map(([place, { run, until }]) => `${place.replace(' | ', ' ')} ${run} ${time(until)}`).sort(),
    names: Object.entries(names).map(([name, { run }]) => `${name.split(' | ')[0]} ${run}`).sort(),
    troubles: Object.entries(troubles).map(([what, times]) => `${what}: ${times}`).sort(),
  }
}
/** One that is only there: when two people activate something at the same moment, the plain starts forget the release of whoever was late. */
const isTold = ({ state, isActive }: { state: string; isActive: boolean }): boolean => isActive || state !== 'installed'
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : 1)

for (let number = FIRST; number <= LAST!; number++) test(`order ${number}`, () => new Story(number).play(), 120_000)
