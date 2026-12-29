/**
 * SPC-14's search box and page on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC1, AC7, AC14: the Owner types "lockout" in a requirements document; a search for `lockout` returns the section
 *   "Requirement 2 > Acceptance Criteria" within 5 s of the edit. Ctrl+Shift+F (Cmd+Shift+F on macOS) moves the cursor
 *   from the editor to the box without typing in the document; the result shows the heading path and the word in a
 *   `<mark>`. Escape closes the list, Down chooses the result, Enter opens it: the editor scrolls to the section and
 *   marks the word for 3 s, on the same page and from another page. axe finds no serious issue with the list open.
 * - AC3, AC4, AC7, AC14: a document indexed by the reindex script, a comment thread and a work item. `lockout decided`
 *   in the box shows the comment; Enter with nothing chosen opens `/specs/search?q=lockout%20decided`. The page groups
 *   `lockout` in Documents, Comments and Work items; the Comments chip adds `in:comments` and keeps only the comment;
 *   the keyboard reaches a result and opens it (the comment opens its thread); `SR-1` puts the item first and opens its
 *   page. No horizontal scroll at 360 px. An organisation member who is not in the private project finds nothing.
 * - AC13: a search the server stopped at 3 s (503, `details.reason` `search_timeout`, answered by the test) shows
 *   `specs.search.errors.timeout` after one request (no retry), in the box and on the page (whose Retry searches
 *   again); a 503 without the reason shows `specs.project.errors.unavailable`. The 503 itself is
 *   `search.integration.ts`'s, with the `pg_sleep` hook only an in-process service has.
 *
 * - By name: in a filled project (`bigProject`) a release, a note of Knowledge, feedback, a theme, a change request, questions, an
 *   automation, a run of tests and a phase are found by a word of their name, half typed, or by their key, in the box and on the
 *   page, and each opens; a viewer finds the same and a member without a role nothing. A mistyped word leads to the search it was
 *   meant to be, and a search without a result to those of Knowledge and Feedback.
 *
 * - Not all of the words: "contract ends because nobody pays" stands nowhere so. The box and the page say it, above what has the most of
 *   the words; a result opens at its section with the words marked; a word in quotes has to be there. Also on a phone.
 *
 * Search allows 30 requests a minute per person, so the polls below wait at least 500 ms between reads. A seeded
 * document is written by a script, not through the running API, so the tests that need it indexed run SPC-14's
 * reindex script for the project. Screenshots of the box, the page and the timeout go to the test's output folder.
 */
