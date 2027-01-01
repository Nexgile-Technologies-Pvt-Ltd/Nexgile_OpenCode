/**
 * CLI-7 (#2376) in the desktop app: a person lets the cloud use folders of this computer. Against a made-up Nexgile Cloud (`support/folders-cloud.ts`) that asks as
 * chats do; with the real platform, a real workspace and its agent it is `cloud-folders-live.e2e.ts`.
 *
 * - Folders are picked, one for reading only; a home folder and one with keys are refused with a reason. Chats read and write there, and nowhere else.
 * - A command shows whole and runs only after a yes here, each time. A no, and the list of what was done and what was refused.
 * - Stop ends what is under way. After a kill of the app the folders are open again by themselves, until they are stopped in the web app.
 * - An organisation that does not allow it; the time is over; signed out.
 */
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe'
import { fakeBrowser } from './support/fake-browser'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { startFoldersCloud, sha } from './support/folders-cloud'
import { picture, put, signIn } from './support/move-shop'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'

test.skip(process.platform !== 'linux', 'Linux only, like work-items.e2e.ts')

let served: Awaited<ReturnType<typeof startFoldersCloud>>
let llm: FakeLlmServer
test.beforeEach(async () => {
  served = await startFoldersCloud()
  llm = await startFakeLlmServer({ reply: 'Sure.' })
})
test.afterEach(async () => {
  await llm.close()
  await served.close()
  expect(served.cloud.wrong).toEqual([])
})

const card = (window: Page) => window.getByTestId('cloud-section').getByTestId('local-folders')
const form = (window: Page) => window.getByTestId('share-folders')
const question = (window: Page) => window.getByTestId('folder-question')
const picks = (app: ElectronApplication, folder: string) => app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog }, [folder])
const isAccessible = async (window: Page, selector: string): Promise<void> => {
  for (const dark of [true, false]) {
    await window.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
    // the colours of the buttons take a moment to change
    await window.evaluate(() => Promise.all(document.getAnimations().filter((one) => one instanceof CSSTransition).map((one) => one.finished.catch(() => undefined))))
    await expectAccessible(window, selector)
  }
}
const BUDGET = 'What;Euro\nRent;1200\n'

function disk(home: string) {
  const at = (path: string) => join(home, 'Documents', path)
  put(home, 'Documents/Numbers/budget.csv', BUDGET)
  put(home, 'Documents/Letters/letter.txt', 'Dear all\n')
  put(home, 'Documents/diary.txt', 'nobody reads this\n')
  put(home, '.ssh/id', 'the key\n')
  symlinkSync(join(home, 'Documents'), at('Numbers/up'))
  return at
}

async function addFolder(app: ElectronApplication, window: Page, folder: string): Promise<void> {
  await picks(app, folder)
  await window.getByTestId('share-folders-add').click()
}

