/**
 * Where the walk over the company map takes place (PRV-4, #2479): the made-up company with its five systems and its right map (`scripts/company-map/world.ts`), platform-api as programs of
 * their own (two that answer, one that does the jobs), and the people who ask. The database of the platform and the one with the systems run in containers, so that one can be away without the
 * other, and a door stands before each system. The model is a program of this walk. Everything is made up, nothing outside this machine is asked, and all of it is gone at the end.
 */
import { SQL } from 'bun'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SYSTEMS, type SystemName } from '../../dev/company/install.ts'
import { ASKERS, readQuestions, readUnanswerable } from '../../dev/company/questions.ts'
import { HERE } from '../../../apps/platform-api/src/data-connections/__tests__/data-world.ts'
import { type CredentialKind, insertCredential, newRunnerToken } from '../../../apps/platform-api/src/modules/runners/credentials.ts'
import { chooseNumbers } from '../../../apps/platform-api/src/company-map/numbers/chosen.ts'
import { listNumbers } from '../../../apps/platform-api/src/company-map/numbers/give.ts'
import { insertToken } from '../../../apps/platform-api/src/modules/api-tokens/store.ts'
import { acceptLegalDocuments } from '../../../apps/platform-api/test/helpers/sign-in.ts'
import { addMember, BASE, type Person } from '../../../apps/platform-api/test/helpers/two-orgs.ts'
import { scriptedAgent } from '../../../scripts/company-map/agent.ts'
import { DATA_LIMITS } from '@nexgile/platform-client'
import { type MeasuredWorld, openMeasuredWorld, readOneSource, readOverTheMap } from '../../../scripts/company-map/world.ts'
import { Container, freePort, hasDocker, IMAGES } from '../agents/container.ts'
import { until } from '../agents/installation.ts'
import { TwoDatabases } from '../agents/two-databases.ts'
import { together } from '../cowork/world.ts'
import { Program } from '../specs/program.ts'
import { Doors } from './doors.ts'

/** How much there is of everything; `sizeAt(1)` is what PRV-4 names. */
export interface Size {
  people: number
  /** Kept answers that are asked by the clock, all in the same minute. */
  schedules: number
  /** Drafts of the map that are worked on at the same time. */
  drafts: number
  /** Programs with a token that ask the numbers of the map. */
  programs: number
  /**
   * The made-up company with 60,000 orders, or with 1,200,000. Its customers, contracts and products are the same. With the million one question keeps a processor of the ERP busy for ten seconds and
   * longer, so 50 people who ask all the time need a larger machine for the databases alone than the one on which all of this runs (docs/agents/sizing.md).
   */
  company: 'small' | 'full'
  /** Another company, with other names and amounts than the one in the repository. */
  seed?: number
}
export const FULL: Size = { people: 50, schedules: 200, drafts: 5, programs: 10, company: 'small' }
export function sizeAt(scale: number, company: Size['company'] = FULL.company): Size {
  const of = (n: number, least: number) => Math.max(least, Math.round(n * scale))
  return { people: of(FULL.people, 6), schedules: of(FULL.schedules, 12), drafts: of(FULL.drafts, 1), programs: of(FULL.programs, 2), company }
}

/** What somebody may ask, as the three people of the company: everything; the customers of the North, without Support; those of the South and the West, without the ERP. */
export type Sees = (typeof ASKERS)[number]
export interface Asker { mail: string; person: Person; sees: Sees }

/** The disk of the platform's database lies in the memory of the machine, so that the walk can fill it. */
const DISK_MB = 1_500
/** The name that the tests give to a model that is a program of theirs. */
const MODEL = 'direct/scripted-0a1b2c3d'

export interface MapWorld {
  size: Size
  made: MeasuredWorld
  orgId: string
  people: Asker[]
  /** Somebody of the same organisation who may only read, and somebody of another one. */
  strangers: { viewer: Person; outsider: Person }
  /** Each may ask some numbers of the map and nothing else. */
  tokens: Array<{ id: string; secret: string }>
  numbers: ReadonlyArray<{ id: string; hasDays: boolean }>
  /** A workspace in which somebody asks through a chat. */
  runner: { workspaceId: string; token: string; personId: string }
  api: Program[]
  worker: Program
  /** Starts one more that answers. `from`: the folder of another checkout, for one of another version. */
  another(from?: string): Promise<Program>
  /** The same over another database, for one that was restored. */
  over(databaseUrl: string): Promise<Program>
  database: TwoDatabases
  doors: Doors<SystemName>
  /** Into the database of the platform, past every program. */
  sql: SQL
  /** Into each system as its owner. */
  sources: Readonly<Record<SystemName, SQL>>
  /** All that the programs wrote. */
  lines(): string[]
  close(): Promise<void>
}

