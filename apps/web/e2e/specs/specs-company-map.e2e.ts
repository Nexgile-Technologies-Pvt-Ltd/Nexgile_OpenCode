/**
 * The words of the company map in the documents of Specs (USE-5, docs/specs/terms.md#words-of-the-company-map) on the local stack.
 *
 * - The normal way: a requirement names a word, a thing and a number of the map. Each is marked, its card says what it means, and the value of the number comes only when somebody presses. The check says
 *   where the requirement says something else, and the page of what was measured lists the target. At the entry of the map stands which requirement uses it.
 * - The list of terms says what the map says: **Take the map's** and **Propose for the map**, by somebody who may, and nothing of it for a Viewer.
 * - A guest reads the meaning once the project says so, and never a source, a value or a way to the map. Whoever may not ask the source gets no mark of what rests on it.
 * - `@perf` (the built app, alone): typing in a document of 300 pages with 500 words of the map in it is as fast as without them, and the marks of 1,000 words are there within a second.
 * - A value that does not come: one sentence, **Try again**, and the page stays. Without the switch nothing of this is there.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { approveAll, fromCompany, openEntry, ORDER, sendDrafts, TURNOVER } from '../support/company-map.ts'
import { askable, setCompanyMap } from '../support/company-map-ask.ts'
import { change, closeShop, setDatabases, type Shop } from '../support/databases.ts'
import { inBothThemes, shot, WIDE } from '../support/databases-page.ts'
import type { TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { isDevelopmentVersion } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { expectNoSidewaysScroll } from '../studio/support/studio.ts'
import { chooseMode } from './support/document-actions.ts'
import { openPanel } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, type EditorSpec, editorContent, editorSpec, openDocument, p95, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { closeGuests, letIn } from './support/specs-guests.ts'

const [EDDIE, VICTOR] = ['editor@acme.test', 'viewer@acme.test']
const PHONE = { width: 390, height: 844 }
const NINETY = 'A customer with at least one paid order in the last 90 days.'
const ENTRIES = [
  { kind: 'object' as const, content: ORDER },
  { kind: 'thing' as const, content: { id: 'purchase', title: 'Shop order', description: 'What somebody bought in our shop.', in: { company: { object: 'shop-order', key: 'id' } }, leading: 'company' } },
  { kind: 'number' as const, content: TURNOVER },
  { kind: 'number' as const, content: { id: 'paid-on-time', title: 'Orders paid', description: 'Of a hundred orders, how many are paid.', object: 'shop-order', formula: "100 * count(state == 'paid') / count()", unit: '%', day: 'ordered_at', source: fromCompany('shop.orders') } },
  { kind: 'word' as const, content: { id: 'active-customer', title: 'Active customer', also: ['active buyer'], description: NINETY, source: { kind: 'person', ref: 'Olivia' } } },
]
const KEYS = ['object/shop-order', 'thing/purchase', 'number/turnover', 'number/paid-on-time', 'word/active-customer']
const REQUIREMENTS = `# Requirements Document

## Introduction

Support pays back faster when somebody buys often.

## Requirements

### Requirement 1

**User Story:** As somebody from support, I want to see who buys often, so that I can pay back their shop orders first.

#### Acceptance Criteria

1. WHEN an active customer sends something back THEN THE SYSTEM SHALL start the refund within 5 days.
2. THE SYSTEM SHALL call an active customer whoever has an order in the last 12 months.
3. The number orders paid SHALL stay above 95 %.
4. WHEN somebody opens \`active customer\` in the code THEN THE SYSTEM SHALL show nothing of it.
`

let shop: Shop | undefined
test.beforeEach(async ({ page }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await closeGuests()
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

interface Place { team: SpecsTeam; target: EditorSpec; connectionId: string }
/** A company with four entries in its map, and a project whose requirement names them. */
async function withMap(page: Page, org: TestOrg, browser: Browser, specsTeam: (browser: Browser, members: readonly { email: string; orgRole: 'editor' | 'viewer' }[]) => Promise<SpecsTeam>, members: readonly { email: string; orgRole: 'editor' | 'viewer' }[] = []): Promise<Place> {
  const opened = await askable(page, org, { notes: false })
  shop = opened.shop
  await sendDrafts(page, org, ENTRIES)
  await approveAll(page, org, KEYS)
  const team = await specsTeam(browser, members)
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  for (const { email, orgRole } of members) await addProjectMember(team, project.id, email, orgRole)
  const spec = await createSpec(team, project.id, { name: 'Fast refunds', type: 'feature' })
  const documents = Object.fromEntries(spec.documents.map(({ kind, id }) => [kind, id]))
  await seedDocument(team, documents.requirements!, REQUIREMENTS)
  return { team, target: { project, spec, documents }, connectionId: opened.connectionId }
}

