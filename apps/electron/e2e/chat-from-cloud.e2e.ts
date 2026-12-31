/**
 * CLI-6 (#2375) in the desktop app: a chat of the cloud goes on at this computer. Against a made-up Nexgile Cloud that packs a real chat of a real
 * repository with the runner's code (support/moves-cloud.ts). The way out of a real workspace container is `chat-to-cloud-live.e2e.ts`.
 *
 * - A chat that went out comes back into its first one, in a folder beside the person's, whose open work stays as it is.
 * - Both went on: both stay, and both say it.
 *   The whole way with the keyboard only.
 * - A link opens the question and brings nothing; one of another address, and one that names no chat, are refused. A long and odd name stays as it is.
 * - The app is killed while the chat is on its way, and goes on after its start: it is here once.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { cloudChatLink } from '@nexgile/shared/chat-moves/to-computer'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import { sendPrompt, transcriptMessage } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { expect, test } from './support/fixtures'
import { button, chatThere, CLOUD_CHAT, git, openLink, openWorkspace, panel, picture, put, says, signedInWithShop, signIn, type SaidThere } from './support/move-shop'
import { startMovesCloud, type ServedMovesCloud } from './support/moves-cloud'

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

const SAID: SaidThere[] = [
  { id: 'there-1', type: 'user', content: 'Run all tests and repair what fails.' },
  { id: 'there-2', type: 'assistant', content: 'In the cloud: ran all tests, repaired two more.' },
]
const question = (window: Page) => window.getByTestId('chat-to-computer')
const bring = (window: Page) => window.getByTestId('chat-to-computer-bring')
const places = (window: Page) => window.getByTestId('chat-to-computer-place')
const link = (chatId = CLOUD_CHAT, address = cloud.address) => cloudChatLink({ address, organisation: 'acme-dev', workspaceId: cloud.moves.workspaces[0]!.id, chatId })

/** With Tab to an element of the question, as somebody without a mouse; the focus never leaves the question. */
async function tabTo(window: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 25; i++) {
    if (await target.evaluate(element => element === document.activeElement)) return
    await window.keyboard.press('Tab')
    expect(await question(window).evaluate(element => element.contains(document.activeElement))).toBe(true)
  }
  throw new Error('Tab does not lead there')
}

async function sendOut(window: Page): Promise<void> {
  await button(window).click()
  await panel(window).getByRole('button', { name: 'Leave it out' }).click()
  await window.getByTestId('chat-to-cloud-send').click()
  await expect(panel(window)).toContainText('The chat goes on in shop-demo, at Acme Dev', { timeout: 60_000 })
  await panel(window).getByRole('button', { name: 'Close' }).click()
}

/** The cloud goes on: one more commit, and a file that is open. */
function workThere(there: string): void {
  git(there, 'add', '-A')
  git(there, 'commit', '-qm', 'Voucher, step 3')
  put(there, 'src/rounding.ts', 'export const cents = 5\n')
}

