/** What the tests of chats that move share (CLI-5, CLI-6): a repository with work that nobody pushed, and the app with a chat in it. */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { sendPrompt, startNewSession, transcriptMessage } from './chat'
import { fakeBrowser, type FakeBrowser } from './fake-browser'
import type { FakeLlmServer } from './fake-llm-server'
import { ME_EMAIL } from './fake-specs-cloud'
import { expect, type test } from './fixtures'
import type { ServedMovesCloud } from './moves-cloud'
import { closeSettings, openSettingsPage } from './settings-dialog'
import { completeOnboardingWithFakeLlm } from './setup'

type Launch = Parameters<Parameters<typeof test>[2]>[0]['launch']

export const git = (folder: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.test', ...args], { cwd: folder, encoding: 'utf8' })
export const put = (folder: string, path: string, content: string | Buffer): void => {
  mkdirSync(join(folder, path, '..'), { recursive: true })
  writeFileSync(join(folder, path), content)
}
// Made while the test runs, so that no scanner takes it for a real one
export const KEY = `ghp_${'aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA1bC2'}`

/** A clone with a branch of two commits that nobody pushed, three changed files, ignored ones, and a key. */
export function shop(home: string, options: { heavy?: number } = {}): string {
  const folder = join(home, 'code', 'shop-demo')
  put(folder, 'src/total.ts', 'export const total = 1\n')
  put(folder, 'README.md', '# Shop\n')
  put(folder, 'test/pay.ts', 'one\ntwo\nthree\n')
  put(folder, '.gitignore', 'node_modules/\n.env\n')
  git(folder, 'init', '-q', '-b', 'main')
  git(folder, 'add', '-A')
  git(folder, 'commit', '-qm', 'First')
  git(folder, 'remote', 'add', 'origin', 'https://git.example.test/acme/origin.git')
  git(folder, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  git(folder, 'switch', '-qc', 'voucher')
  for (const n of [1, 2]) {
    put(folder, 'src/voucher.ts', `export const voucher = ${n}\n`)
    git(folder, 'add', '-A')
    git(folder, 'commit', '-qm', `Voucher, step ${n}`)
  }
  put(folder, 'src/total.ts', 'export const total = 2\n')
  put(folder, 'README.md', '# Shop\nWith vouchers.\n')
  put(folder, 'test/pay.ts', `one\ntwo\nthree\nconst key = '${KEY}'\n`)
  put(folder, '.env', 'KEY=1\n')
  put(folder, 'node_modules/x/index.js', 'x\n')
  if (options.heavy) put(folder, 'film.bin', randomBytes(options.heavy * 1024 * 1024))
  return folder
}

export const says = (folder: string): string => [git(folder, 'status', '--porcelain'), git(folder, 'log', '--format=%H %s', '--all'), git(folder, 'count-objects', '-v')].join('\n')

export async function openShop(window: Page, home: string, folder: string): Promise<void> {
  await window.evaluate(async ([root, folder]) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const made = await api.createWorkspace(root!, 'Shop work')
    await api.updateWorkspaceSetting(made.id, 'workingDirectory', folder)
  }, [join(home, 'ws-shop'), folder])
  await window.reload()
  await openWorkspace(window)
}

export async function openWorkspace(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Select Workspace' }).first().click()
  await window.getByRole('menuitem', { name: 'Shop work' }).click()
  await expect(window.getByRole('button', { name: 'Select Workspace' }).first()).toContainText('Shop work')
}

export async function signIn(window: Page): Promise<void> {
  await openSettingsPage(window, 'Account')
  const section = window.getByTestId('cloud-section')
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${ME_EMAIL}`)
  await closeSettings(window)
}

export async function newChat(window: Page): Promise<void> {
  await startNewSession(window)
  const banner = window.getByTestId('folder-trust-banner')
  if (await banner.isVisible()) await banner.getByRole('button', { name: 'Trust folder' }).click()
  await sendPrompt(window, 'Why is the total wrong with a voucher? Repair it.')
  await expect(transcriptMessage(window, 'The tests need about 20 minutes.')).toBeVisible({ timeout: 60_000 })
}

export const button = (window: Page) => window.getByTestId('chat-to-cloud-button')
export const panel = (window: Page) => window.getByTestId('chat-to-cloud')

export async function actionsMenu(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Actions for/ }).first().click()
  await expect(window.getByRole('menuitem', { name: 'Rename' }).first()).toBeVisible()
}

export function filesWith(folder: string, words: readonly string[]): string[] {
  return readdirSync(folder).flatMap(name => {
    const path = join(folder, name)
    const kind = statSync(path, { throwIfNoEntry: false })
    if (kind?.isDirectory()) return filesWith(path, words)
    return kind?.isFile() && words.some(word => readFileSync(path).includes(word)) ? [path] : []
  })
}

export async function picture(window: Page, name: string): Promise<void> {
  if (process.env.E2E_SCREENSHOT_DIR) await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, `${name}.png`) })
}

/** The app, signed in at the made-up cloud, with a chat in the repository. */
export async function signedInWithShop(launch: Launch, { home, cloud, llm, heavy }: { home: string; cloud: ServedMovesCloud; llm: FakeLlmServer; heavy?: number }): Promise<{ window: Page; folder: string; env: Record<string, string>; browser: FakeBrowser; app: Awaited<ReturnType<Launch>> }> {
  const browser = fakeBrowser(home)
  const env = { ...browser.env, NEXGILE_CLOUD_URL: cloud.address }
  const folder = shop(home, { heavy })
  const app = await launch({ env })
  await completeOnboardingWithFakeLlm(app.window, llm)
  await openShop(app.window, home, folder)
  await signIn(app.window)
  await newChat(app.window)
  return { window: app.window, folder, env, browser, app }
}

export interface SaidThere { id: string; type: 'user' | 'assistant'; content: string }
export const CLOUD_CHAT = '261231-brave-otter'

/** The chat in the workspace: what this computer sent there, a copy of its folder, and what it did since then. Answers the folder over there. */
export async function chatThere(window: Page, cloud: ServedMovesCloud, folder: string, said: readonly SaidThere[]): Promise<string> {
  const there = join(cloud.folder, 'checkouts', 'shop-demo')
  cpSync(folder, there, { recursive: true })
  const chatFolder = join(cloud.folder, 'chat')
  mkdirSync(join(chatFolder, 'data'), { recursive: true })
  const here = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const chat = (await api.getSessions()).find(one => one.moves?.length)
    const whole = chat && await api.getSessionMessages(chat.id)
    return whole ? { name: whole.name, moves: whole.moves ?? [], messages: whole.messages.map(({ id, role, content, timestamp }) => ({ id, type: role, content, timestamp })) } : { name: undefined, moves: [], messages: [] }
  })
  const at = Date.now()
  cloud.moves.chat = {
    id: CLOUD_CHAT, name: here.name ?? 'Why is the total wrong?', folder: chatFolder, settings: { sources: [] }, workingDirectory: there, additionalDirectories: [],
    moves: here.moves.filter(move => move.way === 'out').map(({ id, lastMessageId }) => ({ id, way: 'in' as const, at, other: { side: 'computer' as const }, lastMessageId })),
    lacks: { sources: [], browser: false, computer: false }, isWorking: false,
    messages: [...here.messages, ...said.map((one, i) => ({ ...one, timestamp: at + i }))],
  } as unknown as NonNullable<typeof cloud.moves.chat>
  return there
}

/** Hands a link to the running app as the system does. */
export async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    if (process.platform === 'darwin') electronApp.emit('open-url', { preventDefault: () => {} }, link)
    else electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
  }, url)
}
