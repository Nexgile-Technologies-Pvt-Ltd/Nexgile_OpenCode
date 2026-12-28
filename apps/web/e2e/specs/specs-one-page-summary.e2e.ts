/**
 * PGE-7: the one-page summary for people who decide, on the local stack (a fresh organisation for each test). No runner takes the chat's
 * answers: the test makes the tool calls of an answer through the Specs MCP server, as the agent does.
 *
 * - The normal way: asked for in the menu of the overview; the agent's page is a card, and Create makes it, a draft; each statement has its
 *   sources, and what nobody decided says so; a sentence is corrected; the PDF is one page; a person says that it is right; a source
 *   changes, the panel says which, and what the agent brings up to date is a suggestion.
 * - From a folder and from a spec. A Viewer reads and downloads, and has no way to make one. A source that a person may not open.
 * - Two people at once, a second tab, a reload; answers that take three seconds and a double press; an error; no AI connection; the switch
 *   that turns it off; what the agent may not write.
 * - 1440, 1280, zoomed, 390 and 320 pixels, light, dark, right to left; the keyboard alone; axe finds nothing serious.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { asAgent, asAgentInPanel } from './support/agent-acts.ts'
import { connectModel } from './support/connect-model.ts'
import { inDocumentMenu, isInDocumentMenu } from './support/document-actions.ts'
import { BASKET, EDDIE, madeSummary, onePage, pagesOfPdf, PAYMENT, SHOP_TEAM, statementsOf, summaryPath, summaryShop, VIC, type Statement, type SummaryShop } from './support/one-page-summary.ts'
import { SIDE_PANEL, showTab } from './support/side-panel.ts'
import { caretAtEndOf, editorContent, openDocument, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, test, userIdOf } from './support/specs-fixtures.ts'

const question = (page: Page) => page.locator('[data-chat-question]').filter({ visible: true })
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const ANSWERS = '**/one-page-summary'
const DRAFT = en('specs.frame.state.draft')
const RIGHT = en('specs.summary.state.right')

/** An entry of the menu: make, open, update, copy or draft. */
const choose = async (page: Page, entry: string) => (await inDocumentMenu(page, `[data-one-page-${entry}]`)).click()
const offers = (page: Page, entry: string) => isInDocumentMenu(page, `[data-one-page-${entry}]`)

const openOverview = (page: Page, s: SummaryShop) => openShown(page, s.team, summaryPath(s, 'product'), ready(page))
const openSummary = async (page: Page, s: SummaryShop, name?: string) => {
  await openShown(page, s.team, summaryPath(s, name), ready(page))
  await expect(onePage(page).state).toBeVisible({ timeout: 20_000 })
}
/** The file that a press downloads. */
async function downloaded(page: Page, press: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const download = page.waitForEvent('download', { timeout: 60_000 })
  await press()
  const file = await download
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}