const isAccessible = async (window: Page, selector: string): Promise<void> => {
  const violations = (await scanAccessibility(window, selector)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
}

test('a chat that went out comes back into its first one, beside the open work of the person', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, folder, app } = await signedInWithShop(launch, { home: profile.home, cloud, llm })
  await sendOut(window)
  workThere(await chatThere(window, cloud, folder, SAID))
  const before = says(folder)

  await window.getByTestId('chat-move').getByRole('button', { name: 'Bring it back' }).press('Enter')
  await expect(question(window)).toContainText('from shop-demo, at Acme Dev')
  await expect(question(window).getByTestId('chat-to-computer-joins')).toContainText('that is here already')
  const along = window.getByTestId('chat-to-computer-along')
  await expect(along).toContainText('Branch voucher, 3 commits that are not pushed')
  await expect(along).toContainText('1 changed file')
  // The best place first, and why the folder itself can not take it
  await expect(places(window).first()).toContainText('In a folder of its own beside yours')
  await expect(places(window).first()).toContainText('Your open work in ~/code/shop-demo stays as it is.')
  await expect(places(window).first().getByRole('radio')).toBeChecked()
  await expect(places(window).nth(1)).toContainText('There is open work in it.')
  await expect(places(window).nth(1).getByRole('radio')).toBeDisabled()
  await picture(window, 'question')
  await isAccessible(window, '[data-testid="chat-to-computer"]')
  // Looking brought nothing
  expect(cloud.moves.requests).toEqual([])

  cloud.moves.doing = ['ending_step', 'packing']
  await tabTo(window, bring(window))
  await window.keyboard.press('Enter')
  await expect(question(window).getByTestId('chat-to-computer-here')).toContainText('it goes on where it was', { timeout: 60_000 })
  await picture(window, 'here')
  const open = question(window).getByRole('button', { name: 'Open the chat' })
  await tabTo(window, open)
  await window.keyboard.press('Enter')
  await expect(question(window)).toHaveCount(0)

  await expect(transcriptMessage(window, 'ran all tests, repaired two more')).toBeVisible()
  const cards = window.getByTestId('chat-move')
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(1)).toContainText(/Came back to this computer, .* · into ~\/code\/shop-demo-voucher(-2)?, your open work stays as it is/)
  await picture(window, 'cards')
  await isAccessible(window, '[data-testid="chat-move"]')
  // The person's folder is as it was; the work of the cloud is beside it
  expect(says(folder).split('\n').filter(line => /^[ MADRCU?]{2} /.test(line))).toEqual(before.split('\n').filter(line => /^[ MADRCU?]{2} /.test(line)))
  const beside = readdirSync(join(profile.home, 'code')).filter(name => name !== 'shop-demo')
  expect(beside).toHaveLength(1)
  const copy = join(profile.home, 'code', beside[0]!)
  expect(git(copy, 'log', '-1', '--format=%s').trim()).toBe('Voucher, step 3')
  expect(readFileSync(join(copy, 'src/rounding.ts'), 'utf8')).toBe('export const cents = 5\n')
  // The agent goes on in the new folder and knows where it is
  await sendPrompt(window, 'Commit it here.')
  await expect(window.getByRole('paragraph').filter({ hasText: 'The tests need about 20 minutes.' })).toHaveCount(2, { timeout: 60_000 })
  await expect.poll(() => cloud.moves.arrived).toHaveLength(1)
  expect(app.pageErrors).toEqual([])
})

test('when both went on, both stay and say so; the question is the same in the dark', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, folder, app } = await signedInWithShop(launch, { home: profile.home, cloud, llm })
  await sendOut(window)
  workThere(await chatThere(window, cloud, folder, SAID))
  await sendPrompt(window, 'I go on here as well.')
  await expect(window.getByRole('paragraph').filter({ hasText: 'The tests need about 20 minutes.' })).toHaveCount(2, { timeout: 60_000 })

  await window.emulateMedia({ colorScheme: 'dark' })
  await window.getByTestId('chat-move').getByRole('button', { name: 'Bring it back' }).click()
  await expect(question(window).getByTestId('chat-to-computer-joins')).toContainText('this one comes as a chat of its own, and both stay')
  await picture(window, 'both-dark')
  await isAccessible(window, '[data-testid="chat-to-computer"]')
  // Pressed twice, and Enter: it comes once
  await bring(window).evaluate(element => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click() })
  await expect(question(window).getByTestId('chat-to-computer-here')).toContainText('as a chat of its own beside the one that went on here', { timeout: 60_000 })
  expect(cloud.moves.outs.size).toBe(1)
  await question(window).getByRole('button', { name: 'Open the chat' }).click()
  await expect(transcriptMessage(window, 'ran all tests, repaired two more')).toBeVisible()
  await expect(window.getByText('I go on here as well.')).toHaveCount(0)
  const card = window.getByTestId('chat-move')
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('The chat that was here went on too, so this one came as a chat of its own.')
  await isAccessible(window, '[data-testid="chat-move"]')
  await card.getByRole('button', { name: 'Open the other chat' }).click()
  await expect(window.getByText('I go on here as well.')).toBeVisible()
  await expect(window.getByText('ran all tests, repaired two more')).toHaveCount(0)
  await expect(window.getByTestId('chat-move').last()).toContainText('What went on in the cloud came as a chat of its own')
  await picture(window, 'other-dark')
  expect(app.pageErrors).toEqual([])
})

