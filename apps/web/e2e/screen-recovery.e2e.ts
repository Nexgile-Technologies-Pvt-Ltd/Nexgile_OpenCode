/**
 * MCH-7: the workspace's screen when something breaks, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`): a
 * connection that is away for a minute, a program and an X server that end by themselves, a runner that is killed, and a workspace that
 * slept. Each time the panel says what is, nothing that was typed comes twice, and the till runs again after one command. Also the panel
 * with the keyboard alone, in a page at 200 %.
 */
import { spawnSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { OFFLINE_ERRORS } from './support/guards.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { button, click, inTerminal, openScreen, panel, picture, placeOf, readyWorkspace, sent, shot, tillLog, turnOff, turnOn, WIDE } from './support/screen.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, deleteWorkspaces, runnerCall } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

test.beforeEach(({ org }) => turnOn(org))
test.afterEach(async ({ org }) => {
  await turnOff(org)
  await deleteWorkspaces(org)
})

function docker(...args: string[]): string {
  const { status, stdout, stderr } = spawnSync('docker', args, { encoding: 'utf8' })
  if (status !== 0) throw new Error(`docker ${args[0]} answered ${status}: ${stderr.slice(0, 300)}`)
  return stdout.trim()
}
const containerOf = (workspaceId: string) => docker('ps', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`, '--filter', 'name=^nexgile-runner-')

const live = (page: Page) => expect(picture(page)).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
/** Starts the till and waits until it is there: how often it was opened by now. */
async function openTill(page: Page, folder: string): Promise<void> {
  const opened = async () => (await tillLog(page, folder)).filter(line => line === 'open').length
  const before = await opened()
  await inTerminal(page, 'python3 till.py &')
  await expect.poll(opened, { timeout: 30_000 }).toBe(before + 1)
  await live(page)
}
const lastLine = async (page: Page, folder: string) => (await tillLog(page, folder)).at(-1)

test('a connection that is away for a minute, a screen that breaks, a runner that is killed and a workspace that slept: the panel says it, and the till opens again', async ({ page, org, fakeGithub, fakeModel, signInAs, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(CONNECTION_LOST)
  consoleGuard.allow(OFFLINE_ERRORS)
  const { target, folder, log } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel })
  await openScreen(page)
  await openTill(page, folder)

  // Away for a minute while a person drives: nothing is sent, and what they typed meanwhile never arrives
  const where = { text: await placeOf(page, folder, 'text'), button: await placeOf(page, folder, 'button') }
  await button(page, 'cloud.screen.takeOver').click()
  await expect(picture(page)).toHaveAttribute('data-interactive', '')
  await click(page, where.text)
  await page.keyboard.type('Tea')
  await click(page, where.button)
  await expect.poll(() => lastLine(page, folder)).toBe('sold Tea')
  await page.context().setOffline(true)
  await log.sockets.closeOpen(4000)
  await expect(picture(page)).toContainText(en('cloud.screen.reconnecting'))
  await shot(page, 'away')
  const inputs = sent(log, 'screen:input')
  await page.mouse.move(700, 500)
  await page.keyboard.type('zz')
  await holds(() => sent(log, 'screen:input'), inputs, 60_000, 'input while the connection is away')
  await page.context().setOffline(false)
  await live(page)
  await expect(panel(page).locator('[data-screen-driver="you"]')).toBeVisible()
  await click(page, where.text)
  await page.keyboard.press('End')
  await page.keyboard.type(' and cake')
  await click(page, where.button)
  await expect.poll(() => lastLine(page, folder)).toBe('sold Tea and cake')
  expect((await tillLog(page, folder)).filter(line => line.startsWith('sold'))).toEqual(['sold Tea', 'sold Tea and cake'])

  // The program ends by itself: the screen stays, and says that nothing is on it
  const container = containerOf(target.workspaceId)
  const kill = (name: string) => docker('exec', container, 'sh', '-c', `for d in /proc/[0-9]*; do tr '\\0' ' ' < $d/cmdline 2> /dev/null | grep -q '^${name}' && kill -9 \${d#/proc/}; done; true`)
  kill('python3 till.py')
  await expect(panel(page).locator('[data-screen-line]')).toContainText(en('cloud.screen.noProgram'))
  await openTill(page, folder)

  // The X server breaks: the panel says so, and the screen begins anew
  kill('Xvfb :0')
  await expect(panel(page).locator('[data-screen-message]')).toContainText(en('cloud.screen.ended.failed'))
  await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
  await shot(page, 'broken')
  await button(page, 'cloud.screen.start').click()
  await live(page)
  await expect(panel(page).locator('[data-screen-driver="nobody"]')).toBeVisible()
  await openTill(page, folder)

  // The runner is killed: the workspace starts again by itself or with one press, and the screen is there, empty
  docker('kill', container)
  await expect(picture(page)).toHaveCount(0, { timeout: 120_000 })
  await shot(page, 'killed')
  const start = page.getByRole('button', { name: en('cloud.agents.action.start'), exact: true })
  await expect(async () => {
    if (await start.count() > 0) await start.click()
    await expect(panel(page).locator('[data-screen-message]')).toContainText(en('cloud.screen.empty'), { timeout: 5_000 })
  }).toPass({ timeout: 180_000 })
  expect(containerOf(target.workspaceId)).not.toBe(container)
  await openTill(page, folder)

  // The workspace slept: awake again it has its files, and an empty screen
  const address = page.url()
  await page.goto('about:blank')
  const state = () => asOwner(org, async client => (await client.call('workspaces.get', { params: target })).workspace.state)
  await asOwner(org, client => client.call('workspaces.stop', { params: target }))
  await expect.poll(state, { timeout: 120_000 }).toBe('stopped')
  await page.goto(address)
  await openScreenAgain(page)
  await openTill(page, folder)
  await shot(page, 'awake')

  // Somebody of another organisation gets nothing of it
  const context = await page.context().browser()!.newContext()
  try {
    const grace = await context.newPage()
    await signInAs(grace, 'owner@globex.test')
    expect((await runnerCall(grace, target, 'screen:state')).kind).not.toBe('result')
  } finally {
    await context.close()
  }
})

