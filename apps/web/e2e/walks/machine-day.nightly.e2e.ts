/**
 * A day with the machines (LST-2, docs/cloud/walks.md), with real workspace containers: an environment is described and built, a workspace starts from
 * it, five threads work on machines of their own at once (two with a database, one with a container, one with a desktop program on the screen), the
 * workspace sleeps meanwhile and is woken, and everything is thrown away. Each start is measured against the goal of its task, no machine reaches
 * another one during the whole walk, and at the end nothing is left: no machine, no disk, no copy, no network, no image, no row.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_WALK_ROUNDS=3 bun run test:walk machine-day      (in apps/web)
 *
 * It counts what Docker has, so nothing else may start workspaces on this machine meanwhile.
 */
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { PlatformApiError } from '../../../../packages/platform-client/src/errors.ts'
import type { ThreadMachine } from '../../../../packages/platform-client/src/schemas/thread-machines.ts'
import type { SideServiceChoice, SideServicesState } from '../../../../packages/protocol/src/side-services.ts'
import { doesWhatIsWritten } from '../../../cloud-runner/src/__tests__/helpers/does-what-is-written.ts'
import { autoModeVerdict } from '../../../electron/e2e/support/fake-llm-server.ts'
import { systemSql } from '../specs/support/chat-turns.ts'
import { platformScript, renewPlatform, setFlag } from '../support/admin.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from '../support/fixtures.ts'
import { companyWithMachine, connect, MODELS } from '../support/company-machine.ts'
import { containerOf } from '../support/killed-runner.ts'
import { loadUntilShown } from '../support/load.ts'
import type { OwnMachine } from '../support/machine.ts'
import { FLAG as MACHINES } from '../support/machines-page.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { TILL } from '../support/screen.ts'
import { askedBy, cardState, startThreadsWithoutAsking, threadCard } from '../support/scripted.ts'
import { asOwner, deleteWorkspaces, trustAndOpen } from '../support/workspace.ts'
import { wrongIn, type Left } from './steps.ts'
import { Walk } from './walk.ts'

const ROUNDS = Number(process.env.NEXGILE_WALK_ROUNDS ?? 1)
const FLAGS = ['cloud.environments', 'cloud.thread_machines', 'cloud.side_services', 'cloud.containers', 'cloud.desktop_screen']
/** So long that all five still work when the last machine is there and the workspace goes to sleep. */
const STEPS = 90
const NAME = 'A day'

/** An image out of the workspace's own Python, so that nothing has to be fetched. Its container serves the folder that it starts in. */
const IMAGE = `set -e
cd "$(mktemp -d "$HOME/.cache/image.XXXX")"
{ command -v python3 | xargs realpath; python3 -c 'import sys, sysconfig; print(sysconfig.get_path("stdlib"))'; } > names
ldd "$(head -1 names)" $(find "$(tail -1 names)/lib-dynload" -name '*.so') | grep -oE '/[^ ]+\\.so[^ ]*' | sort -u >> names
tar -chf - --exclude=test --exclude=__pycache__ --exclude=site-packages -T names 2> /dev/null | docker import -c "ENTRYPOINT [\\"$(head -1 names)\\"]" - shop:test
`

const SHOP: Record<string, string> = {
  '.gitignore': 'node_modules/\nwalk-*.txt\ntill.log\n',
  'total.test.cjs': "if (require('ready') !== 'installed ahead') process.exit(1)\nconsole.log('1 passed')\n",
  'till.py': TILL,
  'image.sh': IMAGE,
  'site/index.html': '<title>Shop</title><h1>Shop in a container</h1>\n',
  'db/seed.sql': "CREATE TABLE lamps (name text);\nINSERT INTO lamps VALUES ('Moon'), ('Sun');\n",
  '.nexgile/environment.yaml': `services:
  postgres: { version: 17, fill: db/seed.sql }
steps:
  - mkdir -p node_modules/ready && echo "module.exports = 'installed ahead'" > node_modules/ready/index.js
  - psql -c "alter table lamps add stock int not null default 5"
check: node total.test.cjs
`,
}

