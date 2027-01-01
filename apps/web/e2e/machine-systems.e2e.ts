/**
 * MCH-11's machines with Windows and macOS (docs/cloud/own-machines-windows-macos.md) in the browser, with the platform's answers put in: no computer with either stands here.
 * What they really do is tested on such computers of GitHub (`.github/workflows/machine-systems.yml`).
 *
 * The page of the machines says what keeps nothing apart before it shows a command, and what a Mac still waits for; a new workspace is asked for its system only where there is
 * a machine for it, and then shows only what fits.
 */
import type { Page } from '@playwright/test'
import type { MachineSystem, WorkspacePlaces } from '@nexgile/platform-client'
import type { PhonesState, ScreenState } from '@nexgile/shared/protocol'
import { id, key, machine as machineOf } from '../src/settings/__tests__/machines-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { ago, answerWith, FLAG, m, machinesPage, picture, place, placesAre, placeSelect, refuse, row } from './support/machines-page.ts'
import { RPC } from './support/runner-sockets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { FLAG as SCREEN_FLAG, newChat, openScreen, panel as screenPanel, WIDE } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { FLAG as PHONE_FLAG, openPhones, panel as phonePanel } from './support/workspace-phone.ts'

const KEY = 'NXM-7K2M-94QD-BX3T-0WHP' // gitleaks:allow: a test value, not a secret (OPS-05)
const SIZES = [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]

test.beforeEach(async ({ org }) => setFlag(FLAG, '--allow-org', org.slug))
test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

const facts = machineOf().facts!
const windows = machineOf({
  id: id(2), name: 'win-build-01', system: 'windows', systemVersion: 'Windows Server 2025', isolation: 'none', trustedOnly: true, labels: ['net-framework'],
  facts: { ...facts, tools: ['Visual Studio Build Tools 2026', '.NET SDK 9.0'] },
})
const mac = machineOf({
  id: id(3), name: 'mac-mini-01', system: 'macos', systemVersion: 'macOS 26', isolation: 'none', trustedOnly: true, labels: ['ios'],
  facts: { ...facts, architecture: 'arm64', processors: 12, tools: ['Xcode 26.1'], missingConsents: ['screen', 'control'] },
})

test('the table says what a build finds there, that only trusted people get such a machine, and what a Mac waits for', async ({ page, org }) => {
  await answerWith(page, org, { items: [machineOf({ lastSeenAt: ago(0) }), windows, mac] })
  await page.setViewportSize(SIZES[0]!)
  await page.goto(machinesPage(org))
  await expect(row(page, 'win-build-01')).toContainText('Windows Server 2025 · Visual Studio Build Tools 2026 · .NET SDK 9.0')
  await expect(row(page, 'win-build-01').locator('[data-machine-no-container]')).toHaveText(m('trustedNoContainer'))
  await expect(row(page, 'build-01').filter({ hasText: 'Linux' }).locator('[data-machine-no-container]')).toHaveCount(0)
  await expect(row(page, 'mac-mini-01').locator('[data-machine-state]')).toHaveText('2 consents are missing')
  await expect(page.locator('[data-machines-fit]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await picture(page, 'machine-systems', true)

  // what to do on the Mac stands with the machine, and that nobody can switch the trust off
  await row(page, 'mac-mini-01').locator('[data-machine-screen-steps]').click()
  await expect(page.getByText('Screen & System Audio Recording')).toBeVisible()
  await expect(page.getByText('Privacy & Security, Accessibility')).toBeVisible()
  await expect(page.locator('[data-machine-trusted]')).toBeChecked()
  await expect(page.locator('[data-machine-trusted]')).toBeDisabled()
  await expect(page.getByText(m('people.noContainer'))).toBeVisible()
  await expectNoSeriousViolations(page)
  await picture(page, 'machine-systems-mac', true)

  await page.setViewportSize(SIZES[1]!)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true)
  await expectNoSeriousViolations(page)
  await picture(page, 'machine-systems-phone', true)
})

test('only Linux machines: nothing of the other systems stands on the page', async ({ page, org }) => {
  await answerWith(page, org, { items: [machineOf({ lastSeenAt: ago(0) })] })
  await page.goto(machinesPage(org))
  await expect(row(page, 'build-01')).toBeVisible()
  await expect(page.locator('[data-machines-fit], [data-machine-no-container], [data-machine-screen-steps]')).toHaveCount(0)
})

test('the commands for Windows and macOS come after a yes to what is not kept apart', async ({ page, org }) => {
  await answerWith(page, org, { items: [] }, route => route.fulfill({ status: 201, json: { key: KEY, info: key({ createdAt: ago(0), expiresAt: ago(-60) }) } }))
  await page.goto(machinesPage(org))
  await page.locator('[data-machine-pair]').first().click()
  const commands = page.locator('[data-pair-commands]')
  const accept = page.locator('[data-pair-accept]')
  await expect(commands).toContainText('nexgile-machine-linux-')
  await expect(accept).toHaveCount(0)

  await page.getByRole('tab', { name: m('system.windows') }).click()
  await expect(page.getByText(m('pair.noContainer'))).toBeVisible()
  await expect(commands).toHaveCount(0)
  expect(await page.locator('[data-pair-machine]').innerText(), 'no command, so no key to copy').not.toContain(KEY)
  await expectNoSeriousViolations(page)
  await picture(page, 'machine-systems-asks', true)

  // the keyboard alone
  await accept.focus()
  await page.keyboard.press('Space')
  await expect(commands).toContainText('Invoke-WebRequest "')
  await expect(commands).toContainText(`.\\nexgile-machine.exe pair ${KEY}`)
  await expect(page.getByText(m('pair.asAdministrator'))).toBeVisible()
  await expectNoSeriousViolations(page)
  await picture(page, 'machine-systems-windows', true)

  // the same yes holds for the other one, and Linux never asks
  await page.getByRole('tab', { name: m('system.macos') }).click()
  await expect(commands).toContainText('nexgile-machine-macos-$(uname -m)')
  await page.setViewportSize(SIZES[1]!)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true)
  await expectNoSeriousViolations(page)
})

