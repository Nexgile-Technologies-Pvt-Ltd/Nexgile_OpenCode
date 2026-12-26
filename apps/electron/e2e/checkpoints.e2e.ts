/**
 * Per-prompt checkpoints (KR-107 Restore, KR-108 Revert).
 *
 * The fake model writes a file on the first prompt and edits it on the second, through the Pi
 * agent's real `write`/`edit` tools. Revert puts the file back to what the first prompt wrote;
 * Restore at the second prompt takes the conversation back to before it (the prompt returns to
 * the composer, and the model's context no longer holds it); Restore at the first prompt removes
 * the file the conversation created and empties the transcript.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'

const REPLY = 'Plain reply from the fake model.'
const CREATE_PROMPT = 'Create the notes file'
const UPDATE_PROMPT = 'Update the notes file'
const RECALL_PROMPT = 'What did we do so far'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

/** The Restore action beside Copy under one user message (it shows on hover; the click works either way). */
const restoreButtonFor = (window: Page, prompt: string) =>
  window.locator('.group\\/user-message').filter({ hasText: prompt }).getByRole('button', { name: 'Restore checkpoint' })

const composer = (window: Page) => window.locator('[contenteditable="true"]').first()

test('restores files and conversation to a prompt and reverts the latest turn (KR-107, KR-108)', async ({ launch, profile }) => {
  const projectDir = join(profile.home, 'project')
  mkdirSync(projectDir, { recursive: true })
  const notes = join(projectDir, 'notes.txt')

  llm = await startFakeLlmServer({
    reply: REPLY,
    respond: toolCallsOnPrompt({
      [CREATE_PROMPT]: [{ name: 'write', arguments: { path: notes, content: 'first version\n' } }],
      [UPDATE_PROMPT]: [{ name: 'edit', arguments: { path: notes, edits: [{ oldText: 'first version', newText: 'second version' }] } }],
    }),
  })

  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)

  // Explore mode blocks writes: switch the session to Execute.
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()

  // Prompt 1 writes the file, prompt 2 edits it.
  await sendPrompt(window, CREATE_PROMPT)
  await expect(transcriptMessage(window, /^Tool result:/)).toBeVisible({ timeout: 90_000 })
  await expect.poll(() => existsSync(notes) && readFileSync(notes, 'utf-8')).toBe('first version\n')

  await sendPrompt(window, UPDATE_PROMPT)
  await expect(window.getByRole('paragraph').filter({ hasText: /^Tool result:/ })).toHaveCount(2, { timeout: 90_000 })
  await expect.poll(() => readFileSync(notes, 'utf-8')).toBe('second version\n')

  // KR-108: Revert undoes the latest turn's file change and keeps the conversation.
  // The turn's changes card ("Edited 1 file") carries the Undo
  await expect(window.getByRole('group', { name: 'Edited 1 file' })).toBeVisible()
  // A line typed by hand after the turn: Undo names the file and asks before it takes that line too (#1113)
  writeFileSync(notes, 'second version\nby hand\n')
  await window.getByRole('button', { name: 'Undo: revert changes' }).click()
  const later = window.getByRole('dialog', { name: 'Undo later changes too?' })
  await expect(later.getByRole('list', { name: 'Files that will change' })).toContainText('notes.txt')
  await expect(later.getByText('Changed after the agent edited it: those changes are lost too')).toBeVisible()
  await later.getByRole('button', { name: 'Cancel' }).click()
  await expect(later).toBeHidden()
  expect(readFileSync(notes, 'utf-8')).toBe('second version\nby hand\n')
  await window.getByRole('button', { name: 'Undo: revert changes' }).click()
  await later.getByRole('button', { name: 'Undo everything' }).click()
  await expect.poll(() => readFileSync(notes, 'utf-8')).toBe('first version\n')
  await expect(window.getByText(/Reverted the latest turn’s changes to 1 file/)).toBeVisible()
  await expect(window.getByRole('button', { name: 'Undo: revert changes' })).toBeHidden()
  await expect(transcriptMessage(window, UPDATE_PROMPT)).toBeVisible()

  // The box already holds the prompt (as an earlier restore leaves it): Restore replaces the
  // box's text, so the prompt is not there twice.
  await composer(window).click()
  await window.keyboard.type(UPDATE_PROMPT)

  // KR-107: Restore at prompt 2. The file already matches, so the dialog lists no file changes.
  await restoreButtonFor(window, UPDATE_PROMPT).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText('Restore checkpoint?')).toBeVisible()
  await expect(dialog.getByText('No files will change.')).toBeVisible()
  await expect(dialog.getByText('Files that a command changed are not part of a checkpoint. They stay as they are.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(transcriptMessage(window, UPDATE_PROMPT)).toBeHidden()
  await expect(transcriptMessage(window, CREATE_PROMPT)).toBeVisible()
  // The restored prompt is back in the composer, once.
  await expect(composer(window)).toHaveText(UPDATE_PROMPT)

  // The agent continues from that point: the next request carries prompt 1 but not prompt 2.
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+a')
  await window.keyboard.press('Backspace')
  await sendPrompt(window, RECALL_PROMPT)
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })
  const recall = [...llm.requests].reverse().find(r => r.body?.stream === true && Array.isArray(r.body?.tools) && lastUserText(r.body).includes(RECALL_PROMPT))
  expect(recall).toBeDefined()
  const context = JSON.stringify(recall!.body.messages)
  expect(context).toContain(CREATE_PROMPT)
  expect(context).not.toContain(UPDATE_PROMPT)
  // In place: the Pi session was cut, not replaced by a transcript summary, so prompt 1's tool call is still there.
  expect(context).not.toContain('branch_seed_context')
  expect(recall!.body.messages.some((m: any) => m?.role === 'tool')).toBe(true)

  // KR-107: Restore at prompt 1 lists the file it will delete, then removes it and empties the transcript.
  await restoreButtonFor(window, CREATE_PROMPT).click()
  await expect(dialog.getByRole('list', { name: 'Files that will change' })).toContainText('notes.txt')
  await expect(dialog.getByText('Delete (new file)')).toBeVisible()
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => existsSync(notes)).toBe(false)
  await expect(transcriptMessage(window, CREATE_PROMPT)).toBeHidden()
  await expect(transcriptMessage(window, RECALL_PROMPT)).toBeHidden()
  await expect(composer(window)).toContainText(CREATE_PROMPT)

  expect(pageErrors).toEqual([])
})
