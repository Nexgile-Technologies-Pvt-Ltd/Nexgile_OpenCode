/**
 * BIG-1 (#2265): a project with up to 1,000 features and 1,000 designs, on the local stack (`support/large-product.ts`: a made-up shop).
 *
 * - Work in 1,000: find a feature, open it, come back to the same place; fold and unfold with the mouse and the keys, Home and End; a branch with
 *   more than 30 below it goes one place down and under another one, and stays there after a reload, also for somebody who has the page open;
 *   rename; delete with the question. Of many rows only those in view are drawn, and a screen reader hears the true numbers.
 * - All 1,000 on one level, five levels deep one under the other, and titles that begin the same: each can be found and reached with the keys.
 * - Full: no **New feature**, the 1,001st is refused with a sentence that helps, and what is there can still be changed.
 * - From 900 on the page says how much room is left and what helps: what can go, and dividing the project, which makes room again. Below it says
 *   nothing. A Viewer divides nothing; a person with a part of the project is not told.
 * - axe in light and dark, 1280 and 1440 pixels, 390 and 320 pixels without going sideways.
 * - @perf (built app, Chromium): each page opens in under a second, 95 of 100 times inside of the app; typing, folding and moving answer at
 *   once; after a long time of work the page holds less than 300 MB (`NEXGILE_E2E_WORK_MINUTES`, 1 when nothing is said).
 */
