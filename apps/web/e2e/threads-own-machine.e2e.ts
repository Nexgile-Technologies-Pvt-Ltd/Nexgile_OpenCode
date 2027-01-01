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
import { answersTo } from './support/answers.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, signInEnds, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { keyboardOf } from './support/hands.ts'
import { containerOf } from './support/killed-runner.ts'
import { englishLeft, said, setLanguages } from './support/languages.ts'
import { layoutProblems } from './support/layout.ts'
import { loadUntilShown } from './support/load.ts'
import { freshOwner } from './support/notifications.ts'
import { budgetCounts } from './support/perf.ts'
import { pictures } from './support/pictures.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('own-machine') })

const FLAG = 'cloud.thread_machines'
// It makes a machine of its own for each organisation with a repository, and the tests here count the machines
test.use({ partsOff: ['cloud.platform_code_index'] })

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

/** English that the page says itself: without the answers of the made-up model and the names of its pull requests. */
const englishOfThePage = async (page: Page): Promise<string[]> => (await englishLeft(page, 'de', '[data-message-role]')).filter(text => !/^(It said: |"message": |Add \w+$)/.test(text))

/** Writes to the thread of this pane, as a person does. */
async function writeIn(page: Page, pane: Locator, text: string): Promise<void> {
  await pane.locator('[contenteditable="true"]').first().click()
  for (const [at, line] of text.split('\n').entries()) {
    if (at) await page.keyboard.press('Shift+Enter')
    await page.keyboard.insertText(line)
  }
  await page.keyboard.press('Enter')
}