import type { Page } from '@playwright/test'
import type { SpecsSearchResult } from '@nexgile/platform-client'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { clientOf, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { documentText, editorContent, editorSpec, openDocument, seedDocument, caretAtEndOf } from './support/spec-editor.ts'

const OUTSIDER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
/** Paragraphs before the requirement, so it starts below the fold. */
const FILLER = 24
/** The top-level block "### Acceptance Criteria" is (from 0): the title, Introduction, the filler, Requirement 2, the story. */
const CRITERIA_BLOCK = 2 + FILLER + 2
const HEADING_PATH = 'Requirement 2 > Acceptance Criteria'

function requirements(firstCriterion: string): string {
  return [
    '# Requirements Document',
    '',
    '## Introduction',
    '',
    ...Array.from({ length: FILLER }, (_, i) => [`Paragraph ${i + 1} of the introduction, which keeps the requirement below the fold.`, '']).flat(),
    '## Requirement 2',
    '',
    '**User Story:** As a person, I want my account kept safe, so that nobody guesses my password.',
    '',
    '### Acceptance Criteria',
    '',
    `1. WHEN five sign-ins fail THEN the system SHALL ${firstCriterion}`,
    '2. WHEN the waiting time ends THEN the system SHALL allow sign-in again',
    '',
  ].join('\n')
}

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const searchBox = (page: Page) => page.locator('[data-search-input]')
const popup = (page: Page) => page.locator('[data-search-popup]')
const options = (page: Page) => page.locator('[data-search-option]')
const hits = (page: Page) => editorContent(page).locator('mark.spec-search-hit')
const searchPageInput = (page: Page) => page.locator('[data-search-page-input]')
const group = (page: Page, kind: SpecsSearchResult['objectType']) => page.locator(`[data-search-group="${kind}"]`)
const searchAddress = (orgSlug: string, q: string) => `${specsPaths.home(orgSlug)}/search?q=${encodeURIComponent(q)}`
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Ctrl+Shift+F, or Cmd+Shift+F where the page thinks it runs on macOS (the box names the keys it listens to). */
async function pressSearchShortcut(page: Page): Promise<void> {
  const keys = await searchBox(page).getAttribute('aria-keyshortcuts')
  await page.keyboard.press(keys === 'Meta+Shift+F' ? 'Meta+Shift+KeyF' : 'Control+Shift+KeyF')
}

/** The box of a document by its keys: beside the text it may be folded away on the new screens, and the keys bring it. */
async function openSearchBox(page: Page): Promise<void> {
  await expect(searchBox(page)).toBeAttached()
  await pressSearchShortcut(page)
  await expect(searchBox(page)).toBeFocused()
}

async function search(team: SpecsTeam, q: string, as?: Parameters<typeof clientOf>[1]): Promise<SpecsSearchResult[]> {
  return (await clientOf(team, as).call('specs.search.query', { params: { orgId: team.orgId }, query: { q, limit: 20 } })).items
}

/** No horizontal scroll: neither the document nor the shell's scrolling `main` is wider than its box. */
async function expectNoHorizontalScroll(page: Page, what: string): Promise<void> {
  const boxes = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main')].map(e => ({ tag: e.tagName.toLowerCase(), scroll: e.scrollWidth, client: e.clientWidth })))
  for (const box of boxes) expect(box.scroll, `${what}: ${box.tag} is ${box.scroll} px wide in ${box.client} px`).toBeLessThanOrEqual(box.client)
}

test('AC1, AC7, AC14: a word typed in the editor is found within 5 s; the box opens the section with the keyboard, scrolled to and marked for 3 s', async ({ page, browser, browserName, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'SR')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, requirements('lock the account for 15 minutes'))
  await openDocument(page, team, target, 'requirements')

  // AC1: the edit, then the API until it finds the section
  await caretAtEndOf(page, 'allow sign-in again')
  await page.keyboard.type(' after the lockout')
  const edited = Date.now()
  let found: SpecsSearchResult | undefined
  await expect.poll(async () => {
    found = (await search(team, 'lockout')).find(r => r.objectType === 'document' && r.documentId === documentId)
    return found?.headingPath ?? null
  }, { message: 'a search for lockout finds the edited section', timeout: 15_000, intervals: [500] }).toBe(HEADING_PATH)
  const lag = Date.now() - edited
  test.info().annotations.push({ type: 'measure', description: `${browserName}: found ${lag} ms after the edit` })
  console.log(`[spc-14] ${browserName} edit to search result: ${lag} ms`)
  expect(lag, 'found within 5 s of the edit').toBeLessThan(5_000)
  expect(found!.anchor.block).toBe(CRITERIA_BLOCK)
  expect(found!.url).toBe(`${specsPaths.spec(team.orgSlug, 'SR', target.spec.slug, 'requirements')}?block=${CRITERIA_BLOCK}`)

  // the shortcut from inside the editor: the cursor goes to the box and the document gets no "F"
  const text = await documentText(page)
  await expect(editorContent(page)).toBeFocused()
  await openSearchBox(page)
  expect(await documentText(page)).toBe(text)

  await searchBox(page).fill('lockout')
  const option = options(page).first()
  await expect(option).toHaveAttribute('data-search-option', 'document')
  await expect(option).toContainText(HEADING_PATH)
  await expect(option.locator('mark')).toHaveText(['lockout'])
  await expect(page.locator('[data-search-see-all]')).toHaveText(en('specs.search.box.seeAll', { query: 'lockout' }))
  await expectNoSeriousViolations(page)
  await shot(page, 'search-box')

  // Escape closes the list; Down opens it on the result; Enter opens the result in the same document
  await editorContent(page).locator('h1').scrollIntoViewIfNeeded()
  const criteria = editorContent(page).getByRole('heading', { name: 'Acceptance Criteria' })
  await expect(criteria).not.toBeInViewport()
  await searchBox(page).press('Escape')
  await expect(popup(page)).toHaveAttribute('data-search-popup', 'closed')
  await expect(searchBox(page)).toBeFocused()
  await searchBox(page).press('ArrowDown')
  await expect(popup(page)).toHaveAttribute('data-search-popup', 'open')
  await expect(option).toHaveAttribute('aria-selected', 'true')
  await expect(searchBox(page)).toHaveAttribute('aria-activedescendant', (await option.getAttribute('id'))!)
  await searchBox(page).press('Enter')
  await expect(page).toHaveURL(new RegExp(`/requirements\\?block=${CRITERIA_BLOCK}$`))
  await expect(popup(page)).toHaveAttribute('data-search-popup', 'closed')
  await expect(hits(page)).toHaveText(['lockout'])
  await expect(hits(page).first()).toBeInViewport()
  await expect(editorContent(page).locator('[data-search-block]')).toContainText('Acceptance Criteria')
  // the keyboard goes on in the text, at that place
  await expect(editorContent(page)).toBeFocused()
  // the marks go after 3 s
  await expect(hits(page)).toHaveCount(0, { timeout: 5_000 })
  await expect(editorContent(page).locator('[data-search-block]')).toHaveCount(0)

  // from another document, which has the box on the new screens too: the document opens at the section, once its text has arrived
  await page.goto(specsPaths.spec(team.orgSlug, 'SR', target.spec.slug, 'design'))
  await openSearchBox(page)
  await searchBox(page).fill('lockout')
  await expect(options(page).first()).toContainText(HEADING_PATH)
  await searchBox(page).press('ArrowDown')
  await searchBox(page).press('Enter')
  await expect(page).toHaveURL(new RegExp(`/requirements\\?block=${CRITERIA_BLOCK}$`))
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(hits(page)).toHaveText(['lockout'])
  await expect(hits(page).first()).toBeInViewport()
  await expect(criteria).toBeInViewport()
  await expect(hits(page)).toHaveCount(0, { timeout: 5_000 })

  // a result is chosen, and more words are typed before the server answers: Enter goes with the words, not to the old result
  await openSearchBox(page)
  await searchBox(page).fill('lockout')
  await expect(options(page).first()).toContainText(HEADING_PATH)
  await searchBox(page).press('ArrowDown')
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true')
  await page.route(/\/specs-search\?/, () => {})
  await searchBox(page).pressSequentially(' minutes')
  await expect(options(page).first()).toBeVisible()
  await searchBox(page).press('Enter')
  await expect(page).toHaveURL(/\/specs\/search\?q=lockout%20minutes$/)
})

