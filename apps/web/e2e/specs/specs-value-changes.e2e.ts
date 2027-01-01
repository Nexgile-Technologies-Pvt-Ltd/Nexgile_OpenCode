/**
 * SOU-3 (#2253): a changed value is changed everywhere (docs/specs/value-changes.md).
 *
 * - A suggestion that raises a limit is accepted: every other place with the old one stands beside the page, with its sentence. One press changes
 *   them, and one takes all of it back. Whatever is about something else stays as it is.
 * - Typed by hand, the list comes when nobody types any more, and opens nothing while somebody writes.
 * - Leave them with a flag; "means something else"; what an agent said, or nobody; what stays, and what this person may not open.
 * - Look: on the page, on another one, Back, a link, a reload, a second window.
 * - A file of Knowledge that still says the old value, and the way to its sentence.
 * - Who may do what: Editor, Commenter, Viewer, another organisation.
 * - A slow answer, one that failed, two presses, two people.
 * - The keyboard alone, 390 and 320 pixels, 200 %, light and dark.
 * - With the switch off nothing of it is there, and nothing is asked of the server.
 */
import type { Page } from '@playwright/test'
import type { ValueChange, ValueChangePlace } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { act, changesOf, invoicePages, lines, NEW, OLD, placeCalled, places, suggestLimit, ticked, untilFound, valueChip, valuePanel, valueTab, type InvoicePages } from './support/invoice-pages.ts'
import { uploadFile } from './support/meeting.ts'
import { showTab } from './support/side-panel.ts'
import { clientOf, expect, guardOf, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, storedMarkdown } from './support/spec-editor.ts'
import { missedByThumb } from './support/thumb.ts'