test('folders are picked, chats work only there, a command runs after a yes here, and Stop ends what is under way', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const at = disk(profile.home)
  const { cloud } = served
  const { window, app } = await launch({ env: { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: served.address } })
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'Account')
  await expect(window.getByTestId('cloud-section').getByTestId('cloud-sign-in')).toBeVisible()
  // Not signed in: there is no cloud that could use a folder
  await expect(card(window)).toHaveCount(0)
  await closeSettings(window)
  await signIn(window)

  await openSettingsPage(window, 'Account')
  await card(window).getByTestId('local-folders-choose').click()
  await expect(form(window)).toBeVisible()
  await expect(form(window).getByRole('button', { name: 'Allow', exact: true })).toBeDisabled()
  for (const [folder, why] of [[profile.home, 'Your whole home folder is too much.'], [join(profile.home, '.ssh'), 'Keys or settings are kept in this folder.'], ['/', 'A whole disk is too much.']] as const) {
    await addFolder(app, window, folder)
    await expect(window.getByTestId('share-folders-problem')).toContainText(why)
  }
  const rows = window.getByTestId('share-folders-folder')
  for (const [i, folder] of ['Letters', 'Numbers'].entries()) {
    await addFolder(app, window, at(folder))
    await expect(rows).toHaveCount(i + 1)
  }
  await expect(window.getByTestId('share-folders-problem')).toHaveCount(0)
  await rows.nth(1).getByRole('combobox').click()
  await window.getByRole('option', { name: 'read and write' }).click()
  await rows.nth(0).getByRole('combobox').click()
  await window.getByRole('option', { name: 'read only' }).click()
  await form(window).getByRole('switch', { name: 'Chats may ask for commands' }).check()
  await isAccessible(window, '[data-testid="share-folders"]')
  await picture(window, 'form')
  await form(window).getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(form(window)).toHaveCount(0)
  await expect(card(window).getByTestId('local-folders-dot')).toHaveAttribute('data-line', 'open')
  // The platform never hears what the folders are called
  expect(cloud.shares.map(({ request: { system, mayWrite, mayRun, hours } }) => ({ system, mayWrite, mayRun, hours }))).toEqual([{ system: 'linux', mayWrite: true, mayRun: true, hours: 24 }])
  expect(JSON.stringify(cloud.shares)).not.toMatch(/Numbers|Letters|Documents/)

  // Reading, and all the ways out
  expect((await cloud.ask({ do: 'read', path: at('Numbers/budget.csv') })).content).toBe(BUDGET)
  expect((await cloud.ask({ do: 'folders' })).said).toMatchObject({ folders: [{ path: at('Letters'), write: false }, { path: at('Numbers'), write: true }], mayRun: true })
  for (const path of [at('diary.txt'), at('Numbers/../diary.txt'), at('Numbers/up/diary.txt'), join(profile.home, '.ssh/id'), at('numbers/budget.csv'), '/etc/passwd']) {
    const came = await cloud.ask({ do: 'read', path })
    expect([path, came.no?.why ?? came.said, came.content]).toEqual([path, expect.stringMatching(/^(outside|not_there)$/), ''])
  }
  expect((await cloud.write(at('Letters/letter.txt'), 'x', sha('Dear all\n'))).no?.why).toBe('read_only')
  expect((await cloud.write(at('Numbers/budget.csv'), 'x', sha('something older'))).no?.why).toBe('changed')
  expect((await cloud.write(at('Numbers/summary.md'), '# 1200\n', null)).said).toMatchObject({ did: 'write', isNew: true })
  expect([readFileSync(at('Numbers/summary.md'), 'utf8'), readFileSync(at('Numbers/budget.csv'), 'utf8'), readFileSync(at('Letters/letter.txt'), 'utf8')]).toEqual(['# 1200\n', BUDGET, 'Dear all\n'])
  await expect(card(window).getByTestId('local-folders-last')).toHaveText('Changed summary.md for “Numbers for Monday”, just now. Only your own chats.')
  await isAccessible(window, '[data-testid="cloud-section"]')
  await picture(window, 'card')

  // A command: whole, in front of everything, and not without a yes
  const command = 'wc -l < budget.csv | tee lines.txt'
  const refused = cloud.ask({ do: 'run', command, folder: at('Numbers'), seconds: 30 })
  await expect(question(window)).toBeVisible()
  await expect(question(window)).toContainText('Run this command on your computer?')
  await expect(question(window)).toContainText(command)
  await expect(question(window)).toContainText('Your chat “Numbers for Monday” in the cloud asks for it. Workspace: office')
  await isAccessible(window, '[data-testid="folder-question"]')
  await picture(window, 'question')
  await window.getByTestId('folder-question-no').click()
  expect(await refused).toMatchObject({ asked: true, no: { why: 'refused' } })
  expect(existsSync(at('Numbers/lines.txt'))).toBe(false)
  const allowed = cloud.ask({ do: 'run', command, folder: at('Numbers'), seconds: 30 })
  await expect(window.getByTestId('folder-question-yes')).toBeEnabled()
  await window.getByTestId('folder-question-yes').click()
  expect(await allowed).toMatchObject({ asked: true, said: { did: 'run', exitCode: 0, output: '2\n' } })
  expect(readFileSync(at('Numbers/lines.txt'), 'utf8')).toBe('2\n')

  await card(window).getByTestId('local-folders-calls').click()
  const list = window.getByTestId('folder-calls')
  await expect(list).toContainText(`Ran ${command}`)
  await expect(list).toContainText('You said no.')
  await expect(list).toContainText('Refused: it is outside of the folders.')
  await expect(list).toContainText('Refused: chats may only read there.')
  await isAccessible(window, '[data-testid="folder-calls"]')
  await picture(window, 'calls')
  await window.keyboard.press('Escape')

  // Stop, while a command runs
  const under = cloud.ask({ do: 'run', command: 'while true; do date >> ticks.txt; sleep 0.1; done', folder: at('Numbers'), seconds: 600 })
  await expect(window.getByTestId('folder-question-yes')).toBeEnabled()
  await window.getByTestId('folder-question-yes').click()
  await expect.poll(() => existsSync(at('Numbers/ticks.txt'))).toBe(true)
  await card(window).getByTestId('local-folders-stop').click()
  await expect(card(window)).not.toHaveAttribute('data-shares', '')
  const came = await under
  expect(came.isGone ?? came.no?.why === 'stopped').toBe(true)
  const ticks = readFileSync(at('Numbers/ticks.txt'), 'utf8')
  await expect.poll(() => cloud.shares.at(-1)!.isStopped).toBe(true)
  expect(cloud.isThere).toBe(false)
  await window.getByTestId('cloud-section').getByTestId('local-folders-calls').click()
  await expect(list).toContainText('It was stopped.')
  expect(readFileSync(at('Numbers/ticks.txt'), 'utf8')).toBe(ticks)
})

