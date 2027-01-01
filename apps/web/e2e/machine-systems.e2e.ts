/**
 * MCH-11's machines with Windows and macOS (docs/cloud/own-machines-windows-macos.md) in the browser, with the platform's answers put in: no computer with either stands here.
 * What they really do is tested on such computers of GitHub (`.github/workflows/machine-systems.yml`).
 *
 * The page of the machines says what keeps nothing apart before it shows a command, and what a Mac still waits for; a new workspace is asked for its system only where there is
 * a machine for it, and then shows only what fits.
 */
import type { MachineSystem, WorkspacePlaces } from '@nexgile/platform-client'
import { id, key, machine as machineOf } from '../src/settings/__tests__/machines-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { ago, answerWith, FLAG, m, machinesPage, picture, place, placesAre, placeSelect, refuse, row } from './support/machines-page.ts'
import { en } from './support/session-checks.ts'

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
