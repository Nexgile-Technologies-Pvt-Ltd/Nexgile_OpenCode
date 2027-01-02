/**
 * The parts of the epic "The machine" (#2297) together, in real containers (`NEXGILE_DEV_RUNNERS=provider`, with an image of today's code; skipped
 * without them): an environment that is described in the repository and built ahead, with a database that is filled, a workspace that starts with it,
 * and five threads at once, each on a machine of its own. Each changes the same table, listens on the same port and runs its tests, and none notices
 * another. When they are resolved and somebody deletes their machines, nothing of them is left.
 */
import { execFileSync } from 'node:child_process'
import { doesWhatIsWritten } from '../../cloud-runner/src/__tests__/helpers/does-what-is-written.ts'
import { autoModeVerdict } from '../../electron/e2e/support/fake-llm-server.ts'
import { platformScript, setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { shot } from './support/screen.ts'
import { openTerminal } from './support/terminal.ts'
import { asOwner, createAndOpen, deleteWorkspaces } from './support/workspace.ts'

const FLAGS = ['cloud.environments', 'cloud.side_services', 'cloud.thread_machines']
const THREADS = ['cart', 'prices', 'search', 'orders', 'mail']

/** The tests of a thread: its own row beside the two that were filled in, its own count, and its own program at the port that all of them use. */
const TESTS = `set -eu
name=$1
psql -v ON_ERROR_STOP=1 -qc "insert into lamps values ('$name', 5)"
redis-cli INCR visits > /dev/null
(setsid bun -e 'Bun.serve({ port: 3000, hostname: "0.0.0.0", fetch: () => new Response(process.argv[1]) })' "$name" > /tmp/shop.log 2>&1 &)
sleep 15
{
  echo "lamps: $(psql -Atc "select string_agg(name, ' ' order by lower(name)) from lamps")"
  echo "visits: $(redis-cli GET visits)"
  echo "port 3000: $(curl -s --noproxy localhost http://localhost:3000)"
  echo "built ahead: $(cat node_modules/ready)"
} > "result-$name.txt"
`

const FILES = {
  '.gitignore': 'node_modules/\n',
  'db/seed.sql': "CREATE TABLE lamps (name text PRIMARY KEY, stock int NOT NULL);\nINSERT INTO lamps VALUES ('Moon', 5), ('Sun', 5);\n",
  'test.sh': TESTS,
  '.nexgile/environment.yaml': `services:
  postgres: { version: 17, fill: db/seed.sql }
  redis: {}
steps:
  - redis-cli SET visits 41
  - mkdir -p node_modules && echo yes > node_modules/ready
check: test "$(psql -Atc 'select count(*) from lamps')" = 2
`,
}

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const inside = (container: string, script: string): string => docker('exec', '--user', '10001:10001', container, 'bash', '-c', script)
/** Everything in Docker that has the id of this machine in its name. */
const left = (id: string): string[] => [docker('ps', '-a', '--format', '{{.Names}}'), docker('volume', 'ls', '-q'), docker('network', 'ls', '--format', '{{.Name}}')].join('\n').split('\n').filter(name => name.includes(id))

test.describe('an environment, databases and five machines together', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    await deleteWorkspaces(org)
    for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
  })

  test('five threads that change the same table and use the same port do not notice each other, and nothing is left of them @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }, testInfo) => {
    test.setTimeout(1_200_000)
    for (const flag of FLAGS) await setFlag(flag, '--allow-org', org.slug)
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'default', '--override', 'runners.running.max=6', '--operator', 'e2e'])
    const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    await fakeGithub.pushCommit(repository!.fullName, FILES, 'A shop with a database')

    await page.goto(`/o/${org.slug}/settings/environments`)
    await page.getByRole('button', { name: en('web.settings.environments.add') }).click()
    const dialog = page.locator('dialog[data-settings-dialog="add-environment"]')
    await dialog.locator(`[data-repository="${repository!.fullName}"]`).click()
    await dialog.getByRole('button', { name: en('web.settings.environments.addAndBuild') }).click()
    await expect(page.locator('[data-build="1"]').and(page.locator('[data-build-state="good"], [data-build-state="failed"]'))).toBeVisible({ timeout: 300_000 })
    await shot(page, 'environment')
    await expect(page.locator('[data-build="1"][data-build-state="good"]')).toBeVisible()

    const model = await scriptedModel(body => (askedBy(body) === 'reviewer' ? { content: autoModeVerdict('allow') } : doesWhatIsWritten(body)), { reply: 'Ready.' })
    const { workspace, route } = await createAndOpen(page, org, { model, guard: consoleGuard }, { name: 'shop-demo', repositoryIds: [repository!.id] })
    const folder = `/data/workspace/${repository!.fullName}`
    await startThreadsWithoutAsking(page, route, { threadsAtOnce: 5 })
    await page.evaluate(async (slug) => {
      const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { updateProjectSettings(workspaceId: string, slug: string, patch: object): Promise<unknown> } } }).electronAPI
      const [opened] = await api.getWorkspaces()
      await api.threads.updateProjectSettings(opened!.id, slug, { worksOn: { own: true, size: 'small' } })
    }, route.split('/').at(-1)!)

    const input = page.getByTestId('project-chat-input')
    await input.fill(`Five changes, please.\n${THREADS.map(name => `START Change ${name} :: PROPOSE Change ${name} :: bash test.sh ${name} // REPORT ${name} is there.`).join('\n')}`)
    await input.press('Enter')
    for (const name of THREADS) await expect(cardState(page, `Change ${name}`)).toHaveAttribute('data-thread-state', /working|finished/, { timeout: 300_000 })
    const machines = await asOwner(org, async client => (await client.call('threadMachines.list', { params: { orgId: org.id, workspaceId: workspace.id } })).items)
    expect(machines).toHaveLength(5)
    await testInfo.attach('processor-and-memory', { body: docker('stats', '--no-stream', '--format', '{{.Name}} {{.CPUPerc}} {{.MemUsage}}') })
    for (const name of THREADS) await expect(cardState(page, `Change ${name}`)).toHaveAttribute('data-thread-state', 'finished', { timeout: 300_000 })
    await shot(page, 'five-threads')

    // A thread's own folder is beside the workspace's, where it is on the workspace's machine too
    const results = machines.map(({ id }) => inside(containerOf(id), `cat $(find ${folder} /data/config/worktrees -name 'result-*.txt' -not -path '*/node_modules/*')`)).sort()
    expect(results).toEqual(THREADS.map(name => `lamps: ${['Moon', 'Sun', name].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join(' ')}\nvisits: 42\nport 3000: ${name}\nbuilt ahead: yes`).sort())
    expect((await fakeGithub.pullRequests(repository!.fullName)).map(p => p.title).sort()).toEqual(THREADS.map(name => `Change ${name}`).sort())

    for (const name of THREADS) {
      await threadCard(page, `Change ${name}`).getByText(`Change ${name}`, { exact: true }).first().click()
      const pane = page.getByTestId('thread-pane')
      await pane.getByTestId('thread-resolve').click()
      await expect(cardState(page, `Change ${name}`)).toHaveAttribute('data-thread-state', 'resolved', { timeout: 60_000 })
      // By itself it goes some hours later
      await pane.locator('[data-thread-machine-end]').getByRole('button', { name: en('cloud.threadMachine.end.now') }).click({ timeout: 60_000 })
      await page.locator('[data-settings-dialog="delete-thread-machine"]').getByRole('button', { name: en('cloud.threadMachine.end.now') }).click()
    }
    for (const { id } of machines) await expect.poll(() => left(id), { timeout: 180_000, intervals: [2_000] }).toEqual([])
    // The workspace has its own rows, and none of theirs
    const terminal = await openTerminal(page)
    await terminal.run(`echo "lamps: $(psql -Atc "select string_agg(name, ' ' order by lower(name)) from lamps")"`, /^lamps: Moon Sun$/m)
  })
})