import type { Browser, Page } from '@playwright/test'
import { PlatformApiError, type FeatureTreeNode } from '@nexgile/platform-client'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { keystrokeToPaintP95, isDevelopmentVersion, percentile, pressToShown } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { belowOf, largeProduct, treeNow } from './support/large-product.ts'
import { openedIn, openingLine, watchOpening, type Opened } from './support/page-opens.ts'
import { missedByThumb } from './support/thumb.ts'
import { addProjectMember, clientOf, expect, KEY_IS_FREE, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const MB = 1024 * 1024
/** Of more rows only those in view are drawn (`TREE_ROWS_AT_ONCE`). */
const DRAWN_AT_MOST = 200

const list = (page: Page) => page.locator('[data-features-list]')
const row = (page: Page, name: string) => list(page).locator(`[data-feature-row="${name}"]`)
const rows = (page: Page) => list(page).locator('[role="treeitem"]')
const said = (page: Page) => list(page).locator('[data-feature-tree-announcement]')
const filter = (page: Page) => page.locator('[data-feature-filter]')
const notice = (page: Page) => page.locator('[data-room-notice]')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const isInDepth = async (page: Page) => (await list(page).locator('[data-features-in-depth]').count()) > 0
/** Rename or Delete of a feature: below the row that has the keyboard, or in its details where Specs is in full depth (EAS-1). */
const change = async (page: Page, name: string, what: 'rename' | 'delete') => {
  await row(page, name).focus()
  if (await isInDepth(page)) await page.keyboard.press('Space')
  await page.locator(`[data-feature-${what}]`).click()
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const numbers = (n: number) => n.toLocaleString('en')
const childrenOf = (tree: readonly FeatureTreeNode[], id: string | null) => tree.filter((n) => n.parentId === id)

test('BIG-1: work in a project of 1,000 features: find, open, come back, fold, move a branch, rename, delete; the 1,001st is refused with a sentence that helps', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const large = await largeProduct(team, 'BIGW', 1_000)
  const { home, params } = large
  await addProjectMember(team, params.projectId, MIA, 'editor')
  const [owner, mia, victor] = [team.owner.page, team.people[MIA]!.page, team.people[VICTOR]!.page]
  const features = `${home}/features`
  const tree = await treeNow(team, large)
  expect(tree).toHaveLength(1_000)
  const top = childrenOf(tree, null)
  await owner.setViewportSize({ width: 1440, height: 900 })
  await openShown(owner, team, features, rows(owner).first())

  await test.step('it opens with its first level, each with how many stand below it', async () => {
    await expect(rows(owner)).toHaveCount(top.length)
    for (const one of top.slice(0, 3)) {
      const below = belowOf(tree, one.id)
      await expect(row(owner, one.name).locator('[data-features-below]')).toHaveText(String(below))
      await expect(row(owner, one.name)).toHaveAccessibleName(new RegExp(en('specs.features.tree.inside_other', { count: below, number: numbers(below) })))
    }
    await expect(filter(owner)).toHaveAttribute('placeholder', en('specs.tree.findAmong', { number: '1,000' }))
  })

  const deep = tree.find((n) => n.level === 5)!
  await test.step('find one of the fifth level, open it, and come back to the same place', async () => {
    await filter(owner).fill(deep.title.toUpperCase())
    await expect(row(owner, deep.name)).toBeVisible()
    await expect(row(owner, deep.name)).toHaveAttribute('aria-level', '5')
    await row(owner, deep.name).locator('a').click()
    await expect(owner.locator(`[data-project-doc="${deep.name}"]`)).toBeVisible({ timeout: 30_000 })
    await owner.goBack()
    await expect(row(owner, deep.name)).toBeVisible()
    await expect(filter(owner)).toHaveValue(deep.title.toUpperCase())
    await filter(owner).fill('')
    await expect(rows(owner)).toHaveCount(top.length)
  })

  await test.step('all open: only the rows in view are drawn, and the keys reach each one', async () => {
    await rows(owner).first().focus()
    // `*` is not a key of this tree: one level after the other, as a person does
    for (const one of top) {
      await row(owner, one.name).focus()
      await owner.keyboard.press('ArrowRight')
      await expect(row(owner, one.name)).toHaveAttribute('aria-expanded', 'true')
    }
    const open = Number(await list(owner).locator('[role="tree"]').getAttribute('data-feature-tree-rows'))
    expect(open).toBeGreaterThan(top.length)
    await owner.keyboard.press('Home')
    await expect(row(owner, top[0]!.name)).toBeFocused()
    await owner.keyboard.press('End')
    await expect(rows(owner).last()).toBeFocused()
    await expect(rows(owner).last()).toBeInViewport()
    await expect(rows(owner).last()).toHaveAttribute('aria-setsize', /\d+/)
    await owner.keyboard.press('Home')
    await expect(row(owner, top[0]!.name)).toBeInViewport()
    await filter(owner).fill('a')
    await expect.poll(() => list(owner).locator('[role="tree"]').getAttribute('data-feature-tree-rows').then(Number)).toBeGreaterThan(900)
    expect(await rows(owner).count(), 'rows that are drawn').toBeLessThan(DRAWN_AT_MOST / 2)
    await filter(owner).fill('')
  })

  await test.step('a branch goes one place down and under another one, for everybody', async () => {
    await openShown(mia, team, features, rows(mia).first())
    await openShown(owner, team, features, rows(owner).first())
    const [first, second, third] = top as [FeatureTreeNode, FeatureTreeNode, FeatureTreeNode]
    expect(belowOf(tree, first.id)).toBeGreaterThan(30)
    // whoever closed the others sees them move
    for (const one of top) if ((await row(owner, one.name).getAttribute('aria-expanded')) === 'true') await row(owner, one.name).press('ArrowLeft')
    await row(owner, first.name).focus()
    await owner.keyboard.press('Alt+ArrowDown')
    await expect(said(owner)).toHaveText(en('specs.features.tree.movedTop', { title: first.title, position: 2, count: top.length }))
    await expect(row(owner, first.name)).toBeFocused()
    await expect(rows(mia).first()).toHaveAttribute('data-feature-row', second.name, { timeout: 15_000 })
    expect(childrenOf(await treeNow(team, large), null).slice(0, 3).map((n) => n.name)).toEqual([second.name, first.name, third.name])

    // a leaf of the first level's children: with its five levels a whole branch would be too deep below another one
    const parent = childrenOf(tree, second.id)[0]!
    const leaf = tree.find((n) => n.level === 2 && n.parentId === third.id && belowOf(tree, n.id) === 0) ?? tree.find((n) => belowOf(tree, n.id) === 0 && n.parentId === third.id)
    if (leaf) {
      await clientOf(team).call('specs.features.move', { params: { orgId: team.orgId, documentId: leaf.id }, body: { parentId: parent.id } })
      await expect.poll(async () => (await treeNow(team, large)).find((n) => n.id === leaf.id)?.parentId).toBe(parent.id)
    }
    await owner.keyboard.press('Alt+ArrowUp')
    await expect(said(owner)).toHaveText(en('specs.features.tree.movedTop', { title: first.title, position: 1, count: top.length }))
    // it is said at the press, and stored a moment later
    await expect.poll(async () => childrenOf(await treeNow(team, large), null)[0]!.name).toBe(first.name)
    await reloadShown(owner, team, rows(owner).first())
    await expect(rows(owner).first()).toHaveAttribute('data-feature-row', first.name)
  })

  await test.step('rename one', async () => {
    await filter(owner).fill(deep.title)
    await change(owner, deep.name, 'rename')
    await owner.locator('dialog[open] input').first().fill('Zebra crossing of the harbour')
    await owner.keyboard.press('Enter')
    await expect(owner.locator('dialog[open]')).toHaveCount(0)
    await filter(owner).fill('zebra')
    await expect(rows(owner).filter({ hasText: 'Zebra crossing of the harbour' })).toBeVisible()
    await filter(owner).fill('')
  })

  await test.step('full: no New feature, and the sentence says what helps; by hand, by the API and beside each other', async () => {
    await expect(notice(owner)).toHaveAttribute('data-room-used', '1000')
    await expect(notice(owner)).toContainText(`${en('specs.room.used.features', { used: '1,000', max: '1,000' })} ${en('specs.room.full')}`)
    await expect(notice(owner)).toContainText(en('specs.room.help.featuresFull'))
    await expect(owner.locator('[data-new-feature]')).toHaveCount(0)
    const make = (n: number) => clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', name: `one-more-${n}`, title: `One more ${n}` } }).then(() => null, (error: unknown) => error)
    for (const refused of await Promise.all([make(1), make(2)])) {
      expect(refused).toBeInstanceOf(PlatformApiError)
      expect((refused as PlatformApiError).status).toBe(422)
      expect((refused as PlatformApiError).message).toContain('(1000) is reached. The project has as many features as it can hold. Join features that say the same')
    }
    expect(await treeNow(team, large)).toHaveLength(1_000)
  })

  await test.step('delete one: there is room for one, and two at the same moment do not both get it', async () => {
    const gone = (await treeNow(team, large)).findLast((n) => belowOf(tree, n.id) === 0)!
    await filter(owner).fill(gone.title)
    await change(owner, gone.name, 'delete')
    await dialog(owner, 'delete-feature').locator('[data-delete-feature-confirm]').click()
    await expect(row(owner, gone.name)).toHaveCount(0)
    await filter(owner).fill('')
    await expect(notice(owner)).toHaveAttribute('data-room-used', '999')
    await expect(owner.locator('[data-new-feature]')).toBeVisible()
    const make = (n: number) => clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', name: `last-${n}`, title: `Last ${n}` } }).then(() => 'made', () => 'refused')
    expect((await Promise.all([make(1), make(2), make(3)])).sort()).toEqual(['made', 'refused', 'refused'])
  })

  await test.step('a Viewer looks and changes nothing', async () => {
    await openShown(victor, team, features, rows(victor).first())
    await expect(notice(victor)).toBeVisible()
    await expect(notice(victor).locator('[data-room-divide]')).toHaveCount(0)
    await expect(victor.locator('[data-new-feature], [data-feature-rename], [data-feature-delete]')).toHaveCount(0)
    await notice(victor).locator('[data-room-may-go]').click()
    await expect(dialog(victor, 'may-go')).toContainText(en('specs.room.mayGo.title'))
    await victor.keyboard.press('Escape')
    await expect(dialog(victor, 'may-go')).toHaveCount(0)
    await expect(notice(victor).locator('[data-room-may-go]')).toBeFocused()
  })

  await test.step('axe in light and dark, wide and narrow; nothing goes sideways and a thumb hits each button', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await owner.emulateMedia({ colorScheme })
      for (const width of [1440, 1280, 390, 320]) {
        await owner.setViewportSize({ width, height: 844 })
        await expect(rows(owner).first()).toBeVisible()
        expect(await sideways(owner), `${width} pixels`).toBeLessThanOrEqual(0)
        if (width === 1440 || width === 390) await expectNoSeriousViolations(owner)
        await owner.screenshot({ path: test.info().outputPath(`features-${colorScheme}-${width}.png`) })
      }
    }
    await owner.emulateMedia({ colorScheme: 'light' })
    await owner.setViewportSize({ width: 1440, height: 900 })
    for (const width of [390, 320]) {
      // a phone of its own: one that is made narrower in the middle still measures its presses by the old width
      const phone = await browser.newContext({ storageState: await owner.context().storageState(), viewport: { width, height: 844 }, hasTouch: true, isMobile: browserName === 'chromium' })
      try {
        const small = await phone.newPage()
        await openShown(small, team, features, notice(small))
        expect(await missedByThumb(small, '[data-room-notice]'), `${width} pixels`).toEqual([])
        for (const [press, name] of [['[data-room-may-go]', 'may-go'], ['[data-room-divide]', 'divide-project']] as const) {
          await notice(small).locator(press).tap()
          await expect(dialog(small, name).locator('[data-may-go], [data-divide-parts]').first()).toBeVisible({ timeout: 15_000 })
          expect(await sideways(small), `${name}, ${width} pixels`).toBeLessThanOrEqual(0)
          expect(await missedByThumb(small, `[data-settings-dialog="${name}"]`), `${name}, ${width} pixels`).toEqual([])
          await small.screenshot({ path: test.info().outputPath(`${name}-${width}.png`) })
          await small.keyboard.press('Escape')
          await expect(dialog(small, name)).toHaveCount(0)
        }
        // the first tap opens a branch, and the row stays in sight above what can be done with it
        const branch = rows(small).filter({ has: small.locator('[data-feature-toggle="closed"]') }).first()
        const name = (await branch.getAttribute('data-feature-row'))!
        await row(small, name).locator('[data-feature-toggle]').tap()
        await expect(row(small, name)).toHaveAttribute('aria-expanded', 'true', { timeout: 5_000 })
        await expect(row(small, name)).toBeInViewport()
        if (!(await isInDepth(small))) {
          const bar = small.locator(`[data-feature-actions="${name}"]`)
          await expect(bar).toBeVisible()
          await expect.poll(async () => (await bar.boundingBox())!.y - (await row(small, name).boundingBox().then((b) => b!.y + b!.height)), { message: `${width} pixels: the row above the bar` }).toBeGreaterThanOrEqual(0)
        }
      } finally {
        await phone.close()
      }
    }
  })
})

