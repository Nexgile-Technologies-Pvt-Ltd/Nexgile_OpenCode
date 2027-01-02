/**
 * MCH-1: a thread with a machine of its own, in a real workspace container: the thread's pane says what the machine has and uses, that it is ready, and
 * what becomes of it; **Keep it** and back; the page of the usage has it; when it is deleted nothing of it is left on the page or in Docker. With the
 * switch `cloud.thread_machines` off nothing of this is drawn and nothing is asked.
 *
 * Needs runner containers (`NEXGILE_DEV_RUNNERS=provider`, support/runners.ts) and their image of today (`bun run runner:image`).
 */
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { autoModeVerdict, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import type { ThreadMachine } from '../../../packages/platform-client/src/schemas/thread-machines.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, gate, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const FLAG = 'cloud.thread_machines'
const TITLE = 'Voucher makes the total 0.00'

/** A web shop whose tests need its installed package, a program that listens on the port it is known by, and tests that need 3 GB. */
const SHOP: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'shop', private: true, scripts: { test: 'node total.test.js', dev: 'node dev.js', 'test:big': 'node big.test.js' }, dependencies: { vouchers: 'file:packages/vouchers' } }),
  'packages/vouchers/package.json': JSON.stringify({ name: 'vouchers', version: '1.0.0', main: 'index.js' }),
  'packages/vouchers/index.js': 'exports.total = (sum, voucher) => Math.max(0, sum - voucher)\n',
  'total.test.js': "const { total } = require('vouchers')\nif (total(20, 5) !== 15) process.exit(1)\nconsole.log('1 passed')\n",
  'dev.js': "require('node:http').createServer((_, answer) => answer.end(process.argv[2])).listen(5173, '0.0.0.0', () => console.log('ready'))\n",
  // Every page of the 3 GB is written, held while the other machine does the same, and read again
  'big.test.js': "const parts = Array.from({ length: 12 }, (_, i) => Buffer.alloc(256 * 1024 * 1024, i + 1))\nsetTimeout(() => { for (const [i, part] of parts.entries()) if (part[part.length - 1] !== i + 1) process.exit(1); console.log('passed with ' + Math.floor(process.memoryUsage().rss / 1024 ** 3) + ' GB') }, 8000)\n",
}

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const run = promisify(execFile)
/** The container that is the machine of a workspace or a thread now. */
const machineOf = (id: string): string => docker('ps', '-q', '--filter', `label=nexgile.workspace=${id}`, '--filter', 'name=^nexgile-runner-')
/** A command in a machine, as an agent's: its output, or the error with its exit code. */
const inside = async (container: string, script: string, ...args: string[]): Promise<string> => (await run('docker', ['exec', '--user', '10001:10001', container, 'bash', '-c', script, 'bash', ...args], { encoding: 'utf8' })).stdout.trim()
/** What is there in Docker of this machine: containers, volumes, networks and layers, by its id in their names. */
const left = (id: string): string[] => [docker('ps', '-a', '--format', '{{.Names}}'), docker('volume', 'ls', '-q'), docker('network', 'ls', '--format', '{{.Name}}')].join('\n').split('\n').filter((name) => name.includes(id))

/** A repository whose rebase waits for a person: `mine` onto a change of the same line. */
const REBASE = `mkdir /data/workspace/side && cd /data/workspace/side && git() { /usr/bin/git -c user.name=Test -c user.email=test@example.test "$@"; }
  git init -q -b main && echo first > file.txt && git add . && git commit -qm first
  git switch -qc mine && echo mine > file.txt && git commit -qam mine
  git switch -q main && echo theirs > file.txt && git commit -qam theirs
  git switch -q mine && git rebase main > /dev/null 2>&1; git status | head -1 | grep -q 'rebase in progress'`
const WRITES = `const { Database } = require('bun:sqlite'); const db = new Database('app.db'); db.run('pragma journal_mode = wal'); db.run('create table if not exists orders (id integer primary key, note text)'); setInterval(() => db.run('insert into orders (note) values (?)', ['x'.repeat(2000)]), 2)`
/** \`ok\` when the database is whole, and its number of rows. */
const ROWS = `const { Database } = require('bun:sqlite'); const db = new Database('app.db'); console.log(db.query('pragma integrity_check').get().integrity_check, db.query('select count(*) as n from orders').get().n)`