const [EDDIE, ADAM, MIA, VICTOR] = ['editor@acme.test', 'admin@acme.test', 'member@acme.test', 'viewer@acme.test'] as const
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: ADAM, orgRole: 'admin' as const }, { email: MIA, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const soon = { timeout: 30_000 }
const title = (page: Page) => page.locator('#value-change-title')
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const accept = (page: Page) => page.locator('[data-suggestion-accept]').first()
const open = (page: Page, s: InvoicePages, url = s.url()) => openShown(page, s.team, url, ready(page))

const onFor = (team: SpecsTeam) => setFlag('specs.full_depth', '--allow-org', team.orgSlug)
/** A change of the limit that somebody accepted, without a browser. */
async function changed(s: InvoicePages): Promise<ValueChange> {
  const { id } = await suggestLimit(s)
  await clientOf(s.team).call('specs.suggestions.accept', { params: { orgId: s.team.orgId, suggestionId: id } })
  let found: ValueChange | undefined
  await expect.poll(async () => (found = (await changesOf(s))[0])?.places.length ?? 0, soon).toBe(9)
  return found!
}
const markdownOf = (s: InvoicePages, page: keyof InvoicePages['documents']) => storedMarkdown(s.team, s.documents[page])

test('a limit is raised in one criterion, and one press brings it to every place that means it, and back', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, TEAM)
  await onFor(team)
  const s = await invoicePages(team, { [EDDIE]: 'editor', [VICTOR]: 'viewer' })
  await suggestLimit(s)
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, s)

  await test.step('nothing of it is there before', async () => {
    await expect(valueTab(page)).toHaveCount(0)
    await expect(valueChip(page)).toHaveCount(0)
  })
  await test.step('accepted: the list opens by itself, with every place and its sentence', async () => {
    await showTab(page, 'comments')
    await accept(page).click()
    await untilFound(page, 9)
    await expect(title(page)).toHaveText('5,000 euros is now 10,000 euros')
    await expect(title(page)).toBeFocused()
    await expect(valueTab(page)).toHaveAttribute('aria-selected', 'true')
    // the first of the tabs, and the bar says it too
    await expect(page.locator('[data-frame-tab]').first()).toHaveAttribute('data-frame-tab', 'value')
    await expect(valueChip(page)).toHaveText(en('specs.valueChange.chip.value'))
    await expect(valuePanel(page)).toContainText('A suggestion was accepted by Eddie Editor')
    await expect(valuePanel(page)).toContainText('The old value stands in 9 other places. No agent is ready here')
    expect((await lines(page)).toSorted()).toEqual(
      [
        '[ ] Approve an invoice, introduction: Up to 5,000 euros one approval is enough.',
        '[ ] Feature: Approval, REQ-APR-001: More than five thousand euros need two people.',
        '[ ] Feature: Import, REQ-IMP-001: At most 5,000 rows are read from one file.',
        '[ ] Limits, Signatures: EUR 5.000 for one signature.',
        '[ ] Suppliers: The company buys from 5,000 suppliers.',
        '[ ] Design: Approve an invoice, Rules service: Limit: 5000 euros',
        '[ ] Test TC-1: One person is enough: Approve an invoice of 4,999.99 euros.',
        '[ ] Test TC-1: One person is enough: Approve an invoice of 5,000.01 euros.',
        '[ ] Work item INV-1: Limit of 5 000 euros in the settings',
      ].toSorted(),
    )
    // the page that changed is read first
    expect((await lines(page))[0]).toContain('Approve an invoice, introduction')
    // nobody has read them, so nothing can be pressed by mistake
    await expect(act(page, 'change')).toBeDisabled()
  })
  await test.step('all are ticked at once, and what is another thing is cleared', async () => {
    await valuePanel(page).locator('[data-value-tick-all]').click()
    await expect(ticked(page)).toHaveCount(9)
    for (const name of ['Import', 'Suppliers']) await placeCalled(page, name).locator('input').uncheck()
    await expect(act(page, 'change')).toHaveText('Change 7')
    await expect(placeCalled(page, '4,999.99')).toContainText('Becomes 9,999.99 euros')
  })
  await test.step('Look goes to the words on this page, and to another page with the same list beside it', async () => {
    await placeCalled(page, 'introduction').getByRole('link').click()
    await expect(page.locator('.spec-editor-content p').filter({ hasText: 'Up to 5,000 euros' })).toBeInViewport()
    await expect(ticked(page)).toHaveCount(7)
    await placeCalled(page, 'Limits, Signatures').getByRole('link').click()
    await expect(page).toHaveURL(/\/limits\?value=[0-9a-f-]+&at=[0-9a-f-]+$/, soon)
    await expect(editorContent(page)).toContainText('EUR 5.000 for one signature.', soon)
    await untilFound(page, 9)
    await expect(valuePanel(page)).toContainText('It changed in Approve an invoice.')
    // the page that somebody looks at stands first now
    await expect(places(page).first()).toContainText('Limits, Signatures')
    await page.goBack()
    await expect(page).toHaveURL(/\/requirements\?value=[0-9a-f-]+$/, soon)
    await untilFound(page, 9)
  })
  await test.step('one press writes the new limit in the way of each place, once, though it was pressed twice', async () => {
    await valuePanel(page).locator('[data-value-tick-all]').click()
    for (const name of ['Import', 'Suppliers']) await placeCalled(page, name).locator('input').uncheck()
    const posts: string[] = []
    page.on('request', (r) => r.method() === 'POST' && /\/value-changes\/[^/]+\/change$/.test(r.url()) && posts.push(r.url()))
    await act(page, 'change').dblclick()
    await expect(valuePanel(page).getByText('Changed', { exact: true })).toHaveCount(7, soon)
    expect(posts).toHaveLength(1)
    await expect(valuePanel(page).getByRole('status')).toHaveText('7 places are changed.')
    await expect(editorContent(page)).toContainText('Up to 10,000 euros one approval is enough.')
    await expect.poll(() => markdownOf(s, 'limits'), soon).toContain('EUR 10.000 for one signature.')
    await expect.poll(() => markdownOf(s, 'approval'), soon).toContain('More than ten thousand euros need two people.')
    await expect.poll(() => markdownOf(s, 'design'), soon).toContain('| 10000 euros | one |')
    expect(await markdownOf(s, 'import')).toContain('At most 5,000 rows')
    expect(await markdownOf(s, 'suppliers')).toContain('5,000 suppliers')
    const { testCase } = await clientOf(team).call('specs.testCases.get', { params: { orgId: team.orgId, caseId: s.testCase.id } })
    expect(testCase.steps.map((step) => step.action)).toEqual(['Approve an invoice of 9,999.99 euros.', 'Approve an invoice of 10,000.01 euros.'])
    // the list shows what stands there now
    await expect(placeCalled(page, 'Limits, Signatures')).toContainText('EUR 10.000 for one signature.')
  })
  await test.step('the two others mean something else: nothing waits any more, and the tab stays for taking it back', async () => {
    await act(page, 'other').click()
    await expect(valueChip(page)).toHaveCount(0, soon)
    await expect(valueTab(page)).toBeVisible()
    await reloadShown(page, team, ready(page))
    await expect(valueTab(page)).toBeVisible(soon)
    await expect(valueChip(page)).toHaveCount(0)
  })
  await test.step('one press takes all of it back', async () => {
    await valueTab(page).click()
    await act(page, 'back').click()
    await expect(valuePanel(page).getByRole('status')).toHaveText(en('specs.valueChange.outcome.back'), soon)
    await expect(editorContent(page)).toContainText('Up to 5,000 euros one approval is enough.')
    await expect.poll(() => markdownOf(s, 'limits'), soon).toContain('EUR 5.000 for one signature.')
    await expect.poll(() => markdownOf(s, 'approval'), soon).toContain('More than five thousand euros')
    // the criterion itself is what somebody decided
    await expect(editorContent(page)).toContainText('WHEN an invoice is up to 10,000 euros')
  })
})