for (const shape of ['flat', 'chains', 'same_words'] as const) {
  test(`BIG-1: 1,000 features ${{ flat: 'on one level', chains: 'in ways of five levels with one child each', same_words: 'whose titles begin the same' }[shape]}: each is reached with the keys and found by its title`, async ({ browser, page, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const large = await largeProduct(team, 'BIGF', 1_000, { shape, designs: 0, specs: 0 })
    const tree = await treeNow(team, large)
    const top = childrenOf(tree, null)
    await openShown(page, team, `${large.home}/features`, rows(page).first())
    await expect(list(page).locator('[role="tree"]')).toHaveAttribute('data-feature-tree-rows', String(top.length))
    expect(await rows(page).count()).toBeLessThanOrEqual(DRAWN_AT_MOST)
    await rows(page).first().focus()
    await page.keyboard.press('End')
    await expect(row(page, top.at(-1)!.name)).toBeFocused()
    await expect(row(page, top.at(-1)!.name)).toHaveAttribute('aria-posinset', String(top.length))
    await expect(row(page, top.at(-1)!.name)).toHaveAttribute('aria-setsize', String(top.length))
    await page.keyboard.press('Home')
    await expect(row(page, top[0]!.name)).toBeFocused()
    if (shape === 'chains') {
      // down to the fifth level
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('ArrowRight')
      }
      await expect(page.locator('[role="treeitem"]:focus')).toHaveAttribute('aria-level', '5')
    }
    const wanted = tree[736]!
    await filter(page).fill(wanted.title)
    await expect(row(page, wanted.name)).toBeVisible()
    await row(page, wanted.name).focus()
    await page.keyboard.press('Enter')
    await expect(page.locator(`[data-project-doc="${wanted.name}"]`)).toBeVisible({ timeout: 30_000 })
  })
}

