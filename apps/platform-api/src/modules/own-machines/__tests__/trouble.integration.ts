/**
 * MCH-11 (#2336): what a machine with workspaces lives through when something between it and the platform is gone for a while, in the middle of its work: PostgreSQL
 * for a while, the connection for twice as long, and one of two copies of platform-api for good. The program itself, with real containers on this computer (programs
 * of an account of their own on Windows and macOS). Each time one workspace is being stopped, one is being started and one runs. Afterwards each one is as it was
 * asked to be, the one that ran never noticed, no work was done twice, and what was written on the disks is still there.
 *
 * With the quick connection of these tests five seconds are an outage too, which is the default. `TROUBLE_SECONDS=30` is the real length: 30 seconds without
 * PostgreSQL and 60 without the connection. Skipped with a printed reason as ./kills.integration.ts.
 */
import { SQL } from 'bun'
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { machinesWorld, until, type Copy, type MachinesWorld } from './machines-world.ts'
import { placeHere, Program, type Place } from './real-program.ts'

const DATABASE_AWAY_MS = Number(process.env.TROUBLE_SECONDS ?? 5) * 1_000
const CABLE_OUT_MS = 2 * DATABASE_AWAY_MS

setDefaultTimeout(400_000)

let m: MachinesWorld | null = null
let program: Program | null = null
let tick: ReturnType<typeof setInterval> | undefined
let isOver = false
const rounds: Promise<void>[] = []

afterAll(async () => {
  isOver = true
  clearInterval(tick)
  await Promise.all(rounds)
  await program?.stop()
  const removed = await program?.run('remove', '--yes')
  if (program) for (const one of [program.folder, program.settings]) await removeFolder(one, 20_000)
  await m?.close()
  if (removed) expect([removed.code, removed.text]).toEqual([0, expect.any(String)])
})

const SYSTEM = process.platform === 'win32' ? { system: 'windows' } : process.platform === 'darwin' ? { system: 'macos' } : {}

interface Workspace {
  id: string
  wants: 'running' | 'stopped'
  written: string[]
}