test.describe('threads on machines of their own (MCH-2)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    // One test here is in German, and its owner is the one of most other tests. Refused where languages are off: then there is nothing to give back
    await platformClient(page.request).call('me.update', { body: { language: null } }).catch(() => {})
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
    await writeIn(page, pane, 'ASK Which colour? :: Red | Blue')
    await expect(pane.getByTestId('thread-question-text')).toHaveText('Which colour?', { timeout: 60_000 })
    await pane.getByTestId('thread-question-suggestion').filter({ hasText: 'Blue' }).click()
    // In sight without scrolling, above its machine and its app
    await expect(pane.getByTestId('thread-question-send')).toBeInViewport({ ratio: 1 })
    await pane.getByTestId('thread-question-send').click()
    await expect(pane.getByTestId('thread-question')).toHaveCount(0)
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', /finished|working/, { timeout: 60_000 })
    await writeIn(page, pane, 'REMEMBER The tests need port 3000.\nREPORT Remembered.')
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

    await writeIn(page, pane, 'RUN cat voucher.txt\nREPORT I am awake.')
    await expect(page.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'I am awake.' })).toHaveCount(1, { timeout: 120_000 })
    expect(inside(containerOf(machine!.id), `git -C ${folder} branch --list '*voucher*' | wc -l`)).toBe('1')
    expect((await machinesOf(org, workspace.id)).map(m => m.id)).toEqual([machine!.id])
  })

  test('the normal way in German, with other values: two people choose at the same moment, one thread is answered, one stopped, two merged @slow', async ({ page, browser, org, fakeGithub, scriptedModel, addMember, signInAs, consoleGuard }, testInfo) => {
    test.setTimeout(900_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    await placesFor(org, 4)
    const de = (key: string, values?: Record<string, string | number>) => said('de', key, values)
    const own = (size: 'small' | 'medium') => de('threads.worksOn.own', { size: de(`threads.machine.size.${size}`) })
    const colleagueId = await addMember(org, 'member@acme.test', 'editor')
    const { workspace, route, repository, address } = await open(page, org, fakeGithub, scriptedModel)
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: colleagueId }, body: { role: 'editor' } }))
    await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })
    await setLanguages(page.request, org, true)
    await platformClient(page.request).call('me.update', { body: { language: 'de' } })
    await page.setViewportSize({ width: 1440, height: 900 })
    await loadUntilShown(page, () => page.goto(address), page.getByTestId('project-chat-input'), { guard: consoleGuard, timeout: 120_000 })
    await expect(page.locator('html')).toHaveAttribute('lang', 'de', { timeout: 60_000 })

    const second = await page.context().newPage()
    const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
    try {
      const colleague = await context.newPage()
      await signInAs(colleague, 'member@acme.test')
      // A button that never comes is said at once, and not when the quarter of an hour is over
      for (const who of [page, second, colleague]) who.setDefaultTimeout(30_000)
      for (const who of [second, colleague]) await loadUntilShown(who, () => who.goto(address), who.getByTestId('project-chat-input'), { timeout: 120_000 })
      const worksOn = (who: Page, words = de) => who.getByTestId('project-settings-works-on').getByRole('button', { name: words('projectSettings.worksOn.label') })
      const pressed = async (who: Page, choice: string) => {
        const option = who.getByRole('button', { name: choice }).and(who.locator('[aria-pressed]'))
        await option.click()
        await expect(option).toHaveCount(0)
      }

      // The settings are open twice, and both press at the same moment: one choice holds, and both pages say which
      for (const who of [page, second]) {
        await openSettings(who)
        await worksOn(who).click()
      }
      await Promise.all([pressed(page, own('medium')), pressed(second, own('small'))])
      const says = async () => (await Promise.all([page, second].map(async who => (await worksOn(who).textContent())!.includes(own('small')) ? 'small' : (await worksOn(who).textContent())!.includes(own('medium')) ? 'medium' : ''))).join(' ')
      await expect.poll(says, { timeout: 20_000 }).toMatch(/^(small small|medium medium)$/)
      if ((await says()) === 'medium medium') await choose(second, worksOn(second), own('small'))
      await expect(worksOn(page)).toContainText(own('small'))
      await expect(page.getByTestId('project-settings-works-on-most')).toContainText('4')
      expect(await englishOfThePage(page)).toEqual([])
      await expectNoSeriousViolations(page)

      // The settings are the owner's: a colleague who works there reads them and cannot press them, and one sent by hand is refused. The first
      // answer about the machines gets lost on its way to them: the page asks again by itself
      await colleague.evaluate(() => {
        const page = window as unknown as { asked?: unknown[]; electronAPI: { threads: { getSettingsInfo(...of: unknown[]): Promise<unknown> } } }
        const { threads } = page.electronAPI
        const read = threads.getSettingsInfo
        threads.getSettingsInfo = (...of) => {
          if (page.asked) return read(...of)
          page.asked = of
          return Promise.reject(new Error('The connection was lost.'))
        }
      })
      await openSettings(colleague)
      await expect(worksOn(colleague, en)).toContainText(ownMachine('small'))
      await expect(worksOn(colleague, en)).toBeDisabled()
      expect(await colleague.evaluate(() => {
        const page = window as unknown as { asked: [string, string]; electronAPI: { threads: { updateProjectSettings(workspaceId: string, slug: string, patch: unknown): Promise<unknown> } } }
        return page.electronAPI.threads.updateProjectSettings(...page.asked, { worksOn: { own: true, size: 'medium' } }).then(() => 'changed', () => 'refused')
      })).toBe('refused')
      await expect(worksOn(page)).toContainText(own('small'))
      await closeSettings(colleague)
      await closeSettings(page)
      await closeSettings(second)

      // Both start the same offer at the same moment, each with another size: it is one thread, on one machine
      const title = 'Rechnung als PDF'
      await say(page, `Ein Vorschlag, bitte.\nOFFER ${title} :: RUN echo pdf > rechnung.txt // REPORT Die Rechnung ist ein PDF.`)
      const offers = [page, colleague].map(who => who.getByTestId('card-works-on').getByRole('button'))
      for (const offer of offers) await expect(offer).toBeVisible({ timeout: 60_000 })
      await choose(page, offers[0]!, own('medium'))
      // Whoever is a moment later may find the button gone
      const starts = [page.getByRole('button', { name: de('threads.cards.suggested.start', { title }) }), startOf(colleague, title)]
      await Promise.all(starts.map(start => start.click({ timeout: 15_000 }).catch(() => {})))
      await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 240_000 })
      for (const who of [page, colleague]) await expect(threadCard(who, title)).toHaveCount(1)
      expect(await machinesOf(org, workspace.id)).toHaveLength(1)
      const pane = await openPane(page, title)
      await pane.getByTestId('thread-resolve').click()
    } finally {
      await context.close()
      await second.close()
    }

    await say(page, [
      'Drei Änderungen, bitte.',
      'START Gutschein im Warenkorb :: PROPOSE gutschein // REPORT Der Gutschein zählt.',
      'START Suche findet Umlaute :: RUN echo ß > suche.txt // REPORT Die Suche ist gelesen.',
      'START Lange Prüfung :: RUN sleep 600 // REPORT Geprüft.',
    ].join('\n'))
    await expect(cardState(page, 'Gutschein im Warenkorb')).toHaveAttribute('data-thread-state', 'finished', { timeout: 240_000 })
    await expect(cardState(page, 'Lange Prüfung')).toHaveAttribute('data-thread-state', 'working', { timeout: 120_000 })
    // The one that is resolved rests, with the size of whoever was first
    expect((await machinesOf(org, workspace.id)).map(m => m.resourceClass).sort().join(' ')).toMatch(/^(medium|small) small small small$/)

    const pane = await openPane(page, 'Suche findet Umlaute')
    await expect(page.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Die Suche ist gelesen.' })).toHaveCount(1, { timeout: 120_000 })
    await writeIn(page, pane, 'ASK Soll „ß“ wie „ss“ zählen? :: Ja | Nein')
    await expect(pane.getByTestId('thread-question-text')).toHaveText('Soll „ß“ wie „ss“ zählen?', { timeout: 120_000 })
    expect(await englishOfThePage(page)).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      const path = testInfo.outputPath(`whole-${colorScheme}.png`)
      await page.screenshot({ path, style: '[data-sonner-toaster] { visibility: hidden }' })
      await testInfo.attach(`whole-${colorScheme}`, { path, contentType: 'image/png' })
      await expectNoSeriousViolations(page)
    }
    await pane.getByTestId('thread-question-suggestion').filter({ hasText: 'Ja' }).click()
    await pane.getByTestId('thread-question-send').click()
    await expect(pane.getByTestId('thread-question')).toHaveCount(0)
    await writeIn(page, pane, 'PROPOSE umlaute\nREPORT Umlaute werden gefunden.')
    await expect(page.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'Umlaute werden gefunden.' })).toHaveCount(1, { timeout: 120_000 })

    await threadCard(page, 'Lange Prüfung').getByTestId('thread-stop').click()
    await expect(cardState(page, 'Lange Prüfung')).not.toHaveAttribute('data-thread-state', 'working', { timeout: 30_000 })

    const requests = await fakeGithub.pullRequests(repository)
    expect(requests.map(p => p.title).sort()).toEqual(['Add gutschein', 'Add umlaute'])
    for (const { number } of requests) await fakeGithub.mergePullRequest(repository, number)
    for (const title of ['Gutschein im Warenkorb', 'Suche findet Umlaute']) await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'resolved', { timeout: 120_000 })
    expect(await englishOfThePage(page)).toEqual([])
  })

  test('the normal way with nothing but the keyboard; what changes in the side bar takes the focus from nothing @slow', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(420_000)
    await placesFor(org, 4)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    await open(page, org, fakeGithub, scriptedModel)
    const title = 'By keyboard'
    const { press, write } = keyboardOf(page)
    const optionOf = (size: 'small' | 'medium') => page.getByRole('button', { name: ownMachine(size) }).and(page.locator('[aria-pressed]'))
    // With nothing focused Tab goes to the side bar, which keeps the focus from then on only while the person is there
    await page.keyboard.press('Tab')
    const menu = page.getByTestId('project-name-menu')
    await press(menu)
    const settings = page.getByTestId('project-menu-settings')
    await expect(settings).toBeVisible()
    for (let n = 0; n < 20 && !(await settings.evaluate(one => one === document.activeElement)); n++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    const select = page.getByTestId('project-settings-works-on').getByRole('button', { name: en('projectSettings.worksOn.label') })
    await press(select)
    await press(optionOf('small'))
    await expect(select).toContainText(ownMachine('small'))
    await expect(select).toBeFocused()
    await closeSettings(page)
    await expect(menu).toBeFocused()

    await write(page.getByTestId('project-chat-input'), 'Please.')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type(`OFFER ${title} :: PROPOSE keys // REPORT With keys alone.`)
    await page.keyboard.press('Enter')
    const size = page.getByTestId('card-works-on').getByRole('button')
    await press(size)
    await press(optionOf('medium'))
    await expect(size).toContainText(ownMachine('medium'))
    await expect(size).toBeFocused()
    await press(startOf(page, title))
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })

    await press(threadCard(page, title).getByText(title, { exact: true }).first().locator('xpath=ancestor-or-self::button[1]'))
    const pane = page.getByTestId('thread-pane')
    const box = pane.locator('[contenteditable="true"]').first()
    await write(box, 'ASK Which colour? :: Red | Blue')
    await page.keyboard.press('Enter')
    const answer = pane.getByTestId('thread-question-suggestion').filter({ hasText: 'Blue' })
    await expect(answer).toBeVisible({ timeout: 60_000 })
    await expect(box).toBeFocused()
    await press(answer)
    await press(pane.getByTestId('thread-question-send'))
    await expect(pane.getByTestId('thread-question')).toHaveCount(0)
    await press(pane.getByTestId('thread-resolve'))
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'resolved', { timeout: 60_000 })
  })

  test('at a zoom of 200 %, on a phone and on its side there is room to write to a thread between its machine and what happens to it', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }, testInfo) => {
    test.setTimeout(300_000)
    const title = 'Voucher makes the total 0.00'
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    const { route, address } = await open(page, org, fakeGithub, scriptedModel)
    await startThreadsWithoutAsking(page, route, { worksOn: { own: true, size: 'small' } })
    await say(page, `Please.\nSTART ${title} :: PROPOSE voucher // REPORT The voucher works.`)
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })
    const pane = await openPane(page, title)
    const box = pane.locator('[contenteditable="true"]').first()
    const keep = pane.locator('[data-thread-machine-keep]')
    // 640 × 400 is a window of 1280 × 800 at 200 %
    for (const [width, height] of [[1280, 800], [640, 400], [844, 390], [390, 844], [360, 740]] as const) {
      await page.setViewportSize({ width, height })
      const at = `${width} × ${height}`
      // `trial`: everything of a press but the press, so that what lies over it or is cut off is found
      await box.click({ trial: true, timeout: 15_000 })
      await keep.click({ trial: true, timeout: 15_000 })
      await pane.locator('[data-thread-machine]').scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath(`pane-${width}.png`) })
      // The chat between them has tests of its own; it shortens a line of steps and the names of a folder and a model
      expect(await layoutProblems(page, '[data-testid="thread-chat"]'), at).toEqual([])
      await expectNoSeriousViolations(page)
    }
    // The keyboard of a phone is open: its machine and what happens to it make room for the box and the last words
    await page.setViewportSize({ width: 390, height: 500 })
    await page.evaluate(() => document.documentElement.classList.add('has-keyboard'))
    await expect(pane.locator('[data-thread-machine]')).toBeHidden()
    await expect(keep).toBeHidden()
    await expect(pane.getByText(/Report recorded/).last()).toBeInViewport()
    await writeIn(page, pane, 'SAY Thank you.')
    await expect(pane.getByText('Thank you.', { exact: true })).toBeVisible({ timeout: 60_000 })
    await page.screenshot({ path: testInfo.outputPath('keyboard-390.png') })

    // The sign-in ends while somebody writes to the thread: after the next one the words are still there
    await page.evaluate(() => document.documentElement.classList.remove('has-keyboard'))
    await page.setViewportSize({ width: 1280, height: 800 })
    await box.click()
    await page.keyboard.insertText('And what is with two vouchers?')
    await expect(box).toContainText('And what is with two vouchers?')
    consoleGuard.allow(/status of 401/)
    await signInEnds(page, keep)
    await signInAs(page, org.owner.email, address)
    await expect(page.getByTestId('project-chat-input')).toBeVisible({ timeout: 120_000 })
    await expect((await openPane(page, title)).locator('[contenteditable="true"]').first()).toContainText('And what is with two vouchers?', { timeout: 30_000 })
  })

  test('a choice of the machine whose answer comes late stands there and says that it is being saved; one that was not taken goes back, with a word', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(300_000)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    const saves = await answersTo(page, 'threads:updateProjectSettings', 'threads:setThreadMachine')
    const { route } = await open(page, org, fakeGithub, scriptedModel)
    await startThreadsWithoutAsking(page, route, { threadsAtOnce: 1, worksOn: { own: true, size: 'small' } })
    const own = (size: string) => en('threads.worksOn.own', { size: en(`threads.machine.size.${size}`) })

    /** Another choice with a late answer, and one with none, at `select`; `now` is what is chosen. */
    const lateAndNever = async (part: Locator, select: Locator, now: string, next: string, told: string | RegExp) => {
      await expect(select).toContainText(now)
      saves.answer = 'slow'
      await choose(page, select, next)
      await expect(part.getByRole('status')).toHaveText(en('common.saving'))
      await expect(select).toBeFocused()
      await expect(part.getByRole('status')).toBeEmpty({ timeout: 15_000 })
      await expect(select).toContainText(next)
      saves.answer = 'fails'
      await select.click()
      await page.getByRole('button', { name: now }).and(page.locator('[aria-pressed]')).click()
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: told })).toContainText('The disk is full.')
      await expect(select).toContainText(next)
      saves.answer = 'comes'
      await choose(page, select, now)
      await expect(part.getByRole('status')).toBeEmpty()
      await expect(select).toContainText(now)
    }

    await openSettings(page)
    const setting = page.getByTestId('project-settings-works-on')
    await lateAndNever(setting, setting.getByRole('button', { name: en('projectSettings.worksOn.label') }), own('small'), own('medium'), en('projectSettings.saveFailed', { error: 'The disk is full.' }))
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('project-settings-dialog')).toHaveCount(0)

    // The same for one thread that waits for its turn
    await say(page, 'Please.\nSTART Long check :: RUN sleep 600 // REPORT Checked.\nSTART Voucher :: REPORT Done.')
    await expect(cardState(page, 'Long check')).toHaveAttribute('data-thread-state', 'working', { timeout: 120_000 })
    await openPane(page, 'Voucher')
    const choice = page.getByTestId('thread-works-on')
    await lateAndNever(choice, choice.getByRole('button', { name: en('threads.worksOn.label') }), own('small'), own('medium'), en('threads.worksOn.failed'))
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
    await say(page, 'Please.\nSTART Many steps :: STEPS 1000 by 20 // REPORT All 1,000.')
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
    // the development version draws everything twice, which nobody waits for who works with the app
    if (await budgetCounts(page)) expect(took[18]!).toBeLessThan(1_000)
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
