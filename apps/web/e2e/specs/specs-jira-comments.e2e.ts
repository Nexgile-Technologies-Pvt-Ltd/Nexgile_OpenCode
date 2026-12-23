/**
 * JSY-3 (#1092): the comments of the tickets copied from Jira, on the local stack and its made-up Jira
 * (`infra/dev/fake-documents.ts`), with the stack's own jobs:
 *
 * - An Owner sees on the project's card how many comments are copied and how many are not, with the reason, chooses to read
 *   limited ones too and which programs are left out, by keyboard. An Editor pastes the address of a comment beside a
 *   requirement, copies its words, and sees the comment as the source with the way back to it in Jira. Words that the comment
 *   does not say, a comment that is not copied and a ticket that nobody knows are refused in words. When the comment is
 *   deleted in Jira, the source says so and keeps its words. A side of an open point names one in the same way.
 * - An Editor and a Viewer read the numbers without a button; a Viewer reads the source and adds none. With the kill switch
 *   off nothing asks for comments any more, and the source keeps its words and its link.
 *
 * axe on the details, the dialogs and the Sources tab, and nothing scrolls sideways at 320 px. Each test makes its own Jira
 * project and account on the shared fake, so tests can run beside each other.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { connected, copied, order, ownJira, SITE, type Jira } from './support/own-jira.ts'
import { caretAtEndOf, editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const RULE = 'An invoice is offered only to customers who have paid three orders before.'
const SECRET = 'Our loss from open invoices was 4 percent last year.'
/** The card reads again every 5 seconds while Jira is read. */
const READ_MS = 45_000

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Paying in the shop.', '',
  '### Requirement 1: Pay with an invoice', '', '**User Story:** As a buyer, I want to pay later, so that I see the articles first.', '', '#### Acceptance Criteria', '',
  '1. WHEN a buyer has paid three orders THE SYSTEM SHALL offer an invoice.',
  '2. WHEN the order is over 300 euros THE SYSTEM SHALL not offer an invoice.', '',
].join('\n')

