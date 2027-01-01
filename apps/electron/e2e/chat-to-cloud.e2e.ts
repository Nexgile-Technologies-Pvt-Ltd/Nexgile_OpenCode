/**
 * CLI-5 (#2374) in the desktop app: a chat goes on in the cloud. Against a made-up Nexgile Cloud that takes the real routes
 * (support/moves-cloud.ts), with a real folder, real Git and the fake model. The way into a real workspace container is
 * `apps/web/e2e/chat-moves.e2e.ts`.
 *
 * - Without the switch, signed out, or in a chat without a word there is no button and no entry in the menu.
 * - The panel says what goes along and what stays, asks about a key, and sends only after that. Nothing is pushed and the
 *   folder stays as it is.
 * - The app is killed while it sends, and goes on after its start: the chat is there once.
 * - A workspace that is made in the browser is chosen as soon as it is there.
 */
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import { sendPrompt, startNewSession } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { actionsMenu, button, filesWith, KEY, openWorkspace, panel, picture, says, signedInWithShop, signIn } from './support/move-shop'
import { startMovesCloud, type ServedMovesCloud } from './support/moves-cloud'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

test.skip(process.platform !== 'linux', 'Linux only, like work-items.e2e.ts')

let cloud: ServedMovesCloud
let llm: FakeLlmServer

test.beforeEach(async () => {
  cloud = await startMovesCloud()
  llm = await startFakeLlmServer({ reply: 'Changed total.ts. The tests need about 20 minutes.' })
})

test.afterEach(async () => {
  await llm.close()
  await cloud.close()
})

test('says what goes along, asks about the key, sends the chat, and shows where it went on', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, folder, app, browser } = await signedInWithShop(launch, { home: profile.home, cloud, llm })
  const before = says(folder)

  // In the menu of the chat, and in its title row
  await actionsMenu(window)
  await window.getByRole('menuitem', { name: 'Go on in the cloud' }).click()
  await expect(panel(window)).toBeVisible()
  await expect(panel(window)).toBeFocused()
  const along = window.getByTestId('chat-to-cloud-along')
  await expect(along).toContainText('Branch voucher, 2 commits that are not pushed')
  await expect(along).toContainText('3 changed files')
  await expect(along).toContainText('.env, node_modules: ignored files stay here')
  await expect(along).toContainText('A key in test/pay.ts:4')
  await expect(panel(window).getByTestId('chat-to-cloud-where')).toContainText('shop-demo, at Acme Dev · has this repository')
  await expect(panel(window)).toContainText('Nothing is pushed to the Git host.')
  await expect(panel(window).getByTestId('chat-to-cloud-size')).toHaveText(/^\d.*(B|KB)$/)
  await picture(window, 'panel')
  const violations = (await scanAccessibility(window, '[data-testid="chat-to-cloud"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
  // Looking sent nothing of the chat
  expect(cloud.moves.asked.every(({ path }) => path.endsWith('/targets'))).toBe(true)

  // Not before the person decided
  const send = window.getByTestId('chat-to-cloud-send')
  await expect(send).toBeDisabled()
  await expect(panel(window)).toContainText('Decide about the key first.')
  await panel(window).getByRole('button', { name: 'Leave it out' }).click()
  await expect(send).toBeEnabled()
  cloud.moves.isTaking = true
  await send.click()
  await expect(window.getByTestId('chat-to-cloud-steps')).toHaveAttribute('data-step', 'taking', { timeout: 60_000 })
  await expect(button(window)).toHaveAccessibleName('On its way to the cloud')
  await picture(window, 'on-its-way')
  cloud.moves.isTaking = false
  await expect(panel(window)).toContainText('The chat goes on in shop-demo, at Acme Dev', { timeout: 60_000 })
  await picture(window, 'there')

  // What arrived holds the work and not the key; here everything is as before
  const file = cloud.moves.file()
  expect(file.includes(KEY)).toBe(false)
  expect(file.includes('Voucher, step 2') || file.length > 1_000).toBe(true)
  expect(says(folder)).toBe(before)
  expect(filesWith(join(profile.configDir, 'chat-moves'), [''])).toEqual([])

  // The chat stays, with the place at which it went on
  await panel(window).getByRole('button', { name: 'Close' }).click()
  await expect(panel(window)).toHaveCount(0)
  const card = window.getByTestId('chat-move')
  await expect(card).toContainText(/Went on in the cloud, \d/)
  await picture(window, 'card')
  await card.getByRole('button', { name: 'Open there' }).click()
  const address = `${cloud.address}/o/acme-dev/agents/w/${cloud.moves.workspaces[0]!.id}?route=allSessions%2Fsession%2F261231-brave-otter`
  await expect.poll(() => browser.opened().at(-1)).toBe(address)
  // What is written now comes after it
  await sendPrompt(window, 'And what else?')
  await expect(window.getByRole('paragraph').filter({ hasText: 'The tests need about 20 minutes.' })).toHaveCount(2, { timeout: 60_000 })
  const places = await window.evaluate(() => {
    const top = (element: Element | null | undefined) => element?.getBoundingClientRect().top ?? 0
    const texts = [...globalThis.document.querySelectorAll('[data-focus-zone=chat] *')].filter(one => one.children.length === 0 && one.textContent === 'And what else?')
    return { card: top(globalThis.document.querySelector('[data-testid=chat-move]')), next: top(texts[0]) }
  })
  expect(places.card).toBeLessThan(places.next)
  expect(app.pageErrors).toEqual([])
  const tokens = filesWith(profile.configDir, ['ngat_api_']).filter(path => !path.endsWith('credentials.enc'))
  expect(tokens).toEqual([])
})

