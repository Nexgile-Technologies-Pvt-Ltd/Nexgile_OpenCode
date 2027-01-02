/**
 * DSI-4's terms on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - The list: the owner adds "customer" (not "client", but "HTTP client" is fine) in Project settings, Terms, after the
 *   form said what was missing; a second "Customer" is refused under its field; an Editor changes the project's list
 *   and not the organisation's, which a project can define its own way; a Viewer reads both and the API refuses them.
 * - The hint and Replace: "Client" in a requirements document is named in the Checks tab, "client" in a code block and
 *   in "HTTP client" is not; Replace adds one suggestion however often it is pressed, says so, and the document
 *   changes only when somebody accepts it. A Commenter gets Replace, a Viewer only the hint. A refused request is said
 *   and Replace works again.
 * - The meaning by keyboard: in Viewing, Tab reaches a term and its meaning shows, Escape closes it, the pointer shows
 *   it too; Terms turns the underlines off, also after a reload.
 * - Two meanings of one word in two documents stand side by side, and Use this meaning puts one on the list; the other
 *   document then has a hint.
 * - By keyboard, Agree leads to the next term that waits, also when the news of the change arrives while its list is read.
 * - Corner cases: the longest word and other scripts, a term somebody else changed meanwhile, one deleted meanwhile, a
 *   double click on Save, the kill switch, 320 px and axe on each page.
 */
import type { Page } from '@playwright/test'
import { CreateSpecTermBody, type SpecTerm } from '@nexgile/platform-client'
import type { z } from 'zod'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { chooseMode, closeDocumentMenu, inDocumentMenu } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, openDocument, seedDocument, untilStored } from './support/spec-editor.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'The Client opens the shop, and an HTTP client loads it.',
  '',
  '```',
  'const client = open()',
  '```',
  '',
  '## Orders',
  '',
  'Every customer sees the orders of the last year.',
  '',
].join('\n')

const settings = (page: Page) => page.locator('[data-terms-settings]')
const row = (page: Page, term: string, scope?: 'project' | 'organisation') => page.locator(`[data-term-row="${term}"]${scope ? `[data-term-scope="${scope}"]` : ''}`)
const field = (page: Page, name: string) => page.locator(`[data-term-form] [data-term-field="${name}"]`)
const hint = (page: Page, code = 'SPEC_TERM') => page.locator(`[data-checks-panel] [data-check-code="${code}"]`)

async function openTerms(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await openShown(page, team, `${specsPaths.project(team.orgSlug, key)}/settings/terms`, page.locator('[data-terms-count]'))
}

/** Terms: an entry of the document's menu. */
const termsToggle = (page: Page) => inDocumentMenu(page, '[data-terms-toggle]')
async function expectTerms(page: Page, state: 'on' | 'off' | 'none'): Promise<void> {
  if (state === 'none') await expect(await termsToggle(page)).toHaveCount(0)
  else await expect(await termsToggle(page)).toHaveAttribute('data-terms-toggle', state)
  await closeDocumentMenu(page)
}

async function openChecks(page: Page): Promise<void> {
  await openPanel(page, 'checks')
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready', { timeout: 15_000 })
}

/** A term added through the API, as the owner. */
function addTerm(team: SpecsTeam, projectId: string | null, term: z.input<typeof CreateSpecTermBody>): Promise<SpecTerm> {
  const body = CreateSpecTermBody.parse(term)
  return projectId ? clientOf(team).call('specs.terms.create', { params: { orgId: team.orgId, projectId }, body }) : clientOf(team).call('specs.orgTerms.create', { params: { orgId: team.orgId }, body })
}

const CUSTOMER = { term: 'customer', meaning: 'A company that buys from us.', avoid: ['client'], exceptions: ['HTTP client'], codeName: 'Customer' }