test('PGE-7, the normal way: made for the product, corrected, its PDF on one page, said to be right, and brought up to date', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...SHOP_TEAM])
  const s = await summaryShop(team)
  const { page } = team.people[EDDIE]!
  const eddieId = userIdOf(team, EDDIE)

  // ── asked for in the menu of the overview: the request is written, and the person sends it ──
  await openOverview(page, s)
  await choose(page, 'make')
  await expect(question(page)).toHaveValue(en('specs.summary.ask.product'), { timeout: 20_000 })
  await expect(page.locator('[data-chat-skill="executive-summary"]').filter({ visible: true })).toHaveCount(1)
  await page.locator('[data-chat-send]').filter({ visible: true }).click()

  // ── the agent reads what there is, then writes; its page is a card, and nothing exists yet ──
  const made = await asAgentInPanel(team, EDDIE, eddieId, s.project.id, 'Here is the page. Nobody decided what it costs.', async (tool) => {
    const read = await tool('propose_summary', {})
    expect(read.structuredContent.facts.pages.filter((one: { opening: string }) => one.opening !== '').map((one: { title: string }) => one.title).sort()).toEqual(['Card payment', 'Product overview', 'Saved basket'])
    const invented = await tool('propose_summary', { statements: [...statementsOf(s), { part: 'needs', text: 'It costs 40,000 euros.', sources: [`doc:${s.overview}`] }] })
    expect(invented.isError).toBe(true)
    return tool('propose_summary', { statements: statementsOf(s) })
  })
  expect(made.isError ? made.structuredContent : null).toBeNull()
  expect(made.structuredContent.undecided).toEqual(['needs', 'decisions'])
  const list = () => clientOf(team).call('specs.summaries.list', { params: { orgId: team.orgId, projectId: s.project.id } })
  expect((await list()).items).toEqual([])
  const card = page.locator('[data-chat-proposal]').filter({ visible: true })
  await expect(card).toContainText('Storefront checkout on one page', { timeout: 20_000 })
  await card.locator('[data-proposal-apply]').dblclick()
  await expect(card.locator('[data-proposal-applied]')).toBeVisible({ timeout: 20_000 })
  await card.locator('[data-proposal-created]').click()

  // ── the page: a draft with eight parts, a chip for each source, and what nobody decided ──
  const bar = onePage(page)
  await expect(bar.state).toHaveText(DRAFT, { timeout: 30_000 })
  expect(new URL(page.url()).pathname).toBe(summaryPath(s))
  await expect(page.locator('.page-bar-fact')).toHaveText(en('specs.summary.fact_other', { count: '4', when: 'today' }))
  await expect(editorContent(page).locator('h2')).toHaveCount(8)
  await expect(editorContent(page).locator('.one-page-undecided')).toHaveCount(2)
  await expect(editorContent(page).locator('.one-page-source')).toHaveCount(8)
  expect((await list()).items).toHaveLength(1)
  const { id } = { id: (await list()).items[0]!.documentId }

  // a chip leads to its source
  const chip = editorContent(page).locator('.one-page-source').first()
  await expect(chip.locator('xpath=ancestor-or-self::a | .//a').first()).toHaveAttribute('href', /#what-it-is$/)

  // ── one sentence is corrected ──
  await caretAtEndOf(page, 'Shoppers on the phone pay for what is in their basket.')
  await page.keyboard.type(' They need no account.')
  await untilStored(team, id, (text) => text.includes('They need no account.'), 'the correction')

  // ── the PDF is one page ──
  const pdf = await downloaded(page, () => bar.pdf.click())
  expect(pdf.name).toMatch(/\.pdf$/)
  expect(pagesOfPdf(pdf.bytes)).toBe(1)

  // ── right, by a person, with one press; a word more and it is a draft again ──
  await bar.right.click()
  await expect(bar.state).toHaveText(RIGHT, { timeout: 20_000 })
  await expect(bar.said).toHaveText(en('specs.summary.saidRight'))
  await expect(bar.right).toHaveCount(0)
  await reloadShown(page, team, ready(page))
  await expect(bar.state).toHaveText(RIGHT, { timeout: 20_000 })
  await showTab(page, 'connections')
  await expect(bar.from).toContainText(en('specs.summary.from.right'))

  // ── a source changes: the panel says which one, and the button stands there ──
  await seedDocument(team, s.basket.requirements, BASKET.replace('30 days', '45 days'))
  await reloadShown(page, team, ready(page))
  await expect(bar.behind).toBeVisible({ timeout: 30_000 })
  await expect(page.locator(SIDE_PANEL)).toContainText(en('specs.summary.behind.title_one', { count: '1' }))
  await expect(page.locator(SIDE_PANEL)).toContainText('Saved basket')
  await bar.behind.click()
  await expect(question(page)).toHaveValue(en('specs.summary.ask.update'), { timeout: 20_000 })
  await page.locator('[data-chat-send]').filter({ visible: true }).click()
  const before = await storedMarkdown(team, id)
  const update = await asAgentInPanel(team, EDDIE, eddieId, s.project.id, 'One sentence is different now.', async (tool) => {
    const read = await tool('propose_summary', { summary: id })
    expect(read.structuredContent.facts.summary.changed).toMatchObject([{ title: 'Saved basket' }])
    const now = (read.structuredContent.facts.summary.statements as Statement[]).map((one) => (one.text.includes('30 days') ? { ...one, text: 'The basket stays for 45 days.' } : one))
    expect(now.map((one) => one.text)).toContain('Shoppers on the phone pay for what is in their basket. They need no account.')
    return tool('propose_summary', { summary: id, statements: now })
  })
  expect(update.isError ? update.structuredContent : null).toBeNull()
  expect(update.structuredContent.suggestions).toHaveLength(1)
  expect(await storedMarkdown(team, id), 'nothing of the text changes by itself').toBe(before)

  // the person decides, and what they corrected stays
  await showTab(page, 'comments')
  const accept = page.locator('[data-suggestion-accept]').filter({ visible: true })
  await expect(accept).toHaveCount(1, { timeout: 30_000 })
  await accept.click()
  const after = await untilStored(team, id, (text) => text.includes('45 days'), 'the suggestion')
  expect(after).not.toContain('30 days')
  expect(after).toContain('They need no account.')
  await expect(bar.behind).toHaveCount(0)
  await expect(bar.state).toHaveText(DRAFT, { timeout: 20_000 })

  // ── the overview's menu leads to the page that is there ──
  await openOverview(page, s)
  await choose(page, 'open')
  await expect(page).toHaveURL(new RegExp(`${summaryPath(s)}$`))
})

