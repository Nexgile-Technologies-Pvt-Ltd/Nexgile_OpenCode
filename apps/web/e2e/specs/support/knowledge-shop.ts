/**
 * KNW-1: a project with the new Knowledge page, and what the browser tests of it look for. The files are made up: notes about a shop,
 * and the fixtures of the server's tests.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import type { KnowledgeFile, SpecProjectDetail } from '@nexgile/platform-client'
import { addProjectMember, clientOf, createProject, expect, setNewScreens, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

/** A file is read within this on the local stack (SAG-02's acceptance: 60 s). */
export const READ_MS = 60_000

const FIXTURES = join(import.meta.dirname, '../../../../../packages/file-readers/src/__tests__/fixtures')
export interface PickedFile {
  name: string
  mimeType: string
  buffer: Buffer
}
export const fixture = (file: string, mimeType: string, name = file): PickedFile => ({ name, mimeType, buffer: readFileSync(join(FIXTURES, file)) })
export const md = (name: string, text = 'What a customer said about the shop.'): PickedFile => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(`# ${name.replace(/\.md$/, '')}\n\n${text}\n`) })

export interface KnowledgeShop {
  team: SpecsTeam
  project: SpecProjectDetail
  params: { orgId: string; projectId: string }
  /** The page with nothing open. */
  path: string
  folder(name: string, parentId?: string | null): Promise<string>
  files(): Promise<KnowledgeFile[]>
}

export async function knowledgeShop(team: SpecsTeam, people: Record<string, 'editor' | 'viewer'> = {}, key = 'SHOP'): Promise<KnowledgeShop> {
  const client = clientOf(team)
  await setNewScreens(team, true)
  const project = await createProject(team, { name: 'Storefront checkout', key })
  for (const [email, role] of Object.entries(people)) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  return {
    team, project, params,
    path: `${specsPaths.project(team.orgSlug, key)}/knowledge`,
    folder: async (name, parentId = null) => (await client.call('specs.knowledge.project.folders.create', { params, body: { name, parentId } })).folder.id,
    files: async () => (await client.call('specs.knowledge.project.list', { params, query: { limit: 100 } })).items,
  }
}

// ---- the page ----

export const homeOf = (page: Page) => page.locator('[data-knowledge-home]')
export const fileOf = (page: Page) => page.locator('[data-knowledge-file-page]')
export const folderPageOf = (page: Page) => page.locator('[data-knowledge-folder-page]')
export const stripOf = (page: Page) => page.locator('[data-knowledge-strip]')
export const barTitle = (page: Page) => page.locator('[data-bar-part="title"]')
export const aboutOf = (page: Page) => page.locator('[data-knowledge-about]')
export const dialogOf = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
/** The row in the tree with exactly this name. */
export const rowOf = (page: Page, name: string): Locator => page.locator('.document-tree > li').filter({ has: page.locator('.tree-name > span', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) })
/** The tree from the top, as a person sees it: how far a row stands to the right as spaces, its name, and what its sign says. */
export const linesOf = (page: Page): Promise<string[]> =>
  page.locator('.document-tree > li').evaluateAll((rows) =>
    rows.map((row) => {
      const sign = row.querySelector('.tree-sign')?.getAttribute('title')
      return `${'  '.repeat(Number(row.getAttribute('aria-level')) - 1)}${row.querySelector('.tree-name')?.textContent ?? ''}${sign ? ` [${sign}]` : ''}`
    }),
  )
/** The tree without the place for one's own notes (KNW-3) while nothing is in it: who may only look on in the organisation has none. */
const withoutOwnPlace = (lines: string[]) => (lines.slice(-2).join() === 'Only you,  My notes' ? lines.slice(0, -2) : lines)
/** The person's own place counts only where `lines` names it. */
export const expectLines = (page: Page, lines: readonly string[], message?: string) =>
  expect.poll(async () => (lines.includes('Only you') ? await linesOf(page) : withoutOwnPlace(await linesOf(page))), { ...(message ? { message } : {}), timeout: 15_000 }).toEqual(lines)

/** A screen on which the tree stands beside the page, as in the plan's pictures. */
export const DESK = { width: 1440, height: 900 }

/** Picks files as the button does, and waits until each of them was read, or cannot be. */
export async function addFiles(page: Page, files: readonly PickedFile[]): Promise<void> {
  await page.locator('[data-knowledge-file-input]').setInputFiles([...files])
  await expect(page.locator('[data-knowledge-added]')).toHaveAttribute('data-knowledge-added', String(files.length), { timeout: READ_MS })
  await expect(page.locator('[data-knowledge-added-reading]')).toHaveCount(0, { timeout: READ_MS })
}

/** What a menu that is open offers, in its order. */
export const menuOf = (page: Page) => page.getByRole('menuitem').allTextContents()
export async function openRowMenu(page: Page, name: string): Promise<void> {
  // the button is there while the pointer is on the row, and rows that open meanwhile push it down
  await expect(async () => {
    await rowOf(page, name).hover({ timeout: 2_000 })
    await rowOf(page, name).locator('.tree-menu button').click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await expect(page.getByRole('menuitem').first()).toBeVisible()
}

/** Opens the menu of a row and presses one of its lines. */
export async function rowAction(page: Page, name: string, action: string): Promise<void> {
  await openRowMenu(page, name)
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}
/** A name for a folder, a note or a file, typed into the window that asks for it. */
export async function giveName(page: Page, name: string): Promise<void> {
  await page.locator('[data-knowledge-name]').fill(name)
  await page.locator('[data-knowledge-name-save]').click()
}
/** Presses a line of the menu in the bar. */
export async function barAction(page: Page, action: string): Promise<void> {
  await page.locator('[data-bar-part="menu"]').click()
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}

export const noWiderThanScreen = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