test('PostgreSQL is away for a while, the connection for longer, a copy of the service for good: nothing is lost, and nothing is done twice', async () => {
  const world = async () => (m ??= await machinesWorld('trouble', { runners: { startTimeoutSeconds: 90, stopGraceSeconds: 5, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }))
  const place = await placeHere(world, () => program!.folder)
  if ('skip' in place) return console.warn(`[trouble] skipped: ${place.skip}`)
  const { w, ctx, network, copies, copy } = await world()
  w.clock.now = Date.now()
  tick = setInterval(() => void (w.clock.now = Date.now()), 50)
  const second = await copy()
  network.targets.push(second.servers.public.port!)
  program = new Program(network.url, place.settings)
  await program.join(await world())
  const [org, editor] = [ctx.orgA.id, ctx.members.A.editor]
  await until(async () => (await m!.shown(program!.machineId)).isReady, 60_000, 'the machine is ready', 250)
  if (SYSTEM.system) expect((await copies[0]!.app.call(ctx.members.A.admin, 'PUT', `/api/v1/orgs/${org}/machines/${program.machineId}/people/${editor.userId}`)).status).toBe(204)

  const at = new Date()
  const [installation, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${org}, 'github', '4711', 'trouble', 'organization', 'selected', ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${org}, ${installation}, 'github', '4712', 'trouble/app', 'main', true, 'https://github.com/trouble/app', 'https://github.com/trouble/app.git', ${at})`

  const call = (method: string, id = '', tail = '', body?: unknown) => copies[0]!.app.call(editor, method, `/api/v1/orgs/${org}/workspaces${id && `/${id}`}${tail}`, body)
  const all: Workspace[] = []
  for (const name of ['one', 'two', 'three']) {
    const made = await call('POST', '', '', { name, repositoryIds: [repository], runsOn: 'own_machines', ...SYSTEM })
    expect([made.status, made.text]).toEqual([201, expect.any(String)])
    all.push({ id: made.body.workspace.id, wants: 'running', written: [] })
  }
  // what each copy of the service does by itself, all the time, both for the same workspaces
  const work = (of: Copy) => {
    for (const { id } of all)
      rounds.push((async () => {
        while (!isOver && copies.includes(of)) {
          await of.runners.reconciler!.reconcileOne(org, id).catch(() => null)
          await Bun.sleep(150)
        }
      })())
  }
  copies.forEach(work)

  const stateOf = async (id: string) => ((await w.t.admin`select state, state_reason from workspaces where id = ${id}`) as Array<{ state: string; state_reason: string | null }>)[0]!
  const ask = async (ws: Workspace, wants: Workspace['wants']) => {
    const asked = await call('POST', ws.id, wants === 'running' ? '/start' : '/stop')
    expect([asked.status < 300, asked.text]).toEqual([true, expect.any(String)])
    ws.wants = wants
  }
  const settled = async (when: string) => {
    for (const ws of all) {
      await until(async () => (await stateOf(ws.id)).state === ws.wants, 120_000, `${when}: ${ws.id} is ${ws.wants}`).catch(async (err: Error) => {
        throw new Error(`${err.message}; it is ${JSON.stringify(await stateOf(ws.id))}\n${program!.lines.slice(-12).map((l) => JSON.stringify(l)).join('\n')}`)
      })
      await until(async () => (await place.runnersOf(ws.id)).filter((r) => r.isRunning).length === (ws.wants === 'running' ? 1 : 0), 30_000, `${when}: as many runners of ${ws.id} as it should have`)
    }
  }
  const write = async (ws: Workspace, word: string) => {
    await place.append(ws.id, 'work', word)
    ws.written.push(word)
  }
  const runnerOf = async (ws: Workspace, here: Place) => (await here.runnersOf(ws.id)).filter((r) => r.isRunning).map((r) => r.name)

  /** One is being stopped, one started and one runs, when `breaks` comes; `mends` ends it. */
  const inTheMiddle = async (what: string, breaks: () => Promise<unknown>, meanwhile: (runs: Workspace) => Promise<unknown>, mends: () => Promise<unknown>) => {
    const [stops, starts, runs] = all as [Workspace, Workspace, Workspace]
    await ask(starts, 'stopped')
    await settled(`before: ${what}`)
    const before = await runnerOf(runs, place)
    await Promise.all([ask(stops, 'stopped'), ask(starts, 'running')])
    await breaks()
    await write(runs, `${what}: written meanwhile`)
    try {
      await meanwhile(runs)
      expect(await runnerOf(runs, place), `${what}: the one that runs goes on`).toEqual(before)
    } finally {
      await mends()
    }
    await settled(what)
    expect(await runnerOf(runs, place), `${what}: the one that runs is the same`).toEqual(before)
    await write(starts, `${what}: written by the one that started`)
    await ask(stops, 'running')
    await settled(`after: ${what}`)
    await write(stops, `${what}: written after it started again`)
  }

  await settled('at first')
  for (const ws of all) await write(ws, 'first')

  const server = new SQL(Object.assign(new URL(process.env.TEST_DATABASE_URL!), { pathname: '/postgres' }).href, { max: 1 })
  const answers = new Map<number, number>()
  await inTheMiddle(
    'PostgreSQL away',
    async () => {
      await server`update pg_database set datallowconn = false where datname = ${w.t.name}`
      await server`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${w.t.name}`
    },
    async (runs) => {
      const end = performance.now() + DATABASE_AWAY_MS
      while (performance.now() < end) {
        const answer = await call('GET', runs.id)
        answers.set(answer.status, (answers.get(answer.status) ?? 0) + 1)
        expect(answer.text).not.toMatch(/postgres|ECONN|5433|5432|select /i)
        await Bun.sleep(500)
      }
    },
    async () => void (await server`update pg_database set datallowconn = true where datname = ${w.t.name}`),
  )
  await server.end()
  expect([...answers.keys()], 'who asks meanwhile hears that it is away').toEqual([503])

  await inTheMiddle(
    'the cable out',
    async () => network.cut(),
    async (runs) => {
      await until(async () => (await m!.shown(program!.machineId)).state === 'away', 60_000, 'the page says that the machine is away', 250)
      await Bun.sleep(CABLE_OUT_MS)
      expect((await call('GET', runs.id)).body.workspace.state).toBe('running')
    },
    async () => network.mend(),
  )

  // the one that holds the connection of the machine
  const gone = copies.find((one) => one.machines.hub.heldLine(program!.machineId))!
  await inTheMiddle(
    'one copy of the service gone',
    async () => gone.stop(),
    async () => until(async () => (await m!.shown(program!.machineId)).state === 'works', 60_000, 'the machine is at the other copy', 250),
    async () => undefined,
  )
  expect(copies).toHaveLength(1)

  for (const ws of all) {
    expect(await place.read(ws.id, 'work'), 'nothing that was written is lost').toEqual(ws.written)
    const began = await place.read(ws.id, 'boots')
    expect(new Set(began).size, 'no runner began twice').toBe(began.length)
    const known = (await w.t.admin`select id, stop_reason, exit_code from runner_instances where workspace_id = ${ws.id} order by created_at`) as Array<{ id: string; stop_reason: string | null; exit_code: number | null }>
    console.log(`[trouble] ${began.length} runners began; the platform knows ${known.map((r) => `${r.stop_reason ?? 'runs'}${r.exit_code === null ? '' : ` ${r.exit_code}`}`).join(', ')}`)
    expect(known.map((r) => r.id)).toEqual(expect.arrayContaining(began))
  }
})
