/**
 * SPC-08's product and steering documents on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Front matter (step 3): the document page opens on the Front matter tab; File match with `src/**\/*.ts` keeps an
 *   unknown key and a comment line and the desktop's reader gets `fileMatch` and the pattern from the stored text; Auto
 *   without a description shows the panel's error and a description clears it; typing over the front matter is refused
 *   with where to change it; a Commenter (Suggesting) reads the fields but cannot change them; front matter with an
 *   alias chain is "too large or complex to edit here", stays as it is and the tab keeps answering. axe finds no
 *   serious or critical issue on the panel.
 * - Size rules (step 4): a steering document that grows past 256 KB shows the size message and the stored Markdown
 *   stays at the last text within the limit; a 20,000-character `always` document shows the 16,000-character warning
 *   and a `manual` one does not.
 */
import type { Page } from '@playwright/test'
import type { ProjectDocumentSummary } from '@nexgile/platform-client'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { collabStatus, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'

const COMMENTER = 'member@acme.test'

const OWNED = '---\n# who looks after this file\ninclusion: always\nowner: platform-team\n---\n\n# Technology\n\nUse Bun for everything.\n'

/** A steering or product document of the project, its text seeded before anyone opens it. */
async function projectDoc(team: SpecsTeam, projectId: string, name: string, markdown: string, kind: 'steering' | 'product' = 'steering'): Promise<ProjectDocumentSummary> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind, name, title: name } })
  await seedDocument(team, doc.id, markdown)
  return doc
}

async function openProjectDoc(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await page.goto(`${specsPaths.project(team.orgSlug, key)}/product/${name}`)
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

const panel = (page: Page) => page.locator('[data-front-matter-panel]')
const field = (page: Page, name: string) => page.locator(`[data-front-matter-field="${name}"]`)

test('the Front matter tab: File match keeps unknown keys and comments; Auto needs a description; typing over it is refused; a Commenter only reads', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Product docs', key: 'PD' })
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  const doc = await projectDoc(team, project.id, 'tech', OWNED)

  await openProjectDoc(page, team, 'PD', 'tech')
  await expect(page.locator('[data-side-panel-body="front-matter"]')).toBeVisible()
  await expect(panel(page)).toHaveAttribute('data-front-matter-access', 'edit')
  await expect(field(page, 'inclusion')).toHaveValue('always')

  // File match: the patterns field and its error, then the pattern
  await field(page, 'inclusion').selectOption('fileMatch')
  await expect(page.locator('[data-front-matter-issue="patterns_required"]')).toBeVisible()
  await field(page, 'patterns').fill('src/**/*.ts')
  await field(page, 'patterns').press('Tab')
  await expect(page.locator('[data-front-matter-issue]')).toHaveCount(0)
  const stored = await untilStored(team, doc.id, md => md.includes('fileMatchPattern'), 'the file pattern')
  expect(stored).toContain('# who looks after this file\n')
  expect(stored).toContain('owner: platform-team\n')
  expect(stored.endsWith('\n# Technology\n\nUse Bun for everything.\n')).toBe(true)
  const read = parseSteeringContent(stored)
  expect({ inclusion: read.inclusion, patterns: read.fileMatchPattern }).toEqual({ inclusion: 'fileMatch', patterns: ['src/**/*.ts'] })
  await expectNoSeriousViolations(page, { include: '[data-side-panel]' })

  // Auto without a description: the error; a description clears it
  await field(page, 'inclusion').selectOption('auto')
  await expect(page.locator('[data-front-matter-issue="description_required"]')).toBeVisible()
  await expect(field(page, 'patterns')).toHaveCount(0)
  await field(page, 'description').fill('The technical ground rules')
  await field(page, 'description').press('Tab')
  await expect(page.locator('[data-front-matter-issue]')).toHaveCount(0)
  const auto = await untilStored(team, doc.id, md => md.includes('description: The technical ground rules'), 'the description')
  expect(parseSteeringContent(auto)).toMatchObject({ inclusion: 'auto', description: 'The technical ground rules' })
  expect(auto).not.toContain('fileMatchPattern')
  expect(auto).toContain('owner: platform-team\n')

  // Select all and type: the front matter would go, so nothing changes, and the page says where to change it
  await editorContent(page).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('x')
  await expect(page.locator('[data-edit-refused="specs.productDocs.frontMatter.usePanel"]')).toHaveText(en('specs.productDocs.frontMatter.usePanel'))
  await holds(() => storedMarkdown(team, doc.id), auto, 3_000, 'the stored Markdown')

  // A Commenter: Suggesting, and the fields read only
  const commenter = team.people[COMMENTER]!.page
  await openProjectDoc(commenter, team, 'PD', 'tech')
  await expect(commenter.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect(panel(commenter)).toHaveAttribute('data-front-matter-access', 'suggesting')
  await expect(commenter.locator('[data-front-matter-read-only="suggesting"]')).toHaveText(en('specs.productDocs.frontMatter.readOnlySuggesting'))
  await expect(field(commenter, 'inclusion')).toBeDisabled()
  await expect(field(commenter, 'inclusion')).toHaveValue('auto')
})

test('an alias chain is too complex to edit here: the text stays and the tab keeps answering', async ({ page, browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Hostile', key: 'HF' })
  const lines = ['inclusion: manual', 'a0: &a0 [x, x, x, x, x, x, x, x, x, x]']
  for (let i = 1; i < 10; i++) lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(', ')}]`)
  const markdown = `---\n${lines.join('\n')}\n---\n\n# Bomb\n\nBody.\n`
  const doc = await projectDoc(team, project.id, 'bomb', markdown)

  await openProjectDoc(page, team, 'HF', 'bomb')
  await expect(page.locator('[data-front-matter-too-complex="too_complex"]')).toContainText(en('specs.productDocs.frontMatter.tooComplex'))
  await expect(field(page, 'inclusion')).toBeDisabled()
  const started = Date.now()
  expect(await page.evaluate(() => 1 + 1)).toBe(2)
  expect(Date.now() - started).toBeLessThan(1000)
  await holds(() => storedMarkdown(team, doc.id), markdown, 3_000, 'the stored Markdown')
})

