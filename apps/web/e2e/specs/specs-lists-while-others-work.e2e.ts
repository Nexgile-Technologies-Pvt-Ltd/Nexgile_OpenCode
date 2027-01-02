/**
 * A long list while the others go on working (#1865): one person has read far down, another one changes something.
 *
 * - The list keeps its length: who stands in the third page stays there, and reads the change in its place, also after a reload.
 * - "Load more" that was pressed while the list is read again brings its page, whichever of the two answers first.
 * - A page that does not come is said, and the press can be repeated; the rows stay.
 * - The history beside a document never stays on "Loading…".
 * - The next page that was asked for with the filter of before does not come into the list of the filter of now.
 * - New versions say how many they are above the list, and push nobody's line down before a press.
 */
import { randomUUID } from 'node:crypto'
import type { Page, Route } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { editorSpec, seedDocument } from './support/spec-editor.ts'
import { expectPanelOpen, openPanel } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, expect, guardOf, openShown, openSpec, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const KIM = 'editor@acme.test'
const PAGE = 25

/** Holds the answers to the requests that `which` names until `release` is called. */
async function hold(page: Page, address: RegExp, which: (url: URL) => boolean): Promise<{ asked(): number; release(): Promise<void> }> {
  const held: Route[] = []
  let isOpen = false
  const handler = async (route: Route) => {
    if (isOpen || route.request().method() !== 'GET' || !which(new URL(route.request().url()))) return route.fallback()
    held.push(route)
  }
  await page.route(address, handler)
  return {
    asked: () => held.length,
    release: async () => {
      isOpen = true
      await Promise.all(held.map((route) => route.continue()))
    },
  }
}

const inGroups = async (count: number, make: (n: number) => Promise<unknown>) => {
  for (let from = 1; from <= count; from += 10) await Promise.all(Array.from({ length: Math.min(10, count - from + 1) }, (_, i) => make(from + i)))
}

const addPoint = (team: SpecsTeam, projectId: string, title: string) =>
  clientOf(team).call('specs.openPoints.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'assumption', title, assumed: 'On the day of the order', howToCheck: 'Ask Sales', ifWrong: 'It comes late' } }, { idempotencyKey: randomUUID() })

test('a list of a project keeps its length and its place, and "Load more" is never lost', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }])
  const kim = team.people[KIM]!.page
  const project = await createProject(team, { name: 'Checkout', key: 'CO' })
  await addProjectMember(team, project.id, KIM, 'editor')
  await inGroups(3 * PAGE + 3, (n) => addPoint(team, project.id, `Who answers question ${n}?`))
  const rows = kim.locator('[data-point-row]')
  const more = kim.locator('[data-points-more]')
  const newest = (title: string) => rows.filter({ hasText: title })
  const points = /\/open-points\?/
  const address = `${specsPaths.project(team.orgSlug, project.key)}/open-points`
  await openShown(kim, team, address, rows.first())
  await expect(rows).toHaveCount(PAGE)

  await test.step('a colleague adds a point: whoever stands in the third page stays there', async () => {
    await more.click()
    await expect(rows).toHaveCount(2 * PAGE)
    await more.click()
    await expect(rows).toHaveCount(3 * PAGE)
    const last = kim.locator('[data-point-row="OP-10"]')
    await last.scrollIntoViewIfNeeded()
    const before = (await last.boundingBox())!.y
    await addPoint(team, project.id, 'Who pays the return?')
    await expect(newest('Who pays the return?')).toHaveCount(1)
    expect(await rows.count()).toBeGreaterThanOrEqual(3 * PAGE)
    await expect(last).toBeInViewport()
    expect(Math.abs((await last.boundingBox())!.y - before)).toBeLessThan(4)
  })

  await test.step('pressed while the list is read again: the page comes', async () => {
    await reloadShown(kim, team, rows.first())
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(3 * PAGE)
    // whoever comes anew begins with the first page
    await kim.goto('about:blank')
    await openShown(kim, team, address, rows.first())
    await expect(rows).toHaveCount(PAGE)
    const again = await hold(kim, points, (url) => !url.searchParams.has('cursor'))
    await addPoint(team, project.id, 'Who tells the customer?')
    await expect.poll(again.asked).toBe(1)
    await more.click()
    await expect(more).toBeDisabled()
    await again.release()
    await expect(newest('Who tells the customer?')).toHaveCount(1)
    await expect(rows).toHaveCount(2 * PAGE)
    await expect(more).toBeEnabled()
  })

  await test.step('read again while the page is on its way: the page comes, once', async () => {
    const page = await hold(kim, points, (url) => url.searchParams.has('cursor'))
    await more.click()
    await expect.poll(page.asked).toBe(1)
    await addPoint(team, project.id, 'Who signs the invoice?')
    // the list is read again as far as it goes, which needs a page behind the first one too
    await expect.poll(page.asked).toBe(2)
    await page.release()
    await expect(newest('Who signs the invoice?')).toHaveCount(1)
    await expect(rows).toHaveCount(3 * PAGE)
    const keys = await rows.evaluateAll((all) => all.map((row) => (row as HTMLElement).dataset.pointRow))
    expect(new Set(keys).size).toBe(keys.length)
    await expect(more).toBeEnabled()
  })

  await test.step('a page that does not come is said, the rows stay, and the press can be repeated', async () => {
    const count = await rows.count()
    const problem = kim.locator('.web-request-error')
    let isDown = true
    await kim.route(points, (route) => (isDown && route.request().url().includes('cursor=') ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'req_long_lists' } } }) : route.fallback()))
    guardOf(team, kim)!.allow(/status of 503/)
    await more.click()
    // the call is tried again by itself for a while
    await expect(problem).toBeVisible({ timeout: 30_000 })
    await expect(more).toBeEnabled()
    await expect(rows).toHaveCount(count)
    isDown = false
    await more.click()
    await expect(more).toHaveCount(0)
    await expect(rows).toHaveCount(3 * PAGE + 6)
    await expect(kim.locator('[data-specs-problem]')).toHaveCount(0)
  })

  await test.step('another filter shows its own rows, never those of the one before', async () => {
    const other = await hold(kim, points, (url) => url.searchParams.get('state') === 'decided')
    await kim.locator('[data-point-filter-state]').selectOption('decided')
    await expect.poll(other.asked).toBe(1)
    await expect(rows).toHaveCount(0)
    await expect(kim.locator('[data-points-empty]')).toHaveCount(0)
    await other.release()
    await expect(kim.locator('[data-points-empty]')).toBeVisible()
  })
})

