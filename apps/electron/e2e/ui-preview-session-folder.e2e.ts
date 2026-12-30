/**
 * Session-folder previews and Save to folder (ART-04), end to end. Since ART-26 (#259) UI Designer
 * makes html artifacts (artifacts-ui-designer.e2e.ts), so a chat with previews in the session's
 * folder is an older one; a mode file with the same edit group (`folder: 'session'`) writes one here:
 *
 * - The turn writes its preview in the session's own folder: the project's `git status`
 *   stays empty, and the Preview button opens the preview rendered.
 * - The Preview window's **Save to folder** copies it to agent_generated/ui-preview/<name>.html in
 *   the project, and only then.
 * - A preview an older chat wrote in the project folder still opens, with no Save to folder.
 *
 * The app runs the Pi backend against the fake model.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  lastUserText,
  startFakeLlmServer,
  toolCallsOnPrompt,
  type FakeLlmServer,
  type FakeResponder,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { pickMode } from './support/modes'
import { isWritten } from './support/files'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

const CARD_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>Pricing</title></head><body><h1 id="title">Pro plan</h1><p>$12 a month</p></body></html>\n'
const OLD_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>Old</title></head><body><h1 id="title">Older preview</h1></body></html>\n'

async function setPermission(window: Page, name: 'Manual' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
}

/** A session-folder mode, as UI Designer was before ART-26: it may write only ui-preview/<name>.html there. */
const PREVIEW_MODES = {
  customModes: [{
    slug: 'preview-writer',
    name: 'Preview Writer',
    roleDefinition: 'You write UI previews in the session folder.',
    groups: ['read', ['edit', { fileRegex: '^ui-preview/[^/]+\\.html$', folder: 'session', description: "UI preview HTML files in this session's folder, ui-preview/<name>.html" }]],
  }],
}

/** The mode writes the pricing card in the session's folder; an older chat wrote in the project. */
const responder: FakeResponder = (body) => {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  if (messages[messages.length - 1]?.role === 'tool') return toolCallsOnPrompt({})(body)
  const text = lastUserText(body)
  if (text.includes('DESIGN_CARD')) {
    const folder = /<session_folder>\n([^\n]+?)\/?\n/.exec(text)?.[1] ?? 'NO_SESSION_FOLDER'
    return { toolCalls: [{ name: 'write', arguments: { path: `${folder}/ui-preview/pricing-card.html`, content: CARD_HTML } }] }
  }
  if (text.includes('OLD_PREVIEW')) {
    return { toolCalls: [{ name: 'write', arguments: { path: 'agent_generated/ui-preview/old-screen.html', content: OLD_HTML } }] }
  }
  return undefined
}

test('session-folder previews stay out of the project until Save to folder', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'src'), { recursive: true })
  writeFileSync(join(project, 'src', 'main.ts'), 'export {}\n')
  writeFileSync(join(project, '.nexgilemodes'), JSON.stringify(PREVIEW_MODES, null, 2))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' })
  git('init', '-q')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'add', '-A')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'start')

  llm = await startFakeLlmServer({ reply: 'Design ready.', respond: responder })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await setPermission(window, 'Bypass permissions')

  // The mode writes the card in the session's folder: nothing new in the project
  await pickMode(window, 'preview-writer')
  await sendPrompt(window, 'a pricing card DESIGN_CARD')
  const previewButton = window.locator('[data-ui-preview]')
  await expect(previewButton).toHaveCount(1, { timeout: 90_000 })
  await expect(previewButton).toHaveText('Preview pricing-card.html')
  // Written at the session folder the turn was given, in the app's data, not in the project
  const designRequest = llm.requests.find(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes('DESIGN_CARD'))
  const sessionFolder = /<session_folder>\n([^\n]+?)\/?\n/.exec(lastUserText(designRequest?.body))?.[1]
  expect(sessionFolder).toBeTruthy()
  // (The block gives the path with forward slashes, on Windows too: compare the folders themselves.)
  expect(realpathSync.native(sessionFolder!).startsWith(realpathSync.native(profile.configDir))).toBe(true)
  const written = join(sessionFolder!, 'ui-preview', 'pricing-card.html')
  expect(readFileSync(written, 'utf8')).toBe(CARD_HTML)
  expect(git('status', '--porcelain')).toBe('')

  // The Preview button opens it rendered, with Save to folder
  await previewButton.click()
  const frame = window.frameLocator('iframe').last()
  await expect(frame.locator('#title')).toHaveText('Pro plan', { timeout: 30_000 })
  const save = window.locator('[data-ui-preview-save]')
  await expect(save).toBeVisible()
  await expect(save).toHaveText('Save to folder')
  await expect(save).toHaveAttribute('title', "Copy this preview to agent_generated/ui-preview/ in this chat's folder")
  await window.waitForTimeout(600) // the overlay fades in; for the screenshot only
  await window.screenshot({ path: test.info().outputPath('ui-preview-save.png') })
  // Still nothing in the project until the click
  expect(existsSync(join(project, 'agent_generated'))).toBe(false)

  await save.click()
  const saved = join(project, 'agent_generated', 'ui-preview', 'pricing-card.html')
  await expect(window.getByText('Saved to the folder')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => isWritten(saved)).toBe(true)
  expect(readFileSync(saved, 'utf8')).toBe(CARD_HTML)
  expect(git('status', '--porcelain', '-uall')).toBe('?? agent_generated/ui-preview/pricing-card.html\n')
  await window.keyboard.press('Escape')

  // An older chat's preview in the project folder still opens, without Save to folder
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await setPermission(window, 'Bypass permissions')
  await pickMode(window, 'code')
  await sendPrompt(window, 'the earlier preview OLD_PREVIEW')
  const oldButton = window.locator('[data-ui-preview]')
  await expect(oldButton).toHaveCount(1, { timeout: 90_000 })
  await expect(oldButton).toHaveText('Preview old-screen.html')
  await oldButton.click()
  await expect(window.frameLocator('iframe').last().locator('#title')).toHaveText('Older preview', { timeout: 30_000 })
  await expect(window.locator('[data-ui-preview-save]')).toHaveCount(0)
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})