test('size rules: past 256 KB the size message and the last valid text; a 20,000-character always document shows the 16,000-character warning', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Sizes', key: 'SZ' })

  // 16,000 characters reach a chat
  await projectDoc(team, project.id, 'long', `---\ninclusion: always\n---\n\n# Long\n\n${'word '.repeat(4000)}\n`)
  await projectDoc(team, project.id, 'manual-long', `---\ninclusion: manual\n---\n\n# Long\n\n${'word '.repeat(4000)}\n`, 'product')
  await openProjectDoc(page, team, 'SZ', 'long')
  await expect(page.locator('[data-prompt-too-long]')).toContainText(en('specs.productDocs.promptTooLong', { max: '16,000', count: '20,00' }).replace(/\.$/, ''))
  await openProjectDoc(page, team, 'SZ', 'manual-long')
  await expect(page.locator('[data-prompt-too-long]')).toHaveCount(0)

  // 256 KB: a document just under it, then typing past it
  const head = '---\ninclusion: manual\n---\n\n# Big\n\n'
  const line = `${'x'.repeat(99)}\n\n`
  let body = ''
  while (Buffer.byteLength(head + body + line) <= 256 * 1024 - 200) body += line
  // 20 bytes under the limit: the last paragraph is "End." after padding
  const pad = 256 * 1024 - 20 - Buffer.byteLength(`${head}${body}End.\n`) - 2
  const markdown = `${head}${body}${'y'.repeat(pad)}\n\nEnd.\n`
  expect(Buffer.byteLength(markdown)).toBe(256 * 1024 - 20)
  const big = await projectDoc(team, project.id, 'big', markdown, 'product')
  await openProjectDoc(page, team, 'SZ', 'big')
  await page.evaluate(() => {
    const root = document.querySelector('[data-spec-editor-content]')!
    const last = [...root.querySelectorAll('p')].pop()!
    const range = document.createRange()
    range.selectNodeContents(last)
    range.collapse(false)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
  })
  await page.keyboard.type(' twelve chars')
  // stored within the limit, then the next growth is past it
  await untilStored(team, big.id, md => md.includes('End. twelve chars'), 'the text within the limit')
  await page.keyboard.type(` ${'more '.repeat(10)}`)
  // the room refuses growth once it has found the text past the limit (when it next writes the Markdown): keep typing
  await expect
    .poll(
      async () => {
        await page.keyboard.type('m')
        return collabStatus(page).getAttribute('data-collab-status')
      },
      { message: 'the size status', timeout: 30_000, intervals: [1000] },
    )
    .toBe('too-large')
  await expect(collabStatus(page)).toContainText(en('specs.productDocs.status.tooLarge'))
  const stored = await storedMarkdown(team, big.id)
  expect(Buffer.byteLength(stored)).toBeLessThanOrEqual(256 * 1024)
  expect(stored).toContain('End. twelve chars')

  // a paste that would pass 256 KB is refused with the document's own limit
  await openProjectDoc(page, team, 'SZ', 'long')
  await editorContent(page).focus()
  await page.evaluate((text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    document.querySelector('[data-spec-editor-content]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, 'p'.repeat(250 * 1024))
  await expect(page.locator('[data-paste-refused]')).toHaveText(en('specs.productDocs.pasteTooLarge'))
})
