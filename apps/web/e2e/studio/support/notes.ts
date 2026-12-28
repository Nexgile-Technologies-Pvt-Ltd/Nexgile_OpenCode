/** Notes on the picture of a workflow (FLW-8) for the browser tests. */
import { expect, type Locator, type Page } from '@playwright/test'
import { stringify } from 'yaml'
import type { PackageNote } from '../../../../../packages/agent-spec/src/schema/index.ts'
import { en } from '../../support/session-checks.ts'
import type { TextFile } from './projects.ts'

export const card = (page: Page, id: string) => page.locator(`[data-note-card="${id}"]`)
export const cards = (page: Page) => page.locator('[data-note-card]')
export const notePage = (page: Page, id?: string) => page.locator(id === undefined ? '[data-note-page]' : `[data-note-page="${id}"]`)
export const newNote = (page: Page) => page.locator('[data-new-note]')
export const list = (page: Page) => page.locator('[data-notes-list]')
export const row = (page: Page, id: string) => page.locator(`[data-notes-list] [data-note-row="${id}"]`)
export const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
/** The field for the text of a note or of an answer. */
export const words = (within: Locator, label: 'studio.notes.text' | 'studio.notes.answerTo') => within.getByRole('textbox', { name: en(label), exact: true })
export const press = (within: Locator, name: 'studio.notes.write' | 'studio.notes.answer' | 'studio.notes.save') => within.getByRole('button', { name: en(name), exact: true }).click()
/** Everything is a version of the project. */
export const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
export const openCount = (page: Page, count: number) => expect(page.locator('[data-notes-open]')).toHaveAttribute('data-notes-open', String(count))

/** Writes a note at the place that is chosen already, and gives the id that it got. */
export async function write(page: Page, text: string): Promise<string> {
  const before = await cards(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-note-card')))
  await words(newNote(page), 'studio.notes.text').fill(text)
  await press(newNote(page), 'studio.notes.write')
  await expect(newNote(page)).toHaveCount(0)
  const after = await cards(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-note-card')))
  const added = after.filter((id) => !before.includes(id))
  expect(added).toHaveLength(1)
  return added[0]!
}

export const noteFile = (note: PackageNote): TextFile => ({ path: `notes/${note.id}.yaml`, content: stringify(note) })

/** Where something is on the page. */
export async function boxOf(what: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await what.boundingBox()
  expect(box).not.toBeNull()
  return box!
}
