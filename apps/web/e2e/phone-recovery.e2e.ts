/**
 * MCH-8: the phones of a workspace when something breaks, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`) and its made-up phones: a
 * connection that is away for a minute, an emulator that hangs and one that ends by itself, a runner that is killed, a workspace that slept, and the switch and
 * the licence that go while a phone runs. Each time the panel says what is, nothing that was typed comes twice, and the app is there again with what it kept.
 * Also the panel with the keyboard alone, in a page at 200 %.
 */
import { spawnSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { APP, button, isLive, message, openPhones, panel, part, phoneWorkspace, picture, readFile, screenOf, sent, setLicence, shot, start, touch, turnOff, turnOn, WATCH } from './support/workspace-phone.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { inTerminal, WIDE } from './support/screen.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.describe.configure({ mode: 'parallel' })
test.use({ actionTimeout: 20_000 })

test.beforeEach(async ({ org }) => {
  await turnOn(org)
  await setLicence(org, true)
})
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
/** To the program of a phone, inside the container; without its name to those of all. */
const signal = (container: string, name: string, phone = '') =>
  docker('exec', container, 'sh', '-c', `for d in /proc/[0-9]*; do tr '\\0' ' ' < $d/cmdline 2> /dev/null | grep -q '^[^ ]*node [^ ]*/emulator\\.mjs .*-avd ${phone}' && kill -${name} \${d#/proc/}; done; true`)

/** Starts Android 15 as a person does, and the app on it when it is installed already. */
async function startPhone(page: Page): Promise<void> {
  await expect(start(page, 'Android 15')).toBeVisible({ timeout: 60_000 })
  await start(page, 'Android 15').click()
  await isLive(page)
}

async function installNotes(page: Page, folder: string): Promise<void> {
  await inTerminal(page, `sh build.sh && adb install build/notes.apk > installed.txt 2>&1; adb shell am start -n ${APP}/.MainActivity; ${WATCH}`)
  await expect.poll(() => readFile(page, `${folder}/installed.txt`), { timeout: 30_000 }).toContain('Success')
  await part(page, folder, 'sign_in')
}

const openNotes = (page: Page) => inTerminal(page, `rm -f screen.xml; adb shell am start -n ${APP}/.MainActivity; ${WATCH}`)

test('a connection that is away for a minute, an emulator that breaks, a runner that is killed and a workspace that slept: the panel says it, and the app is there again with what it kept', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(CONNECTION_LOST)
  consoleGuard.allow(/ERR_INTERNET_DISCONNECTED/)
  const { target, folder, log } = await phoneWorkspace(page, org, { fakeGithub, model: fakeModel })
  await openPhones(page)
  await startPhone(page)
  await installNotes(page, folder)

  // Away for a minute while a person drives: nothing is sent, and what they typed meanwhile never arrives
  await button(page, 'cloud.screen.takeOver').click()
  await expect(picture(page)).toHaveAttribute('data-interactive', '')
  await touch(page, (await part(page, folder, 'email')).middle)
  await page.keyboard.type('mia')
  await expect.poll(async () => (await part(page, folder, 'email')).text).toBe('mia')
  await page.context().setOffline(true)
  await log.sockets.closeOpen(4000)
  await expect(picture(page)).toContainText(en('cloud.phone.reconnecting'))
  await shot(page, 'phone-away')
  const inputs = sent(log, 'phone:input')
  await page.keyboard.type('zz')
  await holds(() => sent(log, 'phone:input'), inputs, 60_000, 'input while the connection is away')
  await page.context().setOffline(false)
  await isLive(page)
  await expect(panel(page).locator('[data-phone-driver="you"]')).toBeVisible()
  await touch(page, (await part(page, folder, 'email')).middle)
  await page.keyboard.type('@notes.test')
  await expect.poll(async () => (await part(page, folder, 'email')).text, { timeout: 20_000 }).toBe('mia@notes.test')
  await touch(page, (await part(page, folder, 'password')).middle)
  await page.keyboard.type('notes-2026')
  await touch(page, (await part(page, folder, 'sign_in')).middle)
  await touch(page, (await part(page, folder, 'add')).middle)
  await touch(page, (await part(page, folder, 'title')).middle)
  await page.keyboard.type('Milk')
  await touch(page, (await part(page, folder, 'save')).middle)
  const notes = async () => (await screenOf(page, folder)).filter(({ id }) => id === 'note').map(({ text }) => text)
  await expect.poll(notes).toContain('Milk')

  // The emulator breaks: the panel says so, and the next one has the app and its note
  const container = containerOf(target.workspaceId)
  signal(container, 'KILL')
  await expect(message(page)).toContainText(en('cloud.phone.ended.failed'), { timeout: 30_000 })
  await expectNoSeriousViolations(page, { include: '[data-phone-panel]' })
  await shot(page, 'phone-broken')
  await startPhone(page)
  await expect(panel(page).locator('[data-phone-driver="nobody"]')).toBeVisible()
  await openNotes(page)
  await expect.poll(notes, { timeout: 30_000 }).toEqual(['Milk', 'Shopping list', 'Call the plumber', 'Ideas for spring'])

  // It hangs: after a time it is ended, and the panel says why
  signal(container, 'STOP')
  await expect(message(page)).toContainText(en('cloud.phone.ended.hung'), { timeout: 180_000 })
  await shot(page, 'phone-hung')
  await startPhone(page)

  // The runner is killed: the workspace starts again by itself or with one press, and a phone too, with its app
  docker('kill', container)
  await expect(picture(page)).toHaveCount(0, { timeout: 120_000 })
  const startAgain = page.getByRole('button', { name: en('cloud.agents.action.start'), exact: true })
  await expect(async () => {
    if (await startAgain.count() > 0) await startAgain.click()
    await expect(message(page)).toContainText(en('cloud.phone.empty'), { timeout: 5_000 })
  }).toPass({ timeout: 180_000 })
  expect(containerOf(target.workspaceId)).not.toBe(container)
  await startPhone(page)
  await openNotes(page)
  await expect.poll(notes, { timeout: 30_000 }).toEqual(['Milk', 'Shopping list', 'Call the plumber', 'Ideas for spring'])

  // The workspace slept: awake again there is no phone, and the next one has all of it
  const address = page.url()
  await page.goto('about:blank')
  const state = () => asOwner(org, async client => (await client.call('workspaces.get', { params: target })).workspace.state)
  await asOwner(org, client => client.call('workspaces.stop', { params: target }))
  await expect.poll(state, { timeout: 120_000 }).toBe('stopped')
  await page.goto(address)
  await expect(async () => {
    if (await panel(page).count() === 0) await openPhones(page)
    await expect(message(page)).toContainText(en('cloud.phone.empty'), { timeout: 5_000 })
  }).toPass({ timeout: 240_000 })
  await startPhone(page)
  await openNotes(page)
  await expect.poll(notes, { timeout: 30_000 }).toContain('Milk')
  await shot(page, 'phone-awake')
})

