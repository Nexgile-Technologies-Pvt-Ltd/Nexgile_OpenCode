/**
 * Where the walk with many at once takes place (LST-4): a new database on this machine, organisations with people, workspaces, tasks with an address,
 * tokens and shared apps, platform-api as programs of their own (two that answer, one that does the jobs), and around them what belongs to others: a
 * program that plays every workspace, a made-up GitHub, an object store and a Prometheus with our alarms. All of it is gone at the end. It asks no model and nothing outside this machine.
 */
import { SQL } from 'bun'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeGitHub, type FakeGitHub } from '../../dev/fake-github/server.ts'
import { testFixtures } from '../../../apps/platform-api/test/helpers/github-world.ts'
import { githubConfigOf, githubEnvOf } from '../../../apps/platform-api/test/helpers/github.ts'
import { shareAiConnection } from '../../../apps/platform-api/test/helpers/ai-connection.ts'
import { acceptLegalDocuments } from '../../../apps/platform-api/test/helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, type OrgRef, type OrgsWorld, type Person } from '../../../apps/platform-api/test/helpers/two-orgs.ts'
import { changeFlag } from '../../../apps/platform-api/src/flags/store.ts'
import { insertToken } from '../../../apps/platform-api/src/modules/api-tokens/store.ts'
import { type CredentialKind, insertCredential, newRunnerToken } from '../../../apps/platform-api/src/modules/runners/credentials.ts'
import { assignPlan } from '../../../apps/platform-api/src/modules/usage/plans.ts'
import { openObjectStore, OBJECTS_KEY, type ObjectStore } from '../agents/object-store.ts'
import { hasDocker } from '../agents/container.ts'
import { TwoDatabases } from '../agents/two-databases.ts'
import { freePort, Program } from '../specs/program.ts'
import { Alarms } from './alarms.ts'
import { PLAN_SETTINGS } from './plans.ts'
import { Platform } from './platform.ts'
import { hasRunnerImage, RealWorkspaces } from './real.ts'
import { APP_PORT, type Behaviour, type Held, type Setup } from './runner.ts'
import { Way } from './way.ts'

/** How much there is of everything; `sizeAt(1)` is what LST-4 names. */
export interface Size {
  organisations: number
  people: number
  /** Threads that are at work at the same time. */
  threads: number
  /** Messages at the addresses of tasks, each second. */
  messagesPerSecond: number
  pullRequestsPerHour: number
  previews: number
  /** Calls of programs that wait for the next change of a thread. */
  waitingCalls: number
  /** Workspaces that are real (`real.ts`); a program plays the others. */
  real: number
}
export const FULL: Size = { organisations: 10, people: 2_000, threads: 400, messagesPerSecond: 50, pullRequestsPerHour: 200, previews: 100, waitingCalls: 1_000, real: 3 }

export function sizeAt(scale: number): Size {
  const of = (n: number, least: number) => Math.max(least, Math.round(n * scale))
  return {
    organisations: Math.max(3, Math.min(FULL.organisations, of(FULL.organisations, 3))), people: of(FULL.people, 12), threads: of(FULL.threads, 10), messagesPerSecond: of(FULL.messagesPerSecond, 2),
    pullRequestsPerHour: of(FULL.pullRequestsPerHour, 60), previews: of(FULL.previews, 6), waitingCalls: of(FULL.waitingCalls, 20), real: of(FULL.real, 1),
  }
}

/** The first organisation makes nine of ten things; the others are the ones who must not notice it. */
export const SHARE_OF_THE_LARGE = 0.9
/** Threads and runs of one workspace. */
const THREADS_PER_WORKSPACE = 10
const TASKS_PER_WORKSPACE = 2
/** So many calls of one token wait at the same time. */
const CALLS_PER_TOKEN = 30
/** So many workspaces have a chat that is shared, with files in it. */
const SHARES = 10
/** The disk of the database. It lies in the memory of the machine, so that the walk can fill it. */
const DISK_MB = 3_000

