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

export const colleagueSaves = (page: Page, org: StudioOrg, project: { id: string }, base: number, files: TextFile[], deleted: string[] = []) =>
  platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, files, deleted, message: 'From another window' } })

/** `workflows/long.yaml`: more than 5,000 lines, and nothing to repair in them. */
export function longWorkflow(): string {
  const field = (name: string) => ['id: ', 'label: What about ', 'kind: text\n', 'required: true\n', 'max_length: 100\n'].map((line) => (line.endsWith('\n') ? line : `${line}${name}\n`)).map((line, index) => `${index === 0 ? '      - ' : '        '}${line}`).join('')
  const step = (n: number) => `  - id: ask-${n}\n    title: Question ${n}\n    kind: ask\n    to: role:finance-lead\n    question: What about number ${n}?\n    form:\n${['a', 'b', 'c', 'd'].map(field).join('')}    deadline: 48h\n    stand_in: role:finance-head\n`
  return `id: long\ntitle: Long\ntime_zone: Europe/Berlin\ncase: { key: "\${input.a}" }\ntriggers: []\ninput: { type: object, properties: { a: { type: string } }, required: [a] }\nsteps:\n${Array.from({ length: 180 }, (_, n) => step(n)).join('')}deadline: 10d\n`
}