const c = (key: string, values?: Record<string, string | number>) => en(`specs.trackers.comments.${key}`, { tracker: 'Jira', ...values })
const settings = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, 'INV')}/settings/tickets`
const card = (page: Page) => page.locator('[data-tracker]')
const details = (page: Page) => card(page).locator('[data-tracker-comments]')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => dialog(page, 'add-source').locator(`[data-add-field="${name}"]`)
const sourcesTab = (page: Page) => page.locator('[data-side-panel-tab="sources"]')
const source = (page: Page) => page.locator('[data-sources-panel] [data-source-kind="ticket"]')

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })
}

const say = async (key: string, comment: string, more: { group?: string } = {}) => (await order<{ id: string }>('ticket', { product: 'cloud', key, comment, ...more })).id

/** A ticket whose 14th comment decides, the 3rd is for managers and the 5th only says that something moved. */
async function invoices(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1] = {}): Promise<{ target: EditorSpec; jira: Jira; ticket: string; rule: string; limited: string; trackerId: string }> {
  const target = await editorSpec(team, roles, 'INV')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const jira = await ownJira(0, undefined, ['managers'])
  const { key: ticket } = await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, title: 'Pay with an invoice', text: 'Only for orders under 500 euros.' })
  const ids: string[] = []
  for (let n = 1; n <= 13; n++) ids.push(n === 3 ? await say(ticket, SECRET, { group: 'managers' }) : await say(ticket, n === 5 ? 'Done' : `Remark ${n} about <b>invoices</b> 決定 🧾.`))
  const rule = await say(ticket, `${RULE}\n\nThe limit is 300 euros.`)
  const trackerId = await copied(team, target.project.id, await connected(team, jira), jira, 1)
  return { target, jira, ticket, rule, limited: ids[2]!, trackerId }
}

/** Every ticket is read again after a change of what is read, as the page does it. */
async function readAgain(team: SpecsTeam, trackerId: string, body: { bots?: string[]; readComments?: 'none' | 'open' | 'all' }): Promise<void> {
  const client = clientOf(team)
  const { tracker } = await client.call('specs.trackers.update', { params: { orgId: team.orgId, trackerId }, body })
  await expect
    .poll(async () => {
      const { tracker: now } = await client.call('specs.trackers.get', { params: { orgId: team.orgId, trackerId } })
      return now.run?.state === 'done' && now.lastReadAt !== tracker.lastReadAt
    }, { timeout: READ_MS, intervals: [1_000] })
    .toBe(true)
}

async function openAdd(page: Page, team: SpecsTeam, target: EditorSpec, after: string): Promise<void> {
  await openDocument(page, team, target, 'requirements')
  await caretAtEndOf(page, after)
  await sourcesTab(page).click()
  await page.locator('[data-source-add]').click()
}

test('an Owner chooses what is read, a comment becomes a source with the way to it in Jira, and the source says when it is gone', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { target, jira, ticket, rule, limited, trackerId } = await invoices(team)
  // the refusals below
  consoleGuard.allow(/status of 422/)
  const address = `${SITE}/browse/${ticket}?focusedCommentId=${rule}`

  await test.step('the card says how many are copied, and how many are not, with the reason', async () => {
    await openShown(page, team, settings(team), card(page))
    await card(page).locator('[data-tracker-detail-toggle]').click()
    await expect(details(page).locator('[data-tracker-comments-kept="12"]')).toBeVisible()
    await expect(details(page).locator('[data-tracker-comments-out]')).toHaveText([c('outLimited_one', { number: '1' }), c('outStatus_one', { number: '1' })])
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('a limited comment is not copied, so nobody can name it; neither can a ticket that is not there, or other words', async () => {
    await openAdd(page, team, target, 'offer an invoice.')
    const add = dialog(page, 'add-source')
    await expect(field(page, 'place')).toHaveValue('1.1')
    await add.locator('[data-add-kind="ticket"]').check()
    await add.locator('button[type="submit"]').click()
    await expect(field(page, 'ticket')).toBeFocused()
    await expect(add).toContainText(en('specs.sources.add.ticketInvalid'))
    await expect(add).toContainText(en('specs.sources.add.ticketQuoteMissing'))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    for (const [typed, words, problem] of [
      [`${SITE}/browse/${ticket}?focusedCommentId=${limited}`, SECRET, 'ticketNotFound'],
      [`${jira.key}-99`, RULE, 'ticketNotFound'],
      [ticket, RULE, 'ticketWordsNotFound'],
      [`${ticket} #13`, RULE, 'ticketWordsNotFound'],
    ] as const) {
      await field(page, 'ticket').fill(typed)
      await field(page, 'ticketQuote').fill(words)
      await add.locator('button[type="submit"]').click()
      await expect(add).toContainText(en(`specs.sources.errors.${problem}`))
      await expect(field(page, 'ticket')).toHaveValue(typed)
    }
  })

  await test.step('the address of the comment and its words, by keyboard and pressed twice: one source, with the way to the comment', async () => {
    const add = dialog(page, 'add-source')
    await field(page, 'ticket').fill(` ${address}#comment-${rule} `)
    await field(page, 'ticketQuote').fill(RULE)
    await add.locator('button[type="submit"]').dblclick()
    await expect(add).toHaveCount(0)
    await expect(source(page)).toHaveCount(1)
    await expect(source(page)).toContainText(en('specs.sources.ticket.comment', { ticket, number: '14' }))
    await expect(source(page).locator('[data-source-quote]')).toHaveText(RULE)
    await expect(source(page).locator('[data-source-ticket-by]')).toContainText('Jira Author')
    await expect(source(page).locator('[data-source-name]')).toHaveAttribute('href', address)
    await expect(source(page).locator('[data-source-name]')).toHaveAttribute('rel', 'noopener noreferrer nofollow')
    await expect(page.locator('[data-spec-editor-content] [data-source-mark="1.1"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('limited comments too, and another program: every ticket is read again', async () => {
    await openShown(page, team, settings(team), card(page))
    const button = card(page).locator('[data-tracker-action="comments"]')
    await button.press('Enter')
    const comments = dialog(page, 'tracker-comments')
    await expect(comments.locator('[data-tracker-comments-read="open"]')).toBeChecked()
    await expect(comments).toContainText(c('allHelp'))
    // nothing changed yet: nothing to save
    await expect(comments.locator('[data-tracker-comments-save]')).toBeDisabled()
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    const names = comments.locator('textarea')
    await names.fill(Array.from({ length: 51 }, (_, n) => `Program ${n}`).join('\n'))
    await expect(comments).toContainText(c('tooManyNames', { max: 50 }))
    await expect(comments.locator('[data-tracker-comments-save]')).toBeDisabled()
    await names.fill(' Build Bot \n\nbuild bot\nРобот 🤖')
    await comments.locator('[data-tracker-comments-read="all"]').check()
    await comments.locator('[data-tracker-comments-save]').press('Enter')
    await expect(comments).toHaveCount(0)
    await expect(page.getByText(c('saved', { project: jira.name }))).toBeVisible()
    await card(page).locator('[data-tracker-detail-toggle]').click()
    await expect(details(page).locator('[data-tracker-comments-kept="13"]')).toBeVisible({ timeout: READ_MS })
    await expect(details(page).locator('[data-tracker-comments-out]')).toHaveText([c('outStatus_one', { number: '1' })])
    await button.press('Enter')
    await expect(names).toHaveValue('Build Bot\nРобот 🤖')
    await page.keyboard.press('Escape')
    await expect(comments).toHaveCount(0)
    await expect(button).toBeFocused()
  })

  await test.step('the comment is deleted in Jira: the source says so and keeps its words and its address', async () => {
    await order('ticket', { product: 'cloud', key: ticket, removeComment: rule })
    await readAgain(team, trackerId, { bots: [] })
    await openDocument(page, team, target, 'requirements')
    await sourcesTab(page).click()
    await expect(source(page).locator('[data-source-ticket="gone"]')).toHaveText(en('specs.sources.ticket.commentGone'))
    await expect(source(page).locator('[data-source-quote]')).toHaveText(RULE)
    await expect(source(page).locator('[data-source-name]')).toHaveAttribute('href', address)
  })
})

