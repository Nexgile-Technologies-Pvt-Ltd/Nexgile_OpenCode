/**
 * REG-2 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): files whose texts say nearly the same.
 *
 * - Three versions of a policy are one group and another policy is in none; two of them are compared and one is chosen
 *   with the keyboard alone. The search then shows it first and says of the others what replaced them; Undo takes it back.
 * - A copy that comes after the choice asks on its row whether it replaces the one that counts.
 * - A person who only reads sees the groups, may compare, and gets no button that changes anything.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** The comparison runs every 15 seconds, after the files were read. */
const COMPARED_MS = 90_000

const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const dialog = (page: Page) => page.locator('[data-settings-dialog="knowledge-copies"]')
const inDialog = (page: Page, name: string) => dialog(page).locator('[data-knowledge-copy]').filter({ hasText: name })

const policy = (topic: string, amount: string, more = '') =>
  [
    `# ${topic} policy`,
    `The ${topic} allowance is ${amount} for each night away from home, and it is paid with the salary of the following month.`,
    `Whoever travels asks the head of the department before the journey, and names the place, the days and the reason for the ${topic} request.`,
    'Receipts are handed in within ten working days after the return; a journey without receipts is paid only after the finance office agreed in writing.',
    'A journey that is called off is reported on the same day, so that rooms and tickets can be given back without costs for the company.',
    'Exceptions are decided by the board. They are written down with their reason and are looked at once more at the end of each quarter.',
    more,
  ].join('\n\n')

const upload = (page: Page, files: Array<[name: string, text: string]>) =>
  page.locator('[data-knowledge-file-input]').setInputFiles(files.map(([name, text]) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) })))
const hitsOf = async (page: Page, words: string) => {
  await panel(page).locator('[data-knowledge-search]').fill(words)
  await panel(page).locator('[data-knowledge-search-submit]').click()
  const hits = panel(page).locator('[data-knowledge-hit]')
  await expect(hits.first()).toBeVisible()
  return hits
}
async function press(target: Locator) {
  await target.focus()
  await target.press('Enter')
}

test('near-copies are found, compared, chosen and taken back by keyboard, and a later copy asks', async ({ browser, specsTeam }) => {
  test.setTimeout(360_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Travel', key: 'TRV' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { page } = team.people[EDITOR]!
  const path = `${specsPaths.project(team.orgSlug, project.key)}/knowledge`
  await openShown(page, team, path, panel(page))

  await upload(page, [['Lodging policy 2024.md', policy('lodging', '80 euros')], ['Lodging policy 2025.md', policy('lodging', '95 euros')], ['Lodging policy 2026 final.md', policy('lodging', '110 euros', 'The amounts are looked at again each January.')]])
  await upload(page, [['Kitchen rules.md', '# Kitchen\n\nThe dishwasher is started by whoever leaves last. Cups with a name on them are washed by hand, and the fridge is emptied on the last Friday of each month without asking anybody. Milk is bought by the reception twice a week, and beans are ordered when two bags are left.']])
  const line = panel(page).locator('[data-knowledge-copies]')
  await expect(line).toContainText('1 group of files whose texts say nearly the same', { timeout: COMPARED_MS })

  await press(line.locator('[data-knowledge-copies-open]'))
  await expect(dialog(page).locator('[data-knowledge-copy-group]')).toHaveCount(1)
  await expect(dialog(page).locator('[data-knowledge-copy]')).toHaveCount(3, { timeout: COMPARED_MS })
  await expect(dialog(page)).not.toContainText('Kitchen')
  await expect(dialog(page)).toContainText('% the same as')
  await expectNoSeriousViolations(page)

  // where two of them differ, and back
  await press(dialog(page).locator('[data-knowledge-copy-compare]').first())
  await expect(dialog(page).locator('[data-knowledge-comparison]')).toContainText(/compared with/)
  await expect(dialog(page).locator('[data-knowledge-comparison]')).toContainText(/\d+ euros/)
  await expectNoSeriousViolations(page)
  await press(dialog(page).getByRole('button', { name: 'Back to the similar files' }))

  await press(inDialog(page, 'Lodging policy 2026 final.md').getByRole('button', { name: 'This one counts: Lodging policy 2026 final.md' }))
  await expect(dialog(page).locator('[data-knowledge-copies-done]')).toContainText('Lodging policy 2026 final.md counts now. The others are replaced by it.')
  await expect(dialog(page).locator('[data-knowledge-copies-done]')).toBeFocused()
  await expect(dialog(page).locator('[data-knowledge-copy-replaced]')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, 'Lodging policy 2024.md').locator('[data-knowledge-replaced]')).toContainText('Replaced by Lodging policy 2026 final.md')
  await expect(line).toContainText('it is decided which one counts')

  const hits = await hitsOf(page, 'lodging allowance')
  await expect(hits.first()).toContainText('Lodging policy 2026 final.md')
  await expect(hits.first().locator('[data-knowledge-hit-replaced]')).toHaveCount(0)
  await expect(hits.last().locator('[data-knowledge-hit-replaced]')).toContainText('Replaced by Lodging policy 2026 final.md')

  // a copy that came after the choice asks; "Yes" makes it the one that counts
  await upload(page, [['Lodging policy 2027.md', policy('lodging', '125 euros', 'The amounts are looked at again each January.')]])
  const question = row(page, 'Lodging policy 2027.md').locator('[data-knowledge-copy-question]')
  await expect(question).toContainText('This looks like a newer copy of Lodging policy 2026 final.md. Does it replace it?', { timeout: COMPARED_MS })
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await press(question.locator('[data-knowledge-copy-yes]'))
  await expect(row(page, 'Lodging policy 2026 final.md').locator('[data-knowledge-replaced]')).toContainText('Replaced by Lodging policy 2027.md')
  await expect(question).toHaveCount(0)

  // Undo gives back the choice before it, and a second one that nobody chose
  await press(line.locator('[data-knowledge-copies-open]'))
  await press(dialog(page).getByRole('button', { name: 'Undo: Lodging policy 2027.md counts' }))
  await expect(dialog(page).locator('[data-knowledge-copies-done]')).toContainText('The last choice was taken back.')
  await press(dialog(page).getByRole('button', { name: 'Undo: Lodging policy 2026 final.md counts' }))
  await expect(dialog(page).locator('[data-knowledge-copy-replaced]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(panel(page).locator('[data-knowledge-replaced]')).toHaveCount(0)

  // a reader sees the group and may compare, and nothing else
  const reader = team.people[VIEWER]!.page
  await openShown(reader, team, path, panel(reader))
  await press(panel(reader).locator('[data-knowledge-copies-open]'))
  await expect(dialog(reader).locator('[data-knowledge-copy]')).toHaveCount(4)
  await expect(dialog(reader).locator('[data-knowledge-copy-compare]')).toHaveCount(3)
  await expect(dialog(reader).locator('[data-knowledge-copy-choose], [data-knowledge-copies-all], [data-knowledge-copies-undo]')).toHaveCount(0)
})
