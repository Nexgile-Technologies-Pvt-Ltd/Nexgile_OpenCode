import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, E2E_API_KEY, sendPrompt, transcriptMessage } from './support/setup'
import { startTestKeychain, type TestKeychain } from './support/os-keychain'

// Issue #10: credentials are encrypted with the OS keychain through Electron
// safeStorage, migrated from the older machine-key file on first launch, and
// locked (never wiped) when the keychain is not available.

const REPLY = 'Keychain check reply.'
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

const credentialsFile = (configDir: string) => readFileSync(join(configDir, 'credentials.enc'))
const isKeychainFile = (configDir: string) => (credentialsFile(configDir).readUInt32LE(8) & 1) === 1

async function credentialStorageMode(window: Page): Promise<string> {
  await window.locator('button:has(svg.lucide-settings)').first().click()
  const mode = window.getByTestId('credential-storage-mode')
  await expect(mode).toBeVisible()
  const text = (await mode.textContent()) ?? ''
  await window.keyboard.press('Escape')
  return text
}

test('migrates saved credentials into the OS keychain on first launch, and the chat keeps working', async ({ launch, profile }) => {
  test.skip(!keychain, 'no OS secret store available on this machine')

  // An older build (no keychain support) saved the API key with the machine-key encryption
  const before = await launch({ env: keychain!.noKeychainEnv })
  await completeOnboardingWithFakeLlm(before.window, llm)
  await before.app.close()
  expect(isKeychainFile(profile.configDir)).toBe(false)

  // First launch with the keychain: the file is re-encrypted, nothing to re-enter
  const after = await launch({ env: keychain!.env })
  await expect(after.window.getByRole('button', { name: 'Send message' })).toBeVisible()
  expect(isKeychainFile(profile.configDir)).toBe(true)
  expect(credentialsFile(profile.configDir).includes(Buffer.from(E2E_API_KEY))).toBe(false)
  expect(await credentialStorageMode(after.window)).toBe('OS keychain')

  // The migrated key still authenticates requests to the model
  await sendPrompt(after.window, 'Check the keychain please')
  await expect(transcriptMessage(after.window, REPLY)).toBeVisible({ timeout: 90_000 })
  const chat = llm.requests.filter(r => r.body?.stream === true).at(-1)
  expect(chat?.headers.authorization).toBe(`Bearer ${E2E_API_KEY}`)
  expect(after.pageErrors).toEqual([])
})

test('keychain-protected credentials are locked, not lost, while the keychain is unavailable', async ({ launch, profile }) => {
  test.skip(!keychain || process.platform !== 'linux', 'needs a keychain that can be switched off (Linux test keyring)')

  const first = await launch({ env: keychain!.env })
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()
  expect(isKeychainFile(profile.configDir)).toBe(true)
  const saved = credentialsFile(profile.configDir)

  // No keychain: Settings says Locked and the file is left exactly as it was
  const locked = await launch({ env: keychain!.noKeychainEnv })
  expect(await credentialStorageMode(locked.window)).toBe('Locked')
  await locked.app.close()
  expect(credentialsFile(profile.configDir).equals(saved)).toBe(true)

  // Keychain back: the saved key works again
  const back = await launch({ env: keychain!.env })
  expect(await credentialStorageMode(back.window)).toBe('OS keychain')
  await sendPrompt(back.window, 'Still there?')
  await expect(transcriptMessage(back.window, REPLY)).toBeVisible({ timeout: 90_000 })
  expect(llm.requests.filter(r => r.body?.stream === true).at(-1)?.headers.authorization).toBe(`Bearer ${E2E_API_KEY}`)
})

test('without an OS secret store, credentials use the encrypted file and Settings says so', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch({ env: { NEXGILE_CREDENTIAL_STORE: 'file' } })
  await completeOnboardingWithFakeLlm(window, llm)
  expect(isKeychainFile(profile.configDir)).toBe(false)
  expect(credentialsFile(profile.configDir).includes(Buffer.from(E2E_API_KEY))).toBe(false)
  expect(await credentialStorageMode(window)).toBe('Encrypted file')
  expect(pageErrors).toEqual([])
})
