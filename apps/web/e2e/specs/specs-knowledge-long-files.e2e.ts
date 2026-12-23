/**
 * DRD-12 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): very long files in Knowledge.
 *
 * - A PDF of 900 pages, one of them broken: it becomes ready, search finds a word of page 850, and the file names the page
 *   that is missing. While its new version is read the row says how far it is, in a phone's width too, and search answers
 *   from the version before.
 */
import type { Page } from '@playwright/test'
import { pdfFile } from '../../../platform-api/src/knowledge/__tests__/pdf-file.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
/** A file of 900 pages is read within this on the local stack. */
const READ_MS = 120_000
const PAGES = 900

const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const manual = (word: string) =>
  Buffer.from(
    pdfFile(
      Array.from({ length: PAGES }, (_, i) => ({
        lines: [`Step ${i + 1} of the manual`, ...Array.from({ length: 20 }, (_, line) => `Line ${line + 1} says what is done at the pump number ${i + 1}.`), ...(i + 1 === 850 ? [`The word of this page is ${word}.`] : [])],
        damaged: i + 1 === 400,
      })),
    ),
  )

test('a PDF of 900 pages is searched to its end, names the page that is missing, and says how far its new version is', async ({ browser, specsTeam }) => {
  test.setTimeout(360_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Pumps', key: 'PMP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const { page } = team.people[EDITOR]!
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/knowledge`, panel(page))
  const upload = (word: string) => page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'Manual.pdf', mimeType: '', buffer: manual(word) })
  const file = row(page, 'Manual.pdf')
  const status = file.locator('[data-knowledge-status]')
  const search = async (word: string) => {
    await panel(page).locator('[data-knowledge-search]').fill(word)
    await panel(page).locator('[data-knowledge-search-submit]').click()
    return panel(page).locator('[data-knowledge-hit]')
  }

  await upload('quillwort')
  await expect(file).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READ_MS })
  await expect(file).toContainText('Part of this file is missing (1).')
  await expect((await search('quillwort')).first()).toContainText('Manual.pdf')

  // How far the new version is: the numbers the page is given while it is read, at a point of our own choice
  await page.route(/\/spec-projects\/[^/]+\/knowledge(\?|$)/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as { items?: Array<{ name: string; status: string; reading: unknown }> }
    for (const item of body.items ?? []) if (item.name === 'Manual.pdf') Object.assign(item, { status: 'processing', reading: { part: 300, total: PAGES } })
    await route.fulfill({ response, json: body })
  })
  await upload('saltbush')
  await expect(status).toHaveText('Reading: page 300 of 900', { timeout: 30_000 })
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.unroute(/\/spec-projects\/[^/]+\/knowledge(\?|$)/)
  await expect(file).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READ_MS })
  await expect((await search('saltbush')).first()).toContainText('Manual.pdf')
  await expect((await search('quillwort')).first()).toHaveCount(0)
})