export async function mapWorld({ size, log }: { size: Size; log: (line: string) => void }): Promise<MapWorld> {
  if (!(await hasDocker())) throw new Error('The walk over the company map needs Docker on Linux: its two databases run in containers.')
  const ends: Array<() => Promise<unknown>> = []
  const close = async () => {
    for (const end of ends.splice(0).reverse()) await end().catch((error: unknown) => log(`while ending: ${error instanceof Error ? error.message : String(error)}`))
  }
  try {
    let began = performance.now()
    const lap = (what: string) => {
      log(`${what}: ${Math.round((performance.now() - began) / 1000)} s`)
      began = performance.now()
    }
    const sourcesPort = await freePort()
    const [database, systems] = await Promise.all([
      TwoDatabases.open({ isAlone: true, diskMb: DISK_MB, log, settings: ['shared_buffers=256MB', 'max_wal_size=256MB'] }),
      Container.run(`company-map-sources-${crypto.randomUUID().slice(0, 8)}`, [
        '--network', 'host', '--shm-size', '1g', '--env', 'POSTGRES_PASSWORD=made-up', '--env', `PGPORT=${sourcesPort}`, IMAGES.postgres,
        ...['listen_addresses=127.0.0.1', 'max_connections=300', 'shared_buffers=512MB', 'fsync=off', 'synchronous_commit=off', 'full_page_writes=off', 'max_wal_size=4GB'].flatMap((one) => ['-c', one]),
      ]),
    ])
    ends.push(() => database.close(), () => systems.remove())
    const before = process.env.TEST_DATABASE_URL
    process.env.TEST_DATABASE_URL = database.url
    ends.push(async () => { if (before === undefined) delete process.env.TEST_DATABASE_URL; else process.env.TEST_DATABASE_URL = before })
    const sourcesUrl = `postgres://postgres:made-up@127.0.0.1:${sourcesPort}/postgres`
    await until('the database of the systems', async () => {
      const sql = new SQL(sourcesUrl, { max: 1, connectionTimeout: 5 })
      return sql`select 1`.then(() => true, () => false).finally(() => sql.close().catch(() => undefined))
    }, 120_000)
    lap('the two databases are there')

    let doors!: Doors<SystemName>
    const made = await openMeasuredWorld({
      way: 'map', model: null, size: size.company, ...(size.seed !== undefined && { seed: size.seed }), say: log, sourcesUrl, at: Date.now(),
      before: async (places) => { doors = await Doors.before(places); ends.push(() => doors.close()); return doors.at },
    })
    ends.push(() => made.close())
    const { x, connections, people: three } = made.inside
    const sql = new SQL(x.w.t.url, { max: 3 })
    ends.push(() => sql.close())
    const sources = Object.fromEntries(SYSTEMS.map((system) => [system, new SQL(made.ownerUrls[system], { max: 2 })])) as Record<SystemName, SQL>
    ends.push(() => Promise.all(Object.values(sources).map((one) => one.close())))
    lap(`the made-up company with its five systems and its map (${size.company})`)

    // ── the people ──────────────────────────────────────────────────────────
    const people: Asker[] = [...three].map(([mail, person]) => ({ mail, person, sees: mail as Sees }))
    for (const sees of ASKERS) {
      const more = Array.from({ length: Math.max(0, size.people - ASKERS.length) }, (_, n) => n).filter((n) => ASKERS[n % ASKERS.length] === sees)
      for (const n of more) {
        const mail = `person-${n}@acme.test`
        const person = await x.w.signIn(mail)
        // who drafts the map looks after it
        await addMember(x.w, x.A, person, sees === ASKERS[0] ? 'admin' : 'editor')
        people.push({ mail, person, sees })
      }
      const mails = people.filter((one) => one.sees === sees && one.mail !== sees).map(({ mail }) => mail)
      if (mails.length === 0) continue
      // the systems themselves say whose customers somebody sees
      await sources.crm`insert into crm.user_regions select mail, r.region from crm.user_regions r cross join jsonb_array_elements_text(${mails}::jsonb) mail where r.email = ${sees}`
      await sources.erp`insert into dbo."ZREGION" select mail, r."VKBUR" from dbo."ZREGION" r cross join jsonb_array_elements_text(${mails}::jsonb) mail where r."EMAIL" = ${sees}`
    }
    for (const system of SYSTEMS) {
      const now = await x.get(connections[system])
      // as whoever looks after a company with so many orders sets them: lists of 60,000 customers go from one system to the other, and somebody here asks in an hour what others ask in a month
      await x.change(connections[system], { limits: { ...now.limits, rows: DATA_LIMITS.rowsMax, bytes: 1e12, personDayBytes: DATA_LIMITS.bytesMax } })
      if (now.audience !== 'people') continue
      const open = new Set(now.people.map(({ id }) => id))
      const kinds = new Set(people.filter(({ person }) => open.has(person.userId)).map(({ sees }) => sees))
      await x.change(connections[system], { audience: { of: 'people', people: people.filter(({ sees }) => kinds.has(sees)).map(({ person }) => person.userId) } })
    }
    lap(`${people.length} people are signed in`)

    // ── tokens, and a workspace ─────────────────────────────────────────────
    const now = new Date()
    const whole = people.filter(({ sees }) => sees === ASKERS[0])
    const env = x.env
    const offered = await x.w.t.db.withOrg(x.A, (tx) => listNumbers(env, tx, { orgId: x.A, userId: whole[0]!.person.userId, token: null }, { search: '', limit: 50 }), { userId: whole[0]!.person.userId })
    const numbers = offered.numbers.filter(({ noToken }) => noToken === null).slice(0, 6).map(({ id, noDays }) => ({ id, hasDays: noDays === null }))
    const tokens = await together(Array.from({ length: size.programs }), 4, async (_, n) => {
      const by = whole[n % whole.length]!.person
      return x.w.t.db.withOrg(x.A, async (tx) => {
        const { row, token } = await insertToken(tx, {
          kind: 'personal', userId: by.userId, name: `report ${n}`, scopes: ['company_map:ask'], serviceRole: null, createdBy: by.userId, createdAt: now, expiresAt: new Date(now.getTime() + 86_400_000),
        } as never)
        // a source in which each person sees their own rows gives no token a value
        await chooseNumbers(env, tx, { tokenId: row.id, userId: by.userId, choices: numbers.map(({ id }) => ({ id })) })
        return { id: row.id, secret: token }
      }, { userId: by.userId })
    })
    const runner = await makeRunner(made, whole[0]!.person, now)
    // the model makes no mistake: it sends each question as it stands in the list
    const scripted = made.scripted!
    scripted.says = scriptedAgent({ questions: readQuestions(), unanswerable: readUnanswerable(), oneSource: readOneSource(), overTheMap: readOverTheMap() })
    const model = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: async (request) => { const answer = await scripted.answer(await request.json() as never); scripted.asked = []; return answer } })
    ends.push(() => model.stop(true))
    await x.w.t.admin`update org_ai_connections set models = ${[MODEL]}::jsonb, default_model = ${MODEL} where org_id = ${x.A}`
    const files = mkdtempSync(join(tmpdir(), 'company-map-load-'))
    ends.push(async () => rmSync(files, { recursive: true, force: true }))

    // ── the programs ────────────────────────────────────────────────────────
    const settings = {
      // no workspace of this walk runs a program: nobody answers there
      NEXGILE_TEST_RUNNER_URL: 'ws://127.0.0.1:9',
      PLATFORM_PUBLIC_URL: BASE, PLATFORM_TRUST_PROXY_HOPS: '1', PLATFORM_RATE_LIMIT_STORE: 'postgres', PLATFORM_RATE_LIMIT_FACTOR: '20', PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(','),
      PLATFORM_DIRECT_MODEL_FAKE_URL: `http://127.0.0.1:${model.port}/v1`, DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '20', OBJECT_STORAGE_DRIVER: 'fs', OBJECT_STORAGE_FS_DIR: files,
    }
    const start = async (role: 'api' | 'worker', command: readonly string[] = [], databaseUrl = x.w.t.url) => {
      const program = await Program.start(role, databaseUrl, () => settings, command)
      ends.push(() => program.stop())
      return program
    }
    const [one, two, worker] = [await start('api'), await start('api'), await start('worker')]
    const programs = [one, two, worker]
    lap('platform-api answers, twice, and one does the jobs')
    const origin = new URL(BASE).origin
    await together([...people.map(({ person }) => person), x.P.viewer, x.outsider], 8, (person, n) => acceptLegalDocuments([one, two][n % 2]!.address, person.cookie, { headers: { origin } }))
    lap('everybody accepted the legal documents')
    return {
      size, made, orgId: x.A, people, strangers: { viewer: x.P.viewer, outsider: x.outsider }, tokens, numbers, runner, api: [one, two], worker, database, doors, sql, sources, close,
      another: async (from) => { const program = await start('api', from ? ['env', '--chdir', `${from}/apps/platform-api`] : []); programs.push(program); return program },
      over: async (databaseUrl) => { const program = await start('api', [], databaseUrl); programs.push(program); return program },
      lines: () => programs.flatMap(({ lines }) => lines),
    }
  } catch (error) {
    await close()
    throw error
  }
}

async function makeRunner({ inside: { x } }: MeasuredWorld, owner: Person, now: Date): Promise<MapWorld['runner']> {
  const [instance, token] = [Bun.randomUUIDv7(), newRunnerToken('session' satisfies CredentialKind)]
  const workspaceId = await x.workspace(owner)
  await x.w.t.admin`
    insert into runner_instances (id, org_id, workspace_id, provider_ref, resource_class, image, created_at, started_at, ready_at, last_heartbeat_at)
    values (${instance}, ${x.A}, ${workspaceId}, ${`walk-${instance}`}, 'small', 'walk', ${now}, ${now}, ${now}, ${now})`
  await x.w.t.db.withOrg(x.A, (tx) => insertCredential(tx, { workspaceId, runnerInstanceId: instance, kind: 'session', token, at: now }))
  return { workspaceId, token, personId: owner.userId }
}