test('PGE-7: from a folder and from a spec; a Viewer reads and downloads; a source changed before "This is right" asks first', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...SHOP_TEAM])
  const s = await summaryShop(team)
  const { page, consoleGuard } = team.people[EDDIE]!
  // "This is right" of a page whose source is another one by now
  consoleGuard.allow(/status of 409/)

  // a folder of the contents
  await openShown(page, team, `/o/${team.orgSlug}/specs/${s.project.key}/requirements`, page.locator('[data-contents-rows]'))
  await page.getByRole('button', { name: en('specs.contents.row.menu', { title: 'Checkout' }) }).click()
  await page.getByRole('menuitem', { name: en('specs.summary.action') }).click()
  await expect(question(page)).toHaveValue(en('specs.summary.ask.folder', { title: 'Checkout', id: s.folder }), { timeout: 20_000 })

  // a spec: the request names it, and its requirements go with the question
  await openDocument(page, team, { project: s.project, spec: s.basket } as never, 'requirements')
  await choose(page, 'make')
  await expect(question(page)).toHaveValue(en('specs.summary.ask.spec', { title: 'Saved basket', slug: s.basket.slug }), { timeout: 20_000 })
  const spec = await madeSummary(s, { of: { spec: s.basket.slug }, statements: [{ part: 'what', text: 'The basket stays for 30 days.', sources: [`doc:${s.basket.requirements}`] }] })
  await choose(page, 'make')
  await expect(page).toHaveURL(new RegExp(`${summaryPath(s, spec.name)}$`), { timeout: 20_000 })
  await expect(onePage(page).state).toHaveText(DRAFT, { timeout: 20_000 })

  // a Viewer: the text, the file and the words; no way to make one, to say that it is right or to ask the agent for it
  const { id, name } = await madeSummary(s)
  const viewer = team.people[VIC]!.page
  await openSummary(viewer, s, name)
  await expect(onePage(viewer).pdf).toBeVisible()
  await expect(onePage(viewer).right).toHaveCount(0)
  for (const [entry, isThere] of [['copy', true], ['draft', false], ['update', false], ['make', false]] as const) expect(await offers(viewer, entry), entry).toBe(isThere)
  expect(pagesOfPdf((await downloaded(viewer, () => onePage(viewer).pdf.click())).bytes)).toBe(1)
  await openDocument(viewer, team, { project: s.project, spec: s.basket } as never, 'requirements')
  expect(await offers(viewer, 'make')).toBe(false)
  await openOverview(viewer, s)
  await choose(viewer, 'open')
  await expect(viewer).toHaveURL(new RegExp(`${summaryPath(s, name)}$`))

  // the page is open; a source changes, and the person who says "This is right" is asked
  await openSummary(page, s, name)
  await seedDocument(team, s.payment.requirements, PAYMENT.replace('5 seconds', '3 seconds'))
  await onePage(page).right.click()
  await expect(onePage(page).failure).toHaveText(en('specs.summary.errors.changed'), { timeout: 20_000 })
  await expect(onePage(page).state).toHaveText(DRAFT)
  await onePage(page).right.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(en('specs.summary.ask.title_one', { count: '1' }))
  await expect(dialog).toContainText('Card payment')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(onePage(page).state).toHaveText(DRAFT)
  await onePage(page).right.click()
  await dialog.getByRole('button', { name: en('specs.summary.right') }).click()
  await expect(dialog).toHaveCount(0, { timeout: 20_000 })
  await expect(onePage(page).said).toHaveText(en('specs.summary.saidRight'))
  await expect(onePage(page).state).toHaveText(RIGHT, { timeout: 20_000 })
  await expect(onePage(page).behind).toHaveCount(0, { timeout: 20_000 })
  const now = await clientOf(team).call('specs.summaries.get', { params: { orgId: team.orgId, documentId: id } })
  expect(now.right).not.toBeNull()

  // and back to a draft
  await choose(page, 'draft')
  await expect(onePage(page).state).toHaveText(DRAFT, { timeout: 20_000 })
})

