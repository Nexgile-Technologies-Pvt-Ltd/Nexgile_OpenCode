/**
 * EAS-5 (#2279): one search with a tab for each kind, in the browser on the local stack.
 *
 * - With `specs.full_depth` on for the organisation: "voucher ends" stands in a requirement, a handbook and a message. The quick field shows the
 *   first of three kinds and leads to the page; each tab has its count; the passage of the chosen result stands beside the list; each of the
 *   three opens at its place; the field stands in the header of every page and looks in the project of the page first; the address brings the search back, also for somebody else, who finds what they may see. With the keyboard alone,
 *   light and dark with axe, and on a phone of 390 and 320 pixels, where the tabs scroll and nothing else does.
 * - One index does not answer: the page names its kind, shows the others and tries again. Nothing found: what could be tried instead.
 * - With it off the page is the one of before.
 *
 * Order, rights and counts are tested on PostgreSQL (`apps/platform-api/src/specs/search/everywhere/__tests__/`).
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { allowClipboard } from '../support/clipboard.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { uploadFile } from './support/meeting.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, seedDocument } from './support/spec-editor.ts'

const VIC = 'viewer@acme.test'
const KEY = 'SHOP'
const FILLER = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1} keeps the rest below the fold.`).join('\n\n')
const REQUIREMENTS = `# Requirements Document\n\n## Introduction\n\n${FILLER}\n\n## Requirement 1\n\n### Acceptance Criteria\n\n1. WHEN somebody pays with a voucher THE SYSTEM SHALL take its value off\n2. WHEN the voucher ends THE SYSTEM SHALL refuse it with its last day\n`
const HANDBOOK = `# Welcome\n\n${FILLER}\n\n# Vouchers\n\nWe send vouchers by post. A voucher ends one year after it was bought, <b>whatever</b> the card says.\n`

const field = (page: Page) => page.locator('[data-search-page-input]')
const tab = (page: Page, name: string) => page.locator(`[data-search-tab="${name}"]`)
const count = (page: Page, name: string) => tab(page, name).locator('[data-search-tab-count]')
const rows = (page: Page) => page.locator('[data-search-result]')
const row = (page: Page, kind: string) => page.locator(`[data-search-result="${kind}"]`)
const link = (page: Page, kind: string) => row(page, kind).first().locator('[data-search-result-link]')
const beside = (page: Page) => page.locator('[data-search-beside]')
const address = (team: SpecsTeam, query: Record<string, string>) => `${specsPaths.home(team.orgSlug)}/search?${new URLSearchParams(query)}`

async function theShop(team: SpecsTeam) {
  const target = await editorSpec(team, { [VIC]: 'viewer' }, KEY)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const client = clientOf(team)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const fileId = await uploadFile({ team, params }, 'Shop handbook.md', Buffer.from(HANDBOOK), 'text/markdown')
  const { item } = await client.call('specs.feedback.submit', { params, body: { title: 'My present is worth nothing', body: 'The voucher ends in May, and nobody told me.' } }, { idempotencyKey: randomUUID() })
  // what the viewer may not see
  const hidden = await createProject(team, { name: 'Hidden plans', key: 'HID' })
  await client.call('specs.feedback.submit', { params: { orgId: team.orgId, projectId: hidden.id }, body: { title: 'Between us', body: 'The voucher ends at the lighthouse.' } }, { idempotencyKey: randomUUID() })
  await platformScript(['scripts/specs-search-reindex.ts', '--project', target.project.id, '--restart'])
  await expect.poll(async () => (await client.call('specs.search.everywhere', { params: { orgId: team.orgId }, query: { q: 'voucher ends' } })).total, { message: 'all four are found', timeout: 30_000, intervals: [1_000] }).toBe(4)
  return { target, fileId, key: item.key }
}

test.describe('with the switch on', () => {
  test('one search finds the sentence in a page, a file and a message, and opens each at its place', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    const { fileId, key } = await theShop(team)

    // the quick field: the first of three kinds, and the way to the page
    await openShown(page, team, specsPaths.home(team.orgSlug), page.locator('[data-search-input]'))
    await page.locator('[data-search-input]').fill('voucher ends')
    const options = page.locator('[data-search-option]')
    await expect(options).toHaveCount(3)
    expect((await options.evaluateAll((all) => all.map((one) => one.getAttribute('data-search-option')))).toSorted()).toEqual(['feedback', 'knowledge', 'requirements'])
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(address(team, { q: 'voucher ends' }).replace('+', '%20'))

    // the counts, and the passage beside the list
    await expect(count(page, 'all')).toHaveAttribute('data-search-tab-count', '4')
    for (const [name, n] of Object.entries({ requirements: '1', knowledge: '1', feedback: '2', designs: '0' })) await expect(count(page, name)).toHaveAttribute('data-search-tab-count', n)
    await expect(rows(page)).toHaveCount(4)
    await expect(link(page, 'requirements')).toContainText('1.2')
    await link(page, 'knowledge').focus()
    await expect(beside(page)).toContainText(en('specs.search.beside.title', { title: 'Shop handbook.md' }))
    await expect(beside(page).locator('[data-search-passage]')).toContainText('A voucher ends one year after it was bought, <b>whatever</b> the card says.')
    await expect(beside(page).locator('mark')).not.toHaveCount(0)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath(`search-${colorScheme}.png`) })
    }
    await page.emulateMedia({ colorScheme: 'light' })

    // a file opens at the passage, also at its end in a low window, where the box of the text reaches below the fold; and Back brings the search
    // and the chosen result again
    const size = page.viewportSize()!
    await page.setViewportSize({ width: size.width, height: 560 })
    await beside(page).locator('[data-search-open]').click()
    await expect(page).toHaveURL(new RegExp(`/knowledge/${fileId}\\?passage=\\d+$`))
    await expect(page.locator('[data-passage-mark]').first()).toBeInViewport()
    // the words for the ear beside the mark scroll with the text: outside of its box they made the page longer than what is on it
    const text = page.locator('[data-knowledge-text-view]')
    expect(await text.evaluate((box) => [...box.querySelectorAll<HTMLElement>('.sr-only')].map((one) => box.contains(one.offsetParent)))).toEqual([true, true])
    await page.setViewportSize(size)
    await page.goBack()
    await expect(beside(page)).toHaveAttribute('data-search-beside', 'knowledge')

    // a criterion opens at itself, a message opens
    await link(page, 'requirements').click()
    await expect(page).toHaveURL(/\/requirements\?place=1\.2$/)
    await expect(editorContent(page).getByText('SHALL refuse it with its last day')).toBeInViewport()
    await page.goBack()
    await row(page, 'feedback').filter({ hasText: 'My present' }).locator('[data-search-result-link]').click()
    await expect(page).toHaveURL(new RegExp(`/feedback/${key}$`))
    await page.goBack()

    // the tab, the project and the time stand in the address, and each is a step back
    await tab(page, 'feedback').click()
    await expect(rows(page)).toHaveCount(2)
    await page.locator('[data-search-choice="project"]').selectOption(KEY)
    await expect(rows(page)).toHaveCount(1)
    await page.locator('[data-search-choice="since"]').selectOption('7')
    await expect(page).toHaveURL(/q=project%3ASHOP%20voucher%20ends&tab=feedback&since=7$/)
    await expect(field(page)).toHaveValue('voucher ends')
    const sent = page.url()
    await page.goBack()
    await page.goBack()
    await expect(rows(page)).toHaveCount(2)
    await page.reload()
    await expect(tab(page, 'feedback')).toHaveAttribute('aria-selected', 'true')
    await expect(rows(page)).toHaveCount(2)

    // the same address for a viewer of one project: what they may see, and no count of the rest
    const other = await (await browser.newContext()).newPage()
    try {
      await signInAs(other, VIC, new URL(sent).pathname + new URL(sent).search)
      await expect(rows(other)).toHaveCount(1)
      await other.goto(address(team, { q: 'voucher ends' }))
      await expect(count(other, 'all')).toHaveAttribute('data-search-tab-count', '3')
      await expect(count(other, 'feedback')).toHaveAttribute('data-search-tab-count', '1')
      await expect(other.getByText('Between us')).toHaveCount(0)
      await expect(other.locator('[data-search-choice="project"] option')).toHaveText([en('specs.search.all.anyProject'), /Editor SHOP/])
    } finally {
      await other.context().close()
    }
  })

  test('the search stands in the header of every page, looks in the project first, and is a button in a small window', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    const { target, fileId } = await theShop(team)
    const params = { orgId: team.orgId, projectId: target.project.id }
    await Promise.all(Array.from({ length: 5 }, (_, n) => uploadFile({ team, params }, `minutes-${n}.txt`, Buffer.from(`Meeting ${n} about the garden.`), 'text/plain')))
    const quick = page.locator('header [data-header-search="field"] [data-search-input]')
    const options = page.locator('[data-search-option]')
    const seeAll = page.locator('[data-search-see-all]')

    // on the home, whose main button is another one; and the many files are one line there
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, specsPaths.project(team.orgSlug, KEY), quick)
    await expect(page.locator('[data-search-input]')).toHaveCount(1)
    const files = page.locator('[data-activity-verb="specs.knowledge.file_added"]')
    await expect(files).toHaveCount(1)
    await expect(files.locator('[data-activity-others]')).toHaveAttribute('data-activity-others', '5')
    await expect(files).toContainText(en('specs.project.activity.times_other', { count: 6 }))
    await page.locator('[data-page-bar-menu]').click()
    await expect(page.getByRole('menuitem').first()).toBeVisible()
    await expect(page.getByRole('menuitem', { name: en('specs.search.box.everything') })).toHaveCount(0)
    await page.keyboard.press('Escape')

    // this project first: the message of the other project is not among them
    await page.keyboard.press('Control+Shift+KeyF')
    await expect(quick).toBeFocused()
    await page.keyboard.type('voucher ends')
    await expect(options).toHaveCount(3)
    await expect(page.locator('[data-header-search] [data-project-key]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.locator('[data-search-option="knowledge"]').click()
    await expect(page).toHaveURL(new RegExp(`/knowledge/${fileId}\\?passage=\\d+$`))
    await expect(quick).toHaveValue('')

    // beside the text of a document it is the same field, and the tree has none of its own
    await openShown(page, team, specsPaths.spec(team.orgSlug, KEY, target.spec.slug), quick)
    await expect(editorContent(page)).toBeVisible()
    await expect(page.locator('[data-search-input]')).toHaveCount(1)
    await editorContent(page).click()
    await page.keyboard.press('Control+Shift+KeyF')
    await expect(quick).toBeFocused()
    // nothing in this project: the other ones are one press away
    await page.keyboard.type('lighthouse')
    await expect(page.locator('[data-search-none]')).toBeVisible()
    await expect(seeAll).toHaveText(en('specs.search.all.widenProject'))
    await page.keyboard.press('Enter')
    await expect(rows(page)).toHaveCount(1)
    await expect(page.locator('[data-search-choice="project"]')).toHaveValue('')
    // the page of the search has its own field, and only that one
    await expect(page.locator('[data-header-search]')).toHaveCount(0)
    await expect(field(page)).toHaveValue('lighthouse')
    // Enter led to its title: Down goes into the list from there, as it does from the field
    await expect(page.locator('h1')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(rows(page).first().locator('[data-search-result-link]')).toBeFocused()

    for (const width of [1100, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      const button = page.locator('header [data-header-search="button"]')
      await openShown(page, team, specsPaths.project(team.orgSlug, KEY), button)
      await expect(button).toBeInViewport({ ratio: 1 })
      expect((await page.locator('header').first().boundingBox())!.height, `the header is one line at ${width} px`).toBeLessThanOrEqual(64)
      expect(await sideways(page), `${width} px`).toEqual([])
      await expectNoSeriousViolations(page)
      if (width < 1000) await button.click()
      else await page.keyboard.press('Control+Shift+KeyF')
      await expect(field(page)).toBeFocused()
      await expect(page.locator('[data-search-choice="project"]')).toHaveValue(KEY)
    }
  })

  test('with the keyboard alone, the link to the lines, and the question to the agent', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    const { fileId } = await theShop(team)
    await openShown(page, team, address(team, { q: `project:${KEY} ` }), field(page))
    // the project alone is filled in: the words come next
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue('')
    await page.keyboard.type('voucher ends')
    await expect(rows(page)).toHaveCount(3)
    await expect(field(page)).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(tab(page, 'all')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(tab(page, 'knowledge')).toBeFocused()
    await expect(tab(page, 'knowledge')).toHaveAttribute('aria-selected', 'true')
    await expect(rows(page)).toHaveCount(1)
    await page.keyboard.press('Home')
    await expect(rows(page)).toHaveCount(3)
    // Enter comes before the answer: it goes to the first result of these words, not to one of those before
    await page.route(/\/api\/.*specs-search\/everywhere/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800))
      await route.continue()
    })
    await field(page).fill('present is worth nothing')
    await field(page).press('Enter')
    await expect(field(page)).toBeFocused()
    // what fits these words comes first; where the search by meaning runs, the handbook follows it
    await expect(rows(page).first().locator('mark').filter({ hasText: 'worth' }).first()).toBeVisible()
    await expect(rows(page).filter({ has: page.locator('mark') })).toHaveCount(1)
    await expect(rows(page).first().locator('[data-search-result-link]')).toBeFocused()
    await expect(link(page, 'feedback')).toBeFocused()
    await page.unroute(/\/api\/.*specs-search\/everywhere/)
    await field(page).fill('voucher ends')
    await expect(rows(page)).toHaveCount(3)
    await field(page).focus()
    await page.keyboard.press('ArrowDown')
    await expect(rows(page).nth(0).locator('a')).toBeFocused()
    await page.keyboard.press('End')
    await expect(rows(page).nth(2).locator('a')).toBeFocused()
    await expect(rows(page).nth(2)).toHaveAttribute('data-search-chosen', '')
    while ((await beside(page).getAttribute('data-search-beside')) !== 'knowledge') await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Tab')
    await expect(beside(page).locator('[data-search-passage]')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(beside(page).locator('[data-search-open]')).toBeFocused()
    if (await allowClipboard(page)) {
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await expect(page.getByText(en('specs.pageBar.settings.copied'))).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`^${new URL(page.url()).origin}/o/${team.orgSlug}/specs/${KEY}/knowledge/${fileId}\\?passage=\\d+$`))
    }
    await beside(page).locator('[data-search-ask]').press('Enter')
    await expect(page).toHaveURL(new RegExp(`/specs/${KEY}/ask$`))
  })

  test('a kind that does not answer is named; nothing found says what to try; a phone has the tabs scroll and nothing else', async ({ page, browser, browserName, specsTeam, consoleGuard }) => {
    test.setTimeout(180_000)
    // the failure that this test makes itself
    consoleGuard.allow(/status of 500/)
    const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    await theShop(team)
    let isAway = true
    await page.route('**/specs-search/everywhere?*', async (route) => {
      if (!isAway) return route.continue()
      const answer = await route.fetch()
      const body = await answer.json()
      await route.fulfill({ response: answer, json: { ...body, missing: ['knowledge'], items: body.items.filter((item: { tab: string }) => item.tab !== 'knowledge') } })
    })
    await openShown(page, team, address(team, { q: 'voucher ends' }), rows(page).first())
    await expect(page.locator('[data-search-missing="knowledge"]')).toContainText(en('specs.search.all.missingOne', { kinds: en('specs.search.tabs.knowledge') }))
    await expect(rows(page)).toHaveCount(3)
    await expect(count(page, 'knowledge')).toHaveCount(0)
    isAway = false
    await page.locator('[data-search-missing-retry]').click()
    await expect(rows(page)).toHaveCount(4)
    await expect(page.locator('[data-search-missing]')).toHaveCount(0)

    // the server fails: one sentence, a way to try again, and the words are still there
    await page.route('**/specs-search/everywhere?*', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r' } } }), { times: 1 })
    await field(page).fill('voucher end')
    await page.getByRole('button', { name: en('specs.project.retry') }).click()
    await expect(field(page)).toHaveValue('voucher end')
    await expect(rows(page)).toHaveCount(4)

    // nothing found
    await openShown(page, team, address(team, { q: `project:${KEY} toggel`, tab: 'tests', since: '30' }), page.locator('[data-search-none]'))
    await expect(page.locator('[data-search-instead]')).toHaveText(en('specs.search.instead', { query: 'toggle' }))
    await page.locator('[data-search-widen="project"]').click()
    await expect(page).toHaveURL(/q=toggel&tab=tests&since=30$/)
    await page.locator('[data-search-instead]').click()
    await expect(field(page)).toHaveValue('toggle')
    await expect(page.locator('[data-search-none]')).toContainText(en('specs.search.all.noneHere', { kind: en('specs.search.tabs.tests'), query: 'toggle' }))
    await page.locator('[data-search-widen="tab"]').click()
    await expect(rows(page).first()).toBeVisible()

    // the code: a project first, and this one has none
    await tab(page, 'code').click()
    await expect(page.locator('[data-search-code="no_project"]')).toBeVisible()
    await page.locator('[data-search-choice="project"]').selectOption(KEY)
    await expect(page.locator('[data-search-code="no_repository"]')).toBeVisible()

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await openShown(page, team, address(team, { q: 'voucher ends' }), rows(page).first())
      await expect(beside(page)).toHaveCount(0)
      expect(await sideways(page), `${width} px`).toEqual([])
      expect(await page.locator('[data-search-tabs]').evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      await tab(page, 'all').focus()
      await page.keyboard.press('End')
      await expect(tab(page, 'skills')).toBeInViewport()
      await expect(tab(page, 'skills')).toBeFocused()
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Home')
      await expect(rows(page)).toHaveCount(4)
      await page.screenshot({ path: test.info().outputPath(`search-${width}.png`) })
    }
    // with a finger the way back is 44 pixels high, and its arrow stands before its word, not above it
    const touch = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browserName !== 'firefox' })
    try {
      const phone = await touch.newPage()
      await openShown(phone, {}, address(team, { q: 'voucher ends' }), rows(phone).first())
      const back = phone.locator('#main nav a').first()
      const [whole, arrow] = [(await back.boundingBox())!, (await back.locator('svg').boundingBox())!]
      expect(whole.height).toBeGreaterThanOrEqual(44)
      expect(Math.abs(whole.y + whole.height / 2 - arrow.y - arrow.height / 2), 'the arrow stands in the line of its word').toBeLessThan(3)
    } finally {
      await touch.close()
    }
    // on a phone a result opens at once
    await link(page, 'knowledge').click()
    await expect(page).toHaveURL(/\/knowledge\/[0-9a-f-]+\?passage=\d+$/)
  })
})

test('with the switch off the page and the quick field are those of before', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const target = await editorSpec(team, {}, KEY)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await platformScript(['scripts/specs-search-reindex.ts', '--project', target.project.id, '--restart'])
  await openShown(page, team, address(team, { q: 'voucher ends' }), page.locator('[data-search-group="document"]'))
  await expect(page.locator('[data-search-tabs]')).toHaveCount(0)
  await expect(page.locator('[data-search-chips]')).toBeVisible()
  await openShown(page, team, specsPaths.project(team.orgSlug, KEY), page.locator('[data-page-bar]'))
  await expect(page.locator('[data-header-search]')).toHaveCount(0)
  const refused = await clientOf(team).call('specs.search.everywhere', { params: { orgId: team.orgId }, query: { q: 'voucher' } }).then(() => null, (error: { code?: string }) => error.code)
  expect(refused).toBe('feature_disabled')
})
