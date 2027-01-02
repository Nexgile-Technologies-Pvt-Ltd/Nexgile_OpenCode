/**
 * Everything that people and programs do with the releases of a package, in random order, while runs are open in them: install, activate, step
 * back, retire, delete, sign again, take back in Studio, keys that are revoked and trusted again in the settings, and stops. Two programs share
 * the database, and up to three things happen at the same moment. After each step the tables, the starts, the files and the record of the area
 * are what `plain-releases.ts` says. Of things at the same moment, one of their orders has to be true.
 *
 * Each order has a number. To repeat one: `ANY_ORDER=17 bun run test:platform releases/__tests__/any-order`; to try more: `ANY_ORDER=1000-2000`.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { TrustedKey } from '@nexgile/agent-spec/release'
import { recordRetry, StoredRunRecord, verifyArea } from '../../record/index.ts'
import { liftStopIn, setStopIn, stopIn, StopKeeper } from '../../stops/index.ts'
import { type AreaTx, countOpenRuns, getActiveRelease, getRun, listAreaEvents, listOpenStops, listReleases, listTriggers, moveRun, releaseForNewRun } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { type Random, randomFrom } from '../../testing/random.ts'
import { Starts } from '../../triggers/index.ts'
import { nameInFile } from '../../triggers/rows.ts'
import { packageOf, workflow } from '../../triggers/testing/index.ts'
import { holdRunThatGoesOn, StoredReleases } from '../index.ts'
import { type TestKey, testKey, testRelease } from '../testing/index.ts'
import { type KeyName, type Keys, type PlainFile, PlainReleases } from './plain-releases.ts'

const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : 40] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
const STEPS = 70
const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

/** What each version has beside the start by hand, so that the starts of the area show which one is active. */
const STARTS: Record<string, string> = { '1.0.0': 'api', '1.1.0': 'schedule', '2.0.0': 'event' }
const MORE: Record<string, string> = { api: '- { id: other, kind: api }', schedule: '- { id: other, kind: schedule, cron: "0 9 * * *", input: { order: "${run.id}" } }', event: '- { id: other, kind: event, proof: signature }' }
const VERSIONS = Object.keys(STARTS)
const SIGNED: ReadonlyArray<readonly [KeyName[], number]> = [[['finance'], 1], [['finance'], 1], [['build'], 2], [['finance', 'build'], 3], [['finance'], 4]]

let t: TestStore
let sql: SQL
const keys = {} as Record<KeyName, TestKey>
const files = new Map<string, Uint8Array>()
let at = Date.parse('2027-01-04T09:00:00Z')
/** Each question gets a later time, as with a real clock. */
const clock = { now: () => new Date(at++), waitUntil: async () => {} }
let areas = 0

const nameOfFile = ({ version, keys: by, signed, other }: PlainFile): string => `${version}${other ? ' with other files' : ''}, signed by ${by.join(' and ')} on day ${signed}`

async function archiveOf(file: PlainFile): Promise<Uint8Array> {
  const name = nameOfFile(file)
  const known = files.get(name)
  if (known) return known
  const triggers = `- { id: by-hand, kind: manual }\n  ${MORE[STARTS[file.version]!]}`
  const made = await testRelease(file.keys.map((key) => keys[key]), { files: packageOf(workflow({ triggers, about: file.other ? 'Somebody has changed it.' : '' })), version: file.version, signedAt: new Date(Date.UTC(2026, 11, 20 + file.signed)) })
  files.set(name, made)
  return made
}

beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 3 })
  keys.finance = await testKey('Finance')
  keys.build = await testKey('Build')
  await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('otto', 'https://id.example.com', 'otto', 'otto@acme.test', 'Otto', now(), now())`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})

interface Deed {
  says: string
  /** `id`: what the Runtime called the new thing, when there is one. */
  real(): Promise<{ heard: string; id?: string }>
  plain(plain: PlainReleases, id: string): string
}

/** One program over the database, with the settings that it has read when it started. */
interface Program {
  keys: Keys
  releases: StoredReleases
  starts: Starts
}

class Story {
  private plain = new PlainReleases()
  private readonly told: string[] = []
  private readonly random: Random
  private readonly area = `any-${++areas}`
  private readonly programs: Program[] = []
  private settings: Keys = { finance: 'active', build: 'active' }
  private readonly record = new StoredRunRecord({ store: t.store, clock, keys: KEYS })
  private readonly retries = new Map<string, number>()
  private orders = 0
  /** Every id that a release has had, also when it is deleted. */
  private readonly ids: string[] = []

  constructor(readonly number: number) {
    this.random = randomFrom(number)
  }

  async play(): Promise<void> {
    await sql`insert into areas (id, name, time_zone, settings, created_at) values (${this.area}, ${this.area}, 'Europe/Berlin', '{}', now())`
    await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${this.area}, 'otto', 'operator', 'hand', 'test', now())`
    this.programs.push(this.newProgram(), this.newProgram())
    try {
      for (let step = 0; step < STEPS; step++) await this.step(step)
      await this.compare()
      expect(await verifyArea({ store: t.store }, this.area)).toMatchObject({ problems: [] })
    } catch (error) {
      throw new Error(`Order ${this.number}, after:\n${this.told.join('\n')}\n\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    }
  }

  private newProgram(): Program {
    const trust = (Object.entries(this.settings) as Array<[KeyName, 'active' | 'revoked']>).map(([name, state]): TrustedKey => ({ ...keys[name].trust, state }))
    const releases = new StoredReleases({ store: t.store, clock, keys: trust, models: () => ({ main: 'made-up' }), isForTests: () => false })
    const content = { check: async ({ value }: { value: unknown }) => ({ value, verdict: 'ok', found: [], hits: [] }) } as unknown as ConstructorParameters<typeof Starts>[0]['content']
    const starts = new Starts({ store: t.store, releases, content, hidesInName: async () => false, keys: KEYS, clock, record: new StoredRunRecord({ store: t.store, keys: KEYS, clock }), onReady: () => {}, onWaits: () => {} })
    return { keys: { ...this.settings }, releases, starts }
  }

  private inArea<T>(work: (tx: AreaTx) => Promise<T>): Promise<T> {
    return t.store.inArea(this.area, work)
  }

  // ---- What can happen

  /** `near`: about the same release, when it can be. */
  private deed(near?: string): Deed {
    const { random } = this
    const some = random.below(100)
    const program = random.pick(this.programs)
    const id = near !== undefined && random.below(100) < 80 ? near : this.ids.length === 0 ? undefined : random.below(100) < 90 && this.plain.releases.length > 0 ? random.pick(this.plain.releases).id : random.pick(this.ids)
    const by = { actor: { kind: 'person', id: 'otto' } as const, reason: 'I know why.' }
    const { area: areaId } = this
    if (some < 22 || id === undefined) return this.installs(program, id)
    if (some < 40) {
      const instead = random.pick([undefined, this.plain.active, this.plain.active, null, random.pick(this.ids)])
      return {
        says: `activates ${this.called(id)}${instead === undefined ? '' : `, instead of ${instead === null ? 'none' : this.called(instead)}`}`,
        real: async () => {
          const result = await program.releases.activate({ areaId, releaseId: id, ...(instead !== undefined && { instead }), ...by })
          if (result.kind === 'refused') return { heard: `refused: ${result.reason}${result.reason === 'another_is_active' ? ` ${result.active?.version ?? 'none'}` : ''}` }
          return { heard: `active ${result.release.version} before ${result.before?.version ?? 'none'}` }
        },
        plain: (plain) => plain.activate(id, instead),
      }
    }
    if (some < 47) {
      return {
        says: `retires ${this.called(id)}`,
        real: async () => {
          const result = await program.releases.retire({ areaId, releaseId: id, ...by })
          return { heard: result.kind === 'refused' ? `refused: ${result.reason}` : `retired ${result.release.version} with ${result.openRuns} open` }
        },
        plain: (plain) => plain.retire(id),
      }
    }
    if (some < 54) {
      return {
        says: `deletes ${this.called(id)}`,
        real: async () => {
          const result = await program.releases.remove({ areaId, releaseId: id, ...by })
          return { heard: result.kind === 'refused' ? `refused: ${result.reason}` : 'removed' }
        },
        plain: (plain) => plain.remove(id),
      }
    }
    if (some < 58) {
      const version = this.plain.find(id)?.version ?? random.pick(VERSIONS)
      return {
        says: `Studio takes ${version} back`,
        real: async () => {
          const found = (await this.inArea((tx) => listReleases(tx))).find((one) => one.version === version)
          return { heard: `was active: ${(await program.releases.takeBack(areaId, [found?.digest ?? 'f'.repeat(64)])).length > 0 ? 'yes' : 'no'}` }
        },
        plain: (plain) => plain.takeBack(version),
      }
    }
    if (some < 72) return this.starts(program)
    if (some < 80) return this.ends()
    if (some < 87) return this.retries_()
    return this.stops(id)
  }

  private called(id: string): string {
    const version = this.plain.find(id)?.version
    return version === undefined ? 'one that is not there' : version
  }

  private installs(program: Program, near?: string): Deed {
    const { random } = this
    const [by, signed] = random.pick(SIGNED)
    const file: PlainFile = { version: (near !== undefined && random.below(2) === 0 && this.plain.find(near)?.version) || random.pick(VERSIONS), keys: by, signed, ...(random.below(12) === 0 && { other: true }) }
    const actor = random.pick([{ kind: 'person', id: 'otto' } as const, { kind: 'system' } as const])
    return {
      says: `installs ${nameOfFile(file)}`,
      real: async () => {
        const result = await program.releases.install({ areaId: this.area, archive: await archiveOf(file), actor, from: actor.kind === 'system' ? 'file.tar.gz' : 'upload' })
        if (result.kind === 'refused') return { heard: `refused: ${result.reason}` }
        const { isNew, release } = result
        if (isNew) this.ids.push(release.id)
        return { heard: isNew ? `new ${release.version}` : `known ${release.version} ${release.state}`, id: release.id }
      },
      plain: (plain, id) => plain.install(file, program.keys, id, actor.kind === 'system'),
    }
  }

  private starts(program: Program): Deed {
    const order = `A-${++this.orders}`
    return {
      says: `starts a run for ${order}`,
      real: async () => {
        const result = await program.starts.start({ areaId: this.area, workflow: 'returns', trigger: 'by-hand', input: { order }, by: { kind: 'person', id: 'otto' } })
        if (result.kind === 'refused') return { heard: `refused: ${result.reason}` }
        const run = (await this.inArea((tx) => getRun(tx, result.runId)))!
        const release = (await this.inArea((tx) => listReleases(tx))).find(({ id }) => id === run.releaseId)!
        return { heard: `run of ${release.version}`, id: result.runId }
      },
      plain: (plain, id) => plain.start(id),
    }
  }

  private aRun(state: 'open' | 'failed'): string | undefined {
    const all = this.plain.releases.flatMap(({ runs }) => runs)
    const some = all.filter((run) => run.state === state)
    return some.length > 0 ? this.random.pick(some).id : undefined
  }

  private ends(): Deed {
    const run = this.aRun('open')
    if (run === undefined) return this.starts(this.random.pick(this.programs))
    const to = this.random.pick(['failed', 'failed', 'done'] as const)
    return {
      says: `the run ${this.orderOf(run)} is ${to}`,
      real: async () => ({ heard: (await this.inArea((tx) => moveRun(tx, run, { from: ['queued', 'running', 'waiting'], to, at: clock.now(), ...(to === 'failed' && { error: { code: 'step_failed', message: 'x', step: 'done' } }) }))) ? to : 'was over' }),
      plain: (plain) => plain.end(run, to),
    }
  }

  private retries_(): Deed {
    const run = this.aRun('failed')
    if (run === undefined) return this.ends()
    const number = (this.retries.get(run) ?? 0) + 1
    this.retries.set(run, number)
    return {
      says: `a person lets the run ${this.orderOf(run)} try again`,
      real: async () => {
        await recordRetry({ store: t.store, record: this.record, clock, beforeItGoesOn: (tx, release) => holdRunThatGoesOn(tx, clock, release) }, { runId: run, step: 'done', by: 'otto', reason: 'Repaired.', number, again: ['done'] })
        return { heard: 'goes on' }
      },
      plain: (plain) => plain.retry(run),
    }
  }

  private readonly orderNames = new Map<string, string>()
  private lifts = 0
  private orderOf(run: string): string {
    const { plain } = this
    const release = plain.releases.find(({ runs }) => runs.some(({ id }) => id === run))
    if (!this.orderNames.has(run)) this.orderNames.set(run, `R-${this.orderNames.size + 1}`)
    return `${this.orderNames.get(run)} of ${release?.version}`
  }

  private stops(near: string): Deed {
    const { random } = this
    const open = this.plain.stops.length > 0 && random.below(100) < 60 ? random.pick(this.plain.stops) : null
    if (open) {
      const { release, by, form } = open
      // two of the same moment are two people: the same one, asking once more, would hear that it is done
      const who = { kind: 'person', id: `lifts-${++this.lifts}` } as const
      return {
        says: `a person takes away the stop "${form}" of ${by} on ${this.called(release)}`,
        real: async () => {
          const heard = await this.inArea(async (tx) => {
            const stop = (await listOpenStops(tx)).find((one) => one.target === release && one.setBy === by && one.form === form)
            return stop ? await liftStopIn(tx, clock, stop.id, 'I know this one.', who) : 'over'
          })
          return { heard }
        },
        plain: (plain) => plain.lift(release, by, form),
      }
    }
    const form = random.pick(['pause', 'pause', 'end'] as const)
    return {
      says: `a person stops ${this.called(near)} with "${form}"`,
      real: async () => {
        const result = await this.inArea((tx) => setStopIn(tx, clock, { covers: 'release', id: near, form, reason: 'I look at it.' }, { kind: 'person', id: 'otto' }))
        return { heard: result.kind === 'refused' ? `refused: ${result.code}` : result.isNew ? 'stopped' : 'stopped before' }
      },
      plain: (plain) => plain.stop(near, 'otto', form),
    }
  }

  /** A program ends and starts again, with the settings as they are now. */
  private startsAgain(index: number): Deed {
    const { settings } = this
    const next = this.newProgram()
    return {
      says: `program ${index + 1} starts with ${JSON.stringify(settings)}`,
      real: async () => {
        const { takenBack, trustedAgain } = await next.releases.followKeys(this.area)
        expect(await next.releases.followStarts(this.area)).toEqual([])
        this.programs[index] = next
        return { heard: [...takenBack.map(({ version }) => `${version} revoked`), ...trustedAgain.map(({ version }) => `${version} trusted again`)].sort().join(', ') }
      },
      plain: (plain) => plain.followKeys(settings),
    }
  }

  // ---- One step

  private async step(step: number): Promise<void> {
    const { random } = this
    const some = random.below(100)
    if (some < 8) {
      this.settings = random.pick<Keys>([{ finance: 'active', build: 'active' }, { finance: 'revoked', build: 'active' }, { finance: 'active', build: 'revoked' }, { build: 'active' }, { finance: 'active' }, { finance: 'revoked', build: 'revoked' }])
      this.told.push(`${step}. the settings are ${JSON.stringify(this.settings)}`)
      // As the guide says: with a name more or less, every program starts again before anybody goes on
      const isNamed = ({ keys: known }: Program) => Object.keys(known).sort().join() === Object.keys(this.settings).sort().join()
      if (!this.programs.every(isNamed)) for (const index of [0, 1]) await this.together(step, [this.startsAgain(index)])
      return
    }
    if (some < 20) return await this.together(step, [this.startsAgain(random.below(2))])
    if (some < 28) {
      this.told.push(`${step}. the keeper of the stops looks`)
      await this.keeper().round()
      this.plain.look()
      return await this.compare()
    }
    if (some < 65) return await this.together(step, [this.deed()])
    const near = this.plain.releases.length > 0 ? random.pick(this.plain.releases).id : undefined
    const deeds = [random.below(4) === 0 ? this.startsAgain(random.below(2)) : this.deed(near), this.deed(near)]
    if (random.below(4) === 0) deeds.push(this.deed(near))
    await this.together(step, deeds)
  }

  private keeper(): StopKeeper {
    return new StopKeeper({
      store: t.store, record: this.record, clock, engine: { signal: async () => 'taken' }, log: { warn: (event, details) => { throw new Error(`${event} ${JSON.stringify(details)}`) } },
      cancel: ({ areaId, runId, reason }) => t.store.inArea(areaId, (tx) => moveRun(tx, runId, { from: ['queued', 'running', 'waiting'], to: 'canceled', at: clock.now(), error: { code: 'canceled', message: reason } })),
    })
  }

  private async together(step: number, deeds: Deed[]): Promise<void> {
    deeds.forEach(({ says }, index) => this.told.push(index > 0 ? `      and ${says}` : `${step}. ${deeds.length > 1 ? 'at the same moment: ' : ''}${says}`))
    const ends = await Promise.allSettled(deeds.map((deed) => deed.real()))
    const heard = ends.map((end) => (end.status === 'fulfilled' ? end.value.heard : `failed with ${String(end.reason)}`))
    for (const one of heard) this.told.push(`      ${one || 'nothing'}`)
    const real = await this.real()
    const ways = ordersOf(deeds.length).map((order) => {
      const plain = this.plain.copy()
      const says: string[] = []
      for (const index of order) {
        const end = ends[index]!
        says[index] = deeds[index]!.plain(plain, (end.status === 'fulfilled' ? end.value.id : undefined) ?? 'nothing new')
      }
      return { plain, says, stands: standsIn(plain) }
    })
    const way = ways.find(({ says, stands }) => Bun.deepEquals([says, stands], [heard, real]))
    if (!way) {
      const near = ways.find(({ says }) => Bun.deepEquals(says, heard)) ?? ways[0]!
      expect([heard, real]).toEqual([near.says, near.stands])
    }
    this.plain = way!.plain
  }

  private async compare(): Promise<void> {
    expect(await this.real()).toEqual(standsIn(this.plain))
  }

  // ---- What stands there

  private async real(): Promise<Standing> {
    const releases = new StoredReleases({ store: t.store, clock, keys: Object.values(keys).map(({ trust }) => trust), models: () => ({ main: 'made-up' }), isForTests: () => false })
    const folders = new Set((await Array.fromAsync(new Bun.Glob(`${this.area}/releases/**`).scan({ cwd: t.folder }))).map((path) => path.replaceAll('\\', '/').split('/')[2]!))
    const rows = await this.inArea((tx) => listReleases(tx))
    const opened = new Map<string, string>()
    for (const { id, digest } of rows) opened.set(id, (await releases.load(this.area, digest))?.manifest.version ?? 'cannot be opened')
    return await this.inArea(async (tx) => {
      const active = await getActiveRelease(tx, 'orders')
      const forNew = await releaseForNewRun(tx, 'orders')
      const runs: Standing['runs'] = {}
      for (const { id, release_id: release, state } of (await sql`select id, release_id, state from runs where area_id = ${this.area}`) as Array<{ id: string; release_id: string; state: string }>) {
        const isOpen = ['queued', 'running', 'waiting'].includes(state)
        runs[id] = { release, state: isOpen ? 'open' : state, held: isOpen ? ((await stopIn(tx, { areaId: this.area, runId: id }))?.form ?? null) : null }
      }
      const nameOfKey = new Map(rows.flatMap(({ keyIds, signer }) => signer.split(', ').map((name, index) => [keyIds[index]!, name.toLowerCase()] as const)))
      const events: Record<string, number> = {}
      for (const { type } of (await sql`select type from area_events where area_id = ${this.area}`) as Array<{ type: string }>) if (/^(release|stop)\./.test(type)) events[type] = (events[type] ?? 0) + 1
      const all: Standing['releases'] = {}
      for (const { id, version, state, keyIds, openRuns } of rows) {
        expect(openRuns).toBe(await countOpenRuns(tx, id))
        all[id] = { version, state, keys: keyIds.map((key) => nameOfKey.get(key)!).sort(), opensAs: opened.get(id)!, hasFiles: folders.delete(id) }
      }
      return {
        releases: all, active: active?.releaseId ?? null, forNew: forNew.kind === 'none' ? null : `${forNew.kind} ${forNew.release.version}`, runs, events,
        stops: (await listOpenStops(tx)).map(({ target, setBy, form }) => `${target} ${setBy} ${form}`).sort(),
        starts: (await listTriggers(tx)).map((row) => `${nameInFile(row)} ${row.kind}`).sort(),
        filesOfNone: folders.size,
      }
    })
  }
}

interface Standing {
  releases: Record<string, { version: string; state: string; keys: string[]; opensAs: string; hasFiles: boolean }>
  active: string | null
  forNew: string | null
  runs: Record<string, { release: string; state: string; held: string | null }>
  stops: string[]
  /** Those of the active release, also of one that nobody trusts any more. */
  starts: string[]
  events: Record<string, number>
  /** Folders of releases that are not installed. */
  filesOfNone: number
}

function standsIn(plain: PlainReleases): Standing {
  const active = plain.active === null ? undefined : plain.find(plain.active)!
  return {
    releases: Object.fromEntries(plain.releases.map(({ id, version, state, keys: by }) => [id, { version, state, keys: [...by].sort(), opensAs: version, hasFiles: true }])),
    active: plain.active,
    forNew: active ? `${active.state === 'installed' ? 'ready' : 'revoked'} ${active.version}` : null,
    runs: Object.fromEntries(plain.releases.flatMap(({ id: release, runs }) => runs.map(({ id, state }) => [id, { release, state, held: state === 'open' ? plain.heldBy(id) : null }]))),
    stops: plain.stops.map(({ release, by, form }) => `${release} ${by} ${form}`).sort(),
    starts: active ? ['by-hand manual', `other ${STARTS[active.version]}`].sort() : [],
    events: plain.events,
    filesOfNone: 0,
  }
}

function ordersOf(many: number): number[][] {
  if (many === 1) return [[0]]
  return ordersOf(many - 1).flatMap((order) => Array.from({ length: many }, (_, place) => [...order.slice(0, place), many - 1, ...order.slice(place)]))
}

for (let number = FIRST; number <= LAST; number++) {
  test(`order ${number}`, async () => await new Story(number).play(), 60_000)
}
