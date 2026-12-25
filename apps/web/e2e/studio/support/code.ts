/** The code editor of Studio for the browser tests (STU-6). */
import { expect, type Page } from '@playwright/test'
import { platformClient } from '../../support/platform.ts'
import { projectPath, type TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

export const REFUND = 'workflows/refund.yaml'

export const codePath = (org: StudioOrg, project: { id: string }, file?: string, line?: number): string =>
  `${projectPath(org, project)}/code${file ? `?${new URLSearchParams({ file, ...(line && { line: String(line) }) })}` : ''}`
/** The text of a file in the editor. */
export const text = (page: Page, file: string) => page.locator(`[data-code-text="${file}"]`)
export const bar = (page: Page) => page.locator('[data-save-bar]')
export const saved = (page: Page, version: number) => expect(page.locator(`[data-code-saved="${version}"]`)).toBeVisible()

/** Puts the cursor behind the first line with these words. Only the lines in the window are there. */
export async function cursorBehind(page: Page, file: string, words: string): Promise<void> {
  await text(page, file).locator('.cm-line', { hasText: words }).first().click()
  await page.keyboard.press('End')
}

/** The newest version, as the server has it. */
export async function filesOf(page: Page, org: StudioOrg, project: { id: string }): Promise<{ version: number; files: Map<string, string> }> {
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await client.call('studio.projects.get', { params })
  const { files } = await client.call('studio.versions.package', { params: { ...params, version } })
  return { version, files: new Map(files.map(({ path, content }) => [path, content])) }
}

export const colleagueSaves = (page: Page, org: StudioOrg, project: { id: string }, base: number, files: TextFile[]) =>
  platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, files, message: 'From another window' } })