/** The panel after a load: it opens on what it showed last, once the workspace is awake. */
async function openScreenAgain(page: Page): Promise<void> {
  await expect(async () => {
    if (await panel(page).count() === 0) await openScreen(page)
    await expect(panel(page).locator('[data-screen-message]')).toContainText(en('cloud.screen.empty'), { timeout: 5_000 })
  }).toPass({ timeout: 240_000 })
}

test('with the keyboard alone, in a page at 200 %: take over, type, leave the picture and give back', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(300_000)
  const { folder } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel })
  await openScreen(page)
  await openTill(page, folder)
  // What a window of 1440 x 900 leaves of the page at 200 %
  await page.setViewportSize({ width: WIDE.width / 2, height: WIDE.height / 2 })
  await expect(picture(page)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'nothing sticks out to the side').toBe(true)

  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')
  /** Presses Tab until the focus is on it, as a person does who has no mouse. */
  const tabTo = async (name: string) => {
    for (let presses = 0; presses < 60; presses++) {
      if ((await focused()).trim().startsWith(name)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab never came to "${name}"; it is on "${await focused()}"`)
  }
  await panel(page).getByRole('radio', { name: en('cloud.screen.screenView') }).focus()
  await tabTo(en('cloud.screen.takeOver'))
  await page.keyboard.press('Enter')
  await expect(picture(page)).toHaveAttribute('data-interactive', '')
  await tabTo(en('cloud.screen.viewLabel', { name: '' }).trim())
  // The till's own order: its text has the first Tab
  await page.keyboard.press('Tab')
  await page.keyboard.type('Tea')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect.poll(() => lastLine(page, folder)).toBe('sold Tea')
  await shot(page, 'at-200-per-cent')
  await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await tabTo(en('cloud.screen.giveBack'))
  await page.keyboard.press('Enter')
  await expect(picture(page)).not.toHaveAttribute('data-interactive', '')
})
