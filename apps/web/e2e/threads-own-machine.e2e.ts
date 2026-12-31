/**
 * MCH-2 (#2327): threads that work on machines of their own, in real workspace containers (`NEXGILE_DEV_RUNNERS=provider`, with an image of
 * today's code; the tests skip without them). `cloud.thread_machines` is turned on for the test's organisation only.
 *
 * - The normal way: a person chooses in the settings where threads work, asks for five changes at once, and lets the workspace sleep. Each
 *   thread opens its pull request from its own machine, and the workspace shows all of it when it is back.
 * - One thread: where it works is said on the card before it starts; its app on port 3000 opens from the workspace, its terminal is its
 *   machine's, a question is answered, its note is kept; it sleeps, is read, and wakes for a message. A viewer sees it and types nowhere.
 * - A refusal and a failure: with no place for one more machine a thread waits, and works in the workspace when a person says so; a machine that
 *   is killed starts again, and the thread goes on.
 * - With the switch off nothing of this is drawn, and threads work as before.
 */
import { execFileSync } from 'node:child_process'
import type { Locator, Page } from '@playwright/test'
import { doesWhatIsWritten } from '../../cloud-runner/src/__tests__/helpers/does-what-is-written.ts'
import { autoModeVerdict } from '../../electron/e2e/support/fake-llm-server.ts'
import { platformScript, setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { loadUntilShown } from './support/load.ts'
import { pictures } from './support/pictures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const FLAG = 'cloud.thread_machines'
const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const inside = (container: string, script: string): string => docker('exec', '--user', '10001:10001', container, 'bash', '-c', script)

const machinesOf = (org: TestOrg, workspaceId: string) => asOwner(org, async client => (await client.call('threadMachines.list', { params: { orgId: org.id, workspaceId } })).items)
/** How many machines work at once in this organisation. */
const placesFor = (org: TestOrg, count: number) => platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'default', '--override', `runners.running.max=${count}`, '--operator', 'e2e'])

async function open(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel) {
  const model = await scriptedModel(body => (askedBy(body) === 'reviewer' ? { content: autoModeVerdict('allow') } : doesWhatIsWritten(body)), { reply: 'Ready.' })
  const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const repository = installed.repositories[0]!.fullName
  return { workspace, route, repository, model, folder: `/data/workspace/${repository}`, address: `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}` }
}

async function say(page: Page, text: string): Promise<void> {
  const input = page.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('project-name-menu').click()
  await page.getByTestId('project-menu-settings').click()
  await expect(page.getByTestId('project-settings-dialog')).toBeVisible()
}

/** **Threads work on**, in the settings of the workstream. */
async function chooseMachine(page: Page, choice: string): Promise<void> {
  await openSettings(page)
  const select = page.getByTestId('project-settings-works-on').getByRole('button', { name: en('projectSettings.worksOn.label') })
  await choose(page, select, choice)
}

/** Another choice in the list that `select` opens. */
async function choose(page: Page, select: Locator, choice: string): Promise<void> {
  await select.click()
  const option = page.getByRole('button', { name: choice }).and(page.locator('[aria-pressed]'))
  await option.click()
  await expect(select).toContainText(choice)
  // While the list goes, Escape belongs to it
  await expect(option).toHaveCount(0)
}

async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('project-settings-dialog')).toHaveCount(0)
}

/** The button of a card that offers this thread. */
const startOf = (page: Page, title: string) => page.getByRole('button', { name: en('threads.cards.suggested.start').replace('{{title}}', title) })
const ownMachine = (size: 'small' | 'medium') => en('threads.worksOn.own').replace('{{size}}', en(`threads.machine.size.${size}`))

async function openPane(page: Page, title: string) {
  await threadCard(page, title).getByText(title, { exact: true }).first().click()
  const pane = page.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  return pane
}

