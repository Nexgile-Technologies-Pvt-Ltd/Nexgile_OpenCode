/**
 * MCH-9 (#2334): work that is cut at a random moment. The program itself, with real containers on this computer (programs of an account of their own on Windows and macOS), is killed again and again while workspaces start and
 * stop on its machine, at a moment that chance chooses, and started again. Afterwards nothing was done twice and nothing is lost: each runner began once, a workspace
 * that runs has one runner and one that is stopped has none, and everything that was written on its disk is still there.
 *
 * `KILLS` rounds (default 10, at most 25: a workspace starts and stops thirty times an hour) of three workspaces each. `KILLS_SEED` repeats the moments of a run,
 * which it prints.
 * Skipped with a printed reason without Docker or without the image, and on Windows and macOS where the computer is not there for it (./real-program.ts).
 */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'
import { placeHere, Program } from './real-program.ts'

const ROUNDS = Math.min(25, Math.max(1, Number(process.env.KILLS ?? 10)))
const SEED = Number(process.env.KILLS_SEED ?? Math.floor(Math.random() * 1_000_000))
/** Work of a round takes this long at most when nothing disturbs it; the moments lie within it. */
const SPAN_MS = 5_000

setDefaultTimeout(120_000 + ROUNDS * 40_000)

let m: MachinesWorld | null = null
let program: Program | null = null
let tick: ReturnType<typeof setInterval> | undefined

afterAll(async () => {
  clearInterval(tick)
  await program?.stop()
  const removed = await program?.run('remove', '--yes')
  if (removed && removed.code !== 0) console.log(removed.text)
  if (program) for (const one of [program.folder, program.settings]) await removeFolder(one, 20_000)
  await m?.close()
})

/** This runs on a Windows and a Mac too: there a workspace is for that system. */
const SYSTEM = process.platform === 'win32' ? { system: 'windows' } : process.platform === 'darwin' ? { system: 'macos' } : {}