/** Somebody writes the new limit into the first criterion by hand. */
async function typeNewLimit(page: Page): Promise<void> {
  const criterion = page.locator('.spec-editor-content li').filter({ hasText: 'up to 5,000 euros' }).first()
  await criterion.getByText('5,000').first().dblclick()
  await criterion.evaluate((li) => {
    // the number with its thousands, as somebody marks it
    const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf('5,000')
      if (at === -1) continue
      getSelection()!.setBaseAndExtent(node, at, node, at + 5)
      return
    }
  })
  await page.keyboard.type('10,000', { delay: 60 })
}

test('typed by hand: it waits until nobody types, and opens nothing over the text; a flag, and who may do what', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, TEAM)
  await onFor(team)
  const s = await invoicePages(team, { [EDDIE]: 'editor', [MIA]: 'commenter', [VICTOR]: 'viewer' })
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, s)
  await page.locator('[data-frame-close-panel]').click()
  await expect(valueTab(page)).toHaveCount(0)

  await test.step('the chip comes after the typing, and the panel stays closed', async () => {
    await typeNewLimit(page)
    await expect(valueChip(page)).toHaveCount(0)
    await expect(valueChip(page)).toBeVisible(soon)
    await expect(valuePanel(page)).toBeHidden()
    await expect(editorContent(page)).toBeFocused()
  })
  await test.step('a press on it opens the list, and the focus is at its name', async () => {
    await valueChip(page).click()
    await untilFound(page, 9)
    await expect(title(page)).toBeFocused()
    await expect(valuePanel(page)).toContainText('Changed by Eddie Editor')
  })
  await test.step('two places get a flag, which says what they contradict', async () => {
    for (const name of ['introduction', 'Limits, Signatures']) await placeCalled(page, name).locator('input').check()
    await act(page, 'flag').click()
    await expect(valuePanel(page).getByText(en('specs.valueChange.state.flagged'), { exact: true })).toHaveCount(2, soon)
    const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: s.documents.limits }, query: {} })
    expect(items[0]!.comments[0]!.body).toContain(NEW)
    // Look leads to the comment
    await placeCalled(page, 'Limits, Signatures').getByRole('link').click()
    await expect(page).toHaveURL(/\/limits\?.*thread=/, soon)
  })
  await test.step('a Commenter: what they press becomes a suggestion or a flag, and it says so before', async () => {
    const mia = team.people[MIA]!.page
    await mia.setViewportSize({ width: 1440, height: 900 })
    await open(mia, s)
    await valueChip(mia).click(soon)
    await untilFound(mia, 9)
    await placeCalled(mia, 'Feature: Approval').locator('input').check()
    await expect(valuePanel(mia).locator('[data-value-way]')).toHaveText('1 of them becomes a suggestion, for somebody who may edit that page.')
    await act(mia, 'change').click()
    await expect(placeCalled(mia, 'Feature: Approval')).toContainText(en('specs.valueChange.state.suggested'), soon)
    expect(await markdownOf(s, 'approval')).toContain('five thousand')
  })
  await test.step('a Viewer reads the list, has no chip and nothing to press', async () => {
    const victor = team.people[VICTOR]!.page
    await victor.setViewportSize({ width: 1440, height: 900 })
    await openShown(victor, team, s.url(), editorContent(victor))
    await expect(valueTab(victor)).toBeVisible(soon)
    await expect(valueChip(victor)).toHaveCount(0)
    await valueTab(victor).click()
    await untilFound(victor, 9)
    await expect(valuePanel(victor).locator('button, input')).toHaveCount(0)
  })
})