test('the history beside a document goes on while a colleague saves versions', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }])
  const kim = team.people[KIM]!.page
  const target = await editorSpec(team, { [KIM]: 'editor' })
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, '# Coupons\n\nA customer pays with a coupon.\n')
  const save = (name: string) => clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name } })
  for (let n = 1; n <= 56; n++) await save(`Version ${n}`)

  await openSpec(kim, team, target.project.key, target.spec.slug)
  await openPanel(kim, 'history')
  await expectPanelOpen(kim, 'history')
  const rows = kim.locator('[data-history-panel] [data-history-row]')
  const more = kim.locator('[data-history-more]')
  await expect(rows).toHaveCount(50)

  await test.step('a version is saved while the next page is on its way: the page comes, and the button does not stay on "Loading…"', async () => {
    const page = await hold(kim, /\/documents\/[^/]+\/versions\?/, (url) => url.searchParams.has('cursor'))
    await more.click()
    await expect.poll(page.asked).toBe(1)
    await save('Read by the shop')
    await expect.poll(page.asked).toBe(2)
    await page.release()
    await expect(rows.filter({ hasText: 'Read by the shop' })).toHaveCount(1)
    await expect(more).toHaveCount(0)
    await expect(kim.locator('[data-history-panel] [data-history-name]').getByText('Version 1', { exact: true })).toHaveCount(1)
  })

  await test.step('whoever looks at the oldest one stays there', async () => {
    const oldest = rows.last()
    await oldest.scrollIntoViewIfNeeded()
    const count = await rows.count()
    await save('Approved by the shop')
    await expect(rows.filter({ hasText: 'Approved by the shop' })).toHaveCount(1)
    await expect(rows).toHaveCount(count + 1)
    await expect(oldest).toBeInViewport()
  })
})

test('the history of a project: what comes late for the filter of before is not shown under the filter of now', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }])
  const owner = team.owner.page
  const target = await editorSpec(team, { [KIM]: 'editor' })
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, '# Coupons\n\nA customer pays with a coupon.\n')
  for (let n = 1; n <= 56; n++) await clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name: `Version ${n}` } })
  await clientOf(team, team.people[KIM]!).call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name: 'Read by Kim' } })

  const rows = owner.locator('[data-history-name]')
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, target.project.key)}/history?show=versions`, rows.first())
  const shown = await rows.count()
  const next = await hold(owner, /\/versions\?|\/timeline\?|\/history\?/, (url) => url.searchParams.has('cursor'))
  await owner.locator('[data-history-more]').click()
  await expect.poll(next.asked).toBe(1)
  await owner.locator('[data-filters-open]').click()
  await owner.locator('[data-history-filter="person"]').selectOption(team.people[KIM]!.userId)
  await expect(rows).toHaveText(['Read by Kim'])
  expect(shown).toBeGreaterThan(1)

  const came = owner.waitForResponse((response) => response.url().includes('cursor='))
  await next.release()
  await came
  await steady(() => rows.count(), 300)
  await expect(rows).toHaveText(['Read by Kim'])
  await expect(owner.locator('[data-history-more]')).toHaveCount(0)
})

test('the list of document versions says how many were saved meanwhile, and shows them with a press; a page that is on its way comes as well', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }])
  const owner = team.owner.page
  const target = await editorSpec(team, { [KIM]: 'editor' })
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, '# Coupons\n\nA customer pays with a coupon.\n')
  const save = (name: string) => clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name } })
  for (let n = 1; n <= 56; n++) await save(`Version ${n}`)

  const rows = owner.locator('[data-history-name]')
  const said = owner.locator('[data-history-new]')
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, target.project.key)}/history?show=versions`, rows.first())
  await expect(rows.first()).toHaveText('Version 56')
  const shown = await rows.count()
  await expect(said).toHaveCount(0)

  // the line that somebody reads stays where it is
  await save('Version 57')
  await save('Version 58')
  await expect(said).toHaveText(en('specs.versions.done.new_other', { number: 2 }))
  await expect(rows.first()).toHaveText('Version 56')

  const next = await hold(owner, /\/versions\?|\/timeline\?|\/history\?/, (url) => url.searchParams.has('cursor'))
  await owner.locator('[data-history-more]').click()
  await expect.poll(next.asked).toBe(1)
  await said.click()
  await expect(said).toHaveCount(0)
  await expect(rows).toHaveCount(shown + 2)
  await expect(rows.nth(0)).toHaveText('Version 58')
  await expect(rows.nth(1)).toHaveText('Version 57')
  await expect(owner.locator('[data-history-day] h3').first()).toBeFocused()
  await next.release()
  await expect(rows.last()).toHaveText('Version 1')
  await expect(rows).toHaveCount(58)
})