test('after a kill of the app the folders are open again, and Stop in the web app, the rule and signing out close them', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const at = disk(profile.home)
  mkdirSync(at('Empty'))
  const { cloud } = served
  const env = { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: served.address }
  const first = await launch({ env })
  await completeOnboardingWithFakeLlm(first.window, llm)
  cloud.reach = 'off'
  await signIn(first.window)
  await openSettingsPage(first.window, 'Account')
  await expect(card(first.window)).toContainText('does not allow it. An administrator can change that under Settings, Own computers.')
  await expect(card(first.window).getByTestId('local-folders-choose')).toHaveCount(0)
  await closeSettings(first.window)

  // Reading is allowed, and no more: the form offers no more
  cloud.reach = 'read'
  const share = async ({ window, app }: { window: Page; app: ElectronApplication }) => {
    await openSettingsPage(window, 'Account')
    await card(window).getByTestId('local-folders-choose').click()
    await addFolder(app, window, at('Numbers'))
    await expect(form(window)).toContainText('allows reading only.')
    await expect(form(window).getByRole('switch', { name: 'Chats may ask for commands' })).toBeDisabled()
    await form(window).getByRole('button', { name: 'Allow', exact: true }).click()
    await expect(card(window).getByTestId('local-folders-dot')).toHaveAttribute('data-line', 'open')
  }
  await share(first)
  expect((await cloud.write(at('Numbers/new.txt'), 'x', null)).no?.why).toBe('read_only')
  expect((await cloud.ask({ do: 'run', command: 'date', seconds: 5 })).no?.why).toBe('no_commands')

  first.app.process().kill('SIGKILL')
  await expect.poll(() => cloud.isThere).toBe(false)
  const second = await launch({ env })
  await expect.poll(() => cloud.isThere, { timeout: 30_000 }).toBe(true)
  expect((await cloud.ask({ do: 'read', path: at('Numbers/budget.csv') })).content).toBe(BUDGET)
  // … and after the line broke, as in another network
  cloud.breaks()
  await expect.poll(() => cloud.isThere).toBe(false)
  await expect.poll(() => cloud.isThere, { timeout: 30_000 }).toBe(true)

  cloud.stop()
  await openSettingsPage(second.window, 'Account')
  await expect(card(second.window).getByTestId('local-folders-ended')).toHaveText('It was stopped in the web app.')
  await closeSettings(second.window)
  await share(second)
  await second.window.getByTestId('cloud-sign-out-account').click()
  await expect.poll(() => cloud.isThere, { timeout: 30_000 }).toBe(false)
  await expect(card(second.window)).toHaveCount(0)
})

