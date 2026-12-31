/**
 * Where the walk takes place (WLK-4): a new database on this machine with the very large product and its people, platform-api as two
 * programs (one that answers, one that does the jobs), the program that plays the agent, and a door before PostgreSQL that can be
 * shut. All of it is gone at the end. It never touches another database: `TEST_DATABASE_URL` (or `AGENTS_LOAD_DATABASE_URL`) is
 * the login of an administrator of a PostgreSQL on this machine.
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { changeFlag } from '../../../apps/platform-api/src/flags/store.ts'
import { shareAiConnection } from '../../../apps/platform-api/test/helpers/ai-connection.ts'
import { acceptLegalDocuments } from '../../../apps/platform-api/test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../apps/platform-api/test/helpers/two-orgs.ts'
import { seededRandom } from '../../../apps/platform-api/src/specs/work-items/seed-large.ts'
import type { TurnEnded } from './agent.ts'
import { OwnDoor } from './door.ts'
import { Book, Watch } from './measure.ts'
import { readPages, type RecordedPage } from './pages.ts'
import { Ledger, Walker, type WalkRole } from './people.ts'
import { fillProduct, sizeAt, type Product, type Role, type Size } from './product.ts'
import { Program } from './program.ts'
import { pageMsFor, pagesOf, planRuns, type LongRun } from './runs.ts'

/** Of the people of the large product: one owner, two admins, six who only read, and the rest write. */
export function rolesOf(people: number): WalkRole[] {
  const viewers = Math.max(1, Math.round(people * 0.15))
  const admins = Math.max(1, Math.round(people * 0.05))
  return Array.from({ length: people }, (_, n) => (n === 0 ? 'owner' : n <= admins ? 'admin' : n > people - 1 - viewers ? 'viewer' : 'editor'))
}

/** The new features of the long run in the product; with them it has as many as the plan names. Each of the two other runs has half of them. */
export const runFeaturesAt = (scale: number): number => Math.max(8, Math.round(40 * Math.min(1, scale)))

export interface WorldInput {
  /** The share of the large product. */
  scale: number
  people: number
  neighbours: number
  readMs: readonly [number, number]
  /** How long the people work before the kills: the long runs work a little longer. */
  workMs: number
  seed?: number
  log: (line: string) => void
}

export interface World {
  w: OrgsWorld
  size: Size
  product: Product
  small: Product
  walkers: Walker[]
  /** Of the other organisation, in its own small product. */
  neighbours: Walker[]
  stranger: Walker
  pages: RecordedPage[]
  api: Program
  worker: Program
  door: OwnDoor
  /** The database without the door before it. */
  sql: SQL
  book: Book
  ledger: Ledger
  watch: Watch
  /** Three long runs of the organisation of the large product, whose trees wait for a person. */
  runs: LongRun[]
  /** Whose runs these are. */
  starterId: string
  /** The turns that the played agent ended. */
  turns: TurnEnded[]
  close(): Promise<void>
}

/** On Linux each program gets a processor of its own, as on a machine with one; elsewhere they share what there is. */
export function pinnedTo(core: number): string[] {
  const isPossible = process.platform === 'linux' && cpus().length >= 4 && spawnSync('taskset', ['--version']).status === 0
  return isPossible ? ['taskset', '-c', String(core)] : []
}

/** The people of the walk leave the processor of the API alone: they are other machines. */
function stayAway(): void {
  if (pinnedTo(0).length > 0) spawnSync('taskset', ['--all-tasks', '--cpu-list', '--pid', `1-${cpus().length - 1}`, String(process.pid)])
}

