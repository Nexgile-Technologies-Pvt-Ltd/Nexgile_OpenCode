/**
 * Spec fixes from the Windows QA run of 2026-11-10 (group C).
 *
 * Item 6   Task prompts named the spec documents by absolute path; on Windows the chat bubble
 *          (Markdown, where `\.` escapes a dot) showed `C:\…\project.nexgile\specs\…`. They now
 *          name them relative to the project, with `/`, in backticks.
 * Item 12  A task step that made no progress stayed "Running" for an hour. A step whose turn
 *          shows no activity for the stall limit now fails, its task goes back to to-do and the
 *          spec page says why (the limit is shortened here with NEXGILE_TASK_STALL_TIMEOUT_MS).
 * Item 14  The Specs panel followed the focused chat's folder, so a chat without a folder emptied
 *          it and pointed at the workspace's config folder. It now keeps its own folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, transcriptMessage } from './support/setup'

const REPLY = 'I wrote the first spec document.'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: REPLY, respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

const chatRequests = () => llm.requests.filter(r => r.body?.stream === true && !systemPromptText(r.body).startsWith('Reply with ONLY'))

function findSpecDir(roots: string[], name: string): string | null {
  for (const root of roots) {
    if (!existsSync(root)) continue
    const entries = readdirSync(root, { recursive: true }) as string[]
    const suffix = join('.nexgile', 'specs', name)
    const match = entries.find(entry => String(entry).endsWith(suffix))
    if (match) return join(root, String(match))
  }
  return null
}

async function newChat(window: Page): Promise<void> {
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
}

test('items 6 and 12: task prompts name the spec by its project path, and a stalled task fails with a reason', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch({ env: { NEXGILE_TASK_STALL_TIMEOUT_MS: '4000' } })
  await completeOnboardingWithFakeLlm(window, llm)

  respond = (body) => {
    const user = lastUserText(body)
    if (user.includes('Implement task 1 ')) return { content: 'Task 1 is implemented and its tests pass.' }
    // Task 2: the stream opens, then nothing comes (a hung provider request)
    if (user.includes('Implement task 2 ')) return { content: '', delayMs: 120_000 }
    return undefined
  }

  await openCustomizeEntry(window, 'Specs')
  await window.getByRole('button', { name: 'New spec' }).first().click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Spec name' }).fill('Greet endpoint')
  await dialog.getByRole('textbox', { name: 'Description' }).fill('GET /greet says hello')
  await dialog.getByRole('button', { name: 'Create spec' }).click()
  await expect.poll(() => findSpecDir([profile.home, profile.configDir], 'greet-endpoint')).not.toBeNull()
  const specDir = findSpecDir([profile.home, profile.configDir], 'greet-endpoint')!
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const tasksPath = join(specDir, 'tasks.md')
  writeFileSync(tasksPath, ['# Implementation Plan', '', '- [ ] 1. Add the route', '- [ ] 2. Add the tests', ''].join('\n'))

  await openCustomizeEntry(window, 'Specs')
  await window.locator('[data-list-role="specs"]').locator('[data-spec-name="greet-endpoint"]').click()
  await window.getByRole('tablist', { name: 'Spec documents' }).getByRole('tab', { name: /Tasks/ }).click()
  const panel = window.getByTestId('spec-tasks')
  await expect(panel.getByText('2 tasks to do, in 2 parallel waves')).toBeVisible()
  await panel.getByRole('button', { name: 'Run all Tasks' }).click()

  // Item 6: the documents are named relative to the project root, with /, in backticks
  await expect.poll(() => chatRequests().some(r => lastUserText(r.body).includes('Implement task 1 ')), { timeout: 60_000 }).toBe(true)
  const prompt = chatRequests().map(r => lastUserText(r.body)).find(text => text.includes('Implement task 1 '))!
  expect(prompt).toContain('`.nexgile/specs/greet-endpoint/requirements.md`, `.nexgile/specs/greet-endpoint/design.md` and `.nexgile/specs/greet-endpoint/tasks.md`')
  expect(prompt).not.toContain(specDir)

  // Item 12: task 1 finishes (task 2 waits for it, in file order); task 2 stalls, fails after the limit and goes back to to-do
  await expect(window.getByText('Task 2 Add the tests failed')).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText(/stalled: no progress for 4 s/)).toBeVisible()
  await expect.poll(() => readFileSync(tasksPath, 'utf-8'), { timeout: 30_000 }).toMatch(/- \[x\] 1\. Add the route[\s\S]*- \[ \] 2\. Add the tests/)
  await expect(panel.locator('[data-task-id="2"]')).toHaveAttribute('data-status', 'not_started', { timeout: 15_000 })
  // The run is over: it can start again
  await expect(panel.getByRole('button', { name: 'Run all Tasks' })).toBeEnabled()

  expect(pageErrors).toEqual([])
})

test('item 14: the Specs panel keeps its own folder when the focused chat has none', async ({ launch, profile }) => {
  const projectDir = join(profile.home, 'shop')
  const specDir = join(projectDir, '.nexgile', 'specs', 'checkout')
  mkdirSync(specDir, { recursive: true })
  writeFileSync(join(specDir, 'requirements.md'), '# Requirements\n\nPay for the cart.\n')
  const otherDir = join(profile.home, 'blog')
  mkdirSync(join(otherDir, '.nexgile', 'specs', 'comments'), { recursive: true })
  writeFileSync(join(otherDir, '.nexgile', 'specs', 'comments', 'requirements.md'), '# Requirements\n\nLet readers comment.\n')

  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const specs = window.locator('[data-list-role="specs"]')
  const folderName = window.getByTestId('specs-folder-name')
  const pickFolder = (dir: string) => app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [d] })) as typeof dialog.showOpenDialog
  }, dir)

  // A chat without a folder: no working folder, and the empty state no longer points at the
  // workspace's config folder
  await openCustomizeEntry(window, 'Specs')
  await expect(window.getByText('No specs yet')).toBeVisible()
  await expect(folderName).toHaveText('No working folder')
  await expect(window.getByText(/No working folder is open/)).toBeVisible()
  await expect(window.getByText(/They live in/)).toHaveCount(0)

  // A chat in the project: the panel follows it
  await newChat(window)
  await pickFolder(projectDir)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByRole('button', { name: 'Choose Folder...' }).click()
  await expect(window.getByRole('button', { name: 'shop' })).toBeVisible()
  await openCustomizeEntry(window, 'Specs')
  await expect(specs.locator('[data-spec-name="checkout"]')).toBeVisible()
  await expect(folderName).toHaveText('shop')
  await expect(folderName).toHaveAttribute('title', join(projectDir, '.nexgile', 'specs'))

  // QA: focusing a chat without a folder emptied the panel. It now stays on the last project.
  await newChat(window)
  await openCustomizeEntry(window, 'Specs')
  await expect(specs.locator('[data-spec-name="checkout"]')).toBeVisible()
  await expect(folderName).toHaveText('shop')

  // A page loaded again on a spec has no focused chat: it opens the same spec, not "Spec not found"
  await specs.locator('[data-spec-name="checkout"]').click()
  await expect(window.getByRole('paragraph').filter({ hasText: 'Pay for the cart.' })).toBeVisible()
  await window.reload()
  await expect(window.getByRole('paragraph').filter({ hasText: 'Pay for the cart.' })).toBeVisible({ timeout: 30_000 })
  await expect(folderName).toHaveText('shop')

  // Pick another folder in the panel: it stays there, whatever chat is focused
  await pickFolder(otherDir)
  await window.getByRole('button', { name: 'Change the folder these specs come from' }).click()
  await window.getByRole('menuitem', { name: 'Choose folder…' }).click()
  await expect(specs.locator('[data-spec-name="comments"]')).toBeVisible()
  await expect(folderName).toHaveText('blog')
  await window.locator('[data-list-role="specs"] [data-spec-name="comments"]').click()
  await expect(window.getByRole('paragraph').filter({ hasText: 'Let readers comment.' })).toBeVisible()
  await newChat(window)
  await openCustomizeEntry(window, 'Specs')
  await expect(folderName).toHaveText('blog')

  // The menu lists the recent folders and can follow the focused chat again
  await window.getByRole('button', { name: 'Change the folder these specs come from' }).click()
  await expect(window.getByRole('menuitem', { name: /^shop/ })).toBeVisible()
  await window.getByRole('menuitem', { name: 'Follow the focused chat' }).click()
  await expect(folderName).toHaveText('shop')
  await expect(specs.locator('[data-spec-name="checkout"]')).toBeVisible()

  expect(pageErrors).toEqual([])
})