export interface Space { id: string; orgId: string; repository: string; repositoryId: string }
export interface Side {
  org: OrgRef
  /** A word that stands in the names of everything of this organisation, and nowhere else. */
  mark: string
  isLarge: boolean
  owner: Person
  people: Person[]
  spaces: Space[]
  /** Where the messages for its tasks go. */
  addresses: Array<{ path: string; taskId: string; workspaceId: string }>
  /** Tokens of services, for the threads from outside: `workspaces` are the ones that they may use. */
  tokens: string[]
  previews: Array<{ name: string; workspaceId: string; cookie: string }>
  /** Chats that are shared with the first two people. */
  shares: string[]
}

export interface CoworkWorld {
  w: OrgsWorld
  size: Size
  sides: Side[]
  /** The workspaces that are real. */
  real: RealWorkspaces | null
  platform: Platform
  api: Program[]
  worker: Program
  database: TwoDatabases
  github: FakeGitHub
  objects: { store: ObjectStore; way: Way }
  /** Into the database, past every program. */
  sql: SQL
  alarms: Alarms
  held(): Promise<Held>
  behave(how: Partial<Behaviour>): Promise<void>
  close(): Promise<void>
}

const FLAGS = ['cloud.task_starts', 'cloud.start_outside', 'cloud.auto_review', 'cloud.previews', 'cloud.shared_chats'] as const
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

/** So many of these at once, and the answers in their order. */
export async function together<T, R>(all: readonly T[], most: number, one: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(all.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(most, all.length) }, async () => {
    while (next < all.length) {
      const index = next++
      out[index] = await one(all[index]!, index)
    }
  }))
  return out
}

