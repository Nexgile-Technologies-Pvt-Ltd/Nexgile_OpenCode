/**
 * The screen of a thread that works on a machine of its own (MCH-2 with MCH-7), in real workspace containers (`NEXGILE_DEV_RUNNERS=provider`;
 * the test skips without them), with both switches on for the test's organisation only. The till and the ways to read it are in `support/screen.ts`.
 *
 * The thread's agent starts a program with a window on its machine. The panel beside the thread's chat opens by itself and shows that machine's
 * screen; the workspace's own stays empty. A person takes it over, and the agent waits. A viewer watches and has nothing to press. The machine
 * sleeps: both read it, and Start wakes it. Resolved, the screen is gone with the machine.
 */
import { execFileSync } from 'node:child_process'
import { doesWhatIsWritten } from '../../cloud-runner/src/__tests__/helpers/does-what-is-written.ts'
import { autoModeVerdict, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { loadUntilShown, rescueCutLoads } from './support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, gate, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { button, click, NARROW, panel, picture, recordScreen, sent, shot, TILL, toolResults, turnOff, turnOn, WIDE } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const MACHINES = 'cloud.thread_machines'
const inside = (workspaceId: string, script: string): string => execFileSync('docker', ['exec', '--user', '10001:10001', containerOf(workspaceId), 'bash', '-c', script], { encoding: 'utf8' }).trim()
/** What the till wrote on that machine, wherever its checkout is. */
const tillOf = (machineId: string): string[] => inside(machineId, 'find /data -name till.log -exec cat {} + 2> /dev/null || true').split('\n').filter(Boolean)
const placeIn = (lines: string[], name: string) => {
  const [x, y] = lines.filter(line => line.startsWith(`at ${name} `)).at(-1)!.split(' ').slice(2).map(Number)
  return { x: x!, y: y! }
}

test.describe('the screen of a thread on a machine of its own', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.use({ actionTimeout: 20_000 })

  test.beforeEach(async ({ consoleGuard, org }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    await setFlag(MACHINES, '--enabled', 'true', '--allow-org', org.slug)
    await turnOn(org)
  })
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    await turnOff(org)
    await setFlag(MACHINES, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test('is watched beside its chat, taken over and given back; the workspace\'s is another; it sleeps, wakes and goes with its machine; a viewer only watches @slow', async ({ page, browser, org, fakeGithub, scriptedModel, signInAs, addMember }) => {
    test.setTimeout(900_000)
    const [watched, taken] = [gate(), gate()]
    const steps: string[] = []
    const model = await scriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who !== 'thread' || !JSON.stringify(body).includes('SELL TEA')) return doesWhatIsWritten(body)
      const tool = (name: RegExp) => offeredToolName(body, name)
      const [screen, bash, server] = [tool(/(^|_)computer_use$/), tool(/^bash$/i), tool(/(^|_)dev_server$/)]
      if (!screen || !bash || !server) return { content: `It lacks ${[!screen && 'computer_use', !bash && 'bash', !server && 'dev_server'].filter(Boolean).join(', ')}.` }
      const used = toolResults(body as never, screen)
      steps.splice(0, steps.length, ...used);
      const ran = toolResults(body as never, bash)
      const use = (args: Record<string, unknown>) => ({ toolCalls: [{ name: screen, arguments: args }] })
      if (!toolResults(body as never, server).length) return { toolCalls: [{ name: server, arguments: { action: 'start', command: 'python3 till.py' } }] }
      if (!ran.length) return { toolCalls: [{ name: bash, arguments: { command: 'sleep 3; tail -n 4 till.log' } }], holdUntil: watched.promise }
      const at = /at text (\d+) (\d+)/.exec(ran.join('\n'))
      if (!used.length) return use({ action: 'list_apps' })
      if (used.length === 1) return use({ action: 'screenshot', app: 'Till' })
      const click = use({ action: 'click', x: Number(at?.[1]), y: Number(at?.[2]), target: 'the item' })
      if (used.length === 2) return { ...click, holdUntil: taken.promise }
      // Refused, because a person had the screen: it looks again first
      if (used.length === 3) return use({ action: 'screenshot', app: 'Till' })
      const report = tool(/report_to_project$/)
      if (report && !toolResults(body as never, report).length) return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The till sells tea.', did: 'It sold tea.' } }] }
      return { content: 'The till sells tea.' }
    }, { reply: 'Ready.' })

    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    await page.setViewportSize(WIDE)
    const log = await recordScreen(page)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: { ...model, seesImages: true } }, { files: { 'till.py': TILL }, resourceClass: 'medium' })
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: viewerId }, body: { role: 'viewer' } }))
    const address = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
    await startThreadsWithoutAsking(page, route)
    // A thread asks nobody while it works: what it may use on the screen is on the owner's list
    await page.evaluate(() => (window as unknown as { electronAPI: { setComputerUseSettings(patch: { allowedApps: string[] }): Promise<unknown> } }).electronAPI.setComputerUseSettings({ allowedApps: ['Till'] }))
    await page.getByTestId('project-name-menu').click()
    await page.getByTestId('project-menu-settings').click()
    const select = page.getByTestId('project-settings-works-on').getByRole('button', { name: en('projectSettings.worksOn.label') })
    await select.click()
    const medium = en('threads.worksOn.own').replace('{{size}}', en('threads.machine.size.medium'))
    await page.getByRole('button', { name: medium }).and(page.locator('[aria-pressed]')).click()
    await expect(select).toContainText(medium)
    await expect(page.getByRole('button', { name: medium }).and(page.locator('[aria-pressed]'))).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('project-settings-dialog')).toHaveCount(0)

    const title = 'Sell tea'
    await page.getByTestId('project-chat-input').fill(`Please.\nSTART ${title} :: SELL TEA`)
    await page.getByTestId('project-chat-input').press('Enter')
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'working', { timeout: 240_000 })
    await threadCard(page, title).getByText(title, { exact: true }).first().click()
    const pane = page.getByTestId('thread-pane')
    await expect(pane.getByTestId('thread-chat')).toBeVisible({ timeout: 60_000 })
    await expect(panel(page)).toHaveCount(0)
    const machine = async () => (await asOwner(org, async client => (await client.call('threadMachines.list', { params: { orgId: org.id, workspaceId: workspace.id } })).items))[0]!
    const { id } = await machine()
    expect(id).not.toBe(workspace.id)

    // The agent begins to use the screen of its machine: the panel beside its chat opens by itself
    watched.open()
    await expect.poll(() => steps.length, { timeout: 120_000 }).toBe(2)
    await expect(panel(page)).toBeVisible()
    await expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
    const line = panel(page).locator('[data-screen-line]')
    await expect(line).toContainText('Till')
    await expect(line).toContainText(en('cloud.screen.thread.itsMachine'))
    await expect(panel(page).locator('[data-screen-driver="agent"]')).toBeVisible()
    await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
    await shot(page, 'thread-screen-agent')
    // Its button stands on the machine's card, whose words have room beside it
    const words = (of: string) => pane.locator(`[data-thread-machine] ${of}`).first().evaluate((one) => { const range = document.createRange(); range.selectNodeContents(one); const { left, right, top, bottom } = range.getBoundingClientRect(); return { left, right, top, bottom } })
    const [name, size] = [await words('h3'), await words('[data-thread-machine-size]')]
    expect(name.right <= size.left || name.bottom <= size.top, JSON.stringify({ name, size })).toBe(true)
    // The workspace has one of its own, on which nothing is
    const ofWorkspace = () => page.evaluate(() => (window as unknown as { electronAPI: { screen: { state(): Promise<{ status: string; programs: string[]; threadId?: string }> } } }).electronAPI.screen.state())
    const { status, programs, threadId } = await ofWorkspace()
    expect([status, programs, threadId]).toEqual(['ready', [], undefined])
    expect(tillOf(workspace.id)).toEqual([])

    // A viewer sees the same picture, and no way to touch it
    const context = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: WIDE })
    try {
      const viewer = await context.newPage()
      rescueCutLoads(viewer)
      await signInAs(viewer, 'viewer@acme.test')
      await loadUntilShown(viewer, () => viewer.goto(address), threadCard(viewer, title), { timeout: 120_000 })
      await threadCard(viewer, title).getByText(title, { exact: true }).first().click()
      await expect(viewer.getByTestId('thread-pane').getByTestId('thread-chat')).toBeVisible({ timeout: 60_000 })
      // The panel opened for those who were there when the agent began: whoever comes later opens it from the machine's card
      const shows = (of: typeof page) => of.getByTestId('thread-pane').locator('[data-thread-machine-screen]')
      await expect(panel(viewer)).toHaveCount(0)
      await expect(shows(viewer)).toHaveAccessibleName(en('cloud.screen.name'))
      await expect(shows(viewer)).toHaveAttribute('aria-pressed', 'false')
      await shows(viewer).focus()
      await viewer.keyboard.press('Enter')
      await expect(shows(viewer)).toHaveAttribute('aria-pressed', 'true')
      await expect(shows(page)).toHaveAttribute('aria-pressed', 'true')
      await expect(picture(viewer)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
      await expect(panel(viewer).locator('[data-screen-line]')).toContainText('Till')
      for (const key of ['cloud.screen.takeOver', 'cloud.screen.more', 'cloud.screen.copyText']) await expect(button(viewer, key), key).toHaveCount(0)

      // The owner hides it and shows it again, and the viewer goes on watching
      await shows(page).click()
      await expect(panel(page)).toHaveCount(0)
      await expect(shows(page)).toHaveAttribute('aria-pressed', 'false')
      await shows(page).click()
      await expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
      await expect(picture(viewer)).toHaveAttribute('data-live-state', 'live')

      // The person takes it: the keys go to the thread's machine, and its agent waits
      await button(page, 'cloud.screen.takeOver').click()
      await expect(panel(page).getByText(en('cloud.screen.agentWaits'))).toBeVisible()
      await expect(panel(viewer).locator('[data-screen-driver="member"]')).toBeVisible()
      taken.open()
      const places = tillOf(id)
      await click(page, placeIn(places, 'text'))
      await page.keyboard.type('Green tea')
      await click(page, placeIn(places, 'button'))
      await expect.poll(() => tillOf(id).at(-1)).toBe('sold Green tea')
      expect(sent(log, 'screen:input')).toBeGreaterThan(0)
      await shot(page, 'thread-screen-person')
      expect(steps).toHaveLength(2)
      await button(page, 'cloud.screen.giveBack').click()
      await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
      expect(steps[2]).toMatch(/A person had the screen since your last action/)

      // Its machine sleeps: both read it at once, and only who may wakes it
      await asOwner(org, client => client.call('threadMachines.stop', { params: { orgId: org.id, workspaceId: workspace.id, machineId: id } }))
      const message = (of: typeof page) => panel(of).locator('[data-screen-message]')
      await expect(message(page)).toContainText(en('cloud.screen.thread.asleep'), { timeout: 60_000 })
      await expect(message(page)).toContainText(en('cloud.screen.thread.asleepHint'))
      await expect(message(viewer)).toContainText(en('cloud.screen.thread.asleepHintViewer'), { timeout: 30_000 })
      await expect(button(viewer, 'cloud.screen.start')).toHaveCount(0)
      await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
      await shot(page, 'thread-screen-asleep')
      await shot(viewer, 'thread-screen-asleep-viewer')
      expect((await ofWorkspace()).status).toBe('ready')

      await button(page, 'cloud.screen.start').click()
      await expect(message(page)).toContainText(en('cloud.screen.thread.wakes'))
      await expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 180_000 })
      await expect(panel(page)).toContainText(en('cloud.screen.noProgram'))
      await expect(picture(viewer)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
      expect((await ofWorkspace()).status).toBe('ready')
      await page.setViewportSize(NARROW)
      await expect(panel(page)).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(NARROW.width)
      await shot(page, 'thread-screen-narrow')
      await page.setViewportSize(WIDE)
    } finally {
      await context.close()
    }

    // Resolved, its machine goes, and nothing starts one for a look
    await pane.getByTestId('thread-resolve').click()
    await expect(panel(page).locator('[data-screen-message]')).toContainText(en('cloud.screen.thread.gone'), { timeout: 60_000 })
    await expect(button(page, 'cloud.screen.start')).toHaveCount(0)
    await expect(page.locator('[data-thread-machine-screen]')).toHaveCount(0)
    await shot(page, 'thread-screen-gone')
  })
})