test.describe('threads on machines of their own (MCH-2)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test('five threads at once: each opens its pull request while the workspace sleeps, and it shows all of it when it is back @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    await placesFor(org, 6)
    const { workspace, route, repository, folder, address } = await open(page, org, fakeGithub, scriptedModel)
    await startThreadsWithoutAsking(page, route, { threadsAtOnce: 5 })
    await chooseMachine(page, ownMachine('small'))
    await expect(page.getByTestId('project-settings-works-on-most')).toContainText('6')
    await closeSettings(page)

    const names = ['cart', 'prices', 'search', 'orders', 'mail']
    await say(page, `Five changes, please.\n${names.map(name => `START Change ${name} :: RUN sleep 45 // PROPOSE ${name} // REPORT ${name} is there.`).join('\n')}`)
    for (const name of names) await expect(cardState(page, `Change ${name}`)).toHaveAttribute('data-thread-state', 'working', { timeout: 240_000 })
    const machines = await machinesOf(org, workspace.id)
    expect(machines.map(m => m.state)).toEqual(Array(5).fill('running'))
    // Each has its own checkout on its own disk, and the workspace has none of them
    const checkouts = (id: string) => inside(containerOf(id), `git -C ${folder} worktree list | grep -c /worktrees/thread- || true`)
    for (const { id } of machines) expect(checkouts(id)).toBe('1')
    expect(checkouts(workspace.id)).toBe('0')

    await page.goto('about:blank')
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await expect.poll(() => containerOf(workspace.id), { timeout: 60_000 }).toBe('')
    const requests = async () => (await fakeGithub.pullRequests(repository)).map(p => p.title).sort()
    await expect.poll(requests, { timeout: 240_000, intervals: [2_000] }).toEqual(names.map(name => `Add ${name}`).sort())

    await loadUntilShown(page, () => page.goto(address), page.getByTestId('project-chat-input'), { guard: consoleGuard, timeout: 180_000 })
    for (const name of names) await expect(cardState(page, `Change ${name}`)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
    for (const name of names) {
      const reports = page.locator('[data-chat-kind="thread-report"]').filter({ hasText: `${name} is there.` })
      await expect(reports).toHaveCount(1)
    }
    expect(await requests()).toHaveLength(5)

    // Resolved, its machine goes, and what it did is still read
    const pane = await openPane(page, 'Change cart')
    const { id } = (await machinesOf(org, workspace.id)).find(m => containerOf(m.id) && inside(containerOf(m.id), `git -C ${folder} branch --list '*cart*'`))!
    await pane.getByTestId('thread-resolve').click()
    await expect.poll(() => containerOf(id), { timeout: 60_000 }).toBe('')
    await expect(pane.getByTestId('thread-chat')).toContainText('cart is there.', { timeout: 30_000 })
  })
  test('one thread: said on its card, its app and its terminal from the workspace, a question, a note, asleep and awake again; a viewer types nowhere @slow', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }, testInfo) => {
    test.setTimeout(900_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    const { workspace, folder, address } = await open(page, org, fakeGithub, scriptedModel)
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: viewerId }, body: { role: 'viewer' } }))
    await page.evaluate(async (runCommand) => {
      const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; getProjects(id: string): Promise<Array<{ config: { slug: string } }>>; saveProjectEnvironment(id: string, slug: string, environment: object): Promise<unknown> } }
      const [ws] = await api.getWorkspaces()
      const [project] = await api.getProjects(ws!.id)
      await api.saveProjectEnvironment(ws!.id, project!.config.slug, { basePort: 3000, runCommand })
    }, `echo listening && exec bun -e 'Bun.serve({ port: Number(process.env.PORT), hostname: "0.0.0.0", fetch: () => new Response("<title>The shop of the thread</title><h1>Open</h1>", { headers: { "content-type": "text/html" } }) })'`)

    // The workstream asks before it starts a thread: its card says where it will work
    const title = 'Voucher makes the total 0.00'
    await say(page, `Look at the voucher.\nOFFER ${title} :: PROPOSE voucher // REPORT The voucher works.`)
    const row = page.getByTestId('card-works-on')
    await expect(row).toBeVisible({ timeout: 60_000 })
    await choose(page, row.getByRole('button'), ownMachine('medium'))
    await startOf(page, title).click()
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 240_000 })
    const line = threadCard(page, title).getByTestId('thread-machine-line')
    await expect(line).toContainText(en('threads.machine.size.medium'))
    const [machine] = await machinesOf(org, workspace.id)
    expect([machine!.resourceClass, machine!.state]).toEqual(['medium', 'running'])

    // Its app: port 3000 of its machine, which the workspace opens in the thread's own browser
    const pane = await openPane(page, title)
    await expect(pane.locator('[data-thread-machine]')).toHaveAttribute('data-thread-machine', 'running')
    await threadCard(page, title).getByTestId('thread-app-run').click()
    const app = pane.getByTestId('thread-runs-app')
    await expect(app.getByTestId('thread-runs-app-port')).toContainText('3000', { timeout: 60_000 })
    await expect(app).toContainText('listening', { timeout: 60_000 })
    await pictures(page, pane, testInfo, 'pane')
    await app.getByTestId('thread-runs-app-open').click()
    await expect(page.locator('[data-browser-panel]').getByRole('tab', { name: 'The shop of the thread' })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('textbox', { name: en('browser.urlPlaceholder'), exact: true })).toHaveValue(/localhost:3000/)

    // A question, and a note for the memory
    const write = async (text: string) => {
      await pane.locator('[contenteditable="true"]').first().click()
      for (const [at, line] of text.split('\n').entries()) {
        if (at) await page.keyboard.press('Shift+Enter')
        await page.keyboard.insertText(line)
      }
      await page.keyboard.press('Enter')
    }
    await write('ASK Which colour? :: Red | Blue')
    await expect(pane.getByTestId('thread-question-text')).toHaveText('Which colour?', { timeout: 60_000 })
    await pane.getByTestId('thread-question-suggestion').filter({ hasText: 'Blue' }).click()
    // In sight without scrolling, above its machine and its app
    await expect(pane.getByTestId('thread-question-send')).toBeInViewport({ ratio: 1 })
    await pane.getByTestId('thread-question-send').click()
    await expect(pane.getByTestId('thread-question')).toHaveCount(0)
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', /finished|working/, { timeout: 60_000 })
    await write('REMEMBER The tests need port 3000.\nREPORT Remembered.')
    await expect(pane.getByTestId('thread-memory-notes')).toContainText('The tests need port 3000.', { timeout: 60_000 })
    await pane.getByTestId('thread-memory-keep').click()
    await expect(pane.getByTestId('thread-memory-notes')).toHaveCount(0)
    await expect.poll(() => inside(containerOf(workspace.id), "grep -rl 'The tests need port 3000' /data --include='*.md' 2> /dev/null | grep -ic memory || true")).not.toBe('0')

    // It sleeps: the pane shows what it did, and nobody who only looks wakes it
    await asOwner(org, client => client.call('threadMachines.stop', { params: { orgId: org.id, workspaceId: workspace.id, machineId: machine!.id } }))
    await expect.poll(() => containerOf(machine!.id), { timeout: 60_000 }).toBe('')
    await loadUntilShown(page, () => page.goto(address), page.getByTestId('project-chat-input'), { guard: consoleGuard, timeout: 120_000 })
    await openPane(page, title)
    await expect(line).toContainText(en('threads.machine.asleep'))
    await expect(pane.getByTestId('thread-chat')).toContainText('Remembered.', { timeout: 30_000 })

    // A viewer sees the same and has nothing to press or to write
    const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
    try {
      const viewer = await context.newPage()
      await signInAs(viewer, 'viewer@acme.test')
      await loadUntilShown(viewer, () => viewer.goto(address), viewer.locator('[data-workspace-app]'), { timeout: 120_000 })
      const theirs = await openPane(viewer, title)
      await expect(theirs.getByTestId('thread-chat')).toContainText('Remembered.', { timeout: 60_000 })
      await expect(theirs.locator('textarea:enabled, [contenteditable="true"]')).toHaveCount(0)
      await expect(theirs.getByTestId('looks-only')).toBeVisible()
      for (const of of ['thread-app-run', 'thread-resolve', 'thread-pane-stop', 'thread-works-on', 'thread-memory-keep', 'done-when-edit']) await expect(theirs.getByTestId(of), of).toHaveCount(0)
      await expectNoSeriousViolations(viewer)
    } finally {
      await context.close()
    }
    expect(containerOf(machine!.id)).toBe('')

    await write('RUN cat voucher.txt\nREPORT I am awake.')
    await expect(page.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'I am awake.' })).toHaveCount(1, { timeout: 120_000 })
    expect(inside(containerOf(machine!.id), `git -C ${folder} branch --list '*voucher*' | wc -l`)).toBe('1')
    expect((await machinesOf(org, workspace.id)).map(m => m.id)).toEqual([machine!.id])
  })

  test('without a place a thread waits, and works in the workspace when a person says so; a killed machine starts again and the thread goes on @slow', async ({ page, org, fakeGithub, scriptedModel }, testInfo) => {
    test.setTimeout(600_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    await placesFor(org, 1)
    const { workspace, route } = await open(page, org, fakeGithub, scriptedModel)
    await startThreadsWithoutAsking(page, route)
    await chooseMachine(page, ownMachine('small'))
    await closeSettings(page)

    await say(page, 'Please.\nSTART Waits :: RUN echo here > here.txt // REPORT Done here.')
    await expect(threadCard(page, 'Waits').getByTestId('thread-machine-line')).toHaveAttribute('data-machine', 'line', { timeout: 60_000 })
    const pane = await openPane(page, 'Waits')
    await expect(pane.getByTestId('thread-works-here')).toHaveText(en('threads.worksOn.useHere'))
    await pictures(page, pane, testInfo, 'waits')
    await pane.getByTestId('thread-works-here').click()
    await expect(cardState(page, 'Waits')).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
    await expect(threadCard(page, 'Waits').getByTestId('thread-machine-line')).toHaveCount(0)
    await expect.poll(async () => (await machinesOf(org, workspace.id)).filter(m => m.state !== 'deleting').length, { timeout: 60_000 }).toBe(0)

    await placesFor(org, 3)
    await say(page, 'Please.\nSTART Is killed :: RUN sleep 20 // RUN echo there > there.txt // PROPOSE after // REPORT Done after all.')
    await expect(cardState(page, 'Is killed')).toHaveAttribute('data-thread-state', 'working', { timeout: 180_000 })
    const [machine] = await machinesOf(org, workspace.id)
    const container = containerOf(machine!.id)
    docker('kill', container)
    await expect.poll(() => containerOf(machine!.id), { timeout: 120_000 }).not.toBe('')
    expect(containerOf(machine!.id)).not.toBe(container)
    await expect(cardState(page, 'Is killed')).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })
    await expect(page.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Done after all.' })).toHaveCount(1)
  })

  test('a thread with 1,000 steps on its machine: its pane is there in under a second, p95 of 20 @perf @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }, testInfo) => {
    test.setTimeout(1_200_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    const { route, address } = await open(page, org, fakeGithub, scriptedModel)
    await startThreadsWithoutAsking(page, route)
    await chooseMachine(page, ownMachine('small'))
    await closeSettings(page)
    await say(page, `Please.\nSTART Many steps :: ${Array.from({ length: 1_000 }, (_, i) => `RUN echo ${i}`).join(' // ')} // REPORT All 1,000.`)
    await expect(cardState(page, 'Many steps')).toHaveAttribute('data-thread-state', 'finished', { timeout: 900_000 })
    const took: number[] = []
    for (let n = 0; n < 20; n++) {
      await loadUntilShown(page, () => page.goto(address), threadCard(page, 'Many steps'), { guard: consoleGuard, timeout: 60_000 })
      const at = Date.now()
      const pane = await openPane(page, 'Many steps')
      await expect(pane.getByTestId('thread-chat')).toContainText('It said: Report recorded', { timeout: 20_000 })
      took.push(Date.now() - at)
    }
    took.sort((a, b) => a - b)
    const said = `median ${took[9]} ms, p95 ${took[18]} ms, longest ${took[19]} ms`
    testInfo.annotations.push({ type: 'the pane of a thread with 1,000 steps', description: said })
    console.log(`[thread machines] ${said}`)
    expect(took[18]!).toBeLessThan(1_000)
  })

  test('with the switch off the settings, the cards and the pane are as before, and a thread works in the workspace', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(400_000)
    const { workspace, repository } = await open(page, org, fakeGithub, scriptedModel)
    const title = 'As before'
    await say(page, `Please.\nOFFER ${title} :: PROPOSE before // REPORT Done as before.`)
    await expect(startOf(page, title)).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('card-works-on')).toHaveCount(0)
    await startOf(page, title).click()
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })
    expect((await fakeGithub.pullRequests(repository)).map(p => p.title)).toEqual(['Add before'])
    const pane = await openPane(page, title)
    for (const of of ['thread-machine-line', 'thread-works-on', 'thread-runs-app', 'thread-memory-notes']) await expect(page.getByTestId(of), of).toHaveCount(0)
    await expect(pane.locator('[data-thread-machine]')).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('project-thread-settings').first()).toBeVisible()
    await expect(page.getByTestId('project-settings-works-on')).toHaveCount(0)
    expect(docker('ps', '-aq', '--filter', `label=nexgile.org=${org.id}`, '--filter', 'name=^nexgile-runner-').split('\n')).toEqual([containerOf(workspace.id)])
  })
})
