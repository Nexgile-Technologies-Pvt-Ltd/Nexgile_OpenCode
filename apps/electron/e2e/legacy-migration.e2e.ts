/**
 * Issue #6 (namespace rename): a user upgrading from the upstream app keeps everything.
 *
 * The first launch plays the old app: its data lives in ~/.craft-agent (the app is pointed there).
 * The user sets up a model and chats. Then the app starts on its own default folder, ~/.nexgile-opencode,
 * and must copy the old data over once: the user is not asked to set up again, the chat is listed
 * and opens, the model works with the saved key, the old folder is left untouched, and a later
 * start does not copy again (nothing is overwritten).
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { transcriptMessage } from './support/chat'

const PROMPT = 'Remember the legacy chat'
const REPLY = 'Noted from the old app'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('upgrading from ~/.craft-agent keeps setup, chats and the saved key, once (#6)', async ({ launch, profile }) => {
  llm = await startFakeLlmServer({ reply: REPLY })
  const legacyDir = join(profile.home, '.craft-agent')
  const newDir = join(profile.home, '.nexgile-opencode')

  // The old app: data in ~/.craft-agent
  const old = await launch({ env: { NEXGILE_CONFIG_DIR: legacyDir } })
  await setUpCustomEndpoint(old.window, llm.baseUrl)
  await sendMessage(old.window, PROMPT)
  await expect(transcriptMessage(old.window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  await old.app.close()
  expect(existsSync(join(legacyDir, 'config.json'))).toBe(true)
  expect(existsSync(newDir)).toBe(false)
  const legacyConfigBefore = readFileSync(join(legacyDir, 'config.json'), 'utf8')

  // The new app on its default folder: the old data is copied over
  const upgraded = await launch({ env: { NEXGILE_CONFIG_DIR: newDir } })
  await expect(upgraded.window.getByRole('heading', { name: 'Choose your provider' })).toBeHidden()
  await expect(upgraded.window.getByRole('button', { name: 'Select Workspace' })).toBeVisible()
  await upgraded.window.locator('[data-session-id] > button').first().click()
  await expect(transcriptMessage(upgraded.window, PROMPT)).toHaveText(PROMPT)
  await expect(transcriptMessage(upgraded.window, REPLY)).toHaveText(REPLY)

  // Paths inside the copied config point at the new folder, never the old one
  const config = readFileSync(join(newDir, 'config.json'), 'utf8')
  expect(config).not.toContain(legacyDir)
  const marker = JSON.parse(readFileSync(join(newDir, '.migrated-from-craft-agent.json'), 'utf8'))
  expect(marker.from).toBe(legacyDir)

  // The model still works with the key saved by the old app
  const requestsBefore = llm.requests.length
  await upgraded.window.getByRole('button', { name: /^New\b/ }).first().click()
  await sendMessage(upgraded.window, 'Still there?')
  const chatRequest = () => llm.requests.slice(requestsBefore).find(r => r.body?.stream === true && JSON.stringify(r.body?.messages ?? '').includes('Still there?'))
  await expect.poll(() => !!chatRequest(), { timeout: 90_000 }).toBe(true)
  expect(chatRequest()!.headers.authorization).toBe('Bearer sk-e2e-test-key')
  await expect(transcriptMessage(upgraded.window, REPLY)).toBeVisible({ timeout: 90_000 })
  expect(upgraded.pageErrors).toEqual([])
  await upgraded.app.close()

  // The old folder is untouched
  expect(readFileSync(join(legacyDir, 'config.json'), 'utf8')).toBe(legacyConfigBefore)

  // A later start does not copy again: a change made in the old folder stays there
  writeFileSync(join(legacyDir, 'late-file.txt'), 'written after the upgrade')
  const again = await launch({ env: { NEXGILE_CONFIG_DIR: newDir } })
  await expect(again.window.getByRole('button', { name: 'Select Workspace' })).toBeVisible()
  expect(readdirSync(newDir)).not.toContain('late-file.txt')
  expect(again.pageErrors).toEqual([])
})