/** Nothing of the page scrolls sideways (the 320 px check). */
async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test('the list: add, refuse, change, define an organisation term for the project, delete; editors, viewers, 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Words', key: 'WRD' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  // the word taken, the term somebody changed meanwhile and the one somebody deleted meanwhile
  consoleGuard.allow(/status of 409/)
  team.people[EDITOR]!.consoleGuard.allow(/status of 404/)
  await openTerms(page, team, 'WRD')
  await expect(page.locator('[data-terms-none]')).toHaveText(en('specs.terms.none'))
  await expectNoSeriousViolations(page)

  await test.step('the form says what is missing, and a double click saves once', async () => {
    await page.locator('[data-term-add]').click()
    await page.locator('[data-term-save="add"]').click()
    await expect(field(page, 'term')).toBeFocused()
    await expect(page.getByText(en('specs.terms.form.termRequired'))).toBeVisible()
    await field(page, 'term').fill('customer')
    await field(page, 'meaning').fill('A company that buys from us.')
    await field(page, 'avoid').fill('client\ncustomer')
    await expect(page.getByText(en('specs.terms.form.bothWays', { word: 'customer' }))).toBeVisible()
    await expectNoSeriousViolations(page)
    await field(page, 'avoid').fill('client\n\n patron ')
    await field(page, 'exceptions').fill('HTTP client')
    await field(page, 'codeName').fill('Customer')
    await page.locator('[data-term-save="add"]').dblclick()
    await expect(row(page, 'customer')).toContainText('client, patron')
    await expect(page.locator('[data-term-form]')).toHaveCount(0)
    await expect(page.locator('[data-terms-count]')).toHaveAttribute('data-terms-count', '1')
  })

  await test.step('the same word again is refused under its field, and what was typed stays', async () => {
    await page.locator('[data-term-add]').click()
    await field(page, 'term').fill('Customer')
    await field(page, 'meaning').fill('Something else.')
    await page.locator('[data-term-save="add"]').click()
    await expect(page.getByText(en('specs.terms.errors.taken'))).toBeVisible()
    await expect(field(page, 'term')).toHaveAttribute('aria-invalid', 'true')
    await expect(field(page, 'meaning')).toHaveValue('Something else.')
    await page.locator('[data-term-cancel="add"]').click()
  })

  await test.step('the organisation’s list, and a term of it defined for the project', async () => {
    await page.locator('[data-terms-scope="organisation"]').check()
    await expect(settings(page)).toHaveAttribute('data-terms-settings', 'organisation')
    await page.locator('[data-term-add]').click()
    await field(page, 'term').fill('invoice')
    await field(page, 'meaning').fill('What we send for a payment.')
    await page.locator('[data-term-save="add"]').click()
    await expect(row(page, 'invoice', 'organisation')).toBeVisible()
    await page.locator('[data-terms-scope="project"]').check()
    await expect(row(page, 'invoice', 'organisation')).toContainText(en('specs.terms.fromOrganisation'))
    await page.locator('[data-term-define-here="invoice"]').click()
    await field(page, 'meaning').fill('What the shop sends after each order.')
    await page.locator('[data-term-save="add"]').click()
    await expect(row(page, 'invoice', 'project')).toContainText(en('specs.terms.overrides'))
    await expect(row(page, 'invoice', 'organisation')).toContainText(en('specs.terms.replacedHere'))
    await expect(page.locator('[data-term-define-here="invoice"]')).toHaveCount(0)
  })

  const editor = team.people[EDITOR]!
  await test.step('an Editor changes the project’s list and reads the organisation’s', async () => {
    await openTerms(editor.page, team, 'WRD')
    // the owner has the term open meanwhile, and saves after the Editor did
    await page.locator('[data-term-edit="customer"]').click()
    await field(page, 'meaning').fill('Whoever pays.')
    // looking another word up meanwhile takes nothing of it away
    await page.locator('[data-terms-query]').fill('no such word')
    await expect(page.locator('[data-terms-count]')).toHaveAttribute('data-terms-count', '0')
    await page.locator('[data-terms-query]').fill('')
    await expect(field(page, 'meaning')).toHaveValue('Whoever pays.')
    await editor.page.locator('[data-term-edit="customer"]').click()
    await field(editor.page, 'allowed').fill('buyer')
    await editor.page.locator('[data-term-save="customer"]').click()
    await expect(row(editor.page, 'customer')).toContainText('buyer')
    await page.locator('[data-term-save="customer"]').click()
    await expect(page.locator('[data-specs-problem="specs.terms.errors.stale"]')).toBeVisible()
    await expect(field(page, 'meaning')).toHaveValue('Whoever pays.')
    await page.locator('[data-term-save="customer"]').click()
    await expect(row(page, 'customer')).toContainText('Whoever pays.')

    await editor.page.locator('[data-terms-scope="organisation"]').check()
    // the project's list, which is still there at first, has the word twice
    await expect(row(editor.page, 'invoice')).toHaveCount(1)
    await expect(row(editor.page, 'invoice')).toBeVisible()
    await expect(editor.page.getByText(en('specs.terms.readOnlyOrganisation'))).toBeVisible()
    await expect(editor.page.locator('[data-term-add], [data-term-edit], [data-term-delete]')).toHaveCount(0)
    const refused = await editor.page.request.post(`${stack.web}/api/v1/orgs/${team.orgId}/spec-terms`, { data: { term: 'mine' }, headers: { origin: new URL(stack.web).origin }, failOnStatusCode: false })
    expect(refused.status()).toBe(403)
  })

  await test.step('a Viewer reads the list, and nothing changes it', async () => {
    const viewer = team.people[VIEWER]!
    await openTerms(viewer.page, team, 'WRD')
    await expect(row(viewer.page, 'customer')).toBeVisible()
    await expect(viewer.page.getByText(en('specs.terms.readOnly'))).toBeVisible()
    await expect(viewer.page.locator('[data-term-add], [data-term-edit], [data-term-delete], [data-term-define-here]')).toHaveCount(0)
    await expect(clientOf(team, viewer).call('specs.terms.create', { params: { orgId: team.orgId, projectId: project.id }, body: CreateSpecTermBody.parse({ term: 'mine' }) })).rejects.toMatchObject({ status: 403 })
  })

  await test.step('by keyboard: after Agree the focus is on the next that waits, and after Edit, Save and Delete on the list', async () => {
    for (const term of ['basket', 'courier', 'depot']) await addTerm(team, project.id, { term, meaning: 'A word.', state: 'proposed' })
    await reloadShown(page, team, row(page, 'depot'))
    await page.locator('[data-term-agree="basket"]').press('Enter')
    await expect(row(page, 'basket')).toHaveAttribute('data-term-state', 'agreed')
    await expect(page.locator('[data-term-agree="courier"]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-term-agree="depot"]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(row(page, 'depot')).toHaveAttribute('data-term-state', 'agreed')
    await expect(page.locator('[data-term-edit="depot"]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(field(page, 'term')).toBeFocused()
    await page.locator('[data-term-save="depot"]').press('Enter')
    await expect(page.locator('[data-term-edit="depot"]')).toBeFocused()
    await page.locator('[data-term-delete="courier"]').press('Enter')
    await page.getByRole('dialog').getByRole('button', { name: en('specs.terms.delete'), exact: true }).press('Enter')
    await expect(row(page, 'courier')).toHaveCount(0)
    await expect(page.locator('[data-term-edit="customer"]')).toBeFocused()
  })

  await test.step('the longest word, other scripts, finding, and 320 px', async () => {
    await addTerm(team, project.id, { term: `${'W'.repeat(99)}x`, meaning: 'm'.repeat(1000), avoid: ['顧客', 'عميل'], codeName: 'c'.repeat(200) })
    await reloadShown(page, team, row(page, 'customer'))
    await page.setViewportSize({ width: 320, height: 720 })
    await expectNoOverflow(page)
    await page.locator('[data-terms-query]').fill('عميل')
    await expect(page.locator('[data-terms-count]')).toHaveAttribute('data-terms-count', '1')
    await page.locator('[data-term-edit]').click()
    await expectNoOverflow(page)
    await expectNoSeriousViolations(page)
    await page.locator('[data-term-cancel]').click()
    await page.locator('[data-terms-query]').fill('')
    await page.setViewportSize({ width: 1280, height: 720 })
  })

  await test.step('what somebody else or the agent adds shows without a reload, and not under a form that is open', async () => {
    await addTerm(team, project.id, { term: 'pallet', meaning: 'What a lorry carries.', state: 'proposed' })
    await expect(row(page, 'pallet')).toHaveAttribute('data-term-state', 'proposed')
    await page.locator('[data-term-edit="customer"]').click()
    await field(page, 'meaning').fill('Still being typed.')
    await addTerm(team, project.id, { term: 'ramp', state: 'proposed' })
    await holds(() => row(page, 'ramp').count(), 0, 1500, 'the new term under the open form')
    await expect(field(page, 'meaning')).toHaveValue('Still being typed.')
    // a search hides the row with its form: both are there again after it, and Cancel takes the words away for good
    await page.locator('[data-terms-query]').fill('pallet')
    await expect(field(page, 'meaning')).toHaveCount(0)
    await page.locator('[data-terms-query]').fill('')
    await expect(field(page, 'meaning')).toHaveValue('Still being typed.')
    await page.locator('[data-term-cancel="customer"]').click()
    await page.locator('[data-term-edit="customer"]').click()
    await expect(field(page, 'meaning')).toHaveValue('Whoever pays.')
    await page.locator('[data-term-cancel="customer"]').click()
    await expect(row(page, 'ramp')).toBeVisible()
  })

  await test.step('delete asks first; a term somebody else deleted leaves the list, and what was typed about it stays', async () => {
    await editor.page.locator('[data-terms-scope="project"]').check()
    await editor.page.locator('[data-term-edit="customer"]').click()
    await field(editor.page, 'meaning').fill('Typed while it was deleted.')
    // by key: the width was just changed, and in WebKit the page still moves under the pointer
    await page.locator('[data-term-delete="customer"]').press('Enter')
    await expect(page.getByRole('dialog')).toContainText(en('specs.terms.deleteBody'))
    await page.getByRole('dialog').getByRole('button', { name: en('specs.terms.delete'), exact: true }).click()
    await expect(row(page, 'customer')).toHaveCount(0)
    await editor.page.locator('[data-term-save="customer"]').click()
    await expect(editor.page.locator('[data-specs-problem="specs.terms.errors.deleted"]')).toBeVisible()
    await expect(row(editor.page, 'customer')).toHaveCount(0)
    await expect(field(editor.page, 'meaning')).toHaveValue('Typed while it was deleted.')
    await editor.page.locator('[data-term-save="add"]').click()
    await expect(row(page, 'customer')).toContainText('Typed while it was deleted.')
  })
})

test('by keyboard: the news of the own change that arrives while the list is read does not take the focus from the next term', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Words', key: 'WRN' })
  for (const term of ['basket', 'courier']) await addTerm(team, project.id, { term, meaning: 'A word.', state: 'proposed' })
  await openTerms(page, team, 'WRN')

  // As on a slow computer: the page asks for the list once more for the news, before it has the list it reads after Agree
  let isPressed = false
  let before = 0
  let asked = 0
  let askedAgain = () => {}
  const again = new Promise<void>((resolve) => (askedAgain = resolve))
  let mayAnswerAgain = () => {}
  const answered = new Promise<void>((resolve) => (mayAnswerAgain = resolve))
  await page.route(`**/spec-projects/${project.id}/terms`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    if (!isPressed) {
      before++
      return route.continue()
    }
    asked++
    if (asked === 1) await again
    else {
      askedAgain()
      await answered
    }
    await route.continue()
  })
  // the news that the two words are there can come after the page: it would ask first, and the page's own question would be the one that waits
  await expect(() => holds(async () => before, before, 1_000, 'the questions for the list')).toPass()
  isPressed = true
  await page.locator('[data-term-agree="basket"]').press('Enter')
  await expect(page.locator('[data-term-agree="courier"]')).toBeFocused()
  await expect(row(page, 'basket')).toHaveAttribute('data-term-state', 'agreed')
  mayAnswerAgain()
  await holds(() => page.locator('[data-term-agree="courier"]').evaluate((el) => el === document.activeElement), true, 1500, 'the focus after the second answer')
  expect(asked).toBeGreaterThanOrEqual(2)
})

test('a word not to use is a hint, Replace makes one suggestion, and accepting it changes the document', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [COMMENTER]: 'commenter', [VIEWER]: 'viewer' }, 'HNT')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  await addTerm(team, target.project.id, CUSTOMER)

  await openDocument(page, team, target, 'requirements')
  await openChecks(page)
  await expect(hint(page)).toHaveCount(1)
  await expect(hint(page)).toContainText('Client: this project says customer.')
  await expect(page.locator('[data-checks-group="terms"] h3')).toContainText(en('specs.productDocs.checks.source.terms'))
  await expect(editorContent(page).locator('[data-check-code~="SPEC_TERM"]')).toHaveText('Client')
  await expectNoSeriousViolations(page, { include: SIDE_PANEL })

  await test.step('a Viewer reads the hint without Replace', async () => {
    const viewer = team.people[VIEWER]!
    await openDocument(viewer.page, team, target, 'requirements')
    await openChecks(viewer.page)
    await expect(hint(viewer.page)).toHaveCount(1)
    await expect(viewer.page.locator('[data-check-replace]')).toHaveCount(0)
  })

  const commenter = team.people[COMMENTER]!
  await test.step('a refused request is said, and a double press after it adds one suggestion', async () => {
    await openDocument(commenter.page, team, target, 'requirements')
    await openChecks(commenter.page)
    const suggestions = `**/documents/${documentId}/suggestions`
    let refuse = true
    commenter.consoleGuard.allow(/503/)
    await commenter.page.route(suggestions, (route) => {
      if (route.request().method() !== 'POST' || !refuse) return route.continue()
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x', requestId: 'r' } }) })
    })
    const replace = commenter.page.locator('[data-check-replace]')
    await expect(replace).toHaveAccessibleName('Replace Client with Customer')
    await replace.focus()
    await commenter.page.keyboard.press('Enter')
    await expect(commenter.page.locator('[data-check-replace-error]')).toHaveText(en('specs.suggestions.errors.notApplied'))
    refuse = false
    await replace.dblclick()
    await expect(commenter.page.locator('[data-check-replaced]')).toHaveText(en('specs.terms.checks.replaced', { term: 'Customer' }))
    await expect(replace).toHaveCount(0)
  })

  await test.step('it is a suggestion: the owner sees it, accepts it, and the hint goes', async () => {
    const pending = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })
    expect(pending.items.map((s) => [s.kind, s.source])).toEqual([['replace', 'person']])
    await untilStored(team, documentId, (text) => text.includes('The Client opens'), 'unchanged until somebody accepts it')
    await expect(page.locator('[data-check-replaced]')).toBeVisible()
    await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: pending.items[0]!.id }, body: {} })
    await untilStored(team, documentId, (text) => text.includes('The Customer opens the shop, and an HTTP client loads it.'), 'the agreed word')
    await expect(hint(page)).toHaveCount(0)
  })
})