test('a link asks and brings nothing by itself; without a sign-in, for another address and without a chat it says why', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, folder, app } = await signedInWithShop(launch, { home: profile.home, cloud, llm })
  await chatThere(window, cloud, folder, SAID)
  const name = `Größe <b>prüfen</b> 🎟️ שלום ${'sehrlangeswort'.repeat(11)}`
  cloud.moves.chat!.name = name
  cloud.moves.starting = 1
  await openLink(app.app, link())
  await expect(question(window)).toContainText('The workspace sleeps')
  await expect(bring(window)).toBeVisible({ timeout: 20_000 })
  await expect(question(window)).toContainText(`“${name}” from shop-demo, at Acme Dev`)
  expect(await question(window).evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
  await picture(window, 'odd-name')
  // Focus is in the question, Escape closes it, and nothing was asked for but the look
  expect(await question(window).evaluate(element => element.contains(globalThis.document.activeElement))).toBe(true)
  await window.keyboard.press('Escape')
  await expect(question(window)).toHaveCount(0)
  expect(cloud.moves.requests).toEqual([])
  expect(cloud.moves.outs.size).toBe(0)

  await openLink(app.app, link(CLOUD_CHAT, 'https://other-cloud.example.test'))
  await expect(question(window)).toContainText('This chat is in the cloud at https://other-cloud.example.test. This computer is signed in at')
  await expect(question(window).getByRole('button', { name: /sign in/i })).toHaveCount(0)
  await expect(bring(window)).toHaveCount(0)
  await window.keyboard.press('Escape')

  await openLink(app.app, `nexgilecode://cloud-chat/acme-dev/${cloud.moves.workspaces[0]!.id}?at=${encodeURIComponent(cloud.address)}`)
  await expect(window.getByText('Invalid link').first()).toBeVisible()
  await expect(question(window)).toHaveCount(0)

  // A chat that is not there, and a cloud that has it turned off
  await openLink(app.app, link('261231-no-such-chat'))
  await expect(question(window)).toContainText('This chat is not in the workspace')
  await window.keyboard.press('Escape')
  cloud.moves.problems = [{ on: /look$/, problem: { status: 403, code: 'feature_disabled' }, times: 1 }]
  await openLink(app.app, link())
  await expect(question(window)).toContainText('This is not turned on for you.')
  await question(window).getByRole('button', { name: 'Try again' }).click()
  await expect(bring(window)).toBeVisible()
  expect(cloud.moves.requests).toEqual([])
  expect(app.pageErrors.filter(error => !/other-cloud/.test(String(error)))).toEqual([])
})

test('goes on after the app was killed while the chat came, and it is here once, in a new folder', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const first = await signedInWithShop(launch, { home: profile.home, cloud, llm })
  // Another chat than the ones of this computer, with a folder that is not here, and a film of 30 MB
  const there = await chatThere(first.window, cloud, first.folder, SAID)
  git(there, 'remote', 'set-url', 'origin', 'https://git.example.test/acme/other.git')
  writeFileSync(join(there, 'film.bin'), Buffer.alloc(30 * 1024 * 1024, 7).map((_, i) => (i * 2654435761) >>> 13))
  cloud.moves.takesMs = 900
  await openLink(first.app.app, link())
  await expect(places(first.window)).toHaveCount(1)
  await expect(places(first.window)).toContainText('In a new folder')
  // The workspace of the window is chosen, and another one can be
  await expect(first.window.getByTestId('chat-to-computer-space')).toHaveText('Shop work')
  await bring(first.window).click()
  await expect(first.window.getByTestId('chat-to-computer-steps')).toHaveAttribute('data-step', 'loading', { timeout: 60_000 })
  await picture(first.window, 'loading')
  await isAccessible(first.window, '[data-testid="chat-to-computer"]')
  const program = first.app.app.process()
  program.kill('SIGKILL')
  await expect.poll(() => program.signalCode ?? program.exitCode).not.toBeNull()
  cloud.moves.takesMs = 1

  const second = await launch({ env: first.env })
  await expect.poll(() => cloud.moves.arrived.length, { timeout: 60_000 }).toBe(1)
  await openWorkspace(second.window)
  const chats = await second.window.evaluate(async () => (await (globalThis as unknown as { electronAPI: { getSessions(): Promise<Array<{ id: string; moves?: unknown[]; workingDirectory?: string }>> } }).electronAPI.getSessions()).filter(chat => chat.moves?.length).map(({ workingDirectory }) => workingDirectory))
  expect(chats).toHaveLength(1)
  expect(existsSync(join(chats[0]!, 'film.bin'))).toBe(true)
  expect(git(chats[0]!, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('voucher')
  expect(readdirSync(join(profile.configDir, 'chats-from-cloud')).filter(name => name !== 'taking')).toEqual([])
  expect(second.pageErrors).toEqual([])
})