const marks = (page: Page) => editorContent(page).locator('.spec-term-map')
const card = (page: Page) => page.locator('[data-term-card]')
const termRow = (page: Page, term: string) => page.locator(`[data-term-row="${term}"]`)
/** A program reads the documents once a minute: who uses an entry, what the targets are, and which words stand in a guest's document. */
const wasRead = (team: Parameters<typeof clientOf>[0], org: { id: string }, projectId: string) =>
  expect.poll(async () => (await clientOf(team).call('specs.mapWords.targets', { params: { orgId: org.id, projectId } })).items.length, { timeout: 150_000, intervals: [2_000] }).toBe(1)
const MARKED = ['shop orders', 'active customer', 'active customer', 'orders paid']

test('a requirement says "active customer": what it means, what the number is today, what the check says, and which requirement uses the entry', async ({ page, org, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, target } = await withMap(page, org, browser, specsTeam)
  const asked: string[] = []
  page.on('request', (request) => { if (/company-map\/numbers\/[^/]+\/value/.test(request.url())) asked.push(request.url()) })
  await openDocument(page, team, target, 'requirements')
  await expect(marks(page)).toHaveCount(0)
  await chooseMode(page, 'viewing')
  // not the word in code
  await expect(marks(page)).toHaveText(MARKED)

  await test.step('by keyboard: into the card, and back to the word', async () => {
    const word = marks(page).nth(1)
    await word.focus()
    await expect(card(page)).toContainText(NINETY)
    await expect(card(page).locator('[data-map-kind]')).toHaveText(en('specs.terms.map.kind.word'))
    await page.keyboard.press('Enter')
    await expect(card(page).locator('[data-open-in-map="word/active-customer"]')).toBeFocused()
    await shot(page, 'use5-word', false)
    await inBothThemes(page)
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(word).toBeFocused()
  })

  await test.step('Escape goes back to the word, also where it is no stop of Tab because it stood in the section before', async () => {
    const later = editorContent(page).locator('.spec-term-map[tabindex="-1"]').first()
    await later.hover()
    await card(page).locator('[data-open-in-map="word/active-customer"]').focus()
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(later).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
  })

  await test.step('the value of a number, for whoever presses', async () => {
    await marks(page).nth(3).hover()
    await expect(card(page)).toContainText('company')
    expect(asked).toEqual([])
    await card(page).locator('[data-number-ask="paid-on-time"]').click()
    await expect(card(page).locator('[data-number-value]')).toContainText('%')
    await expect(card(page).locator('[data-number-target]')).toContainText(en('specs.terms.map.target.wanted', { target: 'above 95 %' }))
    expect(asked).toHaveLength(1)
    await shot(page, 'use5-number', false)
    await inBothThemes(page)
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
  })

  await test.step('the check names the sentence that says something else, and only that one', async () => {
    await openPanel(page, 'checks')
    const other = page.locator('[data-checks-panel] [data-check-code="SPEC_MAP_MEANING"]')
    await expect(other).toHaveCount(1, { timeout: 20_000 })
    await expect(other).toContainText('12 months')
    await expect(other).toContainText('90 days')
    await shot(page, 'use5-checks', false)
  })

  await test.step('the target on the page of what was measured', async () => {
    await wasRead(team, org, target.project.id)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/measurements`, page.locator('[data-map-targets="1"]'))
    const line = page.locator('[data-map-target="paid-on-time"]')
    await line.locator('[data-number-ask]').click()
    await expect(line.locator('[data-number-target]')).toBeVisible()
    await shot(page, 'use5-targets')
    await inBothThemes(page)
  })

  await test.step('who uses it, at the entry of the map', async () => {
    await expect.poll(async () => (await clientOf(team).call('companyMapVersions.uses', { params: { orgId: org.id }, query: { entries: 'word/active-customer' } })).uses.map(({ part }) => part), { timeout: 90_000, intervals: [1_000] }).toContain('requirement')
    await openEntry(page, org, 'word/active-customer')
    await expect(page.locator('[data-uses]')).toContainText('Fast refunds')
    await page.locator('[data-uses]').scrollIntoViewIfNeeded()
    await shot(page, 'use5-uses', false)
  })
})

test('the list of terms beside the map: take its meaning, propose a word, and a Viewer is offered neither', async ({ page, org, browser, specsTeam }) => {
  const { team, target } = await withMap(page, org, browser, specsTeam, [{ email: EDDIE, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const params = { orgId: team.orgId, projectId: target.project.id }
  for (const [term, meaning] of [['active customer', 'A customer with an order in the last 12 months.'], ['backlog', 'The orders that wait for the warehouse.']] as const) await clientOf(team).call('specs.terms.create', { params, body: { term, meaning } })
  const eddie = team.people[EDDIE]!.page
  await eddie.setViewportSize(WIDE)
  const path = `${specsPaths.project(team.orgSlug, 'SHOP')}/settings/terms`
  await openShown(eddie, team, path, termRow(eddie, 'active customer'))

  await test.step('the map says something else', async () => {
    const row = termRow(eddie, 'active customer')
    await expect(row.locator('[data-term-on-map="differs"]')).toContainText('90 days')
    await expect(termRow(eddie, 'backlog').locator('[data-term-on-map="none"]')).toContainText(en('specs.terms.map.notYet'))
    await shot(eddie, 'use5-terms')
    await inBothThemes(eddie)
    await row.locator('[data-term-take]').click()
    const dialog = eddie.getByRole('dialog')
    await expect(dialog).toContainText('12 months')
    await expect(dialog).toContainText('90 days')
    await shot(eddie, 'use5-take', false)
    await inBothThemes(eddie)
    await dialog.getByRole('button', { name: en('specs.terms.map.take'), exact: true }).dblclick()
    await expect(row.locator('[data-term-on-map="taken_over"]')).toBeVisible()
    await expect(row).toContainText(NINETY)
    await expect(row).not.toContainText('12 months')
  })

  await test.step('a word that the map has not', async () => {
    await termRow(eddie, 'backlog').locator('[data-term-propose]').click()
    await eddie.getByRole('dialog').getByRole('button', { name: en('specs.terms.map.propose'), exact: true }).click()
    await expect(termRow(eddie, 'backlog').locator('[data-term-on-map="proposed"]')).toBeVisible()
    // a draft in their name, which nobody has approved
    const { entries } = await clientOf(team).call('companyMap.list', { params: { orgId: org.id }, query: { search: 'backlog' } })
    expect(entries.map(({ state }) => state)).toEqual(['draft'])
  })

  await test.step('on a phone', async () => {
    await eddie.setViewportSize(PHONE)
    await expectNoSidewaysScroll(eddie, 'the list of terms')
    await eddie.locator('[data-term-row]').first().evaluate((row) => row.scrollIntoView({ block: 'start' }))
    await shot(eddie, 'use5-terms-phone', false)
    await inBothThemes(eddie)
  })

  await test.step('a Viewer reads what the map says, and changes nothing, also not past the page', async () => {
    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, path, termRow(victor, 'active customer'))
    await expect(termRow(victor, 'active customer').locator('[data-term-on-map="taken_over"]')).toBeVisible()
    await expect(victor.locator('[data-term-take], [data-term-propose]')).toHaveCount(0)
    const { items } = await clientOf(team, victor).call('specs.terms.list', { params })
    await expect(clientOf(team, victor).call('specs.terms.onMap', { params: { ...params, termId: items[0]!.id }, body: { do: 'propose', revision: items[0]!.revision } })).rejects.toMatchObject({ status: 403 })
  })
})

test('a guest reads the meaning when the project says so and never more, and a value that does not come says why', async ({ page, org, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, target, connectionId } = await withMap(page, org, browser, specsTeam, [{ email: EDDIE, orgRole: 'editor' }])
  const guest = await letIn(browser, page, org, target.project.id, target.documents.requirements!, { role: 'viewer' })
  await expect(editorContent(guest.page)).toContainText('active customer')
  await expect(marks(guest.page)).toHaveCount(0)

  await test.step('the project lets its guests read the words', async () => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/settings/guests`, page.locator('[data-guests-map="false"]'))
    await inBothThemes(page)
    await page.locator('[data-guests-map="false"]').click()
    await expect(page.locator('[data-guests-map="true"]')).toBeVisible()
    await shot(page, 'use5-guests')
    await wasRead(team, org, target.project.id)
    const answers: string[] = []
    guest.page.on('response', (response) => { if (/guest\/documents/.test(response.url())) void response.text().then((text) => answers.push(text), () => {}) })
    await reloadShown(guest.page, { owner: { ...team.owner, page: guest.page, consoleGuard: guest.consoleGuard } }, editorContent(guest.page))
    await expect(marks(guest.page).first()).toBeVisible()
    await marks(guest.page).filter({ hasText: 'active customer' }).first().hover()
    await expect(card(guest.page)).toContainText(NINETY)
    await expect(card(guest.page).locator('a, button')).toHaveCount(0)
    await expect(card(guest.page)).not.toContainText(/Out of|Olivia/)
    await expect.poll(() => answers.length).toBeGreaterThan(0)
    expect(answers.join(' ')).not.toMatch(/"company"|Olivia|shop\.orders|sum\(|count\(/)
    await expectNoSeriousViolations(guest.page)
    await shot(guest.page, 'use5-guest', false)
    expect(guest.refused).toEqual([])
  })

  const eddie = team.people[EDDIE]!
  await test.step('a value that does not come', async () => {
    eddie.consoleGuard.allow(/ERR_CONNECTION_FAILED/)
    await openDocument(eddie.page, team, target, 'requirements')
    await chooseMode(eddie.page, 'viewing')
    await expect(marks(eddie.page)).toHaveText(MARKED)
    await eddie.page.route('**/company-map/numbers/*/value*', (route) => route.abort('connectionfailed'))
    await marks(eddie.page).nth(3).hover()
    await card(eddie.page).locator('[data-number-ask]').click()
    await expect(card(eddie.page).getByRole('alert')).toContainText(en('specs.terms.map.value.away'))
    await shot(eddie.page, 'use5-away', false)
    await eddie.page.unroute('**/company-map/numbers/*/value*')
    await card(eddie.page).locator('[data-number-again]').click()
    await expect(card(eddie.page).locator('[data-number-value]')).toBeVisible()
    // the guest reads the same document at this moment: the value is on the page of whoever pressed, and in no text
    const value = /[\d.]+ %/.exec(await card(eddie.page).locator('[data-number-value]').innerText())![0]
    // the requirement names a limit of its own, and on some days the value of the made-up shop is exactly that
    const withoutLimit = (text: string) => { expect(text).toContain('SHALL stay above 95 %'); return text.replaceAll('SHALL stay above 95 %', '') }
    expect(withoutLimit(await guest.page.locator('body').innerText())).not.toContain(value)
    expect(withoutLimit(await storedMarkdown(team, target.documents.requirements!))).not.toContain(value)
    await eddie.page.keyboard.press('Escape')
  })

  await test.step('on a phone', async () => {
    await eddie.page.setViewportSize(PHONE)
    await marks(eddie.page).nth(3).click()
    await expect(card(eddie.page)).toBeVisible()
    const box = (await card(eddie.page).boundingBox())!
    expect([box.x >= 0, box.x + box.width <= PHONE.width]).toEqual([true, true])
    await shot(eddie.page, 'use5-phone', false)
    await inBothThemes(eddie.page)
    await eddie.page.keyboard.press('Escape')
    // a window at 200 %: the bars take half of it, and no part of the card is behind them
    await eddie.page.setViewportSize({ width: 720, height: 450 })
    await marks(eddie.page).nth(3).click()
    await expect.poll(() => card(eddie.page).evaluate((el) => { const { left, top, bottom } = el.getBoundingClientRect(); return [top + 8, bottom - 8].map((y) => el.contains(document.elementFromPoint(left + 20, y))) })).toEqual([true, true])
    await eddie.page.setViewportSize(WIDE)
  })

  await test.step('whoever may not ask the source any more has no mark of what rests on it', async () => {
    await change(page.request, org, connectionId, { audience: { of: 'people', people: [org.owner.userId] } })
    await reloadShown(eddie.page, team, editorContent(eddie.page))
    await chooseMode(eddie.page, 'viewing')
    await expect(marks(eddie.page)).toHaveText(['active customer', 'active customer'])
  })

  await test.step('without the switch nothing of it is there', async () => {
    await setCompanyMap(page, org, false)
    await reloadShown(eddie.page, team, editorContent(eddie.page))
    await chooseMode(eddie.page, 'viewing')
    await expect(editorContent(eddie.page)).toContainText('active customer')
    await expect(marks(eddie.page)).toHaveCount(0)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/settings/guests`, page.locator('main h2').first())
    await expect(page.locator('[data-guests-map]')).toHaveCount(0)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/measurements`, page.locator('main h2').first())
    await expect(page.locator('[data-map-targets]')).toHaveCount(0)
  })
})