for (const [what, isReading] of [['it opens beside the text that somebody writes in', false], ['whoever went on in the comments keeps them, with a mark on the tab', true]] as const) {
  test(`typed by hand with the panel open: ${what}`, async ({ browser, specsTeam }) => {
    const team = await specsTeam(browser, TEAM)
    await onFor(team)
    const s = await invoicePages(team, { [EDDIE]: 'editor' })
    const page = team.people[EDDIE]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, s)
    await showTab(page, 'comments')
    await typeNewLimit(page)
    const resolved = page.locator('[data-comments-filter="resolved"]')
    if (isReading) await resolved.click()
    await expect(valueTab(page)).toBeVisible(soon)
    await expect(valueTab(page)).toHaveAttribute('aria-selected', String(!isReading))
    if (!isReading) return
    await expect(valueTab(page)).toContainText(en('specs.valueChange.mark_other', { number: '9' }), soon)
    await holds(() => valueTab(page).getAttribute('aria-selected'), 'false', 1_500, 'the tab')
    await expect(resolved).toBeFocused()
  })
}

/** What the server answers, as an agent would have judged it: the page draws it, and the server's own part is in its integration tests. */
async function answered(page: Page, change: (c: ValueChange) => ValueChange): Promise<void> {
  await page.route(/\/value-changes\/[0-9a-f-]{36}$/, async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: change((await res.json()) as ValueChange) })
  })
}
const judge = (c: ValueChange, of: (p: ValueChangePlace) => Partial<ValueChangePlace>): ValueChange => ({ ...c, meaning: 'said', meaningError: null, places: c.places.map((p) => ({ ...p, ...of(p) })) })

