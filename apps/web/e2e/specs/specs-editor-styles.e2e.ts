/**
 * The styles of the documents' editor (`apps/web/src/specs/editor/editor-styles.ts`): a sixth of all that the first page
 * loaded, so they come with the first page that can show a document.
 *
 * - Home and the settings have none of them, until the areas of the app are fetched ahead (`warmProduct`, 2 seconds after a page is there).
 * - Whatever pages were open before, they stand right behind the app's own, before those of the pages, which change them
 *   with rules of the same weight. Another document does not load them again.
 * - Without them there is no page of a document: it says that it could not be loaded, and Reload brings it.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { openStill } from './support/measure.ts'
import { createProject, createSpec, expect, specsPaths, test } from './support/specs-fixtures.ts'
import { editorContent } from './support/spec-editor.ts'

/** Without idle time, as in Safari, nothing is fetched ahead. */
const withoutIdleTime = (page: Page) => page.addInitScript(() => Object.defineProperty(window, 'requestIdleCallback', { value: undefined }))

/** Which style sheets of the page, by their place in it, have a rule for exactly this selector. */
const sheetsWith = (page: Page, selector: string) => page.evaluate((wanted) => {
  const names = (rules: CSSRuleList): boolean => [...rules].some(rule => (rule as CSSStyleRule).selectorText === wanted || ('cssRules' in rule && names((rule as CSSGroupingRule).cssRules)))
  return [...document.styleSheets].flatMap((sheet, place) => (names(sheet.cssRules) ? [place] : []))
}, selector)

for (const isAhead of [false, true]) {
  test(`the styles of the editor come ${isAhead ? 'when Specs is fetched ahead' : 'with the first document'}, right behind the app's own, whatever was open before`, async ({ page, browser, browserName, specsTeam }) => {
    test.skip(isAhead && browserName === 'webkit', 'Safari tells a page of no idle time, so nothing is fetched ahead there: the test before this one is its way')
    if (!isAhead) await withoutIdleTime(page)
    const team = await specsTeam(browser, [])
    const project = await createProject(team, { name: 'Styles', key: 'ST' })
    const [one, two] = [await createSpec(team, project.id, { name: 'One', type: 'feature' }), await createSpec(team, project.id, { name: 'Two', type: 'feature' })]

    await openStill(page, `/o/${team.orgSlug}/home`)
    const [atHome] = await sheetsWith(page, '#root')
    // a browser on a busy machine has no idle time for a while
    if (isAhead) await expect.poll(() => sheetsWith(page, '.spec-check-badge'), { timeout: 60_000 }).toEqual([atHome! + 1])
    else expect(await sheetsWith(page, '.spec-check-badge')).toEqual([])
    // Its pieces are those of the Specs area, with styles that a document has too
    await openStill(page, `/o/${team.orgSlug}/settings/knowledge`, { inApp: true })
    if (!isAhead) expect(await sheetsWith(page, '.spec-check-badge')).toEqual([])

    await openStill(page, specsPaths.spec(team.orgSlug, 'ST', one.slug, 'requirements'), { inApp: true })
    await expect(editorContent(page)).toBeVisible()
    const [app] = await sheetsWith(page, '#root')
    expect(await sheetsWith(page, '.spec-check-badge')).toEqual([app! + 1])
    const frame = await sheetsWith(page, '.document-frame')
    expect(frame.length).toBeGreaterThan(0)
    expect(Math.min(...frame)).toBeGreaterThan(app! + 1)

    await openStill(page, specsPaths.spec(team.orgSlug, 'ST', two.slug, 'requirements'), { inApp: true })
    await expect(editorContent(page)).toBeVisible()
    expect(await sheetsWith(page, '.spec-check-badge')).toHaveLength(1)
  })
}

test('without its styles a document says that it could not be loaded, and Reload brings it', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/Unable to preload CSS|Failed to load resource/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Styles', key: 'ST' })
  const spec = await createSpec(team, project.id, { name: 'One', type: 'feature' })
  // Firefox keeps a style sheet that was fetched ahead, and asks nobody for it again
  await withoutIdleTime(page)
  await openStill(page, `/o/${team.orgSlug}/home`)

  const styles = /\/editor(-[\w-]+)?\.css(\?.*)?$/
  await page.route(styles, route => (route.request().resourceType() === 'stylesheet' ? route.abort() : route.continue()))
  await page.goto(specsPaths.spec(team.orgSlug, 'ST', spec.slug, 'requirements'))
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(en('web.shell.crash.notLoadedTitle'))
  await expect(heading).toBeFocused()
  await page.unroute(styles)
  await page.getByRole('button', { name: en('web.shell.crash.reload') }).click()
  await expect(editorContent(page)).toBeVisible()
  expect(await sheetsWith(page, '.spec-check-badge')).toHaveLength(1)
})
