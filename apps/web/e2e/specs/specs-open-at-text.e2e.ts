/**
 * Opening a document shows its text (#1324). The phases, the details and the repositories of a spec fill the first screen, so
 * the page opens with the tabs of the documents at the top when the first line would be below the window: on a desktop and
 * on a phone, for each tab, and for a design document. The way up says where the spec stands and goes to its phases; from
 * then on the page stays there. An address with a place of its own is left alone.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { editorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, openSpec, specsPaths, test } from './support/specs-fixtures.ts'

const firstLine = (page: Page) => page.locator('.ProseMirror > *').first()
/** Whether the first 24 px of the text, one line, are in the window with nothing over them. */
const lineShows = (page: Page) => firstLine(page).evaluate((element) => {
  const { left, top } = element.getBoundingClientRect()
  return [2, 23].every((down) => element.contains(document.elementFromPoint(left + 20, top + down)))
})
const tabs = (page: Page) => page.locator('[data-spec-documents]')
/** Where the page of the spec begins: under the app's header (less than 0) once it opened further down. */
const fromTop = (page: Page) => page.locator('[data-spec-page]').evaluate((element) => element.getBoundingClientRect().top - document.querySelector('.shell-header')!.getBoundingClientRect().bottom)
const phases = (page: Page) => page.locator('[data-approval-policy-open]')

test('a spec and a design open at their first line, also on a phone, and the way up goes to the phases', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const spec = await editorSpec(team, {})
  const page = team.owner.page
  await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: spec.project.id }, body: { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' } })

  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size)
    await openSpec(page, team, spec.project.key, spec.spec.slug, 'requirements')
    await expect(firstLine(page)).toBeInViewport({ ratio: 1 })
    await expect(tabs(page)).toBeInViewport({ ratio: 1 })
    await expect.poll(() => fromTop(page)).toBeLessThan(0)
    // nothing of the page is wider than the window, and the open tab is in sight
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width)

    await page.locator('[data-document-tab="tasks"]').click()
    await expect(page.locator('[data-spec-document="tasks"]')).toBeVisible()
    await expect(firstLine(page)).toBeInViewport({ ratio: 1 })
    await expect(page.locator('[data-document-tab="tasks"]')).toBeInViewport({ ratio: 1 })

    const up = page.locator('[data-spec-to-top]')
    await expect(up).toContainText(en('specs.project.spec.toTop'))
    await up.click()
    await expect(phases(page)).toBeInViewport()
    await holds(async () => (await fromTop(page)) >= 0, true, 1_000, 'the top of the page')

    await openShown(page, team, `${specsPaths.project(team.orgSlug, spec.project.key)}/design/billing`, firstLine(page))
    // A design begins with a box of several lines. The first one has to be seen; how many more fit depends on the letters of the machine
    await expect.poll(() => lineShows(page)).toBe(true)
  }

  // an address with a place of its own is not moved
  await page.setViewportSize({ width: 1280, height: 720 })
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, spec.project.key, spec.spec.slug, 'requirements')}?thread=none`, firstLine(page))
  await expect(phases(page)).toBeInViewport()
})

test('on a phone no tab stops under the way up when the keyboard reaches it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const spec = await editorSpec(team, {})
  const page = team.owner.page
  await page.setViewportSize({ width: 320, height: 720 })
  await openSpec(page, team, spec.project.key, spec.spec.slug, 'requirements')
  await expect(tabs(page).locator('[data-scope-tab-link]')).toBeAttached()
  await expect(page.locator('[data-spec-to-top]')).toBeVisible()

  // Safari and Firefox move the line only as far as the tab needs, which 'nearest' does in every browser
  const under = await tabs(page).locator('ul').evaluate((line) => {
    const up = line.querySelector('[data-spec-to-top]')!
    return [...line.querySelectorAll('a')].filter((tab) => {
      line.scrollLeft = 0
      tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return tab.getBoundingClientRect().right > up.getBoundingClientRect().left
    }).map((tab) => tab.textContent)
  })
  expect(under).toEqual([])
})