/** How a command ended and how many milliseconds it took, in `walk-<name>.txt`. */
const timed = (name: string, command: string) => `from=$(date +%s%3N); ${command}; echo "$? $(( $(date +%s%3N) - from ))" > walk-${name}.txt`
/** A thread's work that goes on for a while. Its pull request shows that it did each second once, and none twice. */
const LONG = `for i in $(seq ${STEPS}); do echo $i >> steps.txt; sleep 1; done`
const database = (name: string) => timed('database', `psql -Atc "insert into lamps values ('${name}')" -c "select string_agg(name || stock, ' ' order by name) from lamps" > walk-rows.txt 2>&1`)

const THREADS = [
  { name: 'prices', run: database('prices') },
  { name: 'orders', run: database('orders') },
  { name: 'mail', run: `${timed('image', 'bash image.sh > walk-import.txt 2>&1')}; ${timed('container', `docker run -d --name web -p 8080:8080 -v "$PWD/site:/site" -w /site shop:test -m http.server 8080 > walk-id.txt && for i in $(seq 150); do curl -sf --noproxy localhost http://localhost:8080 > walk-site.txt && break; sleep 0.2; done; grep -q "Shop in a container" walk-site.txt`)}` },
  { name: 'till', run: timed('screen', '(python3 till.py & echo $! > walk-pid.txt; for i in $(seq 150); do grep -q "^at " till.log 2> /dev/null && break; sleep 0.2; done; grep -q "^at " till.log; is=$?; kill "$(cat walk-pid.txt)"; wait; exit $is)') },
  { name: 'cart', run: timed('tests', 'node total.test.cjs > walk-passed.txt') },
]
/** What they are asked, in one message. `before`: what each has to do first. */
const asked = (before = '', threads = THREADS): string =>
  `Some changes, please.\n${threads.map(({ name, run }) => `START Change ${name} :: RUN ${before}${run} // RUN ${LONG} // PROPOSE ${name} // REPORT ${name} is there.`).join('\n')}`

const run = promisify(execFile)
const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const inside = async (container: string, script: string, ...args: string[]): Promise<string> =>
  (await run('docker', ['exec', '--user', '10001:10001', container, 'bash', '-c', script, 'bash', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })).stdout.trim()
/** What the threads wrote into the file `name` of their checkouts in these containers, as soon as `count` of them have. */
async function written(containers: readonly string[], name: string, count: number): Promise<string[]> {
  const look = async () => (await Promise.all(containers.map(one => inside(one, 'find /data -path "*/worktrees/thread-*/$1" -not -path "*/node_modules/*" -exec sh -c \'cat "$0"; printf "\\000"\' {} \\; 2> /dev/null || true', name))))
    .flatMap(all => all.split('\0')).map(text => text.trim()).filter(Boolean)
  await expect.poll(async () => (await look()).length, { timeout: 240_000, intervals: [1_000], message: `${count} of the threads wrote ${name}` }).toBe(count)
  return look()
}

/** Everything of the runners that Docker has: containers, disks, networks and images. A connected machine keeps its own network, `nexgile-machine`, for as long as it is connected. */
const inDocker = (): Left => {
  const names = (...args: string[]) => docker(...args).split('\n').filter(name => /^nexgile-(?!dev|machine$)/.test(name))
  const snapshots = names('volume', 'ls', '--filter', 'label=nexgile.volume-copy=1', '--format', '{{.Name}}')
  return {
    machines: names('ps', '-a', '--format', '{{.Names}}'),
    volumes: names('volume', 'ls', '--format', '{{.Name}}').filter(name => !snapshots.includes(name)),
    snapshots,
    networks: names('network', 'ls', '--format', '{{.Name}}'),
    images: docker('images', '-q', '--no-trunc').split('\n').filter(Boolean),
  }
}

/** The rows of an organisation that still stand for a machine, a disk or a copy, and the work that waits for one. */
async function rowsOf(org: TestOrg): Promise<string[]> {
  const count = (name: string, where: string) => `select '${name} ' || id as row from ${name} where org_id = '${org.id}' and (${where})`
  const said = await systemSql([[
    count('workspaces', "state <> 'deleted'"), `select 'workspaces with a disk ' || id from workspaces where org_id = '${org.id}' and volume_ref is not null`,
    count('runner_instances', 'stopped_at is null'), count('workspace_copies', "state not in ('gone', 'failed')"),
    `select 'thread_machines ' || workspace_id from thread_machines where org_id = '${org.id}' and gone_at is null`,
    count('environments', 'true'), count('environment_builds', "is_active or copy_state in ('making', 'kept', 'going')"),
    `select 'jobs ' || kind from jobs where org_id = '${org.id}' and status in ('queued', 'running') and kind ~ '^(runner|environments?|threads?)\\.'`,
  ].join(' union all ')])
  return (JSON.parse(said.trim().split('\n').at(-1)!) as Array<Array<{ row: string }>>)[0]!.map(({ row }) => row)
}

async function say(page: Page, text: string): Promise<void> {
  const input = page.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
}

const machinesOf = (org: TestOrg, workspaceId: string): Promise<ThreadMachine[]> => asOwner(org, async client => (await client.call('threadMachines.list', { params: { orgId: org.id, workspaceId } })).items)
/** One that is deleted is found no more. */
const stateOf = (org: TestOrg, workspaceId: string) => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state)
  .catch((err: unknown) => { if (err instanceof PlatformApiError && err.code === 'not_found') return 'deleted' as const; throw err })
