/**
 * Saved keys survive the app being ended in its first minutes (Windows).
 *
 * Electron keeps the key that protects saved credentials (safeStorage, DPAPI) in `Local State`,
 * which it writes some seconds after the first start and at a clean quit. An app ended before
 * that (a crash, End task) used to come back with a new key: the credentials file could not be
 * read, was set aside as `credentials.enc.unreadable-…` and every connection read "Not
 * authenticated". The credentials now move to the OS store only once its key is on disk.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

/** Each connection as "slug: signed in?" */
const connectionStates = (window: Page) => window.evaluate(async () => {
  const api = (window as unknown as { electronAPI: { listLlmConnectionsWithStatus: () => Promise<Array<{ slug: string; isAuthenticated: boolean }>> } }).electronAPI
  return (await api.listLlmConnectionsWithStatus()).map(c => `${c.slug}: ${c.isAuthenticated}`)
})

test('a key saved just before the app is ended is still there on the next start', async ({ launch, profile }) => {
  test.skip(process.platform !== 'win32', 'Elsewhere the OS store keeps the key itself')
  test.setTimeout(180_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  const before = await connectionStates(first.window)
  expect(before.length).toBeGreaterThan(0)
  expect(before.every(state => state.endsWith(': true'))).toBe(true)

  // End task: the whole app, at once, with no quit
  const appProcess = first.app.process()
  spawnSync('taskkill', ['/pid', String(appProcess.pid), '/T', '/F'])
  await expect.poll(() => appProcess.exitCode !== null || appProcess.signalCode !== null).toBe(true)

  const { window, pageErrors } = await launch()
  expect(await connectionStates(window)).toEqual(before)
  expect(readdirSync(profile.configDir).filter(name => name.startsWith('credentials'))).toEqual(['credentials.enc'])
  expect(pageErrors).toEqual([])
})
