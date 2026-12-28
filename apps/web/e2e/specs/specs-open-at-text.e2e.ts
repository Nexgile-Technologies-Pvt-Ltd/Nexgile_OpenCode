/**
 * Opening a document shows its text (#1324). A spec's header is low enough on a desktop that its title, its steps and the
 * first line are in the window together; on a phone the page opens with the steps at the top, so that the first line is in
 * sight and the other documents are one tap away. So it is for each step, and for a design document. From then on the page
 * stays where a person puts it, and an address with a place of its own is left alone.
 */
import type { Page } from '@playwright/test'
import { startInInterFont } from '../support/font.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { editorSpec } from './support/spec-editor.ts'
import { clientOf, expect, HAS_NEW_SCREENS, openShown, openSpec, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

/** On the new screens the properties of a design are among the facts under its name, and not shown at the top of its text. */
const firstLine = (page: Page) => page.locator('.ProseMirror > *').filter({ visible: true }).first()
/** Whether the first 24 px of the text, one line, are in the window with nothing over them. */
const lineShows = (page: Page) => firstLine(page).evaluate((element) => {
  const { left, top } = element.getBoundingClientRect()
  return [2, 23].every((down) => element.contains(document.elementFromPoint(left + 20, top + down)))
})
const steps = (page: Page) => page.locator('.spec-steps')
/** Where the page of the project begins: under the app's header (less than 0) once it opened further down. */
const fromTop = (page: Page) => page.locator('[data-project-page]').evaluate((element) => element.getBoundingClientRect().top - document.querySelector('.shell-header')!.getBoundingClientRect().bottom)
const title = (page: Page) => page.getByRole('heading', { level: 1 })
/** The new screens (PGE-1): the text begins with the name, right under the bar; the steps are in the panel beside it. */
const isInFrame = (page: Page) => page.locator('[data-document-frame]').isVisible()

test('a spec and a design open at their first line: under the title on a desktop, under the steps on a phone', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const spec = await editorSpec(team, {})
  const page = team.owner.page
  // What fits the window of a phone is counted in pixels here
  await startInInterFont(page)
  await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: spec.project.id }, body: { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' } })

  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    const phone = size.width < 700
    await page.setViewportSize(size)
    await openSpec(page, team, spec.project.key, spec.spec.slug, 'requirements')
    for (const kind of (await isInFrame(page)) ? [] : ['requirements', 'tasks']) {
      if (kind === 'tasks') await page.locator('[data-document-tab="tasks"]').click()
      await expect(page.locator(`[data-spec-document="${kind}"]`)).toBeVisible()
      await expect(firstLine(page)).toBeInViewport({ ratio: 1 })
      await expect(steps(page)).toBeInViewport()
      for (const step of ['requirements', 'design', 'tasks']) await expect(page.locator(`[data-document-tab="${step}"]`)).toBeInViewport({ ratio: 1 })
      if (phone) await expect.poll(() => fromTop(page)).toBeLessThan(0)
      else {
        await holds(async () => (await fromTop(page)) >= 0, true, 1_000, 'the top of the page')
        await expect(title(page).first()).toBeInViewport({ ratio: 1 })
      }
    }
    if (await isInFrame(page)) {
      await expect(firstLine(page)).toBeInViewport({ ratio: 1 })
      await expect(title(page).first()).toBeInViewport({ ratio: 1 })
      expect(await fromTop(page)).toBeGreaterThanOrEqual(0)
    }
    // nothing of the page is wider than the window
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width)

    await openShown(page, team, `${specsPaths.project(team.orgSlug, spec.project.key)}/design/billing`, firstLine(page))
    // A design begins with a box of several lines. The first one has to be seen; how many more fit depends on the letters of the machine
    await expect.poll(() => lineShows(page)).toBe(true)
  }

  // on the phone the way up is a scroll, and the page stays there
  await openSpec(page, team, spec.project.key, spec.spec.slug, 'requirements')
  if (!(await isInFrame(page))) await expect.poll(() => fromTop(page)).toBeLessThan(0)
  await page.mouse.move(195, 420)
  await page.mouse.wheel(0, -4_000)
  await expect(title(page).first()).toBeInViewport()
  // WebKit is still on the way when the title comes into the window
  await expect.poll(() => fromTop(page)).toBeGreaterThanOrEqual(0)
  await holds(async () => (await fromTop(page)) >= 0, true, 1_000, 'the top of the page')

  // an address with a place of its own is not moved
  await page.setViewportSize({ width: 390, height: 844 })
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, spec.project.key, spec.spec.slug, 'requirements')}?thread=none`, firstLine(page))
  await expect(title(page).first()).toBeInViewport()
})

test('on a phone every link below the steps can be reached, and the steps keep their names in the window', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const spec = await editorSpec(team, {})
  // the steps and the line below them are of the screens of before; what a phone has instead is in specs-document-bar
  if (HAS_NEW_SCREENS) await setNewScreens(team, false)
  const page = team.owner.page
  await page.setViewportSize({ width: 320, height: 720 })
  await openSpec(page, team, spec.project.key, spec.spec.slug, 'requirements')
  const more = page.locator('[data-spec-documents] nav')
  await expect(more.locator('[data-scope-tab-link]')).toBeAttached()

  // Safari and Firefox move the line only as far as the link needs, which 'nearest' does in every browser
  const outside = await more.evaluate((line) => {
    const box = line.getBoundingClientRect()
    return [...line.querySelectorAll('a, button')].filter((link) => {
      line.scrollLeft = 0
      link.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const at = link.getBoundingClientRect()
      return at.left < box.left - 1 || at.right > box.right + 1
    }).map((link) => link.textContent)
  })
  expect(outside).toEqual([])
  const names = page.locator('.spec-steps b')
  await expect(names).toHaveCount(4)
  for (const name of await names.all()) expect(await name.evaluate((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= innerWidth)).toBe(true)
})
