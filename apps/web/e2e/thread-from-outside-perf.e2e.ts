/**
 * The measurements of DOR-1 (#2306) in a real workspace container (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise), beside the walks of
 * thread-from-outside.e2e.ts:
 *
 * - 30 starts in a workspace that runs and has nothing else to do: from the call at the door to the first step of the thread, its first
 *   question to the model. From the 21st on a start also takes away the oldest worktree (MAX_THREAD_WORKTREES_PER_REPO).
 * - 30 threads whose runner is killed (`docker kill`) at a random moment of their work, three at a time: each is one thread that ends with its
 *   whole work, no shell call runs that the model did not ask for, and what the platform says of it is what the runner says.
 */
import { randomInt } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { expect, test } from './support/fixtures.ts'
import { bash, commitsOf, containerOf, inContainer, ownersDoor, plays, report, turnDoors } from './support/door.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { CUT_OFF_CHAT_READ } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

// more starts than one person may make in an hour; the door of this worker reads it when it opens
process.env.HND_CLOUD_RUNS_PER_PERSON_PER_HOUR = '1000'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

test('from the call to the first step in under 5 s, p95 of 30 @perf', async ({ page, org, fakeGithub, scriptedModel }, testInfo) => {
  test.setTimeout(900_000)
  const first = new Map<string, number>()
  const model = await scriptedModel(plays((body, done, text) => {
    const name = /Measure (\d+)\./.exec(text)?.[1]
    if (name && !first.has(name)) first.set(name, Date.now())
    return done === 0 ? report(body, 'Measured.') : undefined
  }))
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model })
  await turnDoors(org, true)
  const door = ownersDoor(org)
  // nobody looks: the browser of a person works on their own computer, here it would take the processor from the runner
  await page.goto('about:blank')
  const took: number[] = []
  for (let n = 1; n <= 30; n++) {
    const at = Date.now()
    const { thread } = await door.start({ key: `measure-${n}`, task: `Measure ${n}.`, workspaceId: workspace.id })
    await expect.poll(() => first.has(String(n)), { timeout: 60_000, intervals: [100] }).toBe(true)
    took.push(first.get(String(n))! - at)
    console.log(`[threads from outside] start ${n}: ${took.at(-1)} ms`)
    await expect.poll(async () => (await door.read(thread.id)).state, { timeout: 60_000 }).toBe('finished')
    // the project's chat answers to its end; the next start is measured in a workspace that has nothing else to do
    await new Promise(resolve => setTimeout(resolve, 3_000))
  }
  took.sort((a, b) => a - b)
  const said = `median ${took[14]} ms, p95 ${took[28]} ms, longest ${took[29]} ms`
  testInfo.annotations.push({ type: 'from the call to the first step', description: said })
  console.log(`[threads from outside] ${said}`)
  expect(took[28]!).toBeLessThan(5_000)
})