test('a new workspace for Windows: only the places that fit, and it is asked for with its system', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await page.setViewportSize({ width: 1440, height: 1200 })
  let systems: MachineSystem[] | undefined
  const seen: Array<string | null> = []
  const own = (over: Partial<WorkspacePlaces['items'][number]> = {}) => ({ kind: 'own_machines' as const, problem: null, isUsual: false, cards: [], ...over })
  const cloud = { kind: 'cloud' as const, problem: null, isUsual: true, cards: [] }
  const placesFor = (query: URLSearchParams): WorkspacePlaces => {
    const system = query.get('system')
    seen.push(system)
    return { items: system === 'windows' ? [own({ isUsual: true })] : system === 'macos' ? [own({ problem: 'other_system' })] : [cloud, own()], rule: null, conflict: null, ...(systems ? { systems } : {}) }
  }
  const asked = await placesAre(page, org, placesFor, route => refuse(route, 409, 'conflict', { reason: 'machine_other_system' }))
  const open = async () => {
    await page.goto(`/o/${org.slug}/agents/new`)
    await page.getByRole('checkbox', { name: repositories[0]!.fullName }).check({ timeout: 20_000 })
  }
  const select = page.getByLabel(en('cloud.newWorkspace.system.label'), { exact: true })
  const create = page.getByRole('button', { name: en('cloud.newWorkspace.create') })

  // no machine with another system: nobody is asked
  await open()
  await expect(placeSelect(page)).toBeVisible()
  await expect(select).toHaveCount(0)

  systems = ['linux', 'windows', 'macos']
  await open()
  await expect(select).toHaveValue('linux')
  await expect(select.locator('option')).toHaveText(['Linux', 'Windows', 'macOS'])
  await select.selectOption('windows')
  await expect(page.getByText(en('cloud.newWorkspace.system.noContainer'))).toBeVisible()
  await expect.poll(() => seen.at(-1)).toBe('windows')
  await expect(page.locator('option', { hasText: place('cloud') })).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await picture(page, 'machine-systems-new-workspace', true)
  await create.click()
  await expect.poll(() => asked.length).toBe(1)
  expect(asked[0]).toMatchObject({ system: 'windows' })
  // what the platform refuses stands on the page, and what was chosen stays
  await expect(page.getByText(en('cloud.workspace.machine.refused.otherSystem'))).toBeVisible()
  await expect(select).toHaveValue('windows')

  // a system whose machines do not help now
  await select.selectOption('macos')
  await expect(page.getByText(place('problem.otherSystem'))).toBeVisible()
  await expect(create).toBeDisabled()

  // back to Linux: as without any of this
  await select.selectOption('linux')
  await expect(create).toBeEnabled()
  await create.click()
  await expect.poll(() => asked.length).toBe(2)
  expect(asked[1]).not.toHaveProperty('system')
})