export async function coworkWorld(input: { size: Size; log: (line: string) => void }): Promise<CoworkWorld> {
  if (!(await hasDocker())) throw new Error('The walk with many at once needs Docker on Linux: its database, its object storage and its alarms run in containers.')
  const { log } = input
  const size = input.size.real > 0 && !hasRunnerImage() ? { ...input.size, real: 0 } : input.size
  if (size !== input.size) log('this machine has no runner image (`bun run runner:image`), so no workspace of this walk is real')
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
    const database = await TwoDatabases.open({ isAlone: true, diskMb: DISK_MB, log, settings: ['shared_buffers=512MB', 'max_wal_size=512MB', ...PLAN_SETTINGS] })
    ends.push(() => database.close())
    process.env.TEST_DATABASE_URL = database.url
    /** What the made-up GitHub sends goes to the platform once it is there. */
    let outside: Way | null = null
    const github = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: async request => (outside ? outside.hand(request) : new Response(null, { status: 502 })) })
    ends.push(() => github.stop())
    const w = await orgsWorld({ config: { github: githubConfigOf(github), rateLimitFactor: 1_000 } })
    ends.push(() => w.close())
    lap('the database is there')

    // ── organisations and people ────────────────────────────────────────────
    const stamp = Date.now().toString(36)
    const makeSide = async (n: number): Promise<Side> => {
      const mark = `mark${n}x${stamp}`
      const owner = await w.signIn(`owner-${mark}@load.test`)
      return { org: await createOrg(w, owner, `Shop ${mark}`, `shop-${mark}`), mark, isLarge: n === 0, owner, people: [owner], spaces: [], addresses: [], tokens: [], previews: [], shares: [] }
    }
    const sides = await together(Array.from({ length: size.organisations }), 5, (_, n) => makeSide(n))
    /** The one whose workspaces are real: a neighbour like the others, without people who only read. */
    const realSide = size.real > 0 ? await makeSide(sides.length) : null
    const everySide = realSide ? [...sides, realSide] : sides
    const large = sides[0]!
    const others = sides.slice(1)
    /** Whose the n-th of so many things is. */
    const sideOf = (n: number, all: number): Side => (n < all * SHARE_OF_THE_LARGE ? large : others[n % others.length]!)
    // half of the people are in the large one: people read, and it is the machines of one customer that make the noise
    const guests = Array.from({ length: Math.max(0, size.people - sides.length) }, (_, n) => (n % 2 === 0 ? large : others[n % others.length]!))
    await together(guests, 5, async (side, n) => {
      const person = await w.signIn(`person-${n}-${side.mark}@load.test`)
      await addMember(w, side.org.id, person, 'editor')
      side.people.push(person)
    })
    lap(`${size.people} people in ${sides.length} organisations are signed in`)

    for (const key of FLAGS) await changeFlag(w.t.db, key, () => ({ enabled: true, allowOrgs: everySide.map(side => side.org.id) }) as never, { reason: 'the walk', operator: 'walk@load.test', audit: w.deps.auditSink })
    await w.deps.flags.refresh()
    for (const side of everySide) {
      await assignPlan({ db: w.t.db, auditSink: w.deps.auditSink }, { org: side.org.id, planId: 'default', overrides: { 'runners.running.max': 1000, 'workspaces.max': 1000 } as never, operator: 'walk' })
      // the real ones ask a made-up model of this machine
      if (side !== realSide) await shareAiConnection(w, side.owner, side.org.id)
    }

    // ── workspaces ──────────────────────────────────────────────────────────
    const now = new Date()
    const workspaces = Math.max(sides.length, Math.ceil(size.threads / THREADS_PER_WORKSPACE), size.previews)
    const setup: Setup = { workspaces: [], internal: [], heads: '', shares: [] }
    const installations = new Map<string, string>()
    for (const [n, side] of everySide.entries()) {
      const id = Bun.randomUUIDv7()
      const [account, external] = [`shop-${side.mark}`, 900_000 + n]
      installations.set(side.org.id, id)
      github.state.fixtures.accounts.push({ login: account, id: 800_000 + n, type: 'Organization' })
      github.state.fixtures.installations.push({ id: external, account, repositorySelection: 'selected', repositories: [], users: [] })
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${id}, ${side.org.id}, 'github', ${String(external)}, ${account}, 'organization', 'selected', ${PERMISSIONS}::jsonb, ${side.owner.userId}, ${now}, ${now})`
    }
    /** A workspace that runs, and the token of its runner. */
    const makeSpace = async (side: Side, n: number, kind: CredentialKind): Promise<{ space: Space; instance: string; token: string }> => {
      const [id, instance, repository, token] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), newRunnerToken(kind)]
      const name = `shop-${side.mark}/repo-${n}`
      github.state.fixtures.repositories.push({ fullName: name, id: 70_000_000 + n, private: true, defaultBranch: 'main' })
      github.state.fixtures.installations.find(({ account }) => account === `shop-${side.mark}`)!.repositories.push(name)
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
        values (${repository}, ${side.org.id}, ${installations.get(side.org.id)!}, 'github', ${String(70_000_000 + n)}, ${name}, 'main', true, ${`${github.webUrl}/${name}`}, ${`${github.webUrl}/${name}.git`}, ${now}, ${now})`
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, provider_ref, created_at, last_active_at)
        values (${id}, ${side.org.id}, ${`Space ${n} ${side.mark}`}, ${side.owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${`walk-${instance}`}, ${now}, ${now})`
      await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${side.org.id}, ${repository}, 0)`
      for (const [person, role] of [[side.owner, 'owner'], ...side.people.slice(1, 6).map(one => [one, 'editor'] as const)] as Array<[Person, string]>) {
        await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${side.org.id}, ${person.userId}, ${role}, ${side.owner.userId}, ${now})`
      }
      await w.t.admin`
        insert into runner_instances (id, org_id, workspace_id, provider_ref, resource_class, image, created_at, started_at, ready_at, last_heartbeat_at)
        values (${instance}, ${side.org.id}, ${id}, ${`walk-${instance}`}, 'small', 'walk', ${now}, ${now}, ${now}, ${now})`
      await w.t.db.withOrg(side.org.id, tx => insertCredential(tx, { workspaceId: id, runnerInstanceId: instance, kind, token, at: now }))
      await w.deps.keys.createWorkspaceKey(side.org.id, id)
      return { space: { id, orgId: side.org.id, repository: name, repositoryId: repository }, instance, token }
    }
    for (let n = 0; n < workspaces; n++) {
      // each one has at least one
      const side = n < sides.length ? sides[n]! : sideOf(n, workspaces)
      const { space, token } = await makeSpace(side, n, 'session')
      const { id } = space
      side.spaces.push(space)
      setup.workspaces.push({ orgId: side.org.id, workspaceId: id, token })
      if (n >= SHARES) continue
      const share = Bun.randomUUIDv7()
      await w.t.admin`
        insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
        values (${share}, ${side.org.id}, ${id}, ${`chat-${id}`}, ${`Pictures ${side.mark}`}, '{}'::jsonb, ${side.owner.userId}, ${now}, ${now})`
      const reader = side.people.at(-1)!
      await w.t.admin`
        insert into shared_chat_people (id, org_id, shared_chat_id, user_id, can, given_by, given_at) values (${Bun.randomUUIDv7()}, ${side.org.id}, ${share}, ${reader.userId}, 'read', ${side.owner.userId}, ${now})`
      side.shares.push(share)
      setup.shares.push({ workspaceId: id, sharedChatId: share })
    }
    const real = realSide && await RealWorkspaces.prepare(realSide, size.real, n => makeSpace(realSide, workspaces + n, 'bootstrap'))
    if (real) ends.push(() => real.close())
    for (const side of everySide) {
      // a token may ask 300 times in a minute, and a call that waits comes back with each change of its thread. Different people made them: what one
      // person's tokens start together has a limit too
      const waiting = Math.ceil(size.waitingCalls * (side.isLarge ? SHARE_OF_THE_LARGE : (1 - SHARE_OF_THE_LARGE) / others.length))
      for (let n = 0; n < Math.ceil(waiting / CALLS_PER_TOKEN) + 1; n++) {
        const { row, token } = await w.t.db.withOrg(side.org.id, tx => insertToken(tx, {
          kind: 'service', userId: null, name: `build ${n} ${side.mark}`, scopes: ['threads:read', 'threads:write'], serviceRole: 'editor', createdBy: side.people[n % side.people.length]!.userId, createdAt: now, expiresAt: new Date(now.getTime() + 30 * 86_400_000),
        } as never))
        const named = await w.call(side.owner, 'PUT', `/api/v1/orgs/${side.org.id}/api-tokens/${row.id}/workspaces`, { workspaceIds: side.spaces.map(({ id }) => id) })
        if (named.status !== 200) throw new Error(`naming the workspaces of a token answered ${named.status} ${named.text}`)
        side.tokens.push(token)
      }
    }
    lap(`${workspaces} workspaces are made`)

    // ── the programs ────────────────────────────────────────────────────────
    const store = await openObjectStore()
    ends.push(() => store.close())
    const objects = { store, way: new Way([store.address]) }
    ends.push(() => objects.way.close())
    const internal = await Promise.all([freePort(), freePort(), freePort()])
    setup.internal = internal.slice(0, 2).map(port => `http://127.0.0.1:${port}`)
    /** The played workspaces ask here for the commit that they read. */
    const heads = Bun.serve({
      hostname: '127.0.0.1', port: 0, idleTimeout: 0,
      fetch: (request) => {
        const [owner, repo, number] = new URL(request.url).pathname.slice(1).split('/')
        const pull = github.state.pull(`${owner}/${repo}`, Number(number))
        return new Response((pull && github.state.headSha(pull)) ?? null, { status: pull ? 200 : 404 })
      },
    })
    ends.push(() => heads.stop(true))
    setup.heads = `http://127.0.0.1:${heads.port}`
    const player = Bun.spawn(['bun', `${import.meta.dir}/runner.ts`], { stdin: new Blob([JSON.stringify(setup)]), stdout: 'pipe', stderr: 'inherit' })
    ends.push(async () => void player.kill())
    const [rpc, walk] = await firstLine(player)
    const origin = new URL(BASE).origin
    const env = {
      NEXGILE_TEST_RUNNER_URL: rpc, NEXGILE_TEST_REAL_RUNNERS: JSON.stringify(real?.endpoints ?? {}), PLATFORM_PUBLIC_URL: BASE, PLATFORM_TRUST_PROXY_HOPS: '1', PLATFORM_VALIDATE_RESPONSES: '0', PLATFORM_RATE_LIMIT_STORE: 'postgres',
      DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '20', PLATFORM_PREVIEWS_ADDRESS: 'http://previews.localhost', ...githubEnvOf(github),
      // an organisation that lets so much go on at once has these larger than they come
      HND_CLOUD_RUNS_ACTIVE_PER_ORG: '1000', HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD: '1000000', COWORK_THREADS_PER_TOKEN_PER_HOUR: '10000', COWORK_THREADS_PER_TOKEN_PER_DAY: '100000', PLATFORM_MAX_RUNNING_RUNNERS: '5000',
      // as the image of platform-api sets it
      BUN_CONFIG_MAX_HTTP_REQUESTS: '16384',
      OBJECT_STORAGE_DRIVER: 's3', OBJECT_STORAGE_ENDPOINT: objects.way.address, OBJECT_STORAGE_BUCKET: objects.store.bucket, OBJECT_STORAGE_EXPORTS_BUCKET: objects.store.exportsBucket,
        OBJECT_STORAGE_ACCESS_KEY_ID: OBJECTS_KEY.accessKeyId, OBJECT_STORAGE_SECRET_ACCESS_KEY: OBJECTS_KEY.secretAccessKey, OBJECT_STORAGE_FORCE_PATH_STYLE: 'true', OBJECT_STORAGE_REGION: 'us-east-1',
    }
    const [one, two, worker] = await Promise.all([
      Program.start('api', w.t.url, () => env, [], internal[0]), Program.start('api', w.t.url, () => env, [], internal[1]), Program.start('worker', w.t.url, () => env, [], internal[2]),
    ])
    for (const [name, program] of Object.entries({ 'api-1': one, 'api-2': two, worker })) {
      // for a look while it goes on and afterwards; they hold no secret (the logs of the platform never do)
      const file = process.env.COWORK_LOGS ? join(process.env.COWORK_LOGS, `${name}.log`) : null
      let written = 0
      const write = () => {
        if (!file) return
        const { lines } = program
        writeFileSync(file, lines.slice(written).map(line => `${line}\n`).join(''), { flag: written === 0 ? 'w' : 'a' })
        written = lines.length
      }
      const timer = setInterval(write, 5_000)
      ends.push(async () => {
        clearInterval(timer)
        await program.stop()
        write()
      })
    }
    const platform = new Platform([one, two], origin)
    outside = new Way([one.address, two.address])
    ends.push(async () => outside?.close())
    lap('platform-api answers, twice')

    // ── what is made through the platform itself ────────────────────────────
    // owners first: they accept for their organisation too
    await together(everySide, 8, side => acceptLegalDocuments(one.address, side.owner.cookie, { headers: { origin } }))
    await together(sides.flatMap(side => side.people.slice(1)), 24, (person, n) => acceptLegalDocuments([one, two][n % 2]!.address, person.cookie, { headers: { origin } }))
    lap('everybody accepted the legal documents')
    const tokenOf = new Map(setup.workspaces.map(({ workspaceId, token }) => [workspaceId, token]))
    await together(sides.flatMap(side => side.spaces.map(space => ({ side, space }))), 8, async ({ side, space }, n) => {
      const tasks = Array.from({ length: TASKS_PER_WORKSPACE }, (_, k) => ({ id: `task-${k}-${space.id}`, name: `Look at an alarm ${side.mark}`, project: { id: `project-${space.id}`, slug: 'shop', name: 'Shop' }, enabled: true, runs: 'thread', uses: [] }))
      const said = await fetch(`${setup.internal[0]}/internal/v1/runner/tasks`, { method: 'POST', headers: { authorization: `Bearer ${tokenOf.get(space.id)}`, 'content-type': 'application/json' }, body: JSON.stringify({ tasks }) })
      if (!said.ok) throw new Error(`the tasks of a workspace answered ${said.status} ${await said.text()}`)
      for (const task of tasks) {
        const made = await platform.askPatiently({ side, person: side.owner }, 'POST', `/api/v1/orgs/${side.org.id}/workspaces/${space.id}/tasks/${encodeURIComponent(task.id)}/address`, { as: 'make an address', body: { madeAt: null } })
        if (made.status !== 201) throw new Error(`an address for a task answered ${made.status} ${made.text}`)
        side.addresses.push({ path: new URL((made.body as { url: string }).url).pathname, taskId: task.id, workspaceId: space.id })
      }
      if (n < size.previews) {
        const shared = await platform.askPatiently({ side, person: side.owner }, 'POST', `/api/v1/orgs/${side.org.id}/workspaces/${space.id}/previews`, { as: 'share an app', body: { port: APP_PORT, sessionId: `chat-${space.id}` } })
        if (shared.status !== 200) throw new Error(`sharing an app answered ${shared.status} ${shared.text}`)
        const { name } = (shared.body as { preview: { name: string } }).preview
        side.previews.push({ name, workspaceId: space.id, cookie: await platform.enter(side, side.owner, name) })
      }
    })
    lap(`${sides.reduce((sum, side) => sum + side.addresses.length, 0)} addresses and ${sides.reduce((sum, side) => sum + side.previews.length, 0)} shared apps are made`)

    // every repository gets reviews
    await together(sides.flatMap(side => side.spaces.map(({ repositoryId }) => ({ side, repositoryId }))), 8, async ({ side, repositoryId }) => {
      const on = await platform.askPatiently({ side, person: side.owner }, 'PUT', `/api/v1/orgs/${side.org.id}/review/repositories/${repositoryId}`, { as: 'turn reviews on', body: { isOn: true } })
      if (on.status !== 200) throw new Error(`turning reviews on answered ${on.status} ${on.text}`)
    })
    lap('every repository gets reviews')

    if (real) {
      const inside = new Way(setup.internal)
      ends.push(() => inside.close())
      await real.start({ platform, github, internal: inside.address, issuer: BASE, gateway: one.address.replace('http', 'ws'), log })
      lap(`${size.real} real workspaces run`)
    }

    const alarms = await Alarms.watch({ 'api-1': internal[0], 'api-2': internal[1], worker: internal[2] })
    ends.push(() => alarms.close())
    const sql = new SQL(w.t.url, { max: 3 })
    ends.push(() => sql.close())
    return {
      w, size, sides, real, platform, api: [one, two], worker, database, github, objects, sql, alarms, close,
      held: async () => {
        const played = (await (await fetch(`${walk}/held`)).json()) as Held
        const there = await real?.held(sql)
        return there ? { ...played, runs: [...played.runs, ...there.runs], threads: [...played.threads, ...there.threads] } : played
      },
      behave: async how => void (await fetch(`${walk}/behave`, { method: 'POST', body: JSON.stringify(how) })),
    }
  } catch (error) {
    await close()
    throw error
  }
}

async function firstLine(program: Bun.Subprocess<Blob, 'pipe', 'inherit'>): Promise<[rpc: string, walk: string]> {
  let said = ''
  for await (const some of program.stdout.pipeThrough(new TextDecoderStream())) {
    said += some
    const line = /^READY (\S+) (\S+)$/m.exec(said)
    if (line) return [line[1]!, line[2]!]
  }
  throw new Error(`the program that plays the workspaces ended with ${await program.exited}`)
}