test('what an agent said, what stays, and what somebody may not open; at every width, by keyboard, light and dark', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, TEAM)
  await onFor(team)
  const s = await invoicePages(team, { [EDDIE]: 'editor' })
  const { id } = await changed(s)
  const page = team.people[EDDIE]!.page
  const LONG = `${'Überweisungsgrenze '.repeat(9)}😀 <b>fett</b> عربي`
  const said = (c: ValueChange): ValueChange => {
    const judged = judge(c, (p) => {
      if (p.name === 'Import') return { means: 'other', why: 'rows in one file' }
      if (p.name === 'Suppliers') return { means: 'unsure', why: 'it could be the number of invoices' }
      if (p.name === 'Limits') return { means: 'same', stays: 'signed', way: null }
      return { means: 'same', ...(p.foundOn === 'item' ? { name: LONG } : {}) }
    })
    const code = { ...c.places[0]!, id: '00000000-0000-7000-8000-00000000c0de', foundOn: 'code', means: 'same', name: 'octo-org/invoices', path: 'src/rules/limits.ts', line: 12, documentId: null, page: null, sentence: 'const APPROVAL_LIMIT = 5000', at: 23, written: '5000', way: null }
    const file = { ...code, id: '00000000-0000-7000-8000-00000000f11e', foundOn: 'file', name: LONG, path: null, line: null, objectId: '00000000-0000-7000-8000-00000000f000', field: '00000000-0000-7000-8000-00000000f001', sentence: `Up to 5,000 euros one approval is enough. ${LONG}`, at: 6, written: '5,000', stays: 'file' }
    // it never had the old value: it was above the limit and is below it now
    const example = { ...judged.places.find((p) => p.name === 'Approve an invoice' && p.foundOn === 'page')!, id: '00000000-0000-7000-8000-00000000e8a0', ref: '1.7', sentence: 'A clerk corrects 4,000 euros to 6,000 euros: two people approve.', at: 32, written: '6,000 euros', nowText: '12,000 euros', isExample: true, why: '6,000 euros need one approval now' }
    return { ...judged, hidden: 1, places: [...judged.places, example, file as ValueChangePlace, code as ValueChangePlace] }
  }
  await answered(page, said)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, s, s.url('requirements', `?value=${id}`))
  await untilFound(page, 10)

  await test.step('ticked is what means the same, and nothing else; each says why', async () => {
    await expect(ticked(page)).toHaveCount(7)
    await expect(act(page, 'change')).toHaveText('Change all 7')
    await expect(valuePanel(page)).toContainText('The old value stands in 9 other places. In 7 it means the same. 1 example was chosen for the old value. Look at the ones that are not ticked.')
    await expect(placeCalled(page, 'Import')).toContainText('Another thing: rows in one file')
    await expect(placeCalled(page, 'Import').locator('input')).not.toBeChecked()
    await expect(placeCalled(page, 'Approve an invoice, 1.7')).toContainText('A clerk corrects 4,000 euros to 6,000 euros: two people approve.Becomes 12,000 eurosThis example no longer fits: 6,000 euros need one approval now')
    await expect(placeCalled(page, 'Suppliers')).toContainText('Not clear: it could be the number of invoices')
    await expect(placeCalled(page, 'Limits, Signatures')).toContainText(en('specs.valueChange.stays.signed'))
    await expect(placeCalled(page, 'Limits, Signatures').locator('input')).toHaveCount(0)
    await expect(valuePanel(page)).toContainText('It is also in 1 place that you may not open.')
    await expect(valuePanel(page).locator('[data-value-files]')).toContainText('1 file in Knowledge still says 5,000 euros. It stays as it is')
    await expect(valuePanel(page)).toContainText('The code still says 5000 in 1 file.')
    await valuePanel(page).locator('summary').click()
    await expect(valuePanel(page)).toContainText('src/rules/limits.ts:12')
    // a name is shown as it was typed
    await expect(placeCalled(page, '<b>fett</b> عربي')).toHaveCount(1)
  })
  await test.step('light and dark, 1280 and 1440, and with letters of twice the size', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page, { include: '[data-value-change]' })
    }
    await page.emulateMedia({ colorScheme: 'light' })
    for (const width of [1280, 720]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await sideways(page), String(width)).toEqual([])
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  })
  await test.step('by keyboard: each place is read with its name, its sentence and what was said of it', async () => {
    await title(page).focus()
    await page.keyboard.press('Tab')
    const box = placeCalled(page, 'introduction').getByRole('checkbox', { name: 'Approve an invoice, introduction' })
    await expect(box).toBeFocused()
    await expect(box).toHaveAccessibleDescription(/Up to 5,000 euros one approval is enough\./)
    await page.keyboard.press('Space')
    await expect(ticked(page)).toHaveCount(6)
    await page.keyboard.press('Tab')
    await expect(placeCalled(page, 'introduction').getByRole('link', { name: 'Look Approve an invoice, introduction' })).toBeFocused()
    await expect(placeCalled(page, 'Import').getByRole('checkbox')).toHaveAccessibleDescription(/rows in one file/)
  })
  await test.step('on a phone everything is there, and a thumb hits it; Look closes the list and shows the words', async () => {
    const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
    const phone = await context.newPage()
    await answered(phone, said)
    for (const width of [390, 320]) {
      await phone.setViewportSize({ width, height: 780 })
      await open(phone, s, s.url('requirements', `?value=${id}`))
      await showTab(phone, 'value')
      await untilFound(phone, 10)
      expect(await sideways(phone), String(width)).toEqual([])
      expect(await missedByThumb(phone, '[data-value-change]'), String(width)).toEqual([])
      await expectNoSeriousViolations(phone, { include: '[data-value-change]' })
    }
    await placeCalled(phone, 'introduction').getByRole('link').click()
    await expect(phone.locator('.spec-editor-content p').filter({ hasText: 'Up to 5,000 euros' })).toBeInViewport(soon)
    await expect(valuePanel(phone)).toBeHidden()
    await context.close()
  })
})