/** The runner's answers about the screen and the phones are those of a company's computer; everything else is what the runner of this stack says. */
async function onOwnSystem(page: Page, answers: { screen: ScreenState; phones: PhonesState }) {
  const asked: Array<{ channel: string; args: unknown[] }> = []
  const pages = new Set<(text: string) => void>()
  const event = (channel: string, ...args: unknown[]) => { for (const send of pages) send(JSON.stringify({ id: crypto.randomUUID(), type: 'event', channel, args })) }
  const frame = await page.evaluate(({ width, height }) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const on = canvas.getContext('2d')!
    on.fillStyle = '#0b5cad'
    on.fillRect(0, 0, width, height)
    on.fillStyle = '#fff'
    on.font = '64px sans-serif'
    on.fillText('Basket', 60, 200)
    return canvas.toDataURL('image/jpeg').split(',')[1]!
  }, { width: 590, height: 1278 })
  const replies: Record<string, (args: unknown[]) => unknown> = {
    'screen:state': () => answers.screen,
    'phone:state': () => answers.phones,
    'phone:start': () => answers.phones,
    'phone:takeover': () => answers.phones,
    'phone:do': () => answers.phones,
    'phone:watch': ([id]) => {
      setTimeout(() => event('phone:frame', id, { seq: 1, data: frame, width: 590, height: 1278, at: Date.now() }), 50)
      return { ok: true, width: 590, height: 1278 }
    },
  }
  await page.routeWebSocket(RPC, (ws) => {
    const runner = ws.connectToServer()
    const send = (text: string) => ws.send(text)
    pages.add(send)
    ws.onClose((code, reason) => {
      pages.delete(send)
      void runner.close({ code, reason })
    })
    runner.onMessage((message) => {
      // what the real runner says of its own screen and phones is not for this page
      if (typeof message === 'string' && /"channel":"(screen|phone):state-changed"/.test(message)) return
      ws.send(message)
    })
    ws.onMessage((message) => {
      const { type, channel = '', id, args = [] } = typeof message === 'string' ? JSON.parse(message) as { type?: string; channel?: string; id?: string; args?: unknown[] } : {}
      if (type !== 'request' || !/^(screen|phone):/.test(channel)) return runner.send(message)
      asked.push({ channel, args })
      ws.send(JSON.stringify({ id, type: 'response', channel, result: replies[channel]?.(args) ?? null }))
    })
  })
  return {
    asked,
    now(next: Partial<typeof answers>) {
      Object.assign(answers, next)
      event('screen:state-changed', answers.screen)
      event('phone:state-changed', answers.phones)
    },
  }
}

test.describe('the panels of a workspace there', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ org }) => {
    for (const flag of [SCREEN_FLAG, PHONE_FLAG]) await setFlag(flag, '--allow-org', org.slug)
  })
  test.afterEach(async ({ org }) => {
    for (const flag of [SCREEN_FLAG, PHONE_FLAG]) await setFlag(flag, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test('the screen of a computer says why it is not there and comes by itself; an iPhone stands where the Android phones are, and what it lacks is grey', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    await page.setViewportSize(WIDE)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, {})
    const size = { width: 1920, height: 1080 }
    const signIn = 'Nobody is signed in at this computer as nexgile-agent.'
    const runner = await onOwnSystem(page, {
      screen: { status: 'not-here', of: 'windows', reason: signIn, size, programs: [] },
      phones: { status: 'not-here', reason: 'The Android emulator runs in workspaces on Linux only.', phones: [] },
    })
    await page.reload()
    await newChat(page)

    await openScreen(page)
    await expect(screenPanel(page)).toContainText(signIn)
    await expectNoSeriousViolations(page, { include: '[data-screen-panel]' })
    await picture(page, 'machine-systems-screen-not-here')
    runner.now({ screen: { status: 'ready', of: 'windows', size, programs: [] } })
    await expect(screenPanel(page)).toContainText(en('cloud.screen.own.empty'))
    await screenPanel(page).getByRole('button', { name: en('cloud.screen.own.start') }).click()
    await expect.poll(() => runner.asked.some(one => one.channel === 'screen:start')).toBe(true)
    await picture(page, 'machine-systems-screen')

    await openPhones(page)
    await expect(phonePanel(page)).toContainText('The Android emulator runs in workspaces on Linux only.')
    await expect(phonePanel(page)).toContainText(en('cloud.phone.notHereHint'))
    // the same panel in a workspace on a Mac
    runner.now({ phones: { status: 'ready', systems: ['iphone'], phones: [] } })
    await expect(phonePanel(page).getByRole('button', { name: en('cloud.phone.start', { system: 'iPhone' }) })).toBeVisible()
    await expect(phonePanel(page)).not.toContainText('Android 15')
    await phonePanel(page).getByRole('button', { name: en('cloud.phone.start', { system: 'iPhone' }) }).click()
    await expect.poll(() => runner.asked.find(one => one.channel === 'phone:start')?.args).toEqual(['iphone'])
    runner.now({ phones: { status: 'ready', systems: ['iphone'], phones: [{ id: 'phone-1', system: 'iphone', status: 'running', size: { width: 590, height: 1278 }, isTurned: false, isDark: false, hasNetwork: true, language: 'en-US', app: 'test.shop' }] } })
    await expect(phonePanel(page).locator('[data-browser-live-view]')).toHaveAttribute('data-live-state', 'live', { timeout: 30_000 })
    for (const [name, why] of [['cloud.phone.back', 'cloud.phone.iphoneNoBack'], ['cloud.phone.noNetwork', 'cloud.phone.iphoneNoNetwork']] as const) {
      const button = phonePanel(page).getByRole('button', { name: en(name), exact: true })
      await expect(button).toHaveAttribute('aria-disabled', 'true')
      await expect(button).toHaveAttribute('title', en(why))
      await button.click({ force: true })
    }
    await phonePanel(page).getByRole('button', { name: en('cloud.phone.home'), exact: true }).click()
    await expect.poll(() => runner.asked.filter(one => one.channel === 'phone:do').map(one => one.args)).toEqual([['phone-1', { do: 'home' }]])
    await expectNoSeriousViolations(page, { include: '[data-phone-panel]' })
    await picture(page, 'machine-systems-iphone')
  })
})