test('reading: Tab reaches a term and its meaning shows, Escape closes it, and Terms turns it off for good', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' }, 'RDG')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await addTerm(team, target.project.id, { ...CUSTOMER, allowed: ['shop'] })

  // the owner opens the document in Editing: no term is underlined until they read
  await openDocument(page, team, target, 'requirements')
  await openChecks(page)
  await expectTerms(page, 'none')
  await expect(editorContent(page).locator('.spec-term')).toHaveCount(0)
  await chooseMode(page, 'viewing')
  await expect(editorContent(page).locator('.spec-term')).toHaveText(['shop', 'customer'])

  const reader = team.people[VIEWER]!.page
  // the checks' underlines come after the terms, as on a slow machine: they draw the first paragraph again
  let checksMayLoad = () => {}
  const checksWait = new Promise<void>((resolve) => (checksMayLoad = resolve))
  await reader.route('**/checks-worker*', async (route) => {
    await checksWait
    await route.continue()
  })
  await openDocument(reader, team, target, 'requirements')
  const terms = editorContent(reader).locator('.spec-term')
  const card = reader.locator('[data-term-card]')
  const checked = editorContent(reader).locator('[data-check-code~="SPEC_TERM"]')
  await expect(terms).toHaveText(['shop', 'customer'])
  await expectTerms(reader, 'on')

  await test.step('by keyboard', async () => {
    await reader.locator('[data-terms-toggle], [data-page-bar-menu]').first().focus()
    for (let i = 0; i < 30 && !(await terms.first().evaluate((el) => el === document.activeElement)); i++) await reader.keyboard.press('Tab')
    await expect(terms.first()).toBeFocused()
    await expect(card).toContainText('A company that buys from us.')
    await expect(card).toContainText(en('specs.terms.reading.inCode', { name: 'Customer' }))
    await expect(terms.first()).toHaveAttribute('aria-description', 'A company that buys from us.')
    await expect(checked).toHaveCount(0)
    checksMayLoad()
    await expect(checked).toHaveCount(1)
    await expect(terms.first()).toBeFocused()
    await expect(card).toBeVisible()
    await expectNoSeriousViolations(reader)
    await reader.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
    await reader.keyboard.press('Tab')
    await expect(terms.nth(1)).toBeFocused()
    await expect(card).toBeVisible()
    await reader.keyboard.press('Tab')
    await expect(card).toHaveCount(0)
  })

  await test.step('by pointer, and at 320 px', async () => {
    await terms.nth(1).hover()
    await expect(card).toBeVisible()
    // the card itself can be pointed at
    await card.hover()
    await holds(() => card.isVisible(), true, 400, 'the card under the pointer')
    await reader.mouse.move(2, 2)
    await expect(card).toHaveCount(0)
    await reader.setViewportSize({ width: 320, height: 720 })
    await terms.nth(1).scrollIntoViewIfNeeded()
    await terms.nth(1).hover()
    await expect(card).toBeVisible()
    const box = (await card.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
    await expectNoOverflow(reader)
    await reader.setViewportSize({ width: 1280, height: 720 })
  })

  await test.step('off stays off after a reload, and on again', async () => {
    await (await termsToggle(reader)).click()
    await expect(terms).toHaveCount(0)
    await reloadShown(reader, team, editorContent(reader))
    await expectTerms(reader, 'off')
    await expect(terms).toHaveCount(0)
    await (await termsToggle(reader)).click()
    await expect(terms).toHaveCount(2)
  })
})

