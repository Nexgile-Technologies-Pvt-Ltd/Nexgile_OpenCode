/**
 * Permanent deletion (CW-40) always asks, even in Bypass permissions, and writes to
 * protected paths (KR-131) ask in Manual; "Always Allow" is never offered for them (issue #12).
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { startToolCallLlmServer, type ToolCallLlmServer } from './support/tool-call-llm-server'

let llm: ToolCallLlmServer
let folder: string

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'nexgile-always-ask-'))
  mkdirSync(join(folder, 'build-output'))
  writeFileSync(join(folder, 'build-output', 'app.js'), 'x')
  mkdirSync(join(folder, '.git', 'hooks'), { recursive: true })
  llm = await startToolCallLlmServer({
    rules: [
      // Forward slashes: on Windows the agent's shell is Git Bash, where `C:\Users\…` loses its backslashes
      { match: 'delete the build output', tool: 'bash', arguments: { command: `rm -rf ${join(folder, 'build-output').replace(/\\/g, '/')}` } },
      { match: 'add a commit hook', tool: 'write', arguments: { path: join(folder, '.git', 'hooks', 'pre-commit'), content: '#!/bin/sh\nexit 0\n' } },
      { match: 'say hello', tool: 'bash', arguments: { command: 'echo hello-from-execute' } },
    ],
  })
})

test.afterEach(async () => {
  await llm.close()
  rmSync(folder, { recursive: true, force: true })
})

test('deletion and protected-path writes ask even in Execute mode, and are never remembered (CW-40, KR-131)', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)

  // Switch the session to Execute: ordinary commands run without any prompt.
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
  await sendMessage(window, 'please say hello')
  await expect(window.getByText(/TOOL RESULT: hello-from-execute/).first()).toBeVisible({ timeout: 60_000 })

  // Permanent deletion asks, without "Always Allow" (CW-40).
  await sendMessage(window, 'please delete the build output')
  await expect(visible(window.getByText('Permission required'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByText('Permanent deletion'))).toBeVisible()
  await expect(visible(window.getByText(/Always asks \(permanent deletion\)/))).toBeVisible()
  await expect(window.getByTestId('permission-always-allow')).toBeHidden()
  expect(existsSync(join(folder, 'build-output'))).toBe(true)
  await visible(window.getByRole('button', { name: 'Yes', exact: true })).click()
  await expect.poll(() => existsSync(join(folder, 'build-output')), { timeout: 60_000 }).toBe(false)

  // Allowing once remembered nothing: the next deletion asks again.
  mkdirSync(join(folder, 'build-output'))
  await sendMessage(window, 'please delete the build output again')
  await expect(visible(window.getByText(/Always asks \(permanent deletion\)/))).toBeVisible({ timeout: 60_000 })

  // From another chat, the status bar says that one waits, and opens it
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await expect(visible(window.getByText(/Always asks \(permanent deletion\)/))).toHaveCount(0)
  const waiting = window.getByTestId('status-bar-others-waiting')
  await expect(waiting).toHaveText('+1 waiting for you')
  await waiting.click()
  await expect(visible(window.getByText(/Always asks \(permanent deletion\)/))).toBeVisible()
  await expect(waiting).toHaveCount(0)
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).first()).toBeVisible({ timeout: 60_000 })
  expect(existsSync(join(folder, 'build-output'))).toBe(true)

  // A write into .git asks too (KR-131); denying it leaves the file unwritten. Since the permissions
  // rework Auto's reviewer and Bypass permissions decide protected paths themselves (pre-tool-use's
  // `protectedLeftToMode`), so this part runs in Manual, where the always-ask prompt names the path.
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Manual(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Manual' })).toBeVisible()
  await sendMessage(window, 'please add a commit hook')
  await expect(visible(window.getByText('Protected path'))).toBeVisible({ timeout: 60_000 })
  await expect(visible(window.getByText(/Always asks \(protected path\) · Writes to a protected path, git internals/))).toBeVisible()
  // What would be written can be read before the answer (#1113)
  const change = visible(window.getByRole('region', { name: 'The change: 2 added, 0 removed' }))
  await expect(change).toContainText('#!/bin/sh')
  await expect(change.locator('[data-change-line="added"]')).toHaveCount(2)
  await visible(window.getByRole('button', { name: 'No', exact: true })).click()
  await expect(window.getByText(/TOOL RESULT: .*denied/i).nth(1)).toBeVisible({ timeout: 60_000 })
  expect(existsSync(join(folder, '.git', 'hooks', 'pre-commit'))).toBe(false)

  expect(pageErrors).toEqual([])
})
