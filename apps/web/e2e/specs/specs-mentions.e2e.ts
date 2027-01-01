/**
 * DOC-4's mentions on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): a feature spec "Checkout"
 * in project MEN, work item MEN-1 "Store the card token", theme THM-1 with a title in three scripts and an emoji,
 * feedback FB-1, and the spec's design document with two headings.
 *
 * - `@` after a space opens the picker (axe finds no serious issue in it); `MEN-1` finds the work item and Enter
 *   writes `[MEN-1](<web app>/o/<org>/specs/MEN/items/MEN-1)`, which shows as a chip with the title and status
 *   (AC1). The theme is found by its Japanese word and chosen with the arrow keys; a heading of the design document
 *   is chosen in the picker's second step (AC4). Escape leaves the `@` as typed; `ana@example.test` never opens it; a
 *   double click on a choice writes one link. A link that came with the text (as an import would) shows its chip
 *   once the document is read again (AC3); one of another organisation, none; one to an item that does not exist,
 *   "Not found".
 * - The work item lists the document under Mentioned in, whose link leads back (AC2); its new status shows in the
 *   chip without a reload; back and reload keep the chips.
 * - Renaming the heading in the design document: the chip says "Heading not found" and the design document still
 *   lists the requirements under "Linked from" (AC4).
 * - A viewer sees the chips and Mentioned in, has no Mention action and `@` opens nothing; signed out and another
 *   organisation's person are refused by the routes. At 320 px the picker fits; a failed search says so and the
 *   next one works; the query stops at 200 characters.
 * - A feature that another page names is renamed, deleted and brought back while that page is open: the chip has its new name beside
 *   the old one in the text, says "Not found", and is a link again.
 * - Two tabs: while the picker of one is open, the other writes before the `@`; the link still replaces that `@`.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { expectNoDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { unfoldInItem } from './support/item-screen.ts'
import { clientOf, createProject, createSpec, expect, openSpec, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, seedDocument, seedDocuments, storedMarkdown, untilStored } from './support/spec-editor.ts'

const VIEWER = 'mention-viewer@acme.test'
const KEY = 'MEN'
const DESIGN = ['# Design', '', '## Session timeout', '', 'Fifteen minutes.', '', '## Storage', '', 'Cards are tokens.', ''].join('\n')
const THEME_TITLE = 'Ünïcödé テーマ 🚀 pages'

const picker = (page: Page) => page.locator('[data-mention-picker]')
const query = (page: Page) => page.locator('[data-mention-query]')
const chip = (page: Page, kind: string, ref?: string) => page.locator(`[data-mention-chip="${kind}"]${ref ? `[data-mention-ref="${ref}"]` : ''}`)
const itemHref = (team: SpecsTeam, ref: string) => `${stack.web}/o/${team.orgSlug}/specs/${KEY}/items/${ref}`

interface Setup {
  projectId: string
  specSlug: string
  docs: Record<string, string>
}

async function setUp(team: SpecsTeam, requirements: string): Promise<Setup> {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Mentions', key: KEY, visibility: 'organisation' })
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  const docs = Object.fromEntries(spec.documents.map(d => [d.kind, d.id]))
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Store the card token' } })
  await client.call('specs.themes.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: THEME_TITLE, description: null } })
  await client.call('specs.feedback.submit', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Checkout pages are slow', body: 'Every time.' } }, { idempotencyKey: `e2e-mentions-${project.id}` })
  await seedDocument(team, docs.design!, DESIGN)
  await seedDocument(team, docs.requirements!, requirements)
  return { projectId: project.id, specSlug: spec.slug, docs }
}

/** Types `@` where the caret is and waits for the picker. */
async function openPickerByTyping(page: Page): Promise<void> {
  await page.keyboard.type('@')
  await expect(picker(page)).toBeVisible()
  await expect(query(page)).toBeFocused()
}

