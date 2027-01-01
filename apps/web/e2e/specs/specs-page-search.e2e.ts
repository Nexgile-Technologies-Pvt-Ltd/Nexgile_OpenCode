/**
 * Ctrl+F of the browser on the pages of a project (#2215): it finds only what the page has drawn, and a long list draws the rows in view and
 * reads the next ones when somebody comes near its end. With the keys of the search all of it is there: the work items as a list and as a
 * table, and the columns of the scope. The view stays where it was, and nothing is drawn for a key that is no search.
 */
import type { Page } from '@playwright/test'
import { holds } from '../support/waits.ts'
import { clientOf, createProject, createSpec, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'

const ITEMS = 160
const RULES = 60
const finds = (page: Page, words: string) => page.evaluate((text) => {
  getSelection()!.removeAllRanges()
  return (window as unknown as { find(words: string): boolean }).find(text)
}, words)

test('Ctrl+F finds each work item and each requirement of a long page', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName === 'webkit', 'its window.find() knows nothing of what is out of view')
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Lamps', key: 'LAM' })
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  for (let n = 1; n <= ITEMS; n += 10) await Promise.all(Array.from({ length: 10 }, (_, k) => client.call('specs.workItems.create', { params, body: { title: `Lamp number ${n + k}.` } })))
  const till = await createSpec(team, project.id, { name: 'Sell lamps', type: 'feature' })
  const rules = Array.from({ length: RULES }, (_, n) => `### Requirement ${n + 1}: Way to pay ${n + 1}.\n\n**User Story:** As a customer, I want it, so that I can pay.\n\n#### Acceptance Criteria\n\n1. WHEN a customer pays THE SYSTEM SHALL say so.\n`)
  await seedDocument(team, till.documents.find((one) => one.kind === 'requirements')!.id, `# Requirements Document\n\n## Requirements\n\n${rules.join('\n')}`)

  const page = team.owner.page
  const base = specsPaths.project(team.orgSlug, project.key)
  for (const [path, first, name, count] of [
    ['/items', '.work-title', 'Lamp number', ITEMS],
    ['/items?look=table', '#main [role="gridcell"]', 'Lamp number', ITEMS],
    ['/scope', '[data-scope-card]', 'Way to pay', RULES],
  ] as const) {
    await openShown(page, team, base + path, page.locator(first).first())
    const all = Array.from({ length: count }, (_, n) => `${name} ${n + 1}.`)
    const missing = () => page.locator('#main').evaluate((main, words) => words.filter((one) => !main.textContent!.includes(one)).length, all)
    await page.keyboard.press('Control+b')
    await holds(async () => (await missing()) > 0, true, 500, `${path}: a part that is not drawn`)

    await page.keyboard.press('Control+f')
    await expect.poll(missing, { message: path, timeout: 20_000 }).toBe(0)
    await expect(page.locator(first).first()).toBeInViewport()
    for (const words of [all[0]!, all[count / 2]!, all[count - 1]!]) expect(await finds(page, words), `${path}: ${words}`).toBe(true)
  }
})