test('PGE-7, when something fails: slow answers and a double press, an error, two tabs, no AI connection, turned off, nonsense of the model', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [...SHOP_TEAM])
  const s = await summaryShop(team, { connected: false })
  const eddie = team.people[EDDIE]!
  eddie.consoleGuard.allow(/status of (403|404|409|422|500|503)/)
  const { page } = eddie

  // no AI connection: the panel says who can connect one, and nothing is made
  await openOverview(page, s)
  await choose(page, 'make')
  await expect(page.locator('[data-agent-setup]').filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 })

  // nonsense: what is wrong is said, and nothing is half written
  await connectModel(team)
  const nonsense = await asAgent(team, EDDIE, userIdOf(team, EDDIE), s.project.id, 'Write it.', async (tool) => [
    await tool('propose_summary', { statements: [{ part: 'what', text: 'A shop.', sources: ['doc:00000000-0000-7000-8000-000000000000'] }] }),
    await tool('propose_summary', { statements: [{ part: 'when', text: 'It goes live on 7 July 2031.', sources: [`doc:${s.overview}`] }] }),
    await tool('propose_summary', { statements: [{ part: 'what', text: 'word '.repeat(360), sources: [`doc:${s.overview}`] }] }),
    await tool('propose_summary', { summary: '00000000-0000-7000-8000-000000000000', statements: [] }),
  ])
  expect(nonsense.map((answer) => answer.isError)).toEqual([true, true, true, true])
  expect((await clientOf(team).call('specs.summaries.list', { params: { orgId: team.orgId, projectId: s.project.id } })).items).toEqual([])

  const { id } = await madeSummary(s)
  // every answer takes three seconds: the page is there first, its bar follows; two presses are one
  const held = new Set<Promise<void>>()
  await page.route(ANSWERS, (route) => {
    const answer: Promise<void> = new Promise((done) => setTimeout(done, 3000)).then(() => route.continue()).finally(() => held.delete(answer))
    held.add(answer)
    return answer
  })
  await openSummary(page, s)
  await expect(onePage(page).right).toBeVisible({ timeout: 20_000 })
  const calls: string[] = []
  page.on('request', (request) => { if (request.method() === 'PUT' && request.url().includes('/one-page-summary')) calls.push(request.url()) })
  await onePage(page).right.dblclick()
  await expect(onePage(page).state).toHaveText(RIGHT, { timeout: 30_000 })
  expect(calls).toHaveLength(1)
  await expect.poll(() => held.size, { message: 'the answers that were held have gone on' }).toBe(0)
  await page.unroute(ANSWERS)

  // a second tab of the same person hears of it with its next look; both stay usable
  const other = await page.context().newPage()
  await openSummary(other, s)
  await expect(onePage(other).state).toHaveText(RIGHT, { timeout: 20_000 })
  await choose(other, 'draft')
  await expect(onePage(other).state).toHaveText(DRAFT, { timeout: 20_000 })
  await page.bringToFront()
  await reloadShown(page, team, ready(page))
  await expect(onePage(page).state).toHaveText(DRAFT, { timeout: 20_000 })
  await other.close()

  // the service fails: it says so, and the page is a draft as before
  await page.route(ANSWERS, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r' } }) }) : route.continue()))
  await onePage(page).right.click()
  await expect(onePage(page).failure).toBeVisible({ timeout: 30_000 })
  await expect(onePage(page).state).toHaveText(DRAFT)
  await page.unroute(ANSWERS)

  // turned off: the page can be read and copied, and nothing makes, changes or confirms one
  await setFlag('specs.one_page_summaries', '--deny-org', team.orgSlug)
  try {
    await openShown(page, team, summaryPath(s), ready(page))
    await expect(editorContent(page).locator('h2')).toHaveCount(8)
    await expect(onePage(page).state).toHaveText(DRAFT, { timeout: 20_000 }) // what the menu holds comes with it
    for (const [entry, isThere] of [['copy', true], ['update', false]] as const) expect(await offers(page, entry), entry).toBe(isThere)
    await expect(onePage(page).right).toHaveCount(0)
    await openOverview(page, s)
    expect(await offers(page, 'open')).toBe(true)
    await openDocument(page, team, { project: s.project, spec: s.basket } as never, 'requirements')
    expect(await offers(page, 'make')).toBe(false)
  } finally {
    await setFlag('specs.one_page_summaries', '--remove-deny-org', team.orgSlug)
  }
  expect(await storedMarkdown(team, id)).toContain('Shoppers on the phone pay')
})

