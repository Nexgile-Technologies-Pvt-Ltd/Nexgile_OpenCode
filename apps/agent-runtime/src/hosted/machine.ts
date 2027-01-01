/**
 * The program of the machine of a hosted Runtime (RDY-6; infra/hosted starts it). In one machine are the Runtime and its database, of one customer alone. docs/agents/hosted-runtime-operators.md says how the
 * platform makes, changes and ends such machines.
 *
 * At its start it knows nothing but the key of the door. The platform then tells it what it shall be (`Spec`), again after each change, and the machine works until it is so:
 *
 * - The database begins once, and its files are on the volume, which the next machine gets. No password and no key is on it.
 * - Other settings start the Runtime once more. Whoever comes meanwhile waits (gate.ts). When it does not start with them, it goes on with those of before, and says so.
 * - What is wrong in the customer's part is said before anything changes.
 */
import { existsSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { DoneSince } from '@nexgile/agent-runtime/recovery'
import type { ObjectStore } from '@nexgile/agent-runtime/store'
import { startOf } from '@nexgile/agent-spec/cut'
import { SQL } from 'bun'
import { z } from 'zod'
import { HelpDoors, ToldDoors } from '../help-doors.ts'
import { MOST_OF_ANY_BODY } from '../http/body.ts'
import { askThisMachineDirectly } from '../inside.ts'
import { errorWords, type Log } from '../log.ts'
import { objectsForCommand } from '../objects-part.ts'
import { partsOf, startProgram, type Program, type ProgramOptions } from '../program.ts'
import { SettingsError, type Settings } from '../settings.ts'
import { studioCommand } from '../studio-command.ts'
import { VERSION } from '../version.ts'
import type { WholeLimits, WholeOptions, WholeUse } from '../whole-part.ts'
import { Bucket } from './bucket.ts'
import { bringFilesBack, LOOK_PARTS, markRestored, nothingTried, type Tried, TRY_PARTS, tryOut } from './copies/beside.ts'
import { BesideObjects, CopiedFiles } from './copies/files.ts'
import { type CopiesState, Keeper, type KeeperOf } from './copies/keeper.ts'
import { placeOf } from './copies/place.ts'
import { readSince, writeSince } from './copies/since.ts'
import { type Brought, type DatabaseAt, freePort, MachineDatabase, Stuck } from './database.ts'
import { exportOf, inBucket, inFolder } from './export.ts'
import { HostedCheck } from './check.ts'
import { createGate, HOLD_MS } from './gate.ts'
import { helpLooks } from './help.ts'
import { lookForLeft, noteLeft, type TakenOver } from './left.ts'
import { type HostedLog } from './logs.ts'
import { administratorsOf, CHECK_AREA, hostedSettings, OBJECTS_PREFIX, settingsToTake, Spec } from './settings.ts'
import { measureOf } from './storage.ts'

const Given = z.strictObject({ door: z.string().min(32) })

export interface MachineOf {
  door: string
  /** On the volume. */
  folder: string
  listen: { host: string; port: number; tls?: { cert: string; key: string } }
  /** The platform's way to see that a machine lives. Null: it has none. */
  healthPort: number | null
  /** That the customer has ordered. */
  size: Size
  database: DatabaseAt
  program?: ProgramOptions
  /** For tests. */
  copies?: Pick<KeeperOf, 'times' | 'place'>
}

const GB = 1_000_000_000
/** By the size that the customer chose: what the database takes of the machine, and what the Runtime may take at most. The page of Studio shows the same limits (`STUDIO_HOSTED_MOST` of packages/platform-client). */
export const SIZES = {
  small: { tuning: { max_connections: 60, shared_buffers: '256MB', effective_cache_size: '768MB' }, limits: { runs: 25, bytes: 20 * GB, people: 50, callsInAMinute: 600 } },
  medium: { tuning: { max_connections: 120, shared_buffers: '1GB', effective_cache_size: '3GB' }, limits: { runs: 100, bytes: 35 * GB, people: 200, callsInAMinute: 2_400 } },
} as const satisfies Record<string, { tuning: Record<string, string | number>; limits: WholeLimits }>
export type Size = keyof typeof SIZES

const Env = z.object({
  NEXGILE_RUNNER_CREDENTIAL_FILE: z.string().min(1),
  NEXGILE_HOSTED_SIZE: z.enum(['small', 'medium']).default('small'),
  NEXGILE_HOSTED_FOLDER: z.string().min(1).default('/data/hosted'),
  NEXGILE_HOSTED_POSTGRES: z.string().min(1).default('/usr/lib/postgresql/16/bin'),
  /** For development and tests: an administrator's address of a server, and the name of the database there. */
  NEXGILE_HOSTED_DATABASE_URL: z.string().optional(),
  NEXGILE_HOSTED_DATABASE_NAME: z.string().optional(),
  /** Of the PostgreSQL of the machine. 0: any free one, where several machines share a computer. */
  NEXGILE_HOSTED_DATABASE_PORT: z.coerce.number().int().min(0).max(65_535).optional(),
  NEXGILE_RPC_HOST: z.string().min(1).default('0.0.0.0'),
  NEXGILE_RPC_PORT: z.coerce.number().int().min(0).max(65_535).default(9100),
  NEXGILE_HEALTH_PORT: z.coerce.number().int().min(0).max(65_535).optional(),
  NEXGILE_RPC_TLS_CERT: z.string().optional(),
  NEXGILE_RPC_TLS_KEY: z.string().optional(),
})

/** Where everything of the machine lies: on its volume. It is known before anything else is read, for the log. */
export const hostedFolder = (env: Record<string, string | undefined>): string => Env.shape.NEXGILE_HOSTED_FOLDER.parse(env.NEXGILE_HOSTED_FOLDER)

/** What the platform has set for this machine. Whatever has a certificate listens to the platform; without one, this computer alone reaches it. */
export async function readMachine(env: Record<string, string | undefined>): Promise<MachineOf> {
  const read = Env.parse(env)
  const { NEXGILE_RPC_TLS_CERT: cert, NEXGILE_RPC_TLS_KEY: key, NEXGILE_HOSTED_DATABASE_URL: adminUrl, NEXGILE_HOSTED_DATABASE_NAME: name, NEXGILE_HOSTED_POSTGRES: bin } = read
  return {
    door: Given.parse(JSON.parse(await readFile(read.NEXGILE_RUNNER_CREDENTIAL_FILE, 'utf8'))).door,
    folder: read.NEXGILE_HOSTED_FOLDER,
    listen: cert && key ? { host: read.NEXGILE_RPC_HOST, port: read.NEXGILE_RPC_PORT, tls: { cert: await readFile(cert, 'utf8'), key: await readFile(key, 'utf8') } } : { host: '127.0.0.1', port: read.NEXGILE_RPC_PORT },
    healthPort: read.NEXGILE_HEALTH_PORT ?? null,
    size: read.NEXGILE_HOSTED_SIZE,
    database: { bin, adminUrl: adminUrl ?? null, name: name ?? 'hosted', port: read.NEXGILE_HOSTED_DATABASE_PORT ?? null },
  }
}

export interface Problem {
  field: string
  message: string
}
export interface Told {
  generation: number
  problems: Problem[]
}

/** How far the machine is, as the platform reads it. */
export interface State {
  version: string
  /** Of the spec that holds now. 0: it was told nothing yet. */
  generation: number
  database: boolean
  /** The Runtime answers. */
  answers: boolean
  /** Whether the sign-in service of the customer answered. Null: nobody named one, or nobody asked it yet. */
  signIn: boolean | null
  /** Since when the Runtime is connected with Studio, as it says itself. */
  connected: boolean
  /** When an administrator signed in for the first time. */
  administratorAt: string | null
  /** The spec that could not be used, and why. The Runtime goes on with the one of before. */
  refused: Told | null
  exported: { id: string; state: 'making' | 'made' | 'failed'; bytes: number; files: number; sha256: string | null } | null
  /** What it takes, beside the limits of its size. Null: it does not run now. */
  used: WholeUse | null
  /** Nothing can begin with what lies on the volume: its database is not there, or PostgreSQL does not begin with it. */
  lost: 'gone' | 'broken' | null
  /** Of a machine that began with a copy. */
  brought: Brought | null
  /** What came of trying a copy. Null: the machine is not there for that. */
  tried: Tried | null
  /** How the copies of this Runtime stand. Null: it has none. */
  copies: CopiesState | null
  /** Whether the work that was open went over from the program of before. Null: that one did not say what there was. */
  takenOver: TakenOver | null
}

export interface Machine {
  port: number
  state(): Promise<State>
  tell(spec: unknown, isOnlyChecked?: boolean): Promise<Told>
  /** Settles when nothing is under way any more. */
  settled(): Promise<void>
  /** Settles when its database ends by itself, or cannot begin. */
  broken: Promise<string>
  stop(): Promise<void>
}

/** So long running work may go on when the Runtime starts once more. What did not come to its end goes on after it. */
const STOP_MS = 15_000
const SIGN_IN_MS = 10_000
/** A sign-in service that did not answer is asked again after this time. */
const ASK_AGAIN_MS = 30_000
/** The longest time between two tries to begin while a service of ours does not answer. */
const WAIT_MS = 15_000
const problemsOf = (err: unknown): Problem[] =>
  err instanceof SettingsError ? err.problems.slice(0, 50).map(({ field, message }) => ({ field: startOf(field, 300), message: startOf(message, 1_000) })) : [{ field: '', message: 'The Runtime did not start with these settings. Its log says why.' }]

/** Whether the Runtime works with it: not while it is paused, and not before anybody can sign in. */
const runs = (spec: Spec): boolean => spec.signIn !== null && !spec.isPaused

const fieldsOf = (err: unknown): string => (err instanceof SettingsError ? err.problems.map(({ field }) => field).join(', ') : '')

/** The database and the bucket are ours, not what somebody wrote in the settings: when one does not answer, no change is refused for it, and it is tried again. */
const isAway = (err: unknown): boolean => err instanceof SettingsError && err.problems.length > 0 && err.problems.every(({ field }) => /^(?:database|objects)(?:\.|$)/.test(field))

/** Whether two specs make the same Runtime: a new code for Studio alone starts nothing, nor how the database began. */
const runtimeOf = ({ generation: _, begin: __, studio: { code: ___, ...studio }, ...rest }: Spec): string => JSON.stringify({ ...rest, studio })

/** `log`: its whole log is also what an open door of the support reads. */
export async function startMachine(of: MachineOf, log: Log | HostedLog): Promise<Machine> {
  const { folder, listen, healthPort } = of
  const objectsFolder = join(folder, 'objects')
  const exportsFolder = join(folder, 'exports')
  const ending = new AbortController()
  const broken = Promise.withResolvers<string>()
  let now: { spec: Spec; settings: Settings; env: Record<string, string>; program: Program | null } | null = null
  const database = new MachineDatabase({ folder, at: of.database, tuning: SIZES[of.size].tuning, log, signal: ending.signal, onEnd: broken.resolve })
  let keeper: { of: string; at: Keeper } | null = null
  let tried: { tried: Tried; over: Promise<void> } | null = null
  let refused: Told | null = null
  let connected = false
  let signIn: { issuer: string; ok: boolean; at: number } | null = null
  let administratorAt: string | null = null
  let exported: State['exported'] = null
  let takenOver: TakenOver | null = null
  /** Of the spec that is on its way: nobody waits for one of before. */
  let latest = 0
  let changing: Promise<void> | null = null

  const read = (spec: Spec) => {
    const { url, ownerUrl } = database.logins ?? { url: 'postgres://nobody:nothing@127.0.0.1:5432/hosted', ownerUrl: 'postgres://nobody:nothing@127.0.0.1:5432/hosted' }
    return hostedSettings(spec, { folder, port: freePort(), databaseUrl: url, ownerUrl, objectsFolder })
  }

  const check = new HostedCheck(log)
  const doors = new HelpDoors({ file: join(folder, 'help.json'), clock: of.program?.clock ?? systemClock, store: () => now?.program?.runtime.store ?? null, without: [CHECK_AREA] })
  const filesOf = (bucket: Bucket | null) => (bucket ? inBucket(bucket, OBJECTS_PREFIX) : inFolder(objectsFolder))
  const whole = ({ bucket, use }: Spec): WholeOptions => ({ limits: SIZES[of.size].limits, without: [CHECK_AREA], measure: measureOf(database.measure!, filesOf(use === 'work' && bucket ? new Bucket(bucket) : null)) })

  /** The copies are kept from before the Runtime writes until after it has stopped. */
  const keep = async (spec: Spec): Promise<void> => {
    const { copies, seed, bucket, use } = spec
    const wanted = copies && database.isOwn && use === 'work' ? JSON.stringify([copies, bucket]) : null
    if (keeper?.of === (wanted ?? undefined)) return
    await keeper?.at.stop()
    keeper = wanted === null ? null : { of: wanted, at: await Keeper.begin({ folder, bin: of.database.bin, adminUrl: database.adminUrl!, copies: copies!, seed, files: filesOf(bucket && new Bucket(bucket)), log, ...of.copies }) }
  }

  /** The files of the Runtime at the moment of this copy. What it writes stays on this volume, and nothing of the Runtime changes. */
  const beside = ({ bucket, copies, seed }: Spec, at: Date) => (own: ObjectStore): ObjectStore => {
    const main = bucket && new Bucket(bucket)
    return new BesideObjects(own, [
      ...(main ? [{ get: (path: string) => main.get(`${OBJECTS_PREFIX}${path}`) }] : []),
      ...(copies ? [new CopiedFiles({ place: placeOf(copies.place), keys: copies.keys, seed, at })] : []),
    ])
  }

  /** A database that came back is told so before anything begins with it: from then on every action waits (copies/beside.ts). */
  const takeUp = async (spec: Spec): Promise<void> => {
    const copy = database.isCopy
    const wanted = spec.use === 'work' ? 'ours' : 'beside'
    if (!copy || copy.marked === 'ours' || (copy.marked === wanted && copy.files !== null)) return
    const { settings, env } = read(spec)
    const at = new Date(copy.at)
    const { values } = await objectsForCommand(settings, { ...process.env, ...env })
    if (copy.marked !== wanted) await markRestored({ settings, objects: wanted === 'ours' ? values : beside(spec, at)(values), at })
    if (wanted === 'beside') return database.note({ marked: wanted, files: 0 })
    const { bucket, copies, seed } = spec
    const files = copies ? await bringFilesBack({ copied: new CopiedFiles({ place: placeOf(copies.place), keys: copies.keys, seed, at }), files: filesOf(bucket && new Bucket(bucket)), own: bucket && inFolder(objectsFolder), objects: values }) : 0
    await database.note({ marked: 'ours', files })
    log.info('hosted_copy_taken_up', { files })
  }

  /** The Runtime with this spec. */
  const run = async (spec: Spec): Promise<typeof now> => {
    const { settings, env } = read(spec)
    if (!runs(spec) || spec.use === 'try') return { spec, settings, env, program: null }
    return { spec, settings, env, program: await begun(spec, settings, env) }
  }
  const begun = (spec: Spec, settings: Settings, env: Record<string, string>): Promise<Program> => {
    const at = new Date(database.isCopy?.at ?? 0)
    const ofUse: Record<Spec['use'], () => ProgramOptions> = {
      work: () => ({ help: doors, doneSince: doneSince(spec), ...(keeper && { aroundObjects: keeper.at.around }) }),
      // people sign in there as in the Runtime. It calls nobody else: its settings name no host (settings.ts)
      look: () => ({ aroundObjects: beside(spec, at), parts: LOOK_PARTS, fetch, isLook: true }),
      try: () => ({ aroundObjects: beside(spec, at), parts: (base) => partsOf(base).filter(({ name }) => TRY_PARTS.has(name)) }),
    }
    return startProgram(settings, {
      // the platform gives it its address, and knows what is a copy of what
      mayMove: true,
      log, env: { ...process.env, ...env }, signal: ending.signal, stopMs: STOP_MS, ...(spec.signInBack !== null && { signInBack: spec.signInBack }),
      whole: whole(spec), ...ofUse[spec.use](),
      ...of.program,
    })
  }

  /** Once in the life of the machine. The platform reads how it goes, and takes the machine away. */
  const tryCopy = (spec: Spec): void => {
    if (tried || !database.isCopy) return
    const mine = nothingTried()
    const { settings, env } = read(spec)
    const at = new Date(database.isCopy.at)
    const work = async (): Promise<void> => {
      const { values } = await objectsForCommand(settings, { ...process.env, ...env })
      await tryOut({
        settings, adminUrl: database.adminUrl!, objects: beside(spec, at)(values), at, log, counts: database.counts, checkArea: CHECK_AREA, begin: () => begun(spec, settings, env), check: (program) => check.ask(program),
      }, mine)
    }
    tried = { tried: mine, over: work().catch((err: unknown) => {
      log.error('hosted_copy_not_tried', errorWords(err))
      Object.assign(mine, { state: 'done', failed: mine.step })
    }) }
  }

  /** Until our own services answer, or somebody wants something else. */
  const started = async (spec: Spec, isWanted: () => boolean): Promise<typeof now> => {
    for (let tries = 0; ; tries++) {
      try {
        return await run(spec)
      } catch (err) {
        if (!isAway(err) || !isWanted() || ending.signal.aborted) throw err
        log.warn('hosted_waits', { generation: spec.generation, tries, ...errorWords(err), fields: fieldsOf(err) })
        await sleep(Math.min(1_000 * 2 ** tries, WAIT_MS), undefined, { signal: ending.signal }).catch(() => {})
      }
    }
  }

  const connect = async ({ spec, settings, env }: NonNullable<typeof now>): Promise<void> => {
    if (spec.studio.code === null) return
    const said: string[] = []
    const failed = await studioCommand({ what: 'pair', code: spec.studio.code, by: 'hosted' }, settings, { out: () => {}, err: (line) => said.push(line) }, { ...process.env, ...env })
    connected = !failed || said.some((line) => line.startsWith('This Runtime is connected already'))
    if (!connected) log.warn('hosted_not_connected')
  }

  /** The database, and everything that is done with it before the Runtime begins. False: nothing can begin here, and the platform reads why. */
  const prepared = async (spec: Spec): Promise<boolean> => {
    try {
      await database.begin(spec)
      await keep(spec)
      if (spec.use === 'try') tryCopy(spec)
      else await takeUp(spec)
      return true
    } catch (err) {
      log.error('hosted_no_database', errorWords(err))
      if (err instanceof Stuck) return false
      broken.resolve('the database did not begin')
      throw err
    }
  }

  const change = async (spec: Spec): Promise<void> => {
    if (!now && !(await prepared(spec))) return
    const before = now
    if (before && runtimeOf(before.spec) === runtimeOf(spec) && (before.program !== null) === runs(spec)) now = { ...before, spec }
    else {
      // read first: what is wrong in it stops nothing
      read(spec)
      const isWanted = (): boolean => latest === spec.generation
      // another bucket than the one that worked is a change like any other, and can be refused
      const isSamePlace = !before || JSON.stringify(before.spec.bucket) === JSON.stringify(spec.bucket)
      await check.settled()
      await before?.program?.stop()
      if (before) await prepared(spec)
      try {
        now = await started(spec, () => isSamePlace && isWanted())
      } catch (err) {
        if (before && !ending.signal.aborted) {
          // the one of before did work. Nobody needs it when the next change is there already
          const last = (now = { ...before, program: null })
          if (isWanted()) now = await started(before.spec, isWanted).catch((worse: unknown) => {
            if (isWanted()) {
              log.error('hosted_not_back', errorWords(worse))
              broken.resolve('the Runtime did not start again')
            }
            return last
          })
        }
        throw err
      }
      log.info('hosted_changed', { generation: spec.generation, runs: now!.program !== null })
    }
    if (refused && refused.generation <= spec.generation) refused = null
    if (now!.program && spec.use === 'work') takenOver ??= await lookForLeft(folder, database.adminUrl!).catch((err: unknown) => (log.warn('hosted_work_not_counted', errorWords(err)), null))
    if (now!.program) await connect(now!)
  }

  let line: Promise<unknown> = Promise.resolve()
  /** One after the other. One that a newer one has overtaken is left out. */
  const tell = async (told: unknown, isOnlyChecked = false): Promise<Told> => {
    const spec = Spec.safeParse(told)
    // its values are secrets: only the place is said
    if (!spec.success) return { generation: 0, problems: spec.error.issues.slice(0, 20).map(({ path }) => ({ field: path.map(String).join('.'), message: 'cannot be read' })) }
    const { generation } = spec.data
    try {
      read(spec.data)
    } catch (err) {
      return { generation, problems: problemsOf(err) }
    }
    if (!isOnlyChecked && generation > latest) {
      latest = generation
      const mine = line.then(async () => {
        if (generation < latest || ending.signal.aborted) return
        const work = change(spec.data).catch((err: unknown) => {
          if (ending.signal.aborted) return
          log.error('hosted_not_changed', { generation, ...errorWords(err), ...(err instanceof SettingsError && { fields: fieldsOf(err) }) })
          refused = { generation, problems: problemsOf(err) }
        })
        changing = work
        await work
        changing = null
      })
      line = mine
    }
    return { generation, problems: [] }
  }

  /** Whether the customer's sign-in service is there. It is asked while the platform wants to know, and not again once it answered. */
  const askSignIn = async (): Promise<boolean | null> => {
    const issuer = now?.spec.signIn?.issuer
    if (issuer === undefined) return null
    if (signIn?.issuer === issuer && (signIn.ok || Date.now() - signIn.at < ASK_AGAIN_MS)) return signIn.ok
    signIn = { issuer, ok: signIn?.issuer === issuer && signIn.ok, at: Date.now() }
    const ok = await (of.program?.fetch ?? fetch)(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, { redirect: 'manual', signal: AbortSignal.timeout(SIGN_IN_MS) }).then(
      async (res) => res.ok && typeof ((await res.json()) as { authorization_endpoint?: unknown } | null)?.authorization_endpoint === 'string', () => false)
    signIn = { issuer, ok, at: Date.now() }
    return ok
  }

  /** The Runtime keeps who signed in and with which groups. The program's own login does not read across areas, and this is no question of an area. */
  const askAdministrator = async (): Promise<string | null> => {
    if (administratorAt || !now?.program || !database.logins) return administratorAt
    const { groups, people } = administratorsOf(now.settings)
    const sql = new SQL(database.logins.ownerUrl, { max: 1, connectionTimeout: 5 })
    try {
      const [row] = await sql<Array<{ at: Date | null }>>`
        select min(s.started_at) as at from sign_ins s join people p on p.id = s.person_id
        where s.groups && ${sql.array(groups, 'text')} or lower(p.email) = any(${sql.array(people, 'text')})`
      return (administratorAt = row?.at?.toISOString() ?? null)
    } catch (err) {
      log.warn('hosted_people_not_read', errorWords(err))
      return null
    } finally {
      await sql.close().catch(() => {})
    }
  }

  const askUse = async (): Promise<WholeUse | null> => {
    const { program = null, settings } = now ?? {}
    return (await program?.runtime.whole?.used(settings!.signIn?.issuer ?? null).catch((err: unknown) => void log.warn('hosted_use_not_read', errorWords(err)))) ?? null
  }

  const state = async (): Promise<State> => ({
    version: VERSION, generation: now?.spec.generation ?? 0, database: database.logins !== null, answers: (now?.program ?? null) !== null && changing === null, signIn: await askSignIn(), connected, administratorAt: await askAdministrator(), refused, exported,
    used: await askUse(), lost: database.lost, brought: database.brought, tried: tried?.tried ?? null, copies: keeper?.at.state() ?? null, takenOver,
  })

  /** Begins once for each id. It lies in the customer's bucket, or in a folder of the volume. */
  const makeExport = (id: string): boolean => {
    if (exported?.id === id && exported.state !== 'failed') return true
    if (!now || !database.logins || exported?.state === 'making') return false
    const { spec } = now
    const bucket = spec.bucket && new Bucket(spec.bucket)
    const mine: NonNullable<State['exported']> = { id, state: 'making', bytes: 0, files: 0, sha256: null }
    const { text, secrets } = settingsToTake(spec)
    exported = mine
    const bytes = exportOf(
      { bin: of.database.bin, ownerUrl: database.logins.ownerUrl, files: filesOf(bucket), settings: text, secrets, version: VERSION, at: new Date() },
      (sum) => Object.assign(mine, sum),
    )
    // beside everything else: that of a large Runtime takes a while, and meanwhile it works on and hears of changes
    void (bucket ? bucket.write(exportKey(id), bytes) : writeFileOf(exportsFolder, `${id}.tar`, bytes)).then(
      () => void (mine.state = 'made'),
      (err: unknown) => {
        log.error('hosted_not_exported', errorWords(err))
        mine.state = 'failed'
      },
    )
    return true
  }

  /** What was done outside after this moment, for whoever compares when the copy of `id` has taken the place of this Runtime. Null: not while it works, or there are no copies. */
  const writeDone = async (id: string, after: Date): Promise<number | null> => {
    if (!now || now.program || changing || !database.adminUrl || !now.spec.copies) return null
    const { place, keys } = now.spec.copies
    return writeSince({ adminUrl: database.adminUrl, place: placeOf(place), key: keys[0]!, id, after })
  }
  /** Of the copy with which this machine began. It is asked for with each look at the page. */
  let done: Promise<DoneSince | null> | null = null
  const doneSince = ({ copies }: Spec) => async (area: string) => {
    const copy = database.isCopy
    if (!copy || !copies) return null
    const all = await (done ??= readSince(placeOf(copies.place), copies.keys, copy.id).catch((err: unknown) => {
      log.warn('hosted_since_not_read', errorWords(err))
      done = null
      return null
    }))
    return all && (all.areas[area] ?? { count: 0, actions: [] })
  }

  /** Waits while the Runtime starts once more. */
  const runtime = async (signal: AbortSignal): Promise<string | null> => {
    const until = performance.now() + HOLD_MS
    while (changing && !signal.aborted && performance.now() < until) await Promise.race([changing, Bun.sleep(1_000)])
    return changing || signal.aborted ? null : (now?.program?.url ?? null)
  }

  const hearHelp = async (list: unknown) => {
    const told = ToldDoors.safeParse(list)
    return told.success ? await doors.hear(told.data.doors) : null
  }

  const gate = Bun.serve({
    hostname: listen.host, port: listen.port, idleTimeout: 0, maxRequestBodySize: MOST_OF_ANY_BODY, ...(listen.tls && { tls: listen.tls }),
    fetch: createGate({ doorKey: of.door, state, tell, makeExport, makeCopy: (id) => keeper?.at.makeBase(id) ?? false, writeDone, isLook: () => now?.spec.use === 'look', readExport: (id) => fileOf(exportsFolder, id), check: () => (now?.program ? check.ask(now.program) : null), hearHelp, help: helpLooks({ doors, log: 'read' in log ? log : null, state, program: () => now?.program ?? null }), runtime, onProblem: (err) => log.error('hosted_not_answered', errorWords(err)) }),
  })
  const health = healthPort === null ? null : Bun.serve({ hostname: listen.host, port: healthPort, fetch: ({ url }) => (new URL(url).pathname === '/health' ? new Response('ok') : new Response(null, { status: 404 })) })
  return {
    port: gate.port!, state, tell, broken: broken.promise,
    settled: async () => void (await line),
    async stop() {
      ending.abort()
      await line
      await check.settled()
      await now?.program?.stop()
      if (now?.program && now.spec.use === 'work' && database.adminUrl) await noteLeft(folder, database.adminUrl, VERSION).catch((err: unknown) => log.warn('hosted_work_not_counted', errorWords(err)))
      if (tried) await Promise.race([tried.over, Bun.sleep(STOP_MS)])
      // what the Runtime did last is copied too
      await keeper?.at.stop()
      await database.stop()
      await Promise.all([gate.stop(true), health?.stop(true)])
    },
  }
}

/** Beside the files of the Runtime in the customer's bucket. */
export const exportKey = (id: string): string => `exports/${id}.tar`

const fileOf = (folder: string, id: string): string | null => {
  const file = join(folder, `${id}.tar`)
  return /^[\w-]{1,100}$/.test(id) && existsSync(file) ? file : null
}

async function writeFileOf(folder: string, name: string, bytes: AsyncIterable<Uint8Array>): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const half = join(folder, `${name}.half`)
  const file = await open(half, 'w', 0o600)
  try {
    for await (const piece of bytes) await file.writeFile(piece)
    await file.sync()
    await file.close()
    await rename(half, join(folder, name))
  } catch (err) {
    await file.close().catch(() => {})
    await rm(half, { force: true })
    throw err
  }
}

/** Runs until it is told to stop, or something of it ends; the answer is the exit code. */
export async function runMachine(env: Record<string, string | undefined>, log: Log, told: AbortSignal, onPort: (port: number) => void = () => {}): Promise<number> {
  askThisMachineDirectly()
  const machine = await startMachine(await readMachine(env), log)
  onPort(machine.port)
  const over = new Promise<null>((resolve) => (told.aborted ? resolve(null) : told.addEventListener('abort', () => resolve(null), { once: true })))
  const why = await Promise.race([machine.broken, over])
  if (why !== null) log.error('hosted_broken', { why })
  await machine.stop()
  return why === null ? 0 : 1
}