const until = (org: TestOrg, workspaceId: string, state: string) => expect.poll(() => stateOf(org, workspaceId), { timeout: 120_000, intervals: [200], message: `the workspace is ${state}` }).toBe(state)

/**
 * Tries to reach each of the other machines from this one again and again, until `stop` or its own end. Answers what it reached. Between two rounds it
 * waits: without that, six machines that knock keep four processors busy, and the walk measures its own knocking (an image took 53 seconds instead of 5).
 */
function knockFrom(container: string, others: readonly string[]): () => Promise<string[]> {
  const addresses = others.flatMap(other => docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}{{slice .Name 1}}', other).split(' ').filter(Boolean))
  const script = 'rm -f /tmp/enough; while [ ! -f /tmp/enough ]; do for host in "$@"; do for port in 5432 6379 8080 9100 9101; do timeout 1 bash -c "exec 3<>/dev/tcp/$host/$port" 2> /dev/null && echo "$host:$port"; done; done; sleep 3; done; echo over'
  // A machine that stops meanwhile ends it: what it reached until then counts
  const said = inside(container, script, ...addresses).catch((error: { stdout?: string }) => error.stdout ?? '')
  return async () => {
    await inside(container, 'touch /tmp/enough').catch(() => undefined)
    return [...new Set((await said).split('\n'))].filter(line => line && line !== 'over')
  }
}

/** What the five did on their machines, each measured there. `rows`: what the two with a database found in it. */
async function numbersOfThreads(walk: Walk, containers: readonly string[], rows: readonly string[]): Promise<void> {
  const took = async (file: string, count: number): Promise<number> => {
    const said = await written(containers, file, count)
    for (const one of said) expect(one, file).toMatch(/^0 \d+$/)
    return Math.max(...said.map(one => Number(one.split(' ')[1])))
  }
  const asIs = (ms: number) => ms
  await walk.step({ what: 'Database in 2 of them', task: 'MCH-6', goalSeconds: 5 }, async () => {
    await written(containers, 'walk-database.txt', 2)
    // Each has one of its own, filled as the project says; the order of large and small letters is the server's
    expect((await written(containers, 'walk-rows.txt', 2)).map(said => said.split('\n').at(-1)!.split(' ').sort().join(' ')).sort()).toEqual(rows)
    return took('walk-database.txt', 2)
  }, asIs)
  walk.fact('Until the image of the container was packed and in Docker', `${(await took('walk-image.txt', 1) / 1000).toFixed(1)} s`)
  await walk.step({ what: 'Containers in 1 of them', task: 'MCH-5', goalSeconds: 15 }, () => took('walk-container.txt', 1), asIs)
  await walk.step({ what: 'A desktop program on the screen of 1', task: 'MCH-7', goalSeconds: 15 }, () => took('walk-screen.txt', 1), asIs)
  await walk.step({ what: 'The tests of the project in 1', task: 'MCH-1', goalSeconds: 5 }, () => took('walk-tests.txt', 1), asIs)
}