/** Numbers between 0 and 1 that a seed gives again (mulberry32). */
function chances(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

test(`${ROUNDS * 3} runs, each killed at a random moment: nothing is done twice, and nothing is lost`, async () => {
  const world = async () => (m ??= await machinesWorld('kill', { runners: { startTimeoutSeconds: 90, stopGraceSeconds: 5, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }))
  const place = await placeHere(world, () => program!.folder)
  if ('skip' in place) return console.warn(`[kills] skipped: ${place.skip}`)
  console.log(`[kills] KILLS_SEED=${SEED}`)
  const chance = chances(SEED)
  const { w, ctx, copies, network } = await world()
  w.clock.now = Date.now()
  tick = setInterval(() => void (w.clock.now = Date.now()), 50)
  program = new Program(network.url, place.settings)
  await program.join(await world())
  const [org, editor] = [ctx.orgA.id, ctx.members.A.editor]
  const { app, runners } = copies[0]!
  const path = (id = '', tail = '') => `/api/v1/orgs/${org}/workspaces${id && `/${id}`}${tail}`
  await until(async () => (await m!.shown(program!.machineId)).isReady, 60_000, 'the machine is ready', 250)
  // without a container a machine is for the people whom an administrator named
  if (SYSTEM.system) expect((await app.call(ctx.members.A.admin, 'PUT', `/api/v1/orgs/${org}/machines/${program.machineId}/people/${editor.userId}`)).status).toBe(204)

  const at = new Date()
  const [installation, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${org}, 'github', '4711', 'kills', 'organization', 'selected', ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${org}, ${installation}, 'github', '4712', 'kills/app', 'main', true, 'https://github.com/kills/app', 'https://github.com/kills/app.git', ${at})`

  const workspaces: Array<{ id: string; wants: 'running' | 'stopped'; written: string[] }> = []
  for (const name of ['one', 'two', 'three']) {
    const made = await app.call(editor, 'POST', path(), { name, repositoryIds: [repository], runsOn: 'own_machines', ...SYSTEM })
    expect([made.status, made.text]).toEqual([201, expect.any(String)])
    workspaces.push({ id: made.body.workspace.id, wants: 'running', written: [] })
  }
  const stateOf = async (id: string) => ((await w.t.admin`select state, state_reason from workspaces where id = ${id}`) as Array<{ state: string; state_reason: string | null }>)[0]!

  /** What the platform does by itself, all the time: each round of a workspace after the one before. */
  let isOver = false
  const goesOn = workspaces.map(async ({ id }) => {
    while (!isOver) {
      await runners.reconciler!.reconcileOne(org, id).catch(() => null)
      await Bun.sleep(150)
    }
  })
  const moments: Record<string, number> = {}
  try {
    for (let round = 0; round < ROUNDS; round++) {
      if (round > 0) {
        // what stopped before the kill was done before the program is back, and nothing starts on a machine that is away
        await until(async () => (await m!.shown(program!.machineId)).state === 'works', 60_000, `round ${round}: the program is back`, 250)
        for (const ws of workspaces) {
          ws.wants = ws.wants === 'running' ? 'stopped' : 'running'
          const asked = await app.call(editor, 'POST', path(ws.id, ws.wants === 'running' ? '/start' : '/stop'))
          expect([asked.status < 300, asked.text]).toEqual([true, expect.any(String)])
        }
      }
      const after = Math.round(chance() * SPAN_MS)
      await Bun.sleep(after)
      const during = (await Promise.all(workspaces.map(async ({ id }) => (await stateOf(id)).state))).sort().join('+')
      moments[during] = (moments[during] ?? 0) + 1
      await program.kill(chance() < 0.5 ? 'all' : 'worker')
      await Bun.sleep(Math.round(chance() * 1_500))
      program.startAgain()

      for (const ws of workspaces) {
        await until(async () => (await stateOf(ws.id)).state === ws.wants, 90_000, `round ${round}: ${ws.id} is ${ws.wants}`).catch(async (err: Error) => {
          throw new Error(`${err.message}; it is ${JSON.stringify(await stateOf(ws.id))}\n${program!.lines.slice(-12).map((l) => JSON.stringify(l)).join('\n')}`)
        })
        if (ws.wants === 'running') {
          expect((await place.runnersOf(ws.id)).map((r) => r.isRunning), `round ${round}: one runner`).toEqual([true])
          const word = `round ${round} of ${ws.id}`
          await place.append(ws.id, 'work', word)
          ws.written.push(word)
        } else await until(async () => (await place.runnersOf(ws.id)).every((r) => !r.isRunning), 30_000, `round ${round}: no runner of ${ws.id} is left`)
      }
    }
  } finally {
    isOver = true
    await Promise.all(goesOn)
  }

  console.log(`[kills] killed while the workspaces were: ${JSON.stringify(moments)}`)
  for (const ws of workspaces) {
    const began = await place.read(ws.id, 'boots')
    const work = await place.read(ws.id, 'work')
    expect(work, 'nothing that was written is lost').toEqual(ws.written)
    expect(new Set(began).size, 'no runner began twice').toBe(began.length)
    const known = (await w.t.admin`select id, created_at, started_at, stopped_at, stop_reason, exit_code from runner_instances where workspace_id = ${ws.id} order by created_at`) as Array<{ id: string; stop_reason: string | null; exit_code: number | null }>
    // the platform took its registration and the answer was lost with the program: it ends before it did anything, and another one takes its place
    const unheard = known.filter((r) => r.stop_reason === 'crash' && r.exit_code === 75).length
    expect(known.map((r) => r.id)).toEqual(expect.arrayContaining(began))
    expect(began.length, `each time that it ran it had one runner; the platform knows ${JSON.stringify(known)}`).toBe(ws.written.length + unheard)
    expect(await place.hasDisk(ws.id)).toBe(true)
  }
})
