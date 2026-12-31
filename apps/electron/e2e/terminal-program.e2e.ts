/**
 * The desktop app and the program for the terminal (`apps/terminal`, CLI-1 #2370) on one computer: one chat, one set of settings and one
 * saved key, whichever of them runs, and one engine at a time.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { REPO_ROOT, type AppProfile } from './support/app'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, E2E_API_KEY, sendPrompt } from './support/setup'
import { startTestKeychain, type TestKeychain } from './support/os-keychain'

const REPLY = 'One chat for both.'
let llm: FakeLlmServer
let keychain: TestKeychain | null

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
  keychain = startTestKeychain()
})

test.afterEach(async () => {
  await llm.close()
  keychain?.stop()
})

/**
 * The keyring of Linux is one for both. Elsewhere the app of the tests has a made-up Keychain (macOS) and another folder for its own files
 * (Windows), so both keep the keys in the file.
 */
const hasKeyring = () => process.platform === 'linux' && keychain !== null
const storeEnv = (): Record<string, string> => (hasKeyring() ? keychain!.env : { NEXGILE_CREDENTIAL_STORE: 'file' })

/** `nexgile …` in a terminal of the same person */
function nexgile(profile: AppProfile, args: string[], more: Record<string, string> = {}): Promise<{ code: number | null; out: string; err: string }> {
  const { DBUS_SESSION_BUS_ADDRESS: _bus, XDG_RUNTIME_DIR: _run, NEXGILE_ENGINE_IDLE_MS: _idle, ...env } = process.env
  const child = spawn('bun', ['run', join(REPO_ROOT, 'apps', 'terminal', 'src', 'main.ts'), ...args], {
    cwd: profile.home,
    env: { ...env, HOME: profile.home, USERPROFILE: profile.home, NEXGILE_CONFIG_DIR: profile.configDir, NEXGILE_ENGINE_IDLE_MS: '1000', ...storeEnv(), ...more },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  let err = ''
  child.stdout.on('data', (part: Buffer) => { out += part.toString() })
  child.stderr.on('data', (part: Buffer) => { err += part.toString() })
  return new Promise((done) => { child.once('close', (code) => done({ code, out, err })) })
}

const engineOf = (profile: AppProfile): { kind: string; pid: number } | null => {
  try {
    return JSON.parse(readFileSync(join(profile.configDir, '.nexgile-engine', 'here.json'), 'utf8')) as { kind: string; pid: number }
  } catch {
    return null
  }
}

/** One that ended and that nobody has asked about yet (a container without an init program) keeps its number for a while */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  if (process.platform !== 'linux') return true
  try {
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return false
  }
}

/** Each message of the open chat with these words */
const messages = (window: Page, text: string) => window.getByRole('paragraph').filter({ hasText: text })

const keyOfLastTurn = () => llm.requests.filter((request) => request.body?.stream === true).at(-1)?.headers.authorization

test('a chat of the app goes on in the terminal, beside the app and without it, and is whole in the app again', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const env = storeEnv()
  const first = await launch({ env })
  await completeOnboardingWithFakeLlm(first.window, llm)
  await sendPrompt(first.window, 'First words, from the app')
  await expect(messages(first.window, REPLY)).toBeVisible({ timeout: 90_000 })

  // Beside the app the program is its second window
  const doctor = await nexgile(profile, ['doctor', '--json'])
  const said = JSON.parse(doctor.out) as { id: string; state: string; what: string }[]
  expect(said.find((one) => one.id === 'engine')?.what).toContain('the desktop app')
  if (hasKeyring()) expect(said.find((one) => one.id === 'keys')).toMatchObject({ state: 'good', what: expect.stringContaining('protected by') })
  const listed = await nexgile(profile, ['sessions', '--all', '--json'])
  const [chat] = JSON.parse(listed.out) as { id: string }[]
  const beside = await nexgile(profile, ['-p', '--resume', chat!.id, 'Second words, from the terminal'])
  expect(beside).toMatchObject({ code: 0, out: `${REPLY}\n` })
  await expect(messages(first.window, 'Second words, from the terminal')).toBeVisible()
  await expect(messages(first.window, REPLY)).toHaveCount(2)
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // Without the app it has an engine of its own, and the same key
  const alone = await nexgile(profile, ['-p', '--resume', chat!.id, 'Third words, without the app'])
  expect(alone).toMatchObject({ code: 0, out: `${REPLY}\n` })
  expect(keyOfLastTurn()).toBe(`Bearer ${E2E_API_KEY}`)

  const again = await launch({ env })
  await again.window.locator('[data-session-id] > button').first().click()
  for (const words of ['First words, from the app', 'Second words, from the terminal', 'Third words, without the app']) {
    await expect(messages(again.window, words)).toHaveCount(1)
  }
  await expect(messages(again.window, REPLY)).toHaveCount(3)
  await sendPrompt(again.window, 'Fourth words, in the app again')
  await expect(messages(again.window, REPLY)).toHaveCount(4, { timeout: 90_000 })
  expect(keyOfLastTurn()).toBe(`Bearer ${E2E_API_KEY}`)
  expect(again.pageErrors).toEqual([])
})

test('the app takes the place of the engine that a terminal started', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const env = storeEnv()
  const first = await launch({ env })
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()

  // Its engine would stay for a minute, with nobody in front of it
  const done = await nexgile(profile, ['-p', 'From the terminal, before the app'], { NEXGILE_ENGINE_IDLE_MS: '60000' })
  expect(done).toMatchObject({ code: 0, out: `${REPLY}\n` })
  const own = engineOf(profile)
  expect(own?.kind).toBe('terminal')

  const app = await launch({ env })
  await expect(app.window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await expect.poll(() => engineOf(profile)?.kind).toBe('desktop')
  await expect.poll(() => isRunning(own!.pid)).toBe(false)
  await app.window.locator('[data-session-id] > button').first().click()
  await expect(messages(app.window, 'From the terminal, before the app')).toBeVisible()
  await expect(messages(app.window, REPLY)).toBeVisible()
  expect(app.pageErrors).toEqual([])
})