test('an Editor names one, a Viewer reads it, neither changes what is read; with the kill switch off the source stays', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { target, ticket, rule } = await invoices(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  await test.step('the numbers without a button', async () => {
    for (const reader of [editor, viewer]) {
      await openShown(reader, team, settings(team), card(reader))
      await card(reader).locator('[data-tracker-detail-toggle]').click()
      await expect(details(reader).locator('[data-tracker-comments-kept="12"]')).toBeVisible()
      await expect(reader.locator('[data-tracker-action]')).toHaveCount(0)
    }
  })

  await test.step("the Editor names the ticket's own text; the Viewer sees it at once and adds nothing", async () => {
    await openDocument(viewer, team, target, 'requirements')
    await sourcesTab(viewer).click()
    await openAdd(editor, team, target, 'not offer an invoice.')
    const add = dialog(editor, 'add-source')
    await add.locator('[data-add-kind="ticket"]').check()
    await field(editor, 'ticket').fill(ticket.toLowerCase())
    await field(editor, 'ticketQuote').fill('Only for orders under 500 euros.')
    await field(editor, 'ticket').press('Enter')
    await expect(add).toHaveCount(0)
    await expect(source(viewer)).toContainText(ticket, { timeout: 15_000 })
    await expect(source(viewer).locator('[data-source-name]')).toHaveAttribute('href', `${SITE}/browse/${ticket}`)
    await expect(viewer.locator('[data-source-add], [data-source-remove]')).toHaveCount(0)
    await expectNoSeriousViolations(viewer)
    await expectNoOverflow(viewer)
  })

  await test.step('a comment against the text: an open point with both, each called as the ticket is', async () => {
    const { point } = await clientOf(team).call('specs.openPoints.create', {
      params: { orgId: team.orgId, projectId: target.project.id },
      body: { title: 'Which limit holds?', sides: [{ target: { kind: 'ticket', ticket, quote: 'Only for orders under 500 euros.' } }, { target: { kind: 'ticket', ticket, commentId: rule, quote: 'The limit is 300 euros.' } }] },
    }, { idempotencyKey: crypto.randomUUID() })
    const main = viewer.locator('main')
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, 'INV')}/open-points/${point.number}`, main.getByText('Which limit holds?').first())
    await expect(main).toContainText(en('specs.sources.ticket.comment', { ticket, number: '14' }))
    await expect(main).toContainText('The limit is 300 euros.')
    await expectNoSeriousViolations(viewer)
  })

  await test.step('with the kill switch off: no button, no kind to choose, and the source with its words and its link', async () => {
    await setFlag('specs.tracker_comments', '--deny-org', team.orgSlug)
    await openShown(page, team, settings(team), card(page))
    await card(page).locator('[data-tracker-detail-toggle]').click()
    await expect(details(page)).toHaveAttribute('data-tracker-comments', 'off')
    await expect(details(page)).toContainText(c('off'))
    await expect(card(page).locator('[data-tracker-action="comments"]')).toHaveCount(0)
    await reloadShown(viewer, team, viewer.locator('main').getByText('The limit is 300 euros.').first())
    await openAdd(editor, team, target, 'not offer an invoice.')
    await expect(dialog(editor, 'add-source').locator('[data-add-kind="web"]')).toBeVisible()
    await expect(dialog(editor, 'add-source').locator('[data-add-kind="ticket"]')).toHaveCount(0)
    await editor.keyboard.press('Escape')
    await expect(source(editor).locator('[data-source-quote]')).toHaveText('Only for orders under 500 euros.')
    await expect(source(editor).locator('[data-source-ticket]')).toHaveCount(0)
  })
})