export async function walkWorld(input: WorldInput): Promise<World> {
  const url = process.env.TEST_DATABASE_URL ?? process.env.AGENTS_LOAD_DATABASE_URL
  if (!url) throw new Error('Set TEST_DATABASE_URL to the login of an administrator of a PostgreSQL on this machine (docs/cloud/database.md).')
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(new URL(url).hostname)) throw new Error('The walk makes its own database, on a PostgreSQL on this machine and no other one.')
  process.env.TEST_DATABASE_URL = url
  const { log } = input
  stayAway()
  const ends: Array<() => Promise<unknown>> = []
  const close = async () => {
    for (const end of ends.splice(0).reverse()) await end().catch((error: unknown) => log(`while ending: ${error instanceof Error ? error.message : String(error)}`))
  }
  try {
    const w = await orgsWorld()
    ends.push(() => w.close())
    const { orgA, orgB, members } = await twoOrgs(w, 'walk')
    const size = sizeAt(input.scale)
    const roles = rolesOf(input.people)
    const people: Array<{ person: Person; role: WalkRole }> = [{ person: members.A.owner, role: 'owner' }]
    for (const role of roles.slice(1)) {
      const person = await w.signIn(`${role}-${people.length}-${Date.now().toString(36)}@a.test`)
      await addMember(w, orgA.id, person, role)
      people.push({ person, role })
    }
    await Promise.all([shareAiConnection(w, members.A.owner, orgA.id), shareAiConnection(w, members.B.owner, orgB.id)])
    await changeFlag(w.t.db, 'specs.full_depth', (before) => ({ ...(before ?? { enabled: true }), allowOrgs: [orgA.id, orgB.id] }) as never, { reason: 'the walk', operator: 'walk@acme.test', audit: w.deps.auditSink })
    log(`filling the product: ${Object.entries(size).map(([what, n]) => `${n} ${what}`).join(', ')}`)
    const runFeatures = runFeaturesAt(input.scale)
    const product = await fillProduct(w, { orgId: orgA.id, owner: members.A.owner, people: people.slice(1).map(({ person, role }) => ({ person, role: role as Role })), key: 'WALK', name: 'The very large shop', size: { ...size, features: size.features - runFeatures, designs: size.designs - runFeatures } })
    const small = await fillProduct(w, { orgId: orgB.id, owner: members.B.owner, people: [{ person: members.B.editor, role: 'editor' }, { person: members.B.viewer, role: 'viewer' }], key: 'SMALL', name: 'The small shop', size: { ...sizeAt(0.02), messages: 60 } })
    const runs = await planRuns(w, { product, owner: members.A.owner, admin: people[1]!.person, features: runFeatures })
    log(`filled in ${Math.round(product.seconds)} s; the runs write ${runs.map(pagesOf).join(', ')} pages`)

    const agent = Bun.spawn(['bun', `${import.meta.dir}/agent.ts`], { stdout: 'pipe', stderr: 'inherit', env: { ...process.env, WALK_PAGE_MS: String(pageMsFor(runs, input.workMs * 1.05 + 15_000)) } })
    ends.push(async () => void agent.kill())
    const turns: TurnEnded[] = []
    const runnerUrl = await new Promise<string>((resolve, reject) => {
      const lines = createInterface({ input: Readable.fromWeb(agent.stdout as never) })
      lines.on('line', (line) => (line.startsWith('READY ') ? resolve(line.slice(6)) : turns.push(JSON.parse(line) as TurnEnded)))
      void agent.exited.then((code) => reject(new Error(`the program that plays the agent ended with ${code}`)))
    })

    // the two programs share their files, as the machines of the product share a bucket
    const files = mkdtempSync(join(tmpdir(), 'nexgile-walk-'))
    ends.push(async () => rmSync(files, { recursive: true, force: true }))
    for (const [id, text] of [...product.fileTexts, ...small.fileTexts]) {
      mkdirSync(join(files, 'objects', 'walk'), { recursive: true })
      writeFileSync(join(files, 'objects', 'walk', id), text)
    }

    const door = await OwnDoor.before(w.t.url, pinnedTo(1))
    ends.push(() => door.close())
    const through = new URL(w.t.url)
    through.host = door.address
    const origin = new URL(BASE).origin
    const { WALK_PROFILE: profiles } = process.env
    const env = (address: string) => ({
      // where the time goes: `WALK_PROFILE=<folder>` writes a profile of each program there when it ends
      ...(profiles ? { BUN_OPTIONS: `--cpu-prof --cpu-prof-md --cpu-prof-dir=${profiles}` } : {}),
      NEXGILE_TEST_RUNNER_URL: runnerUrl, PLATFORM_PUBLIC_URL: BASE, SPECS_COLLAB_ALLOWED_ORIGINS: origin, PLATFORM_TRUST_PROXY_HOPS: '1',
      // as on a machine of the product
      PLATFORM_VALIDATE_RESPONSES: '0', OBJECT_STORAGE_DRIVER: 'fs', OBJECT_STORAGE_FS_DIR: files, DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '20', PLATFORM_RATE_LIMIT_STORE: 'postgres',
      // the limits of a day would end the work of an hour that holds the questions of a day
      SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY: '10000', SPECS_AGENT_ORG_DAILY_COST_USD: '10000', SPECS_RECOVERY_ORG_DAILY_COST_USD: '10000',
      SPECS_AGENT_MCP_URL: `${address}/mcp`,
    })
    const api = await Program.start('api', through.toString(), env, pinnedTo(0))
    ends.push(() => api.stop())
    // the agent asks the one that answers, whoever sent it
    const worker = await Program.start('worker', through.toString(), () => env(api.address), pinnedTo(1))
    ends.push(() => worker.stop())
    log(`platform-api answers at ${api.address}`)

    // owners first: they accept for their organisation too
    for (const person of [members.A.owner, members.B.owner]) await acceptLegalDocuments(api.address, person.cookie, { headers: { origin } })
    await Promise.all([...people.slice(1).map((one) => one.person), members.B.editor, members.B.viewer, members.B.admin].map((person) => acceptLegalDocuments(api.address, person.cookie, { headers: { origin } })))

    const sql = new SQL(w.t.url, { max: 2 })
    ends.push(() => sql.close())
    const { pages } = readPages()
    const book = new Book()
    const ledger = new Ledger()
    const watch = new Watch(() => ({ api: api.usage(), worker: worker.usage() }), sql, w.t.name)
    ends.push(async () => watch.stop())
    let ips = 0
    const walker = (person: Person, role: WalkRole, side: 'product' | 'neighbour' | 'stranger', of: Product) => {
      const n = ++ips
      return new Walker({ person, role, side, name: `${side[0]}${n}`, product: of, pages, address: api.address, origin, book, ledger, random: seededRandom((input.seed ?? 4) * 1_000 + n), ip: `10.8.${Math.floor(n / 250)}.${(n % 250) + 1}`, readMs: input.readMs })
    }
    return {
      w, size, product, small, pages, api, worker, door, sql, book, ledger, watch, turns, runs, starterId: people[1]!.person.userId, close,
      walkers: people.map(({ person, role }) => walker(person, role, 'product', product)),
      neighbours: [members.B.owner, members.B.editor, members.B.viewer].slice(0, input.neighbours).map((person, n) => walker(person, (['owner', 'editor', 'viewer'] as const)[n]!, 'neighbour', small)),
      stranger: walker(members.B.admin, 'admin', 'stranger', small),
    }
  } catch (error) {
    await close()
    throw error
  }
}