test('of two phones one breaks and the other goes on; the licence that is taken back and the switch that goes off end what runs, within a minute', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(420_000)
  const { target } = await phoneWorkspace(page, org, { fakeGithub, model: fakeModel })
  await openPhones(page)
  await startPhone(page)
  await button(page, 'cloud.phone.more').click()
  await page.getByRole('menuitem', { name: en('cloud.phone.startSecond', { system: 'Android 11' }) }).click()
  await expect(panel(page).getByRole('heading', { name: en('cloud.phone.title', { system: 'Android 11' }) })).toBeVisible({ timeout: 60_000 })
  await isLive(page)
  signal(containerOf(target.workspaceId), 'KILL', 'phone-2-')
  await expect(message(page)).toContainText(en('cloud.phone.otherBroke'), { timeout: 30_000 })
  await expect(panel(page).getByRole('heading', { name: en('cloud.phone.title', { system: 'Android 15' }) })).toBeVisible()
  await isLive(page)
  await setLicence(org, false)
  await expect(message(page)).toContainText(en('cloud.phone.licence'), { timeout: 90_000 })
  await setLicence(org, true)
  await startPhone(page)
  await turnOff(org)
  await expect(panel(page)).toHaveCount(0, { timeout: 90_000 })
  await expect(page.locator('[data-dock-views]')).toHaveCount(0)
  await turnOn(org)
  await openPhones(page).catch(() => undefined)
  await expect(async () => {
    if (await panel(page).count() === 0) await openPhones(page)
    await expect(start(page, 'Android 15')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 90_000 })
})

test('with the keyboard alone, in a page at 200 %: start, take over, press the buttons, type, leave the picture and give back', async ({ page, org, fakeGithub, fakeModel }) => {
  test.setTimeout(300_000)
  const { folder } = await phoneWorkspace(page, org, { fakeGithub, model: fakeModel })
  await openPhones(page)
  // What a window of 1440 x 900 leaves of the page at 200 %
  const half = { width: WIDE.width / 2, height: WIDE.height / 2 }
  await page.setViewportSize(half)
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '')
  /** Presses Tab until the focus is on it, as a person does who has no mouse. */
  const tabTo = async (name: string) => {
    for (let presses = 0; presses < 60; presses++) {
      if ((await focused()).trim().startsWith(name)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab never came to "${name}"; it is on "${await focused()}"`)
  }
  const choose = () => panel(page).getByRole('radio', { name: en('cloud.phone.name') }).focus()
  await expect(start(page, 'Android 15')).toBeVisible({ timeout: 60_000 })
  await choose()
  await tabTo(en('cloud.phone.start', { system: 'Android 15' }))
  await page.keyboard.press('Enter')
  await isLive(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'nothing sticks out to the side').toBe(true)
  // Only to install the app: a page of this size has no terminal in its header
  await page.setViewportSize(WIDE)
  await installNotes(page, folder)
  await page.setViewportSize(half)
  await choose()
  await tabTo(en('cloud.screen.takeOver'))
  await page.keyboard.press('Enter')
  await expect(picture(page)).toHaveAttribute('data-interactive', '')
  await tabTo(en('cloud.phone.viewLabel', { name: '' }).trim())
  // The app's own order: its first field has the first Tab
  await page.keyboard.press('Tab')
  await page.keyboard.type('mia')
  await expect.poll(async () => (await part(page, folder, 'email')).text).toBe('mia')
  await shot(page, 'phone-at-200-per-cent')
  await expectNoSeriousViolations(page, { include: '[data-phone-panel]' })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await tabTo(en('cloud.phone.dark'))
  await page.keyboard.press('Space')
  await expect(button(page, 'cloud.phone.dark')).toHaveAttribute('aria-pressed', 'true')
  expect((await focused()).trim()).toBe(en('cloud.phone.dark'))
  await choose()
  await tabTo(en('cloud.screen.giveBack'))
  await page.keyboard.press('Enter')
  await expect(picture(page)).not.toHaveAttribute('data-interactive', '')
})