test('BIG-1: the word before the wall: from 900 on, what can go, and dividing the project makes room again; nobody with a part of it is told', async ({ browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const large = await largeProduct(team, 'BIGR', 899, { designs: 300, specs: 20 })
  const { home, params } = large
  const page = team.owner.page
  // the form of a new project asks whether its key is free
  team.owner.consoleGuard.allow(KEY_IS_FREE)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, `${home}/features`, rows(page).first())
  await expect(notice(page)).toHaveCount(0)

  await test.step('the 900th by hand: from now on it is said, also where nobody loads the page again', async () => {
    await page.locator('[data-new-feature]').click()
    await dialog(page, 'new-feature').locator('[data-feature-title-input="new"]').fill('Gift cards of the harbour')
    await dialog(page, 'new-feature').locator('[data-create-feature]').dblclick()
    await expect(page).toHaveURL(/\/features\/gift-cards-of-the-harbour$/)
    await page.goBack()
    await expect(notice(page)).toHaveAttribute('data-room-used', '900')
    await expect(notice(page)).toContainText(en('specs.room.used.features', { used: '900', max: '1,000' }))
    await expect(notice(page)).toContainText(en('specs.room.help.features'))
    await expectNoSeriousViolations(page, { include: '[data-room-notice]' })
  })
  await test.step('Eddie has one part of it: they see how many features are in their part, and nothing of the others', async () => {
    const tree = await treeNow(team, large)
    const part = childrenOf(tree, null)[2]!
    const own = belowOf(tree, part.id) + 1
    await clientOf(team).call('specs.projects.update', { params, body: { visibility: 'private' } })
    await clientOf(team).call('specs.members.remove', { params: { ...params, userId: userIdOf(team, EDDIE) } })
    await clientOf(team).call('specs.areas.put', { params: { ...params, userId: userIdOf(team, EDDIE) }, body: { role: 'editor', documentIds: [part.id] } })
    const eddie = team.people[EDDIE]!.page
    const answers: string[] = []
    eddie.on('response', async (res) => void (/\/spec-projects\/[^/]+\/(features|contents|home|menu-counts)/.test(res.url()) && answers.push(await res.text().catch(() => ''))))
    await openShown(eddie, team, `${home}/features`, rows(eddie).first())
    await expect(rows(eddie).first()).toHaveAttribute('data-feature-row', part.name)
    await expect(rows(eddie).first()).toHaveAttribute('aria-setsize', '1')
    expect((await clientOf(team, eddie).call('specs.features.tree', { params })).items).toHaveLength(own)
    await expect(notice(eddie)).toHaveCount(0)
    const contents = eddie.waitForResponse((res) => /\/contents\b/.test(res.url()) && res.ok(), { timeout: 30_000 })
    await openShown(eddie, team, `${home}/requirements`, eddie.locator('main h1').first())
    await (await contents).finished()
    await eddie.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 200))))
    await expect(notice(eddie)).toHaveCount(0)
    expect(answers.length).toBeGreaterThan(2)
    // the 75 features of the part have 900 requirements of their own
    for (const answer of answers) expect(answer).not.toMatch(/"(used|max)":|(?<!"requirements":)\b900\b/)
  })
  await test.step('the designs are 300: the map says nothing', async () => {
    await openShown(page, team, `${home}/design`, page.locator('[data-map-bar]'))
    await expect(notice(page)).toHaveCount(0)
    await openShown(page, team, `${home}/requirements`, notice(page))
  })

  await test.step('what can go: what has the title of another one; a press opens it', async () => {
    await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'gift-cards-again', title: 'Gift cards of the harbour' } })
    await openShown(page, team, `${home}/features`, notice(page))
    await notice(page).locator('[data-room-may-go]').focus()
    await page.keyboard.press('Enter')
    const mayGo = dialog(page, 'may-go')
    await expect(mayGo.locator('[data-may-go-reason="same_title"] [data-may-go-row="gift-cards-again"]')).toBeVisible({ timeout: 15_000 })
    await expectNoSeriousViolations(page, { include: '[data-settings-dialog="may-go"]' })
    await expect(mayGo.locator('[data-may-go-row="gift-cards-again"] [data-may-go-other]')).toHaveText('gift-cards-of-the-harbour')
    await mayGo.getByRole('link', { name: 'Gift cards of the harbour' }).click()
    await expect(page).toHaveURL(/\/features\/gift-cards-again$/)
    await page.goBack()
  })

  await test.step('divide it: a part goes into a project of its own, and is deleted here', async () => {
    await expect(notice(page)).toBeVisible()
    const before = await treeNow(team, large)
    const part = childrenOf(before, null)[1]!
    const going = belowOf(before, part.id) + 1
    await notice(page).locator('[data-room-divide]').click()
    const divide = dialog(page, 'divide-project')
    await divide.locator('[data-divide-submit]').click()
    await expect(divide.locator('[data-divide-error]')).toHaveText(en('specs.room.divided.none'))
    await divide.locator(`[data-divide-part="${part.id}"]`).check()
    await expect(divide.locator('[data-divide-going]')).toHaveAttribute('data-divide-going', String(going))
    await expectNoSeriousViolations(page, { include: '[data-settings-dialog="divide-project"]' })
    await divide.locator('[data-divide-submit]').click()
    const divided = dialog(page, 'divided-project')
    await expect(divided.locator('[data-divided="ready"]')).toBeVisible({ timeout: 60_000 })
    expect(await treeNow(team, large), 'nothing is gone before it is said').toHaveLength(901)
    // most people look at the new project before they delete anything: the question is there again when they come back, and after a reload
    await divided.locator('[data-divided-open]').click()
    await expect(page).not.toHaveURL(new RegExp(`${home}/`))
    await page.goBack()
    await expect(divided.locator('[data-divided="ready"]')).toBeVisible({ timeout: 30_000 })
    await reloadShown(page, team, divided.locator('[data-divided="ready"]'))
    await divided.locator('[data-divided-delete]').click()
    await expect(divided.locator('[data-divided="gone"]')).toBeVisible({ timeout: 60_000 })
    await divided.locator('[data-divided-close]').click()
    await expect(notice(page)).toHaveCount(0)
    const after = await treeNow(team, large)
    expect(after).toHaveLength(901 - going)
    const { items } = await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
    const made = items.find((p) => p.name === part.title)!
    expect(await treeNow(team, { params: { orgId: team.orgId, projectId: made.id } })).toHaveLength(going)
  })
})