test('1,000 calls from before, names as people type them, a window at 200 %, and only the keyboard', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const at = disk(profile.home)
  const { cloud } = served
  const name = `Zahlen für Montag 📊 <b>רשימה</b> ${'sehr lang '.repeat(20)}`.slice(0, 200).trim()
  const old = Date.now() - 86_400_000
  put(profile.configDir, 'local-folders/calls.jsonl', Array.from({ length: 1_000 }, (_, n) => `${JSON.stringify({ id: `old-${n}`, at: old + n, kind: 'read', about: n === 3 ? `${name}.txt` : `report ${n}.txt`, chat: n === 3 ? name : 'Older chat', workspace: 'office', of: 'x', no: { why: 'outside' } })}\n`).join(''))
  put(at(name), 'plan.txt', 'Plan\n')
  const { window, app } = await launch({ env: { ...fakeBrowser(profile.home).env, NEXGILE_CLOUD_URL: served.address } })
  await completeOnboardingWithFakeLlm(window, llm)
  await signIn(window)
  await openSettingsPage(window, 'Account')

  // Only the keyboard, from the button to Allow
  const choose = card(window).getByTestId('local-folders-choose')
  await choose.focus()
  await window.keyboard.press('Enter')
  await picks(app, at(name))
  const press = async (button: Locator, key = 'Enter') => {
    for (let tabs = 0; tabs < 25 && !(await button.evaluate((one) => one === document.activeElement)); tabs++) await window.keyboard.press('Tab')
    await expect(button).toBeFocused()
    await window.keyboard.press(key)
  }
  await press(window.getByTestId('share-folders-add'))
  const row = window.getByTestId('share-folders-folder')
  await expect(row).toContainText(name)
  await press(row.getByRole('combobox'))
  await expect(window.getByRole('option', { name: 'read only' })).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(form(window)).toBeVisible()
  await press(form(window).getByRole('switch', { name: 'Chats may ask for commands' }), 'Space')
  // The sign-in is over just then: what was picked is there again when the form is opened after signing in
  cloud.isSignInOver = true
  await press(form(window).getByRole('button', { name: 'Allow', exact: true }))
  await expect(window.getByTestId('share-folders-problem')).toHaveText('Sign in to Nexgile Cloud first.')
  cloud.isSignInOver = false
  await window.keyboard.press('Escape')
  await choose.click()
  await expect(row).toContainText(name)
  await expect(form(window).getByRole('switch', { name: 'Chats may ask for commands' })).toBeChecked()
  await press(form(window).getByRole('button', { name: 'Allow', exact: true }))
  await expect(card(window).getByTestId('local-folders-dot')).toHaveAttribute('data-line', 'open')
  expect((await cloud.ask({ do: 'read', path: join(at(name), 'plan.txt') }, { chat: name })).content).toBe('Plan\n')
  await expect(card(window).getByTestId('local-folders-last')).toHaveText(`Read plan.txt for “${name}”, just now. Only your own chats.`)

  // The list with what was done before, searched and read to its end
  const list = window.getByTestId('folder-calls')
  const took: number[] = []
  for (let i = 0; i < 10; i++) {
    const from = performance.now()
    await window.getByTestId('local-folders-calls').click()
    await expect(list.getByRole('status')).toHaveText('1,001 entries')
    took.push(performance.now() - from)
    await window.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
  }
  test.info().annotations.push({ type: 'the list of 1,001 entries, ms', description: took.map(Math.round).join(' ') })
  expect(Math.max(...took)).toBeLessThan(1_000)
  await window.getByTestId('local-folders-calls').click()
  await list.getByRole('searchbox').fill('<b>רשימה</b> montag')
  await expect(list.getByRole('status')).toHaveText('2 entries')
  await expect(list.getByRole('listitem').nth(1)).toContainText(`Wanted to read ${name}.txt`)
  await picture(window, 'names')

  // At 200 % a window of 1400 by 900 has the room of 700 by 450: nothing is cut, and nothing has to be pushed sideways
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('local-folders-calls')).toBeFocused()
  await closeSettings(window)
  await app.evaluate(({ BrowserWindow }) => {
    const [one] = BrowserWindow.getAllWindows()
    one!.setMinimumSize(100, 100)
    one!.setContentSize(700, 450)
  })
  const isWide = (selector: string) => window.locator(selector).evaluate((one) => one.scrollWidth - one.clientWidth)
  // the app shows one column now, and the settings are a page of it
  await expect(window.getByRole('button', { name: 'Select Workspace' })).toBeVisible()
  await window.keyboard.press('Control+,')
  await expect(window.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await window.getByText('Account', { exact: true }).first().click()
  await window.getByTestId('local-folders-calls').click()
  await expect(list.getByRole('status')).toHaveText('1,001 entries')
  await list.getByRole('searchbox').fill('montag')
  expect(await isWide('[data-testid="folder-calls"]')).toBeLessThanOrEqual(1)
  await picture(window, 'names-200')
  await window.keyboard.press('Escape')
  await card(window).scrollIntoViewIfNeeded()
  expect(await isWide('[data-testid="local-folders"]')).toBeLessThanOrEqual(1)
  const asks = cloud.ask({ do: 'run', command: `echo "${name}"`, folder: at(name), seconds: 30 }, { chat: name })
  await expect(question(window)).toContainText(`echo "${name}"`)
  expect(await isWide('[data-testid="folder-question"]')).toBeLessThanOrEqual(1)
  await picture(window, 'question-200')
  await press(window.getByTestId('folder-question-no'))
  expect((await asks).no?.why).toBe('refused')
})