test('PGE-7: it fits at 1440, 1280, zoomed, 390 and 320 pixels, light, dark and right to left; the keyboard alone; axe finds nothing serious', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [SHOP_TEAM[0]])
  const s = await summaryShop(team)
  const { page } = team.people[EDDIE]!
  await madeSummary(s)
  await seedDocument(team, s.basket.requirements, BASKET.replace('30 days', '45 days'))
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [390, 844], [320, 700]] as const) {
      const where = `${scheme}, ${width} px`
      await page.setViewportSize({ width, height })
      await openSummary(page, s)
      expect(await sideways(page), where).toEqual([])
      await expect(onePage(page).state, where).toBeVisible()
      await expectNoSeriousViolations(page)
      await showTab(page, 'connections')
      await expect(onePage(page).from, where).toBeVisible()
      expect(await sideways(page), `${where}, what it was made from`).toEqual([])
      await expectNoSeriousViolations(page)
      const close = page.locator('[data-frame-close-panel]')
      if (await close.isVisible()) await close.click()
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await openSummary(page, s)
  await page.evaluate(() => { document.documentElement.dir = 'rtl' })
  expect(await sideways(page)).toEqual([])

  // the keyboard alone: the button, the question, and back at the button
  await openSummary(page, s)
  await onePage(page).right.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(onePage(page).right).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await expectNoSeriousViolations(page)
  await dialog.getByRole('button', { name: en('specs.summary.right') }).focus()
  await page.keyboard.press('Enter')
  await expect(onePage(page).state).toHaveText(RIGHT, { timeout: 20_000 })
  await expect(dialog).toHaveCount(0)
  // the button is gone, and the keyboard goes on beside it
  await expect(page.locator('[data-page-bar-menu]')).toBeFocused()
  await choose(page, 'draft')
  await expect(onePage(page).state).toHaveText(DRAFT, { timeout: 20_000 })
  await onePage(page).right.focus()
  await page.keyboard.press('Enter')
  await expect(onePage(page).state).toHaveText(RIGHT, { timeout: 20_000 })
  await expect(page.locator('[data-page-bar-menu]')).toBeFocused()
})