test.describe('a thread with a machine of its own', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  /** A workspace whose coordinator started a thread, which works until `finish`; its pane is open. */
  async function threadThatWorks(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel) {
    const held = gate()
    let started = false
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') {
        if (started || !personSaid(body).includes('voucher')) return { content: 'NO_REPLY' }
        started = true
        return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: TITLE, task: 'Find out why a voucher makes the total 0.00.' } }] }
      }
      return who === 'thread' ? { content: 'Found it.', holdUntil: held.promise } : undefined
    }, { reply: 'Ready.' })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    await startThreadsWithoutAsking(page, route)
    const input = page.getByTestId('project-chat-input')
    await input.fill('The voucher makes the total 0.00.')
    await input.press('Enter')
    await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', 'working', { timeout: 120_000 })
    await threadCard(page, TITLE).getByText(TITLE, { exact: true }).first().click()
    const pane = page.getByTestId('thread-pane')
    await expect(pane).toBeVisible()
    const threadId = (await pane.getAttribute('data-thread-id'))!
    return { workspace, pane, threadId, finish: held.open }
  }

  test('its card, Keep it, the page of the usage, and nothing left afterwards @slow', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(480_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    const { workspace, pane, threadId, finish } = await threadThatWorks(page, org, fakeGithub, scriptedModel)
    const params = { orgId: org.id, workspaceId: workspace.id }
    const card = pane.locator('[data-thread-machine]')
    await expect(card).toHaveCount(0)

    const { machine } = await asOwner(org, (client) => client.call('threadMachines.start', { params, body: { threadId } }))
    await expect(card).toHaveAttribute('data-thread-machine', 'running', { timeout: 120_000 })
    await expect(card.getByRole('heading', { name: en('cloud.threadMachine.title') })).toBeVisible()
    await expect(card.locator('[data-thread-machine-size]')).toHaveText(/^\d+ processors?, [\d.]+ GB, \d+ GB$/)
    for (const of of ['cpu', 'memory', 'disk']) await expect(card.locator(`[data-thread-machine-meter="${of}"]`).getByRole('meter')).toHaveAttribute('aria-valuenow', /^\d+$/)
    await expect(card.locator('[data-thread-machine-facts]')).toHaveText(/^Ready in \d+s, with the files and packages of the workspace/)
    await expectNoSeriousViolations(page)
    if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/thread-machine.png` })

    const end = pane.locator('[data-thread-machine-end]')
    await expect(end).toContainText(en('cloud.threadMachine.end.usual_other').replace('{{count}}', '6'))
    await end.getByRole('button', { name: en('cloud.threadMachine.end.keep'), exact: true }).click()
    await expect(end).toContainText(en('cloud.threadMachine.end.kept_other').replace('{{count}}', '30'))
    await end.getByRole('button', { name: en('cloud.threadMachine.end.dontKeep') }).click()
    await expect(end.getByRole('button', { name: en('cloud.threadMachine.end.keep'), exact: true })).toBeVisible()
    expect(left(machine.id).length).toBeGreaterThan(0)

    // What it used is on the page of the usage
    const usage = await page.context().newPage()
    await usage.goto(`/o/${org.slug}/settings/usage`)
    const used = usage.locator(`[data-usage-thread="${machine.id}"]`)
    await expect(used).toContainText(workspace.name, { timeout: 30_000 })
    await expect(usage.locator('[data-usage-threads-total]')).toBeVisible()
    await expectNoSeriousViolations(usage)
    if (process.env.NEXGILE_E2E_PICTURES) await usage.locator('[data-usage-threads]').screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/usage-threads.png` })
    await usage.close()

    // The thread is over: the page says when it goes, and Delete now takes it at once
    finish()
    await asOwner(org, (client) => client.call('threadMachines.end', { params: { ...params, machineId: machine.id }, body: { now: false } }))
    await end.getByRole('button', { name: en('cloud.threadMachine.end.now') }).click({ timeout: 40_000 })
    // It stands beside Keep it, and what the machine holds does not come back: it asks
    await page.locator('[data-settings-dialog="delete-thread-machine"]').getByRole('button', { name: en('cloud.threadMachine.end.now') }).click()
    await expect(card).toHaveCount(0, { timeout: 120_000 })
    await expect.poll(() => left(machine.id), { timeout: 60_000 }).toEqual([])
  })

  test('two threads side by side: the packages are there at once, each has port 5173 and 3 GB for itself, and none reaches another machine @slow', async ({ org, fakeGithub }) => {
    test.setTimeout(480_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    await fakeGithub.pushCommit(repository!.fullName, SHOP, 'A shop')
    const { workspace } = await asOwner(org, (client) => client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'shop', repositoryIds: [repository!.id], resourceClass: 'medium' } }))
    const params = { orgId: org.id, workspaceId: workspace.id }
    const folder = `/data/workspace/${repository!.fullName}`
    await expect.poll(() => machineOf(workspace.id) && inside(machineOf(workspace.id), `test -f "$1/dev.js" && echo there || true`, folder), { timeout: 120_000 }).toBe('there')
    const home = machineOf(workspace.id)
    // What the workspace has and is in the middle of: installed packages (by Bun, which needs no network here), a change that nobody committed, a server on the same port
    await inside(home, 'cd "$1" && bun install && echo half > notes.txt', folder)
    await inside(home, 'cd "$1" && (setsid node dev.js workspace > /tmp/dev.log 2>&1 &) ; sleep 1', folder)
    // … and, beside it, a rebase that stopped at a conflict, and a database that a program writes without a pause
    await inside(home, REBASE)
    await inside(home, `mkdir /data/workspace/data && cd /data/workspace/data && (setsid bun -e "$1" > /tmp/db.log 2>&1 &) ; sleep 1`, WRITES)
    const rows = Number(await inside(home, 'cd /data/workspace/data && bun -e "$1"', ROWS).then((out) => out.split(' ')[1]))
    expect(rows).toBeGreaterThan(0)

    const start = (threadId: string) => asOwner(org, async (client): Promise<ThreadMachine> => {
      const { machine } = await client.call('threadMachines.start', { params, body: { threadId } })
      await expect.poll(async () => (await client.call('threadMachines.get', { params: { ...params, machineId: machine.id } })).machine.state, { timeout: 120_000 }).toBe('running')
      return machine
    })
    const machines = await Promise.all([start('thr_first'), start('thr_second')])
    const threads = machines.map((m, i) => ({ id: m.id, name: ['first', 'second'][i]!, container: machineOf(m.id) }))
    await Promise.all(threads.map(async ({ container, name }) => {
      expect(await inside(container, 'cd "$1" && cat notes.txt && bun run --silent test', folder)).toBe('half\n1 passed')
      expect(await inside(container, 'cd /data/workspace/side && /usr/bin/git status | head -1 && /usr/bin/git rebase --abort && /usr/bin/git log -1 --format=%s && /usr/bin/git fsck --no-progress --no-dangling 2>&1 && cat file.txt')).toMatch(/rebase in progress.*\nmine\nmine$/)
      const [whole, copied] = (await inside(container, 'cd /data/workspace/data && bun -e "$1"', ROWS)).split(' ')
      expect(whole).toBe('ok')
      expect(Number(copied)).toBeGreaterThanOrEqual(rows)
      await inside(container, 'cd "$1" && (setsid node dev.js "$2" > /tmp/dev.log 2>&1 &) ; sleep 1; echo "$2" > mine.txt', folder, name)
    }))
    const said = (container: string) => inside(container, 'curl -s --noproxy localhost http://localhost:5173')
    // The two big test runs at the same moment, with each program still answering as itself
    const big = threads.map(({ container }) => inside(container, 'cd "$1" && bun run --silent test:big', folder))
    for (const { container, name } of threads) expect(await said(container)).toBe(name)
    expect(await said(home)).toBe('workspace')
    expect(await Promise.all(big)).toEqual(['passed with 3 GB', 'passed with 3 GB'])
    for (const { container, name } of threads) {
      expect(await said(container)).toBe(name)
      expect(await inside(container, 'cd "$1" && cat mine.txt', folder)).toBe(name)
      expect(docker('inspect', '-f', '{{.State.OOMKilled}} {{.RestartCount}} {{.State.Running}}', container)).toBe('false 0 true')
    }
    expect(await inside(home, 'cd "$1" && ls mine.txt 2> /dev/null || echo none', folder)).toBe('none')

    // No machine reaches another one, by its address or by its name: not the server, not the runner, not its health
    const all = [{ name: 'workspace', container: home }, ...threads]
    const addresses = (container: string) => docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}', container).split(' ').filter(Boolean)
    for (const from of all) {
      const others = all.filter((m) => m !== from).flatMap((m) => [...addresses(m.container), docker('inspect', '-f', '{{slice .Name 1}}', m.container)])
      expect(others.length).toBe(4)
      const out = await inside(from.container, 'for host in "$@"; do for port in 5173 9100 9101; do timeout 2 bash -c "exec 3<>/dev/tcp/$host/$port" 2> /dev/null && echo "$host:$port"; done; done; echo done', ...others)
      expect(out, `from ${from.name}`).toBe('done')
    }

    await asOwner(org, (client) => client.call('workspaces.delete', { params, body: { confirmName: workspace.name } }))
    for (const { id } of threads) await expect.poll(() => left(id), { timeout: 120_000 }).toEqual([])
    // The disk of the workspace itself stays for some days, the copy of it does not
    await expect.poll(() => docker('volume', 'ls', '-q', '--filter', `label=nexgile.workspace=${workspace.id}`, '--filter', 'label=nexgile.volume-copy=1'), { timeout: 60_000 }).toBe('')
  })

  test('with the switch off the pane is as before, and nothing is asked', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    const asked: string[] = []
    page.on('request', (request) => { if (/\/api\/.*\/thread-machines/.test(request.url())) asked.push(request.url()) })
    const { pane, finish } = await threadThatWorks(page, org, fakeGithub, scriptedModel)
    await expect(pane.getByTestId('thread-chat')).toBeVisible()
    await expect(pane.locator('[data-thread-machine], [data-thread-machine-end]')).toHaveCount(0)
    expect(asked).toEqual([])
    finish()
  })
})