test('two meanings of one word stand side by side, and one is chosen for the list', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'MNG')
  const other = await createSpec(team, target.project.id, { name: 'Billing', type: 'feature' })
  const text = (meaning: string) => `# Requirements Document\n\n## Terminology\n\n- **account**: ${meaning}\n\n## Requirements\n`
  await seedDocument(team, target.documents.requirements!, text('A login of one person.'))
  await seedDocument(team, other.documents.find((d) => d.kind === 'requirements')!.id, text('A company we send invoices to.'))

  await openTerms(page, team, 'MNG')
  const word = page.locator('[data-term-word="account"]')
  await expect(word).toHaveAttribute('data-term-word-differs', 'true')
  await expect(page.locator('[data-term-meanings-open]')).toHaveAttribute('data-term-meanings-open', '1')
  await expect(word.locator('[data-term-meaning]')).toHaveCount(2)
  await expect(word).toContainText('A login of one person.')
  await expect(word.getByRole('link')).toHaveText([/Billing/, /Dark mode toggle/])
  await expectNoSeriousViolations(page)

  await word.locator('[data-term-meaning]', { hasText: 'A login' }).locator('[data-term-use-meaning]').click()
  await expect(row(page, 'account')).toContainText('A login of one person.')
  await expect(word.locator('[data-term-meaning="list"]')).toContainText(en('specs.terms.meanings.onList'))

  // the document that says something else is told so
  await openDocument(page, team, { ...target, spec: other }, 'requirements')
  await openChecks(page)
  await expect(hint(page, 'SPEC_TERM_MEANING')).toContainText(en('specs.terms.checks.meaning', { term: 'account', meaning: 'A login of one person.' }))
})