/** The project that is measured, in the built app, with the address of each of its pages. */
async function measured(browser: Browser, page: Page, specsTeam: SpecsTeamBuilder) {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const large = await largeProduct(team, 'BIGS', 1_000)
  const { home } = large
  const deepest = (await treeNow(team, large)).find((n) => n.level === 5)!
  const design = (await clientOf(team).call('specs.projectDocs.list', { params: large.params, query: { kind: 'system_design' } })).items.find((d) => d.design?.featureId === deepest.id)!
  const pages: ReadonlyArray<readonly [name: string, address: string]> = [
    ['Home', home],
    ['Requirements', `${home}/requirements`],
    ['Features', `${home}/features`],
    ['A feature', `${home}/features/${deepest.name}`],
    ['Its connections', `${home}/features/${deepest.name}?sheet=links:document:${deepest.id}`],
    ['Contents', `${home}/contents`],
    ['Designs: the map', `${home}/design`],
    ['Designs: the texts', `${home}/design?view=text`],
    ['A design', `${home}/design/${design.name}`],
    ['Search', `${specsPaths.home(team.orgSlug)}/search?q=${encodeURIComponent('project:BIGS customer')}`],
    ['Work', `${home}/items`],
    ['Tests', `${home}/tests`],
    ['Differences', `${home}/differences`],
    ['Open points', `${home}/open-points`],
    ['History', `${home}/history`],
  ]
  await page.setViewportSize({ width: 1440, height: 900 })
  await watchOpening(page)
  return { team, home, pages }
}