test('a file of Knowledge that still says the old one is named below the list, and opens at its sentence', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, TEAM)
  await onFor(team)
  const s = await invoicePages(team, { [EDDIE]: 'editor', [VICTOR]: 'viewer' })
  const brief = await uploadFile(s, 'brief.md', Buffer.from(`# Brief\n\n${'We pay what suppliers send us. '.repeat(80)}\n\n## Who approves\n\nUp to 5,000 euros one approval is enough.\n`), 'text/markdown')
  await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: (await suggestLimit(s)).id } })
  await expect.poll(async () => (await changesOf(s))[0]?.places.filter((p) => p.foundOn === 'file').length, soon).toBe(1)
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  const { id } = (await changesOf(s))[0]!
  const files = (on: Page) => valuePanel(on).locator('[data-value-files]')
  await open(page, s, s.url('requirements', `?value=${id}`))

  await test.step('it is told, and is none of the places that wait for somebody', async () => {
    await untilFound(page, 9)
    await expect(valuePanel(page)).toContainText('The old value stands in 9 other places.')
    await expect(files(page)).toContainText('1 file in Knowledge still says 5,000 euros. It stays as it is, because it says what was true when it was written.')
    await expect(files(page).locator('li')).toContainText('Up to 5,000 euros one approval is enough.')
    await expect(files(page).getByRole('checkbox')).toHaveCount(0)
  })
  await test.step('its name leads to the sentence in the file, and Back to the list', async () => {
    const link = files(page).getByRole('link', { name: 'brief.md' })
    await expect(link).toHaveAttribute('href', new RegExp(`/knowledge/${brief}\\?passage=\\d+$`))
    await link.click()
    await expect(page.locator('[data-knowledge-file-page]').getByText('Up to 5,000 euros one approval is enough.')).toBeInViewport(soon)
    await page.goBack()
    await expect(files(page)).toBeVisible(soon)
  })
  await test.step('after all of them changed it is still told, and says the same', async () => {
    await clientOf(s.team).call('specs.valueChanges.change', { params: { ...s.params, changeId: id }, body: { placeIds: (await changesOf(s))[0]!.places.filter((p) => p.foundOn !== 'file').map((p) => p.id) } })
    await expect(act(page, 'back')).toBeVisible(soon)
    await expect(files(page)).toContainText('1 file in Knowledge still says 5,000 euros.')
  })
  await test.step('a Viewer reads the same', async () => {
    const victor = team.people[VICTOR]!.page
    await open(victor, s, s.url('requirements', `?value=${id}`))
    await expect(files(victor)).toContainText('Up to 5,000 euros one approval is enough.', soon)
  })
})