test('AC3, AC4, AC7, AC14: the page groups documents, comments and items, filters with chips, opens each kind with the keyboard, and shows nothing to a non-member', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: OUTSIDER, orgRole: 'editor' }])
  const target = await editorSpec(team, {}, 'SR')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, requirements('start a lockout of 15 minutes'))
  await platformScript(['scripts/specs-search-reindex.ts', '--project', target.project.id, '--restart'])
  const thread = await clientOf(team).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: 'start a lockout of 15 minutes', prefix: '', suffix: '' } }, body: 'We decided on 15 minutes with security.' },
  })
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Lockout after five failures' } })
  expect(item.key).toBe('SR-1')
  await expect.poll(async () => [...new Set((await search(team, 'lockout')).map(r => r.objectType))].sort(), { message: 'the document, the comment and the item are indexed', timeout: 30_000, intervals: [1_000, 2_000] }).toEqual(['comment', 'document', 'work_item'])

  // the box, used before the project's page has its data (held back until it was used): the heading drawn afterwards does not
  // take the cursor out of the box. Then the comment among the results, and Enter with nothing chosen opens the page.
  const held = /\/api\/v1\/orgs\/[^/]+\/spec-projects\/by-key\/SR(\?|$)/
  let letGo = () => {}
  const wasUsed = new Promise<void>((resolve) => { letGo = resolve })
  await page.route(held, async (route) => {
    await wasUsed
    // on the new screens the page has gone on to the search by then
    await route.continue().catch(() => {})
  })
  await page.goto(specsPaths.project(team.orgSlug, 'SR'))
  if (HAS_NEW_SCREENS) {
    // no box there that would go again with what is typed in it: the keys lead to the page of the search, with the project filled in
    await expect(page.locator('[data-project-loading]')).toBeVisible()
    await expect(searchBox(page)).toHaveCount(0)
    const keys = (await page.evaluate(() => /mac/i.test(navigator.platform))) ? 'Meta+Shift+KeyF' : 'Control+Shift+KeyF'
    await page.keyboard.press(keys)
    await expect(page).toHaveURL(/\/specs\/search\?q=project%3ASR/)
    letGo()
    await expect(searchPageInput(page)).toBeFocused()
    // what is typed goes on after the project, and the same keys mark all of it there
    await page.keyboard.type('lockout')
    await expect(searchPageInput(page)).toHaveValue('project:SR lockout')
    await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '3')
    await page.getByRole('heading', { level: 1 }).focus()
    await page.keyboard.press(keys)
    await expect(searchPageInput(page)).toBeFocused()
    expect(await searchPageInput(page).evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe('project:SR lockout')
    await page.unroute(held)
    // the box itself stands beside a document
    await openDocument(page, team, target, 'design')
    await openSearchBox(page)
    await searchBox(page).fill('lockout decided')
  } else {
    await expect(searchBox(page)).toBeVisible()
    await pressSearchShortcut(page)
    await searchBox(page).fill('lockout decided')
    letGo()
    await expect(page.getByRole('heading', { level: 1, name: target.project.name })).toBeVisible()
    await expect(searchBox(page)).toBeFocused()
    await page.unroute(held)
  }
  const comment = page.locator('[data-search-option="comment"]')
  await expect(comment).toHaveCount(1)
  await expect.poll(async () => [...new Set((await comment.locator('mark').allTextContents()).map(word => word.toLowerCase()))].sort()).toEqual(['decided', 'lockout'])
  await searchBox(page).press('Enter')
  await expect(page).toHaveURL(/\/specs\/search\?q=lockout%20decided$/)
  await expect(searchPageInput(page)).toHaveValue('lockout decided')
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '1')
  await expect(group(page, 'comment').locator('[data-search-result-link]')).toHaveText(en('specs.search.result.commentOn', { title: await search(team, 'lockout decided').then(([hit]) => en('specs.agent.drawer.specDocument', { spec: hit!.specTitle!, document: hit!.title })) }))

  // the page: three groups for `lockout`, in the address too
  await searchPageInput(page).fill('lockout')
  await expect(page).toHaveURL(/\/specs\/search\?q=lockout$/)
  for (const kind of ['document', 'comment', 'work_item'] as const) await expect(group(page, kind)).toHaveCount(1)
  await expect(group(page, 'document')).toContainText(HEADING_PATH)
  await expect(group(page, 'work_item')).toContainText('Lockout after five failures')
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '3')
  await expectNoSeriousViolations(page)
  await shot(page, 'search-page')

  // the Comments chip adds the filter word and keeps only the comment; pressed again it takes it away
  const chip = page.locator('[data-search-chip="in:comments"]')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(searchPageInput(page)).toHaveValue('lockout in:comments')
  await expect(page).toHaveURL(/\/specs\/search\?q=lockout%20in%3Acomments$/)
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '1')
  await expect(group(page, 'document')).toHaveCount(0)
  await expect(group(page, 'work_item')).toHaveCount(0)
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await expect(searchPageInput(page)).toHaveValue('lockout')
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '3')

  // the keyboard alone: Tab from the field to the first result, Down to the comment, Enter opens its thread
  await searchPageInput(page).focus()
  for (let i = 0; i < 12; i++) {
    if (await page.evaluate(() => document.activeElement?.hasAttribute('data-search-result-link') ?? false)) break
    await page.keyboard.press('Tab')
  }
  const links = page.locator('[data-search-result-link]')
  await expect(links.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  const commentLink = group(page, 'comment').locator('[data-search-result-link]')
  await expect(commentLink).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/requirements\\?thread=${escape(thread.id)}$`))
  await expect(page.locator(`[data-comment-thread-view="${thread.id}"]`)).toBeVisible({ timeout: 30_000 })
  // the document's co-editing socket is open before the test leaves: leaving while it connects, WebKit logs the
  // socket as failed
  await expect(page.locator('[data-collab-status]')).toHaveAttribute('data-collab-status', 'synced', { timeout: 30_000 })

  // Back to the page, then the item's key: the item first, and Enter opens its page
  await page.goBack()
  await expect(searchPageInput(page)).toHaveValue('lockout')
  await searchPageInput(page).fill('SR-1')
  const itemLink = group(page, 'work_item').locator('[data-search-result-link]').first()
  await expect(itemLink).toHaveText('Lockout after five failures')
  expect((await search(team, 'SR-1'))[0], 'SR-1 first').toMatchObject({ objectType: 'work_item', anchor: { key: 'SR-1' } })
  await itemLink.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`${escape(specsPaths.item(team.orgSlug, 'SR', 'SR-1'))}$`))
  await expect(page.getByText('Lockout after five failures').first()).toBeVisible()

  // 360 px: the page and the box fit
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto(searchAddress(team.orgSlug, 'lockout'))
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '3')
  await expectNoHorizontalScroll(page, 'the search page')
  if (HAS_NEW_SCREENS) {
    await openDocument(page, team, target, 'design')
    await openSearchBox(page)
  } else await page.goto(specsPaths.project(team.orgSlug, 'SR'))
  await searchBox(page).fill('lockout')
  await expect(options(page)).toHaveCount(3)
  await expectNoHorizontalScroll(page, 'the box with its results')

  // an organisation member outside the private project: nothing from it, in the API and on the page
  const outsider = team.people[OUTSIDER]!
  expect(await search(team, 'lockout', outsider)).toEqual([])
  await outsider.page.goto(searchAddress(team.orgSlug, 'lockout'))
  await expect(outsider.page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '0')
  await expect(outsider.page.getByRole('status').filter({ hasText: en('specs.search.page.none', { query: 'lockout' }) })).toBeVisible()
})

test('what a project holds beside its documents is found by its name or its key, in the box and on the page, and opens', async ({ page, browser, bigProject }) => {
  test.setTimeout(240_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: VIEWER, orgRole: 'viewer', role: 'viewer' }], colleagues: [{ email: OUTSIDER, orgRole: 'editor' }] })
  const { team } = shop
  const home = specsPaths.home(team.orgSlug)
  const field = page.locator('[data-search-input]')
  const option = (kind: string) => page.locator(`[data-search-option="${kind}"]`)
  const named = page.locator('[data-search-named]')

  // the box: half typed, the release stands below what else is found; Down and Enter open it
  await openShown(page, team, home, field)
  await field.fill('winter rel')
  await expect(option('release')).toHaveText(new RegExp(`${en('specs.search.named.kind.release')}.*Winter release`))
  await expectNoSeriousViolations(page)
  await shot(page, 'named-box')
  await field.press('ArrowUp')
  await field.press('ArrowUp')
  await expect(option('release')).toHaveAttribute('aria-selected', 'true')
  await field.press('Enter')
  // planned, not frozen: its line in the list
  await expect(page).toHaveURL(/\/specs\/SHOP\/releases#release-[0-9a-f-]{36}$/)
  await expect(page.locator('main li:focus')).toContainText('Winter release')

  // mistyped: the line below "No results" puts the word right, and the list goes on with it
  await openShown(page, team, home, field)
  await field.fill('Prices chnage on')
  await expect(option('instead')).toHaveText(en('specs.search.instead', { query: 'Prices change on' }))
  await field.press('ArrowDown')
  await field.press('Enter')
  await expect(field).toHaveValue('Prices change on')
  await expect(option('theme')).toContainText('THM-3')
  await option('theme').click()
  await expect(page).toHaveURL(/\/specs\/SHOP\/feedback\/themes\/THM-3$/)
  await expect(page.getByText('Prices change on the last page').first()).toBeVisible()

  // the page: three of them until somebody asks for all, above the documents; each leads to its own page
  await openShown(page, team, searchAddress(team.orgSlug, 'basket'), page.locator('[data-search-group="named"]'))
  await expect(named).toHaveCount(3)
  await page.locator('[data-search-named-more]').click()
  await expect(page.locator('[data-search-named-more]')).toHaveCount(0)
  expect(await named.count()).toBeGreaterThan(3)
  await expectNoSeriousViolations(page)
  await shot(page, 'named-page')
  for (const [q, kind, address, shown] of [
    ['Holidays and closed', 'knowledge', /\/specs\/SHOP\/knowledge\/[0-9a-f-]{36}$/, 'Holidays and closed days'],
    ['FB-8', 'feedback', /\/specs\/SHOP\/feedback\/FB-8$/, 'Jacket was 79, then 89'],
    ['cr 1', 'change_request', /\/specs\/SHOP\/changes\/CR-1$/, 'Keep a basket for 120 days'],
    ['tell the warehouse', 'automation', /\/specs\/SHOP\/automations\/[0-9a-f-]{36}$/, 'Tell the warehouse on Mondays'],
    ['before the rel', 'test_run', /\/specs\/SHOP\/tests\/runs\/[0-9a-f-]{36}$/, 'Before the release'],
    ['foundation', 'phase', /\/specs\/SHOP\/items\/roadmap#phase-[0-9a-f-]{36}$/, 'Foundation'],
    ['storefront', 'project', /\/specs\/SHOP$/, 'Storefront checkout'],
  ] as const) {
    await openShown(page, team, searchAddress(team.orgSlug, q), page.locator(`[data-search-named="${kind}"]`))
    await page.locator(`[data-search-named="${kind}"]`).getByRole('link').click()
    await expect(page, q).toHaveURL(address)
    await expect(page.locator('main').getByText(shown).filter({ visible: true }).first(), q).toBeVisible()
  }
  // its title stands in a field there, since nobody was asked yet
  await openShown(page, team, searchAddress(team.orgSlug, 'returns, for'), page.locator('[data-search-named="question_set"]'))
  await page.locator('[data-search-named="question_set"]').getByRole('link').click()
  await expect(page).toHaveURL(/\/question-sets\/[0-9a-f-]{36}$/)
  await expect.poll(() => page.locator('main input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).toContain('Returns, for the warehouse')

  // nothing with these words: what is not read here, and the way to where it is
  await openShown(page, team, searchAddress(team.orgSlug, 'project:SHOP parent of three'), page.locator('[data-search-named="knowledge"]'))
  await openShown(page, team, searchAddress(team.orgSlug, 'project:SHOP "second device expects"'), page.locator('[data-search-elsewhere]'))
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '0')
  await shot(page, 'named-elsewhere')
  await page.locator('[data-search-elsewhere]').getByRole('link', { name: en('specs.search.elsewhere.knowledge', { project: 'SHOP' }) }).click()
  await expect(page).toHaveURL(/\/specs\/SHOP\/knowledge\?q=%22second/)
  await expect(page.locator('main').getByRole('link', { name: /Interview|Rules|Workshop|Holidays|Survey|Weekly/ }).first()).toBeVisible()

  // on a phone
  await page.setViewportSize({ width: 360, height: 780 })
  await openShown(page, team, searchAddress(team.orgSlug, 'basket'), named.first())
  await expectNoHorizontalScroll(page, 'the things found by name')
  await shot(page, 'named-phone')

  // who sees the project finds the same; who does not finds nothing, not even its name
  const kinds = async (as: Parameters<typeof clientOf>[1], q: string) => ((await clientOf(team, as).call('specs.search.query', { params: { orgId: team.orgId }, query: { q } })).named ?? []).map(thing => thing.kind)
  expect(await kinds(team.people[VIEWER]!, 'winter release')).toEqual(['release'])
  for (const q of ['winter release', 'storefront', 'SHOP', 'FB-8']) expect(await kinds(team.people[OUTSIDER]!, q)).toEqual([])
})

test('no text has all of the words: the box and the page say so above what has the most of them, and it opens at its place', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: OUTSIDER, orgRole: 'editor' }])
  const target = await editorSpec(team, {}, 'SR')
  await seedDocument(team, target.documents.requirements!, requirements('end the contract when an invoice stays open for sixty days'))
  await platformScript(['scripts/specs-search-reindex.ts', '--project', target.project.id, '--restart'])
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Say why a contract ends' } })
  const typed = 'contract ends because nobody pays'
  // the skills that every project is given say "contract" too
  const own = async (q: string) => (await search(team, q)).filter(r => r.documentKind !== 'skill').map(r => r.objectType).sort()
  await expect.poll(() => own('contract'), { message: 'the document and the item are indexed', timeout: 30_000, intervals: [1_000, 2_000] }).toEqual(['document', 'work_item'])
  expect(await search(team, typed)).toEqual([])

  // the box
  const says = popup(page).locator('[data-search-partly]')
  await openDocument(page, team, target, 'design')
  await openSearchBox(page)
  await searchBox(page).fill(typed)
  await expect(says).toHaveText(en('specs.search.partly_other'))
  await expect(page.locator('[data-search-status]')).toContainText(en('specs.search.partly_other'))
  await expect(options(page)).toHaveCount(2)
  const section = popup(page).locator('[data-search-option="document"]')
  await expect(section.locator('mark')).toHaveText(['end', 'contract'])
  await expectNoSeriousViolations(page)
  await shot(page, 'partly-box')
  // the sentence goes when something has all of the words
  await searchBox(page).fill('contract ends')
  await expect(says).toHaveCount(0)
  await expect(section.first()).toBeVisible()
  await searchBox(page).fill(typed)
  await expect(says).toBeVisible()
  await section.click()
  await expect(page).toHaveURL(new RegExp(`${escape(specsPaths.spec(team.orgSlug, 'SR', target.spec.slug, 'requirements'))}`))
  await expect(editorContent(page).locator('mark.spec-search-hit').first()).toBeInViewport()

  // the page: the sentence, the results, and below them the way to Knowledge and feedback with the same words
  const onPage = page.locator('[data-search-page] [data-search-partly]')
  await openShown(page, team, searchAddress(team.orgSlug, `project:SR ${typed}`), onPage)
  await expect(onPage).toHaveText(en('specs.search.partly_other'))
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '2')
  await expect(group(page, 'document')).toBeVisible()
  await expect(group(page, 'work_item')).toContainText('Say why a contract ends')
  await expect(page.locator('[data-search-elsewhere]').getByRole('link').first()).toHaveAttribute('href', /q=contract/)
  await expectNoSeriousViolations(page)
  await shot(page, 'partly-page')
  // in quotes a word has to be there
  await searchPageInput(page).fill('project:SR contract ends "nobody"')
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '1')
  await expect(group(page, 'document')).toBeVisible()
  await searchPageInput(page).fill('project:SR contract ends "zirconium"')
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '0')
  await expect(onPage).toHaveCount(0)

  // on a phone
  await page.setViewportSize({ width: 360, height: 780 })
  await openShown(page, team, searchAddress(team.orgSlug, typed), onPage)
  await expectNoHorizontalScroll(page, 'what has some of the words')
  await shot(page, 'partly-phone')

  // who is not in the project reads that nothing was found
  const outsider = team.people[OUTSIDER]!
  await outsider.page.goto(searchAddress(team.orgSlug, typed))
  await expect(outsider.page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '0')
  await expect(outsider.page.locator('[data-search-partly]')).toHaveCount(0)
})

test('AC13: a search stopped at 3 s says so after one request, in the box and on the page; another 503 says the service is unavailable', async ({ page, browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [])
  consoleGuard.allow(/status of 503/)
  let calls = 0
  let reason: string | null = 'search_timeout'
  await page.route(/\/api\/v1\/orgs\/[^/]+\/specs-search\?/, async (route) => {
    calls++
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      headers: { 'Retry-After': '5' },
      body: JSON.stringify({ error: { code: 'unavailable', message: 'Search took too long. Try more specific words.', requestId: 'req_e2e', details: reason ? { reason } : {} } }),
    })
  })

  await page.goto(specsPaths.home(team.orgSlug))
  await pressSearchShortcut(page)
  await searchBox(page).fill('lockout')
  await expect(page.locator('[data-search-problem]')).toHaveAttribute('data-search-problem', 'specs.search.errors.timeout')
  await expect(page.locator('[data-search-problem]')).toHaveText(en('specs.search.errors.timeout'))
  await holds(() => calls, 1, 1_500, 'the requests of one search')
  await shot(page, 'search-timeout')

  reason = null
  await searchBox(page).fill('lockout policy')
  await expect(page.locator('[data-search-problem]')).toHaveAttribute('data-search-problem', 'specs.project.errors.unavailable')
  await expect(page.locator('[data-search-problem]')).toHaveText(en('specs.project.errors.unavailable'))
  await holds(() => calls, 2, 1_000, 'the requests of two searches')

  // the page: the sentence with Retry, which searches again (now answered by the service)
  reason = 'search_timeout'
  await page.goto(searchAddress(team.orgSlug, 'lockout'))
  const problem = page.locator('[data-specs-problem="specs.search.errors.timeout"]')
  await expect(problem).toContainText(en('specs.search.errors.timeout'))
  await page.unroute(/\/api\/v1\/orgs\/[^/]+\/specs-search\?/)
  await problem.getByRole('button', { name: en('specs.project.retry') }).click()
  await expect(page.locator('[data-search-count]')).toHaveAttribute('data-search-count', '0')
  await expect(problem).toHaveCount(0)
})