test.describe('@perf BIG-1: 1,000 features and 1,000 designs (Chromium, built app)', () => {
  test.beforeEach(async ({ browserName, page }) => {
    test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
    test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  })

  test('each page that is opened by its address is there in a second and a half, with the start of the whole app', async ({ browser, page, specsTeam }) => {
    test.setTimeout(600_000)
    const { pages } = await measured(browser, page, specsTeam)
    await alone(async () => {
      // the app starts too, which takes the same time in a small project
      for (const [name, address] of pages) {
        const opened: Opened[] = []
        for (let i = 0; i < 5; i++) opened.push(await openedIn(page, address))
        console.log(openingLine(name, opened))
        expect.soft(percentile(opened.map((o) => o.largest), 0.5), `${name}, by its address`).toBeLessThan(1_500)
        expect.soft(percentile(opened.map((o) => o.whole), 0.5), `${name}, all of it, by its address`).toBeLessThan(3_000)
      }
    })
  })

  test('inside of the app every page opens in under a second; typing, folding and moving are smooth', async ({ browser, page, specsTeam }) => {
    test.setTimeout(600_000)
    const { team, home, pages } = await measured(browser, page, specsTeam)
    await alone(async () => {
      await openShown(page, team, home, page.locator('nav[data-project-menu]'))
      const took = new Map<string, number[]>()
      for (let round = 0; round < 20; round++) for (const [name, address] of pages) took.set(name, [...(took.get(name) ?? []), await goTo(page, address)])
      for (const [name, all] of took) {
        // of 20 the slowest but one
        const p95 = all.toSorted((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!
        console.log(`${name.padEnd(24)} inside of the app ${all.join(', ')}; 95 of 100 ${p95} ms`)
        expect.soft(p95, `${name}, inside of the app`).toBeLessThan(1_000)
      }

      await openShown(page, team, `${home}/features`, rows(page).first())
      const typed = await keystrokeToPaintP95(filter(page), 'payment reminder of customers')
      await filter(page).fill('')
      // all are there and closed again, as before the search, which may have found none
      await expect(list(page).locator('[data-feature-toggle="closed"]').first()).toBeVisible()
      await expect(list(page).locator('[data-feature-toggle="open"]')).toHaveCount(0)
      const folds: number[] = []
      for (let i = 0; i < 12; i++) folds.push(await pressToShown(page, '[data-features-list] [data-feature-toggle="closed"]', '[data-features-list] [data-feature-toggle="open"]', i + 1))
      await rows(page).first().focus()
      const moves: number[] = []
      for (let i = 0; i < 6; i++) moves.push(await keyToSaid(page, i % 2 === 0 ? 'ArrowDown' : 'ArrowUp'))
      console.log(`a letter in the search of the tree ${typed} ms; opening a branch ${folds.join(', ')} ms; moving a branch ${moves.join(', ')} ms`)
      expect.soft(typed, 'a letter in the search of the tree').toBeLessThan(100)
      expect.soft(percentile(folds, 0.95), 'opening a branch').toBeLessThan(200)
      expect.soft(percentile(moves, 0.95), 'moving a branch').toBeLessThan(200)
    })
  })

  test('a person who works there for minutes, from page to page, searching, folding and scrolling, has a page of less than 300 MB', async ({ browser, page, specsTeam }) => {
    const minutes = Number(process.env.NEXGILE_E2E_WORK_MINUTES ?? 1)
    test.setTimeout(300_000 + minutes * 120_000)
    const { team, home, pages } = await measured(browser, page, specsTeam)
    await openShown(page, team, home, page.locator('nav[data-project-menu]'))
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('HeapProfiler.enable')
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage')
      const { metrics } = await cdp.send('Performance.getMetrics')
      return metrics.find((m) => m.name === 'JSHeapUsedSize')!.value / MB
    }
    const until = Date.now() + minutes * 60_000
    const heaps: number[] = [await heap()]
    for (let n = 0; Date.now() < until || n < pages.length; n++) {
      await goTo(page, pages[n % pages.length]![1])
      if (n % pages.length === 2) {
        await filter(page).fill(['invoice', 'basket', 'customer'][Math.floor(n / pages.length) % 3]!)
        await expect(rows(page).first()).toBeVisible()
        await filter(page).fill('')
        await page.locator('[data-page-scroll], main').first().evaluate((box) => box.scrollTo(0, box.scrollHeight))
      }
      if (n % pages.length === pages.length - 1) heaps.push(await heap())
    }
    console.log(`memory after each round: ${heaps.map((h) => Math.round(h)).join(', ')} MB`)
    expect(Math.max(...heaps), 'megabytes of the page').toBeLessThan(300)
  })
})

/**
 * Goes to an address without loading the app again, as Back and Forward do; milliseconds until the text of the page changed for the last time,
 * with every question answered. Of a long list the rows from the 41st on are far below the window: they are filled in while a person reads
 * the first ones (`components/filling-list.ts`), so they are not waited for.
 */
function goTo(page: Page, address: string): Promise<number> {
  return page.evaluate(async (address) => {
    const textOf = (node: Element): string => {
      const isList = node.matches('ul, ol, tbody')
      let [text, n] = ['', 0]
      for (const child of node.childNodes) {
        if (isList && ++n > 40) break
        text += child instanceof Element ? textOf(child) : child.nodeValue
      }
      return text
    }
    const root = document.getElementById('root')!
    const start = performance.now()
    window.history.pushState(null, '', address)
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
    let [was, last] = [textOf(root), start]
    const { __opened: seen } = window as unknown as { __opened: { waits: number } }
    while ((performance.now() - last < 500 || seen.waits > 0) && performance.now() - start < 15_000) {
      await new Promise(requestAnimationFrame)
      const now = textOf(root)
      if (now === was) continue
      was = now
      last = performance.now()
    }
    return Math.round(last - start)
  }, address)
}

/** Alt and an arrow on the row with the focus; milliseconds until the tree says where it is now. */
async function keyToSaid(page: Page, key: 'ArrowDown' | 'ArrowUp'): Promise<number> {
  // the page listens before the key goes: a tree that answers in 15 milliseconds had said it by then, now and then
  const said = await page.evaluateHandle(() => {
    const words = document.querySelector('[data-feature-tree-announcement]')!
    const was = words.textContent
    const took = new Promise<number>((done) => {
      document.addEventListener('keydown', () => {
        const start = performance.now()
        const look = () => (words.textContent === was ? requestAnimationFrame(look) : done(Math.round(performance.now() - start)))
        look()
      }, { once: true, capture: true })
    })
    return { took }
  })
  await page.keyboard.press(`Alt+${key}`)
  return said.evaluate(({ took }) => took)
}
