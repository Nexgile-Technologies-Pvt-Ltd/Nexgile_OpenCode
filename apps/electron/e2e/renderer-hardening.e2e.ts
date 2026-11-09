import type { ConsoleMessage, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

// Issue #9: sandboxed renderer, production CSP without 'unsafe-eval' or the
// DevTools origin, and remote JavaScript evaluation off by default.

const REPLY = [
  'Hardening check reply.',
  '',
  '```ts',
  'const answer: number = 42',
  'console.log(answer)',
  '```',
  '',
  '| Column | Value |',
  '| --- | --- |',
  '| a | 1 |',
  '',
  '```mermaid',
  'graph TD',
  '  A[Start] --> B[Done]',
  '```',
].join('\n')

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
})

function watchCsp(window: Page): string[] {
  const violations: string[] = []
  window.on('console', (message: ConsoleMessage) => {
    const text = message.text()
    if (/Content Security Policy|unsafe-eval|EvalError/i.test(text)) violations.push(text)
  })
  return violations
}

test('the main window is sandboxed and runs under the production CSP, and the app still works', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  const cspViolations = watchCsp(window)

  // Every app window is created sandboxed, with context isolation and no Node.
  const prefs = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map(w => {
      const p = (w.webContents as unknown as { getLastWebPreferences(): Electron.WebPreferences | null }).getLastWebPreferences()
      return { sandbox: p?.sandbox, contextIsolation: p?.contextIsolation, nodeIntegration: p?.nodeIntegration }
    }))
  expect(prefs.length).toBeGreaterThan(0)
  for (const p of prefs) expect(p).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false })

  // The built page carries the production CSP.
  const csp = await window.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '')
  expect(csp).toContain("default-src 'self'")
  expect(csp).not.toContain("'unsafe-eval'")
  expect(csp).not.toContain('localhost:8097')
  expect(await window.evaluate(() => [...document.scripts].some(s => s.src.includes('8097') || s.textContent?.includes('8097')))).toBe(false)

  // The page cannot turn strings into code. Checked with webContents.executeJavaScript,
  // which runs in the page under its CSP (Playwright's own evaluate is exempt from it).
  const blocked = await app.evaluate(async ({ BrowserWindow }) => {
    const run = (code: string) => BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(
      `(() => { try { return String(${code}) } catch (e) { return e.name } })()`)
    return { eval: await run("eval('1 + 1')"), fn: await run("new Function('return 2')()") }
  })
  expect(blocked).toEqual({ eval: 'EvalError', fn: 'EvalError' })
  cspViolations.length = 0 // those two refusals are expected

  // The sandboxed preload still exposes the app API, and the app works end to end:
  // onboarding (connection test over HTTP), a streamed chat with code, a table and a diagram.
  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, 'Show me the hardening check')
  await expect(transcriptMessage(window, 'Hardening check reply.')).toBeVisible({ timeout: 90_000 })
  await expect(window.getByText('const answer').first()).toBeVisible()
  await expect(window.getByRole('table').first()).toBeVisible()
  await window.waitForTimeout(2_000)

  expect(cspViolations).toEqual([])
  expect(pageErrors).toEqual([])
})

test('opening a link goes through the main-process bridge and its URL check', async ({ launch }) => {
  const { app, window } = await launch()
  await window.getByText('Setup later').click()
  await expect(window.getByRole('button', { name: /^New/ }).first()).toBeVisible()

  // Record instead of opening a real browser.
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as any).__e2eOpened = opened
    shell.openExternal = async (url: string) => { opened.push(url) }
  })
  const opened = () => app.evaluate(() => (globalThis as any).__e2eOpened as string[])

  // Settings > App > Privacy policy "Open": renderer -> server -> sandboxed preload -> main bridge -> shell
  await window.locator('button:has(svg.lucide-settings)').first().click()
  await window.getByRole('button', { name: 'Open', exact: true }).click()
  await expect.poll(opened).toEqual(['https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/PRIVACY.md'])

  // A dangerous scheme never reaches the shell.
  const blocked = await window.evaluate(() => (globalThis as any).electronAPI.openUrl('javascript:alert(1)').then(() => 'opened', (e: Error) => e.message))
  expect(blocked).not.toBe('opened')
  expect(await opened()).toHaveLength(1)
})

test('remote agents cannot run JavaScript in the built-in browser unless the user allows it', async ({ launch, profile }) => {
  const { window } = await launch()
  await window.getByText('Setup later').click()
  expect(await window.evaluate(() => (globalThis as any).electronAPI.getAllowRemoteEvaluate())).toBe(false)

  await window.locator('button:has(svg.lucide-settings)').first().click()
  const row = window.locator('div', { hasText: /^Allow remote agents to run JavaScript/ }).filter({ has: window.getByRole('switch') }).last()
  const toggle = row.getByRole('switch')
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).allowRemoteEvaluate).toBe(true)
  expect(await window.evaluate(() => (globalThis as any).electronAPI.getAllowRemoteEvaluate())).toBe(true)
})