test('30 threads whose runner is killed at a random moment lose nothing and do nothing twice @perf', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }, testInfo) => {
  test.setTimeout(3_600_000)
  // the page stands open while its runner is killed: a chat that it was reading in that moment is cut off, and read again later;
  // and until somebody starts the workspace that failed, it has no runner to connect to
  consoleGuard.allow(CUT_OFF_CHAT_READ)
  consoleGuard.allow(/WebSocket connection to '[^']*\/workspaces\/[^/]+\/rpc(\?[^']*)?' failed: .*Unexpected response code: 409/)
  const RUNS = Number(process.env.NEXGILE_E2E_KILLS ?? 30)
  /** How often the model asked for a step of a thread: `7:b` → 2. A step may be asked for again when its answer was cut off. */
  const asked = new Map<string, number>()
  const STEPS = ['a', 'b', 'c']
  const model = await scriptedModel(plays((body, _done, text) => {
    const name = /Kill (\d+)\./.exec(text)?.[1]
    if (!name) return undefined
    const step = STEPS.find(one => !text.includes(`made ${name}${one}`))
    if (!step) return report(body, `All of ${name}.`)
    asked.set(`${name}:${step}`, (asked.get(`${name}:${step}`) ?? 0) + 1)
    // as a careful agent does after a break, it looks whether the commit is there already
    return bash(body, `echo ${name}:${step} >> "$(git rev-parse --git-common-dir)/ran" && sleep 1 && echo ${step} > ${step}.txt && git add ${step}.txt && { git log --format=%s | grep -qx 'Step ${name}${step}' || git commit -qm 'Step ${name}${step}'; } && echo 'made' "${name}${step}"`)
  }))
  const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const slug = route.split('/').at(-1)!
  const workspaceState = () => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state)
  await turnDoors(org, true)
  const door = ownersDoor(org)
  const seconds: string[] = []
  // all of them are looked at: one that went wrong says less than which ones did
  const wrong: string[] = []
  for (let n = 1; n <= RUNS; n += 3) {
    const threads = await Promise.all([n, n + 1, n + 2].map(async one => ({ name: String(one), id: (await door.start({ key: `kill-${one}`, task: `Kill ${one}.`, title: `Kill ${one}`, workspaceId: workspace.id })).thread.id })))
    const wait = randomInt(0, 9_000)
    await new Promise(resolve => setTimeout(resolve, wait))
    const states = await Promise.all(threads.map(async one => (await door.read(one.id)).state))
    spawnSync('docker', ['kill', containerOf(workspace.id)])
    seconds.push(`${wait} ms: ${states.join(', ')}`)
    for (const one of threads) {
      try {
        await expect.poll(async () => {
          // the fourth crash in a row ends the workspace (RUNNER_MAX_RESTARTS); its owner presses Start
          if (await workspaceState() === 'failed') await asOwner(org, client => client.call('workspaces.start', { params: { orgId: org.id, workspaceId: workspace.id } }))
          return (await door.read(one.id)).state
        }, { timeout: 180_000, intervals: [2_000] }).toBe('finished')
        const now = await door.read(one.id)
        expect(now.report).toContain(`All of ${one.name}.`)
        expect(now.error).toBeNull()
        expect(commitsOf(workspace.id, now.branch!).sort()).toEqual(STEPS.map(step => `Step ${one.name}${step}`))
      } catch (error) {
        wrong.push(`thread ${one.name}, killed after ${wait} ms (${states.join(', ')}): ${error instanceof Error ? error.message : String(error)}`)
        console.log(`[threads from outside] ${wrong.at(-1)}`)
      }
    }
  }
  expect(wrong).toEqual([])
  testInfo.annotations.push({ type: 'killed after', description: seconds.join('; ') })
  console.log(`[threads from outside] killed after ${seconds.join('; ')}`)
  // nothing ran that the model did not ask for
  const ran = inContainer(workspace.id, 'cat "$(find /data -maxdepth 8 -name ran -path "*.git/ran" | head -1)"').split('\n').filter(Boolean)
  for (const step of new Set(ran)) expect(ran.filter(one => one === step).length, step).toBeLessThanOrEqual(asked.get(step) ?? 0)
  // one thread for each start, and both sides say the same
  const listed = (await door.list({ limit: 100 })).threads
  expect(listed).toHaveLength(RUNS)
  const runner = await page.evaluate(async (projectSlug) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(workspaceId: string, slug: string): Promise<{ threads: Array<{ outside?: { id: string }; branch?: string; lastReport?: { report?: { outcome?: string } } }> }> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return (await api.threads.getProject(workspace!.id, projectSlug)).threads.map(one => ({ id: one.outside?.id, branch: one.branch, outcome: one.lastReport?.report?.outcome }))
  }, slug)
  const byId = <T extends { id?: string }>(rows: T[]) => rows.sort((a, b) => (a.id! < b.id! ? -1 : 1))
  expect(byId(runner)).toEqual(byId(listed.map(one => ({ id: one.id, branch: one.branch!, outcome: one.state as string }))))
})
