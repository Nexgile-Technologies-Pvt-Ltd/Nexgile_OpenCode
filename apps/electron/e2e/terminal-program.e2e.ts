/**
 * The desktop app and the program for the terminal (`apps/terminal`, CLI-1 #2370) on one computer: one chat, one set of settings and one
 * saved key, whichever of them runs, and one engine at a time.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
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

function programEnv(profile: AppProfile): Record<string, string | undefined> {
  const { DBUS_SESSION_BUS_ADDRESS: _bus, XDG_RUNTIME_DIR: _run, NEXGILE_ENGINE_IDLE_MS: _idle, ...env } = process.env
  return { ...env, HOME: profile.home, USERPROFILE: profile.home, NEXGILE_CONFIG_DIR: profile.configDir, NEXGILE_ENGINE_IDLE_MS: '1000', ...storeEnv() }
}

/** `nexgile …` in a terminal of the same person */
function nexgile(profile: AppProfile, args: string[], more: Record<string, string> = {}): Promise<{ code: number | null; out: string; err: string }> {
  const child = spawn('bun', ['run', join(REPO_ROOT, 'apps', 'terminal', 'src', 'main.ts'), ...args], {
    cwd: profile.home,
    env: { ...programEnv(profile), ...more },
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

/** `nexgile acp` as another editor starts it, with what is needed of the protocol here (apps/terminal/test/support/acp has a whole editor). */
function editor(profile: AppProfile) {
  const child = spawn('bun', ['run', join(REPO_ROOT, 'apps', 'terminal', 'src', 'main.ts'), 'acp'], { cwd: profile.home, env: programEnv(profile), stdio: ['pipe', 'pipe', 'inherit'] })
  const waiting = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>()
  let shown = ''
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line) as { id?: number; method?: string; params?: { update?: { content?: { text?: string } } }; result?: unknown; error?: { message: string } }
    if (message.method === 'session/update') shown += message.params?.update?.content?.text ?? ''
    // The first message of a chat asks for the trust in its folder
    else if (message.method) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'selected', optionId: '1' } } })}\n`)
    else waiting.get(message.id!)?.(message)
  })
  const ask = <T>(method: string, params: object) => new Promise<T>((done, fail) => {
    const id = waiting.size + 1
    waiting.set(id, ({ result, error }) => { if (error) fail(new Error(error.message)); else done(result as T) })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  return {
    shown: () => shown,
    start: () => ask('initialize', { protocolVersion: 1, clientCapabilities: {} }),
    begin: async () => (await ask<{ sessionId: string }>('session/new', { cwd: profile.home, mcpServers: [] })).sessionId,
    load: (sessionId: string) => ask('session/load', { sessionId, cwd: profile.home, mcpServers: [] }),
    say: async (sessionId: string, text: string) => (await ask<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })).stopReason,
    close: () => new Promise<number | null>((done) => { child.once('close', done); child.stdin.end() }),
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

test('a chat that began in another editor is in the app at once, goes on there, and the editor has both halves', async ({ launch, profile }, info) => {
  test.setTimeout(240_000)
  const env = storeEnv()
  const first = await launch({ env })
  await completeOnboardingWithFakeLlm(first.window, llm)

  // Beside the app: what is said in the editor stands in the app, and the other way round
  const beside = editor(profile)
  await beside.start()
  const id = await beside.begin()
  expect(await beside.say(id, 'First words, from the editor')).toBe('end_turn')
  expect(beside.shown()).toContain(REPLY)
  await first.window.locator('[data-session-id] > button').first().click()
  await expect(messages(first.window, 'First words, from the editor')).toBeVisible()
  await sendPrompt(first.window, 'Second words, from the app')
  await expect(messages(first.window, REPLY)).toHaveCount(2, { timeout: 90_000 })
  await expect.poll(beside.shown).toContain('Second words, from the app')
  expect(await beside.close()).toBe(0)
  await first.app.close()

  // Without the app, and in the app afterwards
  const alone = editor(profile)
  await alone.start()
  await alone.load(id)
  for (const words of ['First words, from the editor', 'Second words, from the app']) expect(alone.shown()).toContain(words)
  expect(await alone.say(id, 'Third words, without the app')).toBe('end_turn')
  expect(await alone.close()).toBe(0)

  const again = await launch({ env })
  await again.window.locator('[data-session-id] > button').first().click()
  for (const words of ['First words, from the editor', 'Second words, from the app', 'Third words, without the app']) await expect(messages(again.window, words)).toHaveCount(1)
  await expect(messages(again.window, REPLY)).toHaveCount(3)
  await again.window.screenshot({ path: info.outputPath('editor-chat-in-the-app.png') })
  expect([...first.pageErrors, ...again.pageErrors]).toEqual([])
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