interface Databases {
  sideServices: { state(): Promise<SideServicesState>; set(kind: 'postgres', choice: SideServiceChoice): Promise<unknown> }
}

interface Story {
  repository: { id: string; fullName: string }
  model: { baseUrl: string; model: string }
  fakeGithub: FakeGithubHelpers
}

/** An environment for the repository, as soon as its first version is good. */
const builtAhead = (org: TestOrg, repositoryId: string): Promise<string> => asOwner(org, async (client) => {
  const params = { orgId: org.id }
  const { environment } = await client.call('environments.create', { params, body: { repositoryId } })
  const of = { ...params, environmentId: environment.id }
  // the number of the version that is good, or why the first one is not
  const made = async () => (await client.call('environments.get', { params: of })).environment.used?.number ?? (await client.call('environments.builds.get', { params: { ...of, number: 1 } })).build.failure
  await expect.poll(made, { timeout: 300_000, intervals: [500] }).not.toBeNull()
  expect(await made()).toBe(1)
  return environment.id
})

/** A new workspace, as soon as the tests of the project pass in it: what they need is from the environment. */
async function startedFrom(org: TestOrg, repository: Story['repository'], resourceClass: 'small' | 'medium'): Promise<{ id: string }> {
  const workspace = await asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: NAME, repositoryIds: [repository.id], resourceClass } })).workspace)
  await testsPass(workspace.id, repository)
  await until(org, workspace.id, 'running')
  return workspace
}
const testsPass = (workspaceId: string, repository: Story['repository']) =>
  expect.poll(async () => containerOf(workspaceId) && inside(containerOf(workspaceId), 'cd "$1" 2> /dev/null && node total.test.cjs', `/data/workspace/${repository.fullName}`).catch(() => ''), { timeout: 180_000, intervals: [200] }).toBe('1 passed')

async function day(walk: Walk, page: Page, org: TestOrg, { repository, model, fakeGithub }: Story): Promise<void> {
  walk.begin()
  const before = inDocker()
  const params = { orgId: org.id }

  const environmentId = await walk.step({ what: 'An environment is described and built', task: 'MCH-3' }, () => builtAhead(org, repository.id))
  const workspace = await walk.step({ what: 'Start from a ready environment', task: 'MCH-3', goalSeconds: 15 }, () => startedFrom(org, repository, 'medium'))
  const address = await opened(page, org, workspace.id, model)
  await startThreadsWithoutAsking(page, address.route, { threadsAtOnce: THREADS.length, worksOn: { own: true, size: 'medium' } })

  await say(page, asked())
  const { machines } = await walk.step({ what: `${THREADS.length} threads, ${THREADS.length} machines`, task: 'MCH-1', goalSeconds: 30 }, async () => {
    const running = async () => (await machinesOf(org, workspace.id)).filter(({ state }) => state === 'running')
    await expect.poll(async () => (await running()).length, { timeout: 240_000, intervals: [200] }).toBe(THREADS.length)
    return { machines: await running(), at: Date.now() }
  }, ({ machines, at }) => at - Math.min(...machines.map(({ createdAt }) => Date.parse(createdAt))))
  const containers = [workspace.id, ...machines.map(({ id }) => id)].map(containerOf)
  const stops = containers.map((one, i) => knockFrom(one, containers.filter((_, other) => other !== i)))

  await numbersOfThreads(walk, containers.slice(1), ['Moon5 Sun5 orders5', 'Moon5 Sun5 prices5'])

  // The disk of another one is not there either: of all that the five write, each machine has its own
  await expect.poll(() => Promise.all(containers.slice(1).map(one => inside(one, 'find / -name steps.txt -not -path "/proc/*" 2> /dev/null | wc -l'))), { timeout: 30_000 }).toEqual(THREADS.map(() => '1'))

  const used = docker('stats', '--no-stream', '--format', '{{.MemUsage}}', ...containers).split('\n').map(line => line.split(' / ')[0]!)
  walk.fact('Memory of the workspace', used[0]!)
  walk.fact('Memory of each thread', used.slice(1).join(', '))
  walk.fact('Disk of the workspace', await inside(containers[0]!, 'du -sxh /data 2> /dev/null | cut -f1'))

  // All five still work. The workspace goes to sleep, and they do not notice
  const reached = [await stops[0]!()]
  await page.goto('about:blank')
  await asleepAndWoken(walk, org, workspace.id)
  await allDone(walk, page, address, { repository, fakeGithub })
  for (const stop of stops.slice(1)) reached.push(await stop())
  expect(reached, 'what each machine reached of another one').toEqual(containers.map(() => []))
  await page.goto('about:blank')

  await thrownAway(walk, org, before, async () => {
    await asOwner(org, client => client.call('workspaces.delete', { params: { ...params, workspaceId: workspace.id }, body: { confirmName: NAME } }))
    await asOwner(org, client => client.call('environments.delete', { params: { ...params, environmentId } }))
    await until(org, workspace.id, 'deleted')
  })
}

