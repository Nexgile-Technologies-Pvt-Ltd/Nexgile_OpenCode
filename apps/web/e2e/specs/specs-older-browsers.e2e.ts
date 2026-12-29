/**
 * The new screens in a browser of last year (docs/cloud/supported-browsers.md, "What is optional"): Safari before 26.2 does not know
 * `field-sizing: content`, so a field of one line would stay one line however much somebody writes. Its height comes from
 * `useFieldSizingFallback` there. The property is taken away here, in each browser that the tests run in.
 */
import type { Locator, Page } from '@playwright/test'
import { addProjectMember, clientOf, createProject, expect, openShown, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const LINES = Array.from({ length: 6 }, (_, i) => `Line ${i + 1}: customers find their basket again.`).join('\n')

async function withoutFieldSizing(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const asked = CSS.supports.bind(CSS)
    CSS.supports = ((...of: [string, string]) => of[0] !== 'field-sizing' && asked(...of)) as typeof CSS.supports
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style')
      style.textContent = 'textarea { field-sizing: fixed !important }'
      document.head.append(style)
    })
  })
}
const height = (box: Locator) => box.evaluate((at) => (at as HTMLElement).offsetHeight)
const hidden = (box: Locator) => box.evaluate((at) => at.scrollHeight - at.clientHeight)

test('a field grows with what is written, and is small again when it is empty, where the browser cannot do that itself', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await setNewScreens(team, true)
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Merge the older basket at sign-in' } })
  const { page } = team.people[EDITOR]!
  await withoutFieldSizing(page)

  const comment = page.locator('[data-item-comment-input]')
  await openShown(page, team, specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-1'), comment)
  await expect(comment).toHaveCSS('field-sizing', 'fixed')
  const oneLine = await height(comment)
  await comment.fill(LINES)
  await expect.poll(() => hidden(comment), 'every line of the comment is seen').toBeLessThanOrEqual(1)
  expect(await height(comment)).toBeGreaterThan(oneLine * 2)
  await comment.fill('')
  await expect.poll(() => height(comment)).toBe(oneLine)
  // sent: the field is empty, and small, without a key pressed in it
  await comment.fill(LINES)
  await page.locator('[data-item-discussion] button[type="submit"]').click()
  await expect(comment).toHaveValue('')
  await expect.poll(() => height(comment)).toBe(oneLine)

  const change = page.locator('[data-change-form] textarea')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/new`, change)
  const low = await height(change)
  await change.fill(LINES)
  await expect.poll(() => hidden(change), 'every line of the change is seen').toBeLessThanOrEqual(1)
  expect(await height(change)).toBeGreaterThan(low)
  // more than there is room for: it scrolls in itself, as with the property
  await change.fill(Array.from({ length: 12 }, () => LINES).join('\n'))
  await expect.poll(() => height(change)).toBeLessThanOrEqual(24 * 16)
  expect(await hidden(change)).toBeGreaterThan(0)
})