interface Perf { inputToPaint: number[]; reset(): void }
const perfOf = <T,>(page: Page, read: (perf: Perf) => T): Promise<T> => page.evaluate(`(${String(read)})(window.__specEditorPerf)`) as Promise<T>
/** As many pages as a document can have, about 300, in which the first `words` requirements name one word each. */
function largeWith(words: number): string {
  let text = '# Requirements Document\n\n## Introduction\n\nA large document.\n\n## Requirements\n\n'
  for (let i = 1; ; i++) {
    const block = `### Requirement ${i}\n\n**User Story:** As a person, I want to keep what I wrote, so that the check has a text to draw.\n\n#### Acceptance Criteria\n\n1. WHEN ${i <= words ? `article ${i}` : 'something'} is saved THEN THE SYSTEM SHALL keep it\n2. IF it cannot be saved THEN THE SYSTEM SHALL say so\n\n`
    if (Buffer.byteLength(text + block) > 512 * 1024) return text
    text += block
  }
}

test('@perf USE-5: typing in 300 pages with 500 words of the map is as fast as without the map, and 1,000 words are marked within a second', async ({ page, org, browser, browserName, specsTeam }) => {
  test.skip(await isDevelopmentVersion(page), 'the times are those of the built app')
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  await seedDocument(team, target.documents.requirements!, largeWith(500))
  const items = Array.from({ length: 1_000 }, (_, i) => ({ entry: `word/article-${i + 1}`, title: `Article ${i + 1}`, also: [`item no ${i + 1}`], avoid: [], meaning: `What article ${i + 1} is, which somebody can order within ${i + 1} days.`, sources: ['company'], responsible: null, asks: false }))
  await page.route('**/map-words', (route) => route.fulfill({ json: { items, omitted: 0, language: 'en', opens: true } }))
  const typed = async () => {
    await openDocument(page, team, target, 'requirements', '?perf=1')
    await caretAtEndOf(page, 'A large document.')
    await perfOf(page, (perf) => perf.reset())
    for (let i = 0; i < 12; i++) await page.keyboard.type(' typing words', { delay: 40 })
    const samples = await perfOf(page, (perf) => [...perf.inputToPaint])
    expect(samples.length).toBeGreaterThanOrEqual(150)
    return p95(samples)
  }
  const without = [await typed(), await typed()]
  await setCompanyMap(page, org, true)
  const withMap = [await typed(), await typed()]
  const marked: number[] = []
  for (let i = 0; i < 5; i++) {
    await openDocument(page, team, target, 'requirements')
    await chooseMode(page, 'viewing')
    await expect(marks(page).first()).toBeVisible()
    await chooseMode(page, 'editing')
    await expect(marks(page)).toHaveCount(0)
    const from = Date.now()
    await chooseMode(page, 'viewing')
    await expect(marks(page).first()).toBeVisible()
    marked.push(Date.now() - from)
  }
  console.log(`[use-5] ${browserName} input to paint in 512 KB, p95 of two runs each: ${without.map((ms) => ms.toFixed(1)).join(' and ')} ms without the map, ${withMap.map((ms) => ms.toFixed(1)).join(' and ')} ms with 1,000 words of it, 500 of them in the text. From the press of Viewing to the first mark: ${marked.join(', ')} ms`)
  // one frame is the least that a page can be slower by
  expect(Math.min(...withMap)).toBeLessThan(Math.max(50, Math.min(...without) + 17))
  expect(p95(marked)).toBeLessThan(1_000)
})