/**
 * The same day with everything in its way: a build that finds its disk full, one that fails, the image of the machines taken away during a start, two people in
 * a workspace of the smallest size, and while the threads work one of their machines and the workspace are killed and the platform begins anew.
 */
async function dayWithTroubles(walk: Walk, page: Page, org: TestOrg, { repository, model, fakeGithub, other }: Story & { other: { page: Page; userId: string } }): Promise<void> {
  walk.begin()
  const before = inDocker()
  const params = { orgId: org.id }
  const environmentId = await walk.step({ what: 'An environment is described and built', task: 'MCH-3' }, () => builtAhead(org, repository.id))
  for (const { what, step, failure } of [
    { what: 'A build finds its disk full, and the last good version stays', step: 'head -c 1M /dev/zero > /dev/full', failure: 'disk_full' },
    { what: 'A build fails, and the last good version stays', step: 'echo "no such package" >&2; exit 3', failure: 'step_failed' },
  ]) {
    await walk.step({ what, task: 'MCH-3' }, async () => {
      await fakeGithub.pushCommit(repository.fullName, { '.nexgile/environment.yaml': `${SHOP['.nexgile/environment.yaml']!.replace('check:', `  - ${step}\ncheck:`)}` }, what)
      await asOwner(org, async (client) => {
        const of = { ...params, environmentId }
        const { build } = await client.call('environments.build', { params: of })
        await expect.poll(async () => (await client.call('environments.builds.get', { params: { ...of, number: build.number } })).build.failure, { timeout: 240_000, intervals: [500] }).toBe(failure)
        expect((await client.call('environments.get', { params: of })).environment.used?.number).toBe(1)
      })
    })
  }
  await fakeGithub.pushCommit(repository.fullName, { '.nexgile/environment.yaml': SHOP['.nexgile/environment.yaml']! }, 'As it was')

  const workspace = await walk.step({ what: 'The image is away during a start, and the start goes on when it is back', task: 'MCH-3' }, async () => {
    const [image, taken] = [process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev', 'nexgile/cloud-runner:walk']
    await platformScript(['scripts/settings.ts', 'set', 'runner_image', JSON.stringify({ image: taken, canaryPercent: 0 }), '--by', 'e2e'])
    try {
      const made = await asOwner(org, async client => (await client.call('workspaces.create', { params, body: { name: NAME, repositoryIds: [repository.id], resourceClass: 'small' } })).workspace)
      // While it is tried again and again, the workspace only says that it starts: what went wrong is counted in its row
      await expect.poll(async () => JSON.parse(await systemSql([`select provider_errors from workspaces where id = '${made.id}'`]))[0][0].provider_errors, { timeout: 60_000, intervals: [500] }).toBeGreaterThan(0)
      expect(await stateOf(org, made.id)).toMatch(/provisioning|starting/)
      docker('tag', image, taken)
      if ((await stateOf(org, made.id)) === 'failed') await asOwner(org, client => client.call('workspaces.start', { params: { ...params, workspaceId: made.id } }))
      await testsPass(made.id, repository)
      return made
    } finally {
      await platformScript(['scripts/settings.ts', 'delete', 'runner_image', '--by', 'e2e'])
    }
  })
  await until(org, workspace.id, 'running')
  const address = await opened(page, org, workspace.id, model)
  await startThreadsWithoutAsking(page, address.route, { threadsAtOnce: THREADS.length, worksOn: { own: true, size: 'small' } })

  // Two people: each asks for a part of it
  await asOwner(org, client => client.call('workspaces.access.set', { params: { ...params, workspaceId: workspace.id, userId: other.userId }, body: { role: 'editor' } }))
  await loadUntilShown(other.page, () => other.page.goto(address.address), other.page.getByTestId('project-chat-input'), { timeout: 120_000 })
  const machines = await walk.step({ what: 'Two people start five threads on machines of the smallest size', task: 'MCH-1' }, async () => {
    await say(page, asked('', THREADS.slice(0, 3)))
    await expect(threadCard(other.page, 'Change prices')).toBeVisible({ timeout: 60_000 })
    await say(other.page, asked('', THREADS.slice(3)))
    const running = async () => (await machinesOf(org, workspace.id)).filter(({ state }) => state === 'running')
    await expect.poll(async () => (await running()).length, { timeout: 240_000, intervals: [200] }).toBe(THREADS.length)
    return running()
  })
  await walk.step({ what: 'A machine and the workspace are killed, and the platform begins anew', task: 'MCH-2' }, async () => {
    const killed = machines[0]!
    const were = [killed.id, workspace.id].map(containerOf)
    docker('kill', ...were)
    await renewPlatform()
    await expect.poll(() => [killed.id, workspace.id].map(containerOf).map((now, i) => now !== '' && now !== were[i]), { timeout: 180_000, intervals: [500] }).toEqual([true, true])
  })
  await allDone(walk, page, address, { repository, fakeGithub }, 1)
  for (const one of [page, other.page]) await one.goto('about:blank')
  await thrownAway(walk, org, before, async () => {
    await asOwner(org, client => client.call('workspaces.delete', { params: { ...params, workspaceId: workspace.id }, body: { confirmName: NAME } }))
    await asOwner(org, client => client.call('environments.delete', { params: { ...params, environmentId } }))
    await until(org, workspace.id, 'deleted')
    docker('rmi', 'nexgile/cloud-runner:walk')
  })
}

/** The same day on a machine that the organisation connected (MCH-9): what it has not is left out, with the reason. */
async function dayOnAConnectedMachine(walk: Walk, page: Page, org: TestOrg, { repository, model, machine, fakeGithub }: Story & { machine: OwnMachine }): Promise<void> {
  walk.begin()
  const before = inDocker()
  const params = { orgId: org.id }
  await walk.step({ what: 'The machine is connected', task: 'MCH-9' }, () => connect(org, machine))
  walk.leaveOut({ what: 'An environment is described and built', task: 'MCH-3' }, 'Environments are built in our cloud: a workspace on a connected machine installs what it needs itself.')
  const workspace = await walk.step({ what: 'Start on it, with the repository', task: 'MCH-9' }, () => asOwner(org, async (client) => {
    const { workspace: made } = await client.call('workspaces.create', { params, body: { name: NAME, repositoryIds: [repository.id], resourceClass: 'medium', runsOn: 'own_machines' } })
    await expect.poll(async () => containerOf(made.id) && inside(containerOf(made.id), 'test -f "$1/till.py" && echo there', `/data/workspace/${repository.fullName}`).catch(() => ''), { timeout: 180_000, intervals: [200] }).toBe('there')
    return made
  }))
  await until(org, workspace.id, 'running')
  const address = await opened(page, org, workspace.id, model)
  walk.leaveOut({ what: `${THREADS.length} threads, ${THREADS.length} machines`, task: 'MCH-1' }, 'On a connected machine the threads work in the one workspace.')
  await startThreadsWithoutAsking(page, address.route, { threadsAtOnce: THREADS.length })
  // What the description of the environment does in our cloud, somebody does here: the database once for the workspace, and the steps in each thread
  await walk.step({ what: 'A database is turned on for the workspace, filled', task: 'MCH-6', goalSeconds: 60 }, async () => {
    const filled = () => page.evaluate(async () => (await (window as unknown as { electronAPI: Databases }).electronAPI.sideServices.state()).services.find(({ kind }) => kind === 'postgres')?.filled ?? null)
    await page.evaluate(() => (window as unknown as { electronAPI: Databases }).electronAPI.sideServices.set('postgres', { isOn: true, version: '17', port: 5432, fill: 'db/seed.sql', variables: [] }))
    await expect.poll(filled, { timeout: 60_000, intervals: [200] }).toMatchObject({ path: 'db/seed.sql' })
    expect((await filled())!.error).toBeUndefined()
  })
  await say(page, asked(`mkdir -p node_modules/ready && echo "module.exports = 'installed ahead'" > node_modules/ready/index.js; psql -qc "alter table lamps add if not exists stock int not null default 5"; `))
  const containers = [containerOf(workspace.id)]
  await numbersOfThreads(walk, containers, ['Moon5 Sun5 orders5', 'Moon5 Sun5 prices5'])
  walk.fact('Memory of the workspace', docker('stats', '--no-stream', '--format', '{{.MemUsage}}', containers[0]!).split(' / ')[0]!)
  walk.fact('Disk of the workspace', await inside(containers[0]!, 'du -sxh /data 2> /dev/null | cut -f1'))
  await allDone(walk, page, address, { repository, fakeGithub })
  await page.goto('about:blank')
  await asleepAndWoken(walk, org, workspace.id)
  await thrownAway(walk, org, before, async () => {
    await asOwner(org, client => client.call('workspaces.delete', { params: { ...params, workspaceId: workspace.id }, body: { confirmName: NAME } }))
    await until(org, workspace.id, 'deleted')
  })
}

/** Opens the page of a workspace with the model of the test, and answers where the chat of its project is. */
async function opened(page: Page, org: TestOrg, workspaceId: string, model: Story['model']): Promise<{ route: string; address: string }> {
  const at = `/o/${org.slug}/agents/w/${workspaceId}`
  await loadUntilShown(page, () => page.goto(at), page.locator('[data-startup], [data-workspace-app]').filter({ visible: true }).first(), { timeout: 60_000 })
  const route = await trustAndOpen(page, model)
  return { route, address: `${at}?route=${encodeURIComponent(route)}` }
}

async function asleepAndWoken(walk: Walk, org: TestOrg, workspaceId: string): Promise<void> {
  const params = { orgId: org.id, workspaceId }
  await walk.step({ what: 'The workspace goes to sleep', task: 'MCH-1', goalSeconds: 30 }, async () => {
    await asOwner(org, client => client.call('workspaces.stop', { params }))
    await until(org, workspaceId, 'stopped')
  })
  await walk.step({ what: 'Woken', task: 'MCH-1', goalSeconds: 10 }, async () => {
    await asOwner(org, client => client.call('workspaces.start', { params }))
    await until(org, workspaceId, 'running')
  })
}

/** Each thread is done and has its pull request, nothing that one did is lost, and nothing was done twice; `killed` of them may have done something again. */
async function allDone(walk: Walk, page: Page, { address }: { address: string }, { repository, fakeGithub }: Pick<Story, 'repository' | 'fakeGithub'>, killed = 0): Promise<void> {
  await walk.step({ what: 'All five are done, each with its pull request', task: 'MCH-2' }, async () => {
    await loadUntilShown(page, () => page.goto(address), page.getByTestId('project-chat-input'), { timeout: 180_000 })
    for (const { name } of THREADS) await expect(cardState(page, `Change ${name}`)).toHaveAttribute('data-thread-state', 'finished', { timeout: 240_000 })
    const open = (await fakeGithub.pullRequests(repository.fullName)).filter(({ state }) => state === 'open')
    const asItShould = Array.from({ length: STEPS }, (_, i) => String(i + 1)).join('\n')
    const steps = await Promise.all(THREADS.map(async ({ name }) => {
      const [mine, ...more] = open.filter(({ title }) => title === `Add ${name}`).sort((one, other) => other.number - one.number)
      expect([name, mine !== undefined, more.length]).toEqual([name, true, walk.rounds.length - 1])
      return (await fakeGithub.readFile(repository.fullName, 'steps.txt', mine!.head.ref))?.trim()
    }))
    expect(steps.filter(one => one !== asItShould).length, 'threads that lost something or did it twice').toBeLessThanOrEqual(killed)
  })
}

/** Deletes everything, brings the work forward that would come days later, and counts what is left. */
async function thrownAway(walk: Walk, org: TestOrg, before: Left, doing: () => Promise<void>): Promise<void> {
  await walk.step({ what: 'Everything is thrown away', task: 'MCH-1' }, async () => {
    await doing()
    // The disk of a workspace stays for some days, in case somebody wants it back: those days are over
    await systemSql([`update jobs set run_at = now() where org_id = '${org.id}' and kind = 'runner.volume_delete' and status = 'queued'`])
    const left = async (): Promise<Left> => {
      // The platform cleans up every five minutes, and now at once
      await systemSql(["insert into jobs (id, kind, payload) select gen_random_uuid(), 'environments.clean', '{}' where not exists (select from jobs where kind = 'environments.clean' and status in ('queued', 'running'))"])
      const now = Object.entries(inDocker()).map(([what, names]) => [what, names.filter(name => !before[what]!.includes(name))])
      return { ...Object.fromEntries(now), rows: await rowsOf(org) }
    }
    await expect.poll(async () => Object.values(await left()).flat(), { timeout: 180_000, intervals: [3_000] }).toEqual([]).catch(() => undefined)
    walk.counted(await left())
  })
}

test.describe('a day with the machines (LST-2) @nightly @slow', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  const begin = async (org: TestOrg, fakeGithub: FakeGithubHelpers, more: readonly string[] = []) => {
    for (const flag of [...FLAGS, ...more]) await setFlag(flag, '--allow-org', org.slug)
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'default', '--override', 'runners.running.max=8', '--operator', 'e2e'])
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    await fakeGithub.pushCommit(repositories[0]!.fullName, SHOP, 'Say what the shop needs')
    return repositories[0]!
  }
  const modelOf = (scriptedModel: StartScriptedModel) =>
    scriptedModel(body => (askedBy(body) === 'reviewer' ? { content: autoModeVerdict('allow') } : doesWhatIsWritten(body)), { reply: 'Ready.' })
  const walked = async (walk: Walk, name: string, rounds: () => Promise<void>) => {
    try {
      await rounds()
    } finally {
      console.log(`[walk] its page: ${walk.write(name)}`)
    }
    expect(wrongIn(walk.rounds)).toEqual([])
  }

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    for (const flag of [...FLAGS, MACHINES]) await setFlag(flag, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test(`the story, ${ROUNDS} times in a row: nothing takes longer than its goal, and nothing is left`, async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(ROUNDS * 900_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    const repository = await begin(org, fakeGithub)
    const model = await modelOf(scriptedModel)
    const walk = new Walk('A day with the machines')
    await walked(walk, 'machine-day', async () => {
      for (let round = 0; round < ROUNDS; round++) await day(walk, page, org, { repository, model, fakeGithub })
    })
  })

  test('the same story with everything in its way', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(1_500_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
    const repository = await begin(org, fakeGithub)
    const model = await modelOf(scriptedModel)
    const userId = await addMember(org, 'editor@acme.test', 'editor')
    const context = await browser.newContext()
    const walk = new Walk('A day with the machines, with everything in its way')
    try {
      const other = { page: await context.newPage(), userId }
      await signInAs(other.page, 'editor@acme.test')
      await walked(walk, 'machine-day-troubles', () => dayWithTroubles(walk, page, org, { repository, model, fakeGithub, other }))
    } finally {
      await context.close()
    }
  })

  test('the same story on a connected machine', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    const repository = await begin(org, fakeGithub, [MACHINES])
    const { model } = await modelOf(scriptedModel)
    const { company, machine } = await companyWithMachine()
    const walk = new Walk('A day with a connected machine')
    try {
      await walked(walk, 'machine-day-connected', () => dayOnAConnectedMachine(walk, page, org, { repository, model: { baseUrl: `https://${MODELS}/v1`, model }, machine, fakeGithub }))
    } finally {
      await page.goto('about:blank').catch(() => {})
      await deleteWorkspaces(org)
      await machine.remove()
      await company.close()
    }
  })
})