test('slow, failed, and decided by somebody else meanwhile', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, TEAM)
  await onFor(team)
  const s = await invoicePages(team, { [EDDIE]: 'editor', [ADAM]: 'editor' })
  const { id } = await changed(s)
  const page = team.people[EDDIE]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  const one = /\/value-changes\/[0-9a-f-]{36}$/

  await test.step('an answer that takes long says that it reads; one that failed says so, and Retry reads it', async () => {
    guardOf(team, page)?.allow(/50[0-9]|Failed to load/)
    let failing = true
    await page.route(one, async (route) => {
      await new Promise((r) => setTimeout(r, 1_500))
      await (failing ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x"}}' }) : route.continue())
    })
    await open(page, s, s.url('requirements', `?value=${id}`))
    await expect(valuePanel(page).getByRole('status')).toContainText(en('specs.valueChange.loading'), soon)
    const again = valuePanel(page).getByRole('button', { name: en('specs.project.retry') })
    await expect(again).toBeVisible(soon)
    failing = false
    await again.click()
    await untilFound(page, 9)
    await page.unroute(one)
  })
  await test.step('a press that did not arrive changes nothing, and the ticks stay', async () => {
    await placeCalled(page, 'introduction').locator('input').check()
    await page.route(/\/change$/, (route) => route.abort())
    await act(page, 'change').click()
    await expect(page.locator('.web-request-error')).toBeVisible(soon)
    await expect(act(page, 'change')).toBeEnabled()
    await expect(ticked(page)).toHaveCount(1)
    await page.unroute(/\/change$/)
  })
  await test.step('somebody else was faster: it says so, shows how it stands, and writes nothing twice', async () => {
    const adam = team.people[ADAM]!.page
    await adam.setViewportSize({ width: 1440, height: 900 })
    await open(adam, s, s.url('requirements', `?value=${id}`))
    await untilFound(adam, 9)
    await placeCalled(adam, 'introduction').locator('input').check()
    // this page hears nothing of it until its own press went out: a page that read it again before has nothing left to press
    let isPressed = false
    page.on('request', (r) => { if (/\/change$/.test(r.url())) isPressed = true })
    await page.route(one, (route) => (isPressed ? route.continue() : route.abort()))
    guardOf(team, page)?.allow(/ERR_FAILED|409/)
    await act(adam, 'change').click()
    await expect(placeCalled(adam, 'introduction')).toContainText('Changed', soon)
    await act(page, 'change').click()
    await expect(placeCalled(page, 'introduction')).toContainText('Changed', soon)
    await page.unroute(one)
    await expect(ticked(page)).toHaveCount(0)
    expect((await markdownOf(s, 'requirements')).match(/Up to 10,000 euros/g)).toHaveLength(1)
  })
  await test.step('another organisation finds nothing at this address', async () => {
    const gus = await signedInRequestContext('member@globex.test')
    const res = await gus.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${s.params.projectId}/value-changes/${id}`)
    expect(res.status()).toBe(404)
    expect(await res.text()).not.toContain('5,000')
    await gus.request.dispose()
  })
})

test('with the switch off a page is as it was, and nothing is asked', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, TEAM)
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const s = await invoicePages(team, { [EDDIE]: 'editor' })
  await suggestLimit(s)
  const page = team.people[EDDIE]!.page
  const asked: string[] = []
  page.on('request', (r) => /\/api\/.*\/value-changes/.test(r.url()) && asked.push(r.url()))
  await open(page, s)
  await showTab(page, 'comments')
  await accept(page).click()
  await expect(editorContent(page)).toContainText('up to 10,000 euros', soon)
  // with the switch on it takes three seconds until it stands there
  await holds(async () => [await valueTab(page).count(), await valueChip(page).count()], [0, 0], 4_000, 'the tab and the chip')
  await expect(page.locator('[data-frame-tab]')).toHaveCount(4)
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, s.key, s.slug, 'requirements')}?value=00000000-0000-7000-8000-000000000000`, ready(page))
  await expect(valuePanel(page)).toHaveCount(0)
  expect(asked).toEqual([])
  expect(OLD).toBe('5,000')
})