test('is not there without the switch, without a sign-in, and in a chat without a word', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  cloud.moves.problems = [{ on: /targets$/, problem: { status: 403, code: 'feature_disabled' }, times: 1_000 }]
  const { window, app } = await signedInWithShop(launch, { home: profile.home, cloud, llm })
  await expect.poll(() => cloud.moves.asked.length).toBeGreaterThan(0)
  const nothing = async () => {
    await expect(button(window)).toHaveCount(0)
    await actionsMenu(window)
    await expect(window.getByRole('menuitem', { name: 'Go on in the cloud' })).toHaveCount(0)
    await window.keyboard.press('Escape')
  }
  await nothing()

  // Turned on in the meantime: it comes without a restart. The answer is asked anew after a sign-in
  cloud.moves.problems = []
  await openSettingsPage(window, 'Account')
  const section = window.getByTestId('cloud-section')
  await section.getByTestId('cloud-sign-out-account').click()
  await expect(section.getByTestId('cloud-sign-in')).toBeVisible()
  await closeSettings(window)
  await nothing()
  await signIn(window)
  await expect(button(window)).toBeVisible()
  await startNewSession(window)
  await expect(button(window)).toHaveCount(0)
  expect(app.pageErrors).toEqual([])
})

test('goes on after the app was killed while it sent, and the chat is there once', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const first = await signedInWithShop(launch, { home: profile.home, cloud, llm, heavy: 30 })
  await button(first.window).click()
  await panel(first.window).getByRole('button', { name: 'Send it' }).click()
  cloud.moves.takesMs = 700
  await first.window.getByTestId('chat-to-cloud-send').click()
  await expect(first.window.getByTestId('chat-to-cloud-steps')).toHaveAttribute('data-step', 'sending', { timeout: 60_000 })
  await expect.poll(() => cloud.moves.count(/^PUT .* 200$/), { intervals: [50] }).toBeGreaterThan(0)
  await picture(first.window, 'sending')
  const program = first.app.app.process()
  program.kill('SIGKILL')
  await expect.poll(() => program.signalCode ?? program.exitCode).not.toBeNull()
  const parts = cloud.moves.count(/^PUT .* 200$/)
  expect([...cloud.moves.moves.values()].map(({ move }) => move.state)).toEqual(['uploading'])
  cloud.moves.takesMs = 1

  const second = await launch({ env: first.env })
  await expect.poll(() => [...cloud.moves.moves.values()].map(({ move }) => move.state), { timeout: 60_000 }).toEqual(['taken'])
  const { move } = [...cloud.moves.moves.values()][0]!
  expect(cloud.moves.count(/^PUT .* 200$/)).toBeLessThanOrEqual(move.parts + 3)
  expect(parts).toBeLessThan(move.parts)
  expect(cloud.moves.file().includes(KEY) || cloud.moves.file().length > 30 * 1024 * 1024).toBe(true)
  await openWorkspace(second.window)
  // The chat that was open is open again
  await expect(second.window.getByTestId('chat-move')).toHaveCount(1)
  expect(second.pageErrors).toEqual([])
})

test('a workspace that is made in the browser is chosen when it is there; a chat that is stopped leaves nothing', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  cloud.moves.workspaces = []
  const { window, browser, app } = await signedInWithShop(launch, { home: profile.home, cloud, llm })
  await button(window).click()
  await expect(window.getByTestId('chat-to-cloud-where')).toContainText('New workspace at Acme Dev')
  await panel(window).getByRole('button', { name: 'Make the workspace' }).click()
  await expect.poll(() => browser.opened().at(-1)).toBe(`${cloud.address}/o/acme-dev/agents/new?repository=acme%2Fshop%20demo`)
  await expect(panel(window)).toContainText('Waiting for the new workspace')
  await picture(window, 'new-workspace')
  cloud.moves.workspaces = [{ id: '01a2273d-97a2-7000-9e62-918f72541c99', name: 'voucher work', state: 'running', hasRepository: true }]
  await expect(window.getByTestId('chat-to-cloud-where')).toContainText('voucher work, at Acme Dev', { timeout: 20_000 })

  await panel(window).getByRole('button', { name: 'Leave it out' }).click()
  cloud.moves.starting = 1_000
  await window.getByTestId('chat-to-cloud-send').click()
  await expect(window.getByTestId('chat-to-cloud-steps')).toHaveAttribute('data-step', 'waking')
  await panel(window).getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(window.getByTestId('chat-to-cloud-along')).toBeVisible({ timeout: 20_000 })
  expect(cloud.moves.moves.size).toBe(0)
  expect(readdirSync(join(profile.configDir, 'chat-moves'))).toEqual([])
  await expect(window.getByTestId('chat-move')).toHaveCount(0)

  // Without a right to work anywhere the panel says so
  cloud.moves.workspaces = []
  cloud.moves.mayCreate = false
  await panel(window).getByRole('button', { name: 'Close' }).click()
  await button(window).click()
  await expect(panel(window)).toContainText('There is no workspace in which you may work')
  await expect(window.getByTestId('chat-to-cloud-send')).toBeDisabled()
  rmSync(join(profile.home, 'code'), { recursive: true })
  expect(app.pageErrors).toEqual([])
})