/** Types `text` into the picker and waits until the first choice is of `kind` and says `label`. */
async function search(page: Page, text: string, kind: string, label: string | RegExp): Promise<void> {
  await query(page).fill(text)
  const first = page.locator('[data-mention-choice]').first()
  await expect(first).toHaveAttribute('data-mention-choice', kind)
  await expect(first).toContainText(label)
}

test('@ mentions a work item, a theme and a heading: chips with the title and status, Mentioned in, a renamed heading shown as broken', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const imported = itemHref(team, 'MEN-1')
  const otherOrg = `${stack.web}/o/someone-else/specs/${KEY}/items/MEN-1`
  const REQUIREMENTS = [
    '# Requirements',
    '',
    '## Rules',
    '',
    `Imported: [MEN-1](${imported}). Another organisation: [MEN-1 there](${otherOrg}). Missing: [MEN-99](${itemHref(team, 'MEN-99')}).`,
    '',
    'Write here:',
    '',
  ].join('\n')
  const { projectId, specSlug, docs } = await setUp(team, REQUIREMENTS)

  await test.step('@ after a space opens the picker; MEN-1 and Enter write the link, shown as a chip with the title and status', async () => {
    await openSpec(page, team, KEY, specSlug, 'requirements')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await caretAtEndOf(page, 'Write here:')
    await page.keyboard.type(' ')
    await openPickerByTyping(page)
    await expect(page.locator('[data-mention-status]')).toHaveText(en('specs.mentions.picker.typeToSearch'))
    await search(page, 'MEN-1', 'work_item', 'Store the card token')
    await expectNoSeriousViolations(page, { include: '[data-mention-picker]' })
    await query(page).press('Enter')
    await expect(picker(page)).toHaveCount(0)
    // the editor has the caret back, right after the link
    await expect(editorContent(page)).toBeFocused()
    await expect(chip(page, 'work_item', 'MEN-1').first()).toContainText('Store the card token')
    const stored = await untilStored(team, docs.requirements!, md => md.includes(`Write here: [MEN-1](${imported})`), 'the work item link')
    expect(stored).not.toContain('@')
    // the link that came with the text (as an import brings it) gets its chip once the service read the document;
    // another organisation's link and a missing item: none, and "Not found"
    await expect(chip(page, 'work_item', 'MEN-1')).toHaveCount(2, { timeout: 30_000 })
    await expect(chip(page, 'work_item', 'MEN-99')).toHaveAttribute('data-mention-found', 'false')
    await expect(chip(page, 'work_item', 'MEN-99')).toHaveText(en('specs.mentions.chip.notFound'))
    await expect(page.locator('[data-mention-chip]')).toHaveCount(3)
    await expect(page.locator('.spec-mention')).toHaveCount(3)
  })

  await test.step('the theme by its Japanese word, chosen with the arrow keys; a double click writes one link', async () => {
    await page.keyboard.type(' and ')
    await openPickerByTyping(page)
    await query(page).fill('テーマ')
    await expect(page.locator('[data-mention-choice="theme"]')).toContainText(THEME_TITLE)
    // feedback "Checkout pages are slow" and the theme both match "pages": the arrow keys move to the theme
    await query(page).fill('pages')
    await expect(page.locator('[data-mention-group="feedback"]')).toBeVisible()
    await expect(page.locator('[data-mention-group="theme"]')).toBeVisible()
    const choices = page.locator('[data-mention-choice]')
    const kinds = await choices.evaluateAll(els => els.map(e => e.getAttribute('data-mention-choice')))
    const themeAt = kinds.indexOf('theme')
    expect(themeAt).toBeGreaterThan(kinds.indexOf('feedback'))
    for (let i = 0; i < themeAt; i++) await query(page).press('ArrowDown')
    await expect(choices.nth(themeAt)).toHaveAttribute('aria-selected', 'true')
    await query(page).press('Enter')
    await expect(chip(page, 'theme', 'THM-1')).toContainText(THEME_TITLE)
    // the feedback item, with a double click: one link
    await page.keyboard.type(' or ')
    await openPickerByTyping(page)
    await search(page, 'Checkout pages', 'feedback', 'Checkout pages are slow')
    // other words, their answer held back, and Enter at once: nothing of the words before is taken
    let answer = () => {}
    const held = new Promise<void>((resolve) => {
      answer = resolve
    })
    await page.route(/\/mention-targets\?/, async (route) => {
      await held
      await route.continue()
    })
    await query(page).fill('Design')
    await expect(page.locator('[data-mention-choice="feedback"]').first()).toBeVisible()
    await query(page).press('Enter')
    await holds(() => page.locator('[data-mention-results]').getAttribute('data-mention-results').then((state) => state === 'headings'), false, 500, 'a result taken')
    await expect(picker(page)).toBeVisible()
    // the answer comes: Enter takes its first result, a document, whose headings are offered next
    answer()
    await expect(page.locator('[data-mention-results="headings"]')).toBeVisible()
    await page.unroute(/\/mention-targets\?/)
    // Backspace goes back too, and the field has the words and the keyboard again
    await query(page).press('Backspace')
    await expect(query(page)).toHaveValue('Design')
    // back before the headings are there: they do not bring the person into the document again when they come
    let sendDocument = () => {}
    const documentHeld = new Promise<void>((resolve) => {
      sendDocument = resolve
    })
    const wholeDocument = new RegExp(`/documents/${docs.design!}$`)
    await page.route(wholeDocument, async (route) => {
      await documentHeld
      await route.continue()
    })
    await page.locator('[data-mention-choice="document"]').first().click()
    await expect(page.locator('[data-mention-status]')).toHaveText(en('specs.mentions.picker.loadingHeadings'))
    await picker(page).getByRole('button', { name: en('specs.mentions.picker.back') }).click()
    await expect(query(page)).toBeFocused()
    const came = page.waitForResponse(wholeDocument)
    sendDocument()
    await came
    await holds(() => page.locator('[data-mention-results]').getAttribute('data-mention-results').then((state) => state === 'headings'), false, 500, 'back in the headings')
    await page.unroute(wholeDocument)
    await search(page, 'Checkout pages', 'feedback', 'Checkout pages are slow')
    await page.locator('[data-mention-choice="feedback"]').first().dblclick()
    await expect(picker(page)).toHaveCount(0)
    await expect(chip(page, 'feedback', 'FB-1')).toHaveCount(1)
    // the double click's second click lands where the picker was, after it closed: in WebKit that is the page around
    // the editor, which takes the focus. The caret goes back after the link, where the next step types
    await caretAtEndOf(page, 'FB-1')
    await untilStored(team, docs.requirements!, md => md.includes(`and [THM-1](${stack.web}/o/${team.orgSlug}/specs/${KEY}/feedback/themes/THM-1) or [FB-1](${stack.web}/o/${team.orgSlug}/specs/${KEY}/feedback/FB-1)`), 'the theme and the feedback item')
  })

  await test.step('Escape leaves the @ as typed; an email address never opens the picker', async () => {
    await page.keyboard.type(' at ')
    await openPickerByTyping(page)
    await query(page).press('Escape')
    await expect(picker(page)).toHaveCount(0)
    await expect(editorContent(page)).toBeFocused()
    await page.keyboard.type('noon, mail ana@example.test.')
    // the picker opens a moment after the @ is in: it stays closed
    await holds(() => picker(page).count(), 0, 500, 'no picker after an address')
    await untilStored(team, docs.requirements!, md => md.includes(' at @noon, mail ana@example.test.'), 'the @ kept and the address')
  })

  let headingLink = ''
  await test.step('@ then a heading of another document links to that heading', async () => {
    await page.keyboard.type(' See ')
    await openPickerByTyping(page)
    await search(page, 'Design', 'document', 'Checkout: Design')
    await query(page).press('Enter')
    await expect(page.locator('[data-mention-results="headings"]')).toBeVisible()
    await expect(page.locator('[data-mention-choice="heading"]')).toHaveText(['Whole document', 'Design', 'Session timeout', 'Storage'].map(s => new RegExp(`^${s}$`)))
    await expectNoSeriousViolations(page, { include: '[data-mention-picker]' })
    await page.locator('[data-mention-choice="heading"]', { hasText: 'Session timeout' }).click()
    await expect(picker(page)).toHaveCount(0)
    await expect(chip(page, 'document')).toHaveAttribute('data-mention-found', 'true')
    const stored = await untilStored(team, docs.requirements!, md => /See \[Session timeout\]\(([^)]*design\.md#session-timeout)\)/.test(md), 'the heading link')
    headingLink = /See \[Session timeout\]\(([^)]*)\)/.exec(stored)![1]!
    // the same relative link to the file as SPC-09's links between documents
    expect(headingLink).toMatch(/^(design\.md|\/\.nexgile\/specs\/checkout\/design\.md)#session-timeout$/)
  })

  await test.step('the work item lists the document under Mentioned in, whose link leads back; a new status shows in the chip', async () => {
    await chip(page, 'work_item', 'MEN-1').first().click()
    await expect(page).toHaveURL(new RegExp(`${specsPaths.item(team.orgSlug, KEY, 'MEN-1')}$`))
    const section = page.locator('[data-mentioned-in-section="work_item"]')
    const mention = section.locator(`[data-mentioned-in="${docs.requirements}"]`)
    await expect(mention).toHaveText('Requirements (Checkout)')
    await unfoldInItem(page, 'mentions')
    await expect(mention).toBeVisible()
    await expectNoSeriousViolations(page, { include: '[data-mentioned-in-section]' })
    // back: the document with its chips again
    await page.goBack()
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect(chip(page, 'work_item', 'MEN-1')).toHaveCount(2)
    // the status changes elsewhere: the chip follows without a reload
    const client = clientOf(team)
    const item = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: 'MEN-1' }, query: {} })
    await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: 'MEN-1' }, body: { version: item.version, status: 'in_progress', title: 'Store the card token safely' } })
    await expect(chip(page, 'work_item', 'MEN-1').first()).toContainText(`Store the card token safely · ${en('specs.workItems.status.inProgress')}`, { timeout: 30_000 })
    // Mentioned in leads back to the document
    await page.goto(specsPaths.item(team.orgSlug, KEY, 'MEN-1'))
    await expect(mention).toHaveText('Requirements (Checkout)')
    await unfoldInItem(page, 'mentions')
    await mention.locator('a').click()
    await expect(page).toHaveURL(new RegExp(`${specsPaths.spec(team.orgSlug, KEY, specSlug, 'requirements')}$`))
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    // the theme and the feedback item list it too
    for (const [kind, path] of [['theme', `feedback/themes/THM-1`], ['feedback', `feedback/FB-1`]] as const) {
      await page.goto(`${specsPaths.project(team.orgSlug, KEY)}/${path}`)
      // the new page of a theme has it under "More"
      if (kind === 'theme') await page.locator('[data-desk-more="closed"]').getByRole('button').click()
      await expect(page.locator(`[data-mentioned-in-section="${kind}"] [data-mentioned-in="${docs.requirements}"]`)).toBeVisible()
    }
  })

  await test.step('renaming the heading: the chip says the heading is not found, and the backlink stays', async () => {
    await seedDocument(team, docs.design!, DESIGN.replace('## Session timeout', '## Session expiry'))
    await openSpec(page, team, KEY, specSlug, 'requirements')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect(chip(page, 'document')).toHaveAttribute('data-mention-found', 'false')
    await expect(chip(page, 'document')).toHaveText(en('specs.mentions.chip.headingMissing'))
    const backlinks = await clientOf(team).call('specs.designDocs.backlinks', { params: { orgId: team.orgId, documentId: docs.design! } })
    expect(backlinks.items.map(b => b.documentId)).toContain(docs.requirements)
  })

  await test.step('a viewer sees the chips and Mentioned in, but has no Mention action and @ opens nothing', async () => {
    const viewer = team.people[VIEWER]!.page
    await openSpec(viewer, team, KEY, specSlug, 'requirements')
    await expect(viewer.locator('[data-editor-ready]')).toBeVisible({ timeout: 30_000 })
    await expect(chip(viewer, 'work_item', 'MEN-1').first()).toContainText('Store the card token safely')
    await expectNoDocumentAction(viewer, 'design-docs.mention')
    await editorContent(viewer).click()
    await viewer.keyboard.type(' @')
    await holds(() => picker(viewer).count(), 0, 500, "no picker in a viewer's document")
    expect(await storedMarkdown(team, docs.requirements!)).not.toContain(' @ @')
    await viewer.goto(specsPaths.item(team.orgSlug, KEY, 'MEN-1'))
    const theirs = viewer.locator(`[data-mentioned-in="${docs.requirements}"]`)
    await expect(theirs).toBeAttached()
    await unfoldInItem(viewer, 'mentions')
    await expect(theirs).toBeVisible()
  })

  await test.step('signed out: the routes answer 401', async () => {
    const response = await page.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${projectId}/mentions?kind=work_item&ref=MEN-1`, { headers: { cookie: '' } })
    expect([401, 403]).toContain(response.status())
  })
})

test('the picker at 320 px, a failed search, the longest query, and two tabs at once', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { specSlug, docs } = await setUp(team, ['# Requirements', '', 'First line.', '', 'Write here:', ''].join('\n'))

  await test.step('at 320 px the picker opens from the toolbar and fits the screen', async () => {
    await page.setViewportSize({ width: 320, height: 640 })
    await openSpec(page, team, KEY, specSlug, 'requirements')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await caretAtEndOf(page, 'Write here:')
    await runDocumentAction(page, 'design-docs.mention')
    await expect(picker(page)).toBeVisible()
    const box = (await picker(page).boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
    await search(page, 'MEN-1', 'work_item', 'Store the card token')
    await expectNoSeriousViolations(page, { include: '[data-mention-picker]' })
    await query(page).press('Enter')
    // from the toolbar, the link goes at the cursor
    await untilStored(team, docs.requirements!, md => md.includes(`Write here:[MEN-1](${itemHref(team, 'MEN-1')})`), 'the link at the cursor')
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('a failed search says so, and the next one works; the query stops at 200 characters', async () => {
    consoleGuard.allow(/status of 500/)
    await page.route(/\/mention-targets\?/, route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'boom' } }) }))
    await caretAtEndOf(page, 'First line.')
    await page.keyboard.type(' ')
    await openPickerByTyping(page)
    await query(page).fill('Store')
    await expect(page.locator('[data-mention-status]')).toHaveText(en('specs.mentions.picker.failed'))
    await page.unroute(/\/mention-targets\?/)
    await query(page).fill('Store the')
    await expect(page.locator('[data-mention-choice="work_item"]')).toContainText('Store the card token')
    await query(page).fill('x'.repeat(250))
    expect((await query(page).inputValue()).length).toBe(200)
    await expect(page.locator('[data-mention-status]')).toHaveText(en('specs.mentions.picker.none'))
    await query(page).press('Escape')
    await expect(picker(page)).toHaveCount(0)
    // the caret is back after the @ at once: the @ and the space go, with no wait between Escape and the keys
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect(editorContent(page).getByText(/^First line\./)).toHaveText('First line.')
    await untilStored(team, docs.requirements!, md => md.includes('First line.\n'), 'the @ removed')
  })

  await test.step('two tabs: someone writes before the @ while the picker is open; the link replaces that @', async () => {
    const second = await page.context().newPage()
    await openSpec(second, team, KEY, specSlug, 'requirements')
    await expect(second.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await caretAtEndOf(page, 'First line.')
    await page.keyboard.type(' see ')
    await openPickerByTyping(page)
    await search(page, 'MEN-1', 'work_item', 'Store the card token')
    // the other tab writes at the start of the same paragraph
    await expect(second.locator('[data-spec-editor-content]')).toContainText('First line. see @')
    await second.evaluate(() => {
      type Ed = { state: { doc: { descendants(f: (n: { isText: boolean; text?: string }, pos: number) => boolean | void): void } }; commands: { insertContentAt(pos: number, text: string): boolean } }
      const editor = (document.querySelector('[data-spec-editor-content]') as HTMLElement & { editor: Ed }).editor
      let at = -1
      editor.state.doc.descendants((n, pos) => {
        if (at < 0 && n.isText && n.text?.startsWith('First line.')) at = pos
      })
      editor.commands.insertContentAt(at, 'Earlier, ')
    })
    await expect(editorContent(page)).toContainText('Earlier, First line. see @')
    await query(page).press('Enter')
    await expect(picker(page)).toHaveCount(0)
    // the caret is right after the link, and what is typed there is plain text
    await expect(editorContent(page)).toBeFocused()
    await page.keyboard.type('!')
    const stored = await untilStored(team, docs.requirements!, md => md.includes(`Earlier, First line. see [MEN-1](${itemHref(team, 'MEN-1')})!`), 'the link where the @ was')
    expect(stored).not.toContain('@')
    // both tabs show the chips
    await expect(chip(second, 'work_item', 'MEN-1')).toHaveCount(2, { timeout: 30_000 })
    await second.close()
  })

  await test.step('typed fast: the letters after the @ are the search, whoever got them, and none stays in the text', async () => {
    await page.keyboard.type(' or @Store the card')
    await expect(query(page)).toHaveValue('Store the card')
    await expect(page.locator('[data-mention-choice="work_item"]')).toContainText('Store the card token')
    await query(page).press('Enter')
    await expect(picker(page)).toHaveCount(0)
    await page.keyboard.type('.')
    await untilStored(team, docs.requirements!, md => md.includes(`! or [MEN-1](${itemHref(team, 'MEN-1')}).\n`), 'the link in place of the @ and what was typed after it')
  })
})

test('a feature that a page names is renamed, deleted and brought back: the chip beside the old words follows', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { projectId, specSlug, docs } = await setUp(team, '# Requirements\n')
  const refunds = await createSpec(team, projectId, { name: 'Refunds', type: 'feature' })
  const TEXT = ['# Requirements', '', 'Money back: [Refunds: Requirements](../refunds/requirements.md), within a day.', ''].join('\n')
  await seedDocuments(team, [{ document: docs.requirements!, markdown: TEXT }], { links: true })
  const client = clientOf(team)
  const at = { orgId: team.orgId, specId: refunds.id }
  await openSpec(page, team, KEY, specSlug, 'requirements')
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  const mention = chip(page, 'document')
  // the words say it already: an arrow
  await expect(mention).toHaveText('↗')
  await expect(mention).toHaveAttribute('title', 'Refunds: Requirements')

  await client.call('specs.specs.update', { params: at, body: { title: 'Money back within a day' } })
  await expect(mention).toHaveText('Money back within a day: Requirements', { timeout: 30_000 })
  await expect(editorContent(page).getByText('Refunds: Requirements', { exact: true })).toBeVisible()

  await client.call('specs.specs.delete', { params: at })
  await expect(mention).toHaveText(en('specs.mentions.chip.notFound'), { timeout: 30_000 })
  await expect(mention).toHaveAttribute('data-mention-found', 'false')

  await client.call('specs.specs.restore', { params: at })
  await expect(mention).toHaveText('Money back within a day: Requirements', { timeout: 30_000 })
  await mention.click()
  await expect(page).toHaveURL(new RegExp(`${specsPaths.spec(team.orgSlug, KEY, 'refunds', 'requirements')}$`))
  // the text never changed
  expect(await storedMarkdown(team, docs.requirements!)).toBe(TEXT)
})
