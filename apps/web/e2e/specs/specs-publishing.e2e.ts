/**
 * SRC-17 (#920) on the local stack and its made-up Confluence and SharePoint (`infra/dev/fake-documents.ts`), with the stack's
 * own job:
 *
 * - An Owner adds a space to publish to; an account that could write elsewhere too is refused with the places by name. The
 *   project publishes every spec. The requirements are approved, and the spec's page says where they are, with the version, the
 *   day and a link; the page there has the table, the list and the drawing as a picture. Reopened, it says that a newer version is being
 *   worked on; approved again, the same page has the new text. The token is nowhere afterwards.
 * - A place that fails: a page that was deleted there, an account that was switched off, another credential. Only chosen specs.
 *   Stop publishing, removing the place, and the kill switch, with the pages left alone.
 * - Somebody changes a number in the published page (SRC-18): a comment in the approved document, a suggestion once it is open; accepted, the
 *   next approval publishes it; refused, the page goes back.
 * - A folder of SharePoint gets a PDF. A Viewer sees the pages and has no button.
 *
 * axe on the pages and dialogs, the way through by keyboard, and nothing scrolls sideways at 320 px. Each test makes its own
 * space and accounts on the shared fake, so tests can run beside each other.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { approvedNotice, chooseMode, closeDocumentMenu, inDocumentMenu, isInDocumentMenu, isNewPage, pressStep } from './support/document-actions.ts'
import { chosenPlace, ownPlace, sharePointFolder, type Place } from './support/own-place.ts'
import { caretAtEndOf, editorSpec, seedDocument, SPEC_NAME, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { clientOf, expect, openShown, openSpec, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** The criterion: within five minutes. The job comes by every 15 seconds. */
const PUBLISH_MS = 90_000

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Paying in the shop.', '',
  '| Customer | Highest order |', '| --- | --- |', '| New | 500 euros |', '',
  '- by card', '- with an invoice', '',
  '```mermaid', 'flowchart LR', '  Cart --> Pay', '  Pay --> Done', '```', '',
  '### Requirement 1: Pay', '', '**User Story:** As a buyer, I want to pay by card, so that my order is sent.', '', '#### Acceptance Criteria', '',
  '1. WHEN a buyer pays THE SYSTEM SHALL ask for the card number.', '',
].join('\n')

const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.publishing.${key}`, values)
const p = (key: string, values?: Record<string, string | number>) => en(`specs.publishing.${key}`, values)
const connections = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/connections`
const settings = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/publishing`
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const card = (page: Page) => page.locator('[data-publish-target]')
const line = (page: Page) => page.locator('[data-publication]')
const step = (page: Page, phase: string) => page.locator(`[data-workflow-phase="${phase}"]`)
const actionOf = (action: 'publish' | 'stop') => `[data-publication-action="${action}"]`
/** Publish or Stop publishing: in the line, and in the menu of the document on the new screens, which is open then. */
const act = async (page: Page, action: 'publish' | 'stop') => ((await isNewPage(page)) ? await inDocumentMenu(page, actionOf(action)) : line(page).locator(actionOf(action)))
const expectNoAct = async (page: Page, action: 'publish' | 'stop') => expect.poll(() => isInDocumentMenu(page, actionOf(action))).toBe(false)

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })
}

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1] = {}): Promise<EditorSpec> {
  const target = await editorSpec(team, roles, 'PUB')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

/** A sentence more at the end of the open document, once it can be written again. */
async function write(page: Page, team: SpecsTeam, target: EditorSpec, text: string): Promise<void> {
  await expect(approvedNotice(page)).toHaveCount(0)
  await chooseMode(page, 'editing')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
  await caretAtEndOf(page, 'ask for the card number.')
  await page.keyboard.type(` ${text}`)
  await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes(text), 'the new sentence')
}

/** The approval of what stands there now, through the API. */
async function approve(team: SpecsTeam, target: EditorSpec): Promise<number> {
  const client = clientOf(team)
  const params = { orgId: team.orgId, specId: target.spec.id }
  const { revision } = (await client.call('specs.approvals.get', { params })).phases.find((phase) => phase.phase === 'requirements')!
  if (revision === null) throw new Error('there are no requirements to approve')
  await client.call('specs.phases.approve', { params: { ...params, phase: 'requirements' }, body: { revision } })
  return revision
}

const publicationOf = (team: SpecsTeam, target: EditorSpec) => clientOf(team).call('specs.publication.get', { params: { orgId: team.orgId, specId: target.spec.id } })
/** Loads the page of the spec again, and shows what it says of the published page. */
async function reloadLine(page: Page, team: SpecsTeam, shown = line(page)): Promise<void> {
  await reloadShown(page, team, page.locator('[data-spec-page]'))
  await showTab(page, 'history')
  await expect(shown).toBeVisible({ timeout: PUBLISH_MS })
}
async function published(page: Page): Promise<void> {
  await expect(line(page)).toHaveAttribute('data-publication', 'published', { timeout: PUBLISH_MS })
}

test('an Owner adds a space, the requirements are approved, and their page is there; reopened and approved again it is the same page', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  const target = await setUp(team)
  const place = await ownPlace()
  const wide = `made-up-${crypto.randomUUID()}`
  await place.allow(wide, [place.key, 'SHOP'])
  // the refused token, and a space that is not there
  consoleGuard.allow(/status of 400/)
  const traffic: string[] = []
  page.on('request', (request) => {
    if (`${request.url()} ${request.postData() ?? ''}`.includes(place.token)) traffic.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })

  await test.step('the project says what is missing, and leads to Connections', async () => {
    await openShown(page, team, settings(team, 'PUB'), page.locator('[data-publishing-none]'))
    await expect(page.locator('[data-publishing-now]')).toHaveText(p('settings.nowhereNow'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-publishing-none] a').press('Enter')
    await expect(page.locator('[data-publish-empty]')).toHaveText(w('empty'))
    await expectNoSeriousViolations(page)
  })

  await test.step('an account that could write in another space too is refused, by its name', async () => {
    await page.locator('[data-publish-action="add"]').press('Enter')
    const add = dialog(page, 'add-publish-target')
    await expect(add.locator('[data-choice="kind:confluence_cloud"]')).toBeChecked()
    await expect(add.locator('[data-right]')).toHaveCount(6)
    await expect(add.locator('[data-connection-guide]')).toHaveAttribute('href', '/guides/connect-confluence#publish-approved-specs')
    await expectNoSeriousViolations(page)
    await add.locator('[data-connection-save]').click()
    for (const missing of ['name', 'address', 'token', 'places']) await expect(field(page, missing)).toHaveAttribute('aria-invalid', 'true')
    await field(page, 'name').fill('Our wiki')
    await field(page, 'address').fill(place.address)
    await field(page, 'token').fill(wide)
    await field(page, 'places').fill(place.key)
    await field(page, 'places').press('Enter')
    await expect(add).toContainText(w('problem.writesElsewhereNamed', { places: 'Shop handbook' }))
    await expect(field(page, 'token')).toHaveAttribute('aria-invalid', 'true')
    await field(page, 'token').fill(place.token)
    await field(page, 'places').fill('NOSUCH')
    await field(page, 'places').press('Enter')
    await expect(add).toContainText(w('form.spaceClosed'))
    await expectNoSeriousViolations(page)
    await field(page, 'places').fill(place.key)
    await add.locator('[data-connection-save]').dblclick()
    await expect(add).toHaveCount(0)
    await expect(page.locator('[data-publish-notice]')).toBeFocused()
    await expect(card(page)).toHaveCount(1)
    await expect(card(page)).toHaveAttribute('data-publish-target-state', 'ok')
    await expect(card(page).locator('[data-publish-place]')).toHaveText('Approved specs')
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('the project publishes every spec there', async () => {
    await openShown(page, team, settings(team, 'PUB'), page.locator('[data-choice="target:nowhere"]'))
    const save = page.locator('[data-publishing-save]')
    await expect(save).toHaveAttribute('aria-disabled', 'true')
    // upwards: from the last of a group only Chromium and Firefox go on with the first one, Safari stays
    await page.locator('[data-choice="target:nowhere"]').press('ArrowUp')
    await expect(page.locator('[data-choice="specs:all"]')).toBeChecked()
    await expectNoSeriousViolations(page)
    await save.press('Enter')
    await expect(page.locator('[data-publishing-said]')).toHaveText(en('specs.project.settings.saved'))
    await expect(page.locator('[data-publishing-now] [data-publishing-place]')).toHaveText('Approved specs')
    await expect(page.locator('[data-publishing-count="0"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  let first = ''
  await test.step('the approval publishes the requirements', async () => {
    await openSpec(page, team, 'PUB', target.spec.slug, 'requirements')
    await expect(line(page)).toHaveAttribute('data-publication', 'nothing')
    await expect(line(page)).toContainText(p('state.nothing', { place: 'Approved specs' }))
    await pressStep(page, 'requirements', 'approve')
    await dialog(page, 'approve-phase').locator('[data-approve-confirm]').click()
    // it is seen without a reload
    await expect(line(page)).toHaveAttribute('data-publication', 'waiting')
    await published(page)
    const { documents, url } = await publicationOf(team, target)
    expect(documents).toHaveLength(1)
    first = documents[0]!.url
    await expect(line(page).locator('[data-publication-link="requirements"]')).toHaveAttribute('href', first)
    await expect(line(page).locator('[data-publication-link="spec"]')).toHaveAttribute('href', url!)
    await expect(line(page).locator('[data-publication-document="requirements"]')).toContainText(p('spec.version', { version: documents[0]!.version, date: new Date().toLocaleDateString('en', { dateStyle: 'medium' }) }))
    await expect(line(page).locator('[data-publication-newer]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)

    const there = (await place.page(first))!
    expect(there.title).toBe(`${SPEC_NAME}: Requirements`)
    for (const part of ['<th>', '500 euros', '<li>', 'by card', '<ri:attachment ri:filename="', 'WHEN a buyer pays THE SYSTEM SHALL ask for the card number.', p('page.publishedBy_one', { version: documents[0]!.version, date: '§', count: 1 }).split('§')[0]!]) expect(there.body).toContain(part)
    expect(there.body).toContain(specsPaths.spec(team.orgSlug, 'PUB', target.spec.slug, 'requirements'))
    // drawn, not written: the source is only what a screen reader reads
    expect(there.body).not.toContain('ac:name="code"')
    expect((await place.page(url!))!.body).toContain(there.title)
  })

  await test.step('reopened: the page stays, and says that a newer version is being worked on', async () => {
    const client = clientOf(team)
    await client.call('specs.phases.reopen', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'requirements' }, body: { reason: 'The limit changes' } })
    await showTab(page, 'history')
    await expect(line(page).locator('[data-publication-newer]')).toBeVisible({ timeout: PUBLISH_MS })
    await expect.poll(async () => (await place.page(first))!.body, { timeout: PUBLISH_MS, intervals: [1_000] }).toContain(p('page.newer'))
    expect((await place.page(first))!.body).toContain('500 euros')
    await write(page, team, target, 'Cards of all banks.')
  })

  await test.step('approved again: the same page has the new text', async () => {
    const revision = await approve(team, target)
    await expect.poll(async () => (await place.page(first))!.body, { timeout: PUBLISH_MS, intervals: [1_000] }).toContain('Cards of all banks.')
    const { documents } = await publicationOf(team, target)
    expect(documents.map((d) => [d.url, d.version, d.newerVersion])).toEqual([[first, revision, false]])
    const { body } = (await place.page(first))!
    expect(body).not.toContain(p('page.newer'))
    await expect(line(page).locator('[data-publication-newer]')).toHaveCount(0, { timeout: PUBLISH_MS })
    await published(page)
  })

  expect(traffic).toEqual([`POST /api/v1/orgs/${team.orgId}/publish-targets`, `POST /api/v1/orgs/${team.orgId}/publish-targets`])
  expect(await page.content()).not.toContain(place.token)
  expect(await browserStorageText(page)).not.toContain(place.token)
})

test('a page that was deleted there, an account that was switched off, chosen specs, stopping, and the kill switch', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  const target = await setUp(team)
  const place: Place = await ownPlace('Freigegebene Spezifikationen 🗂️')
  await chosenPlace(team, target.project.id, place, 'chosen')
  const revision = await approve(team, target)
  let url = ''

  await test.step('only chosen specs: nothing is published until an Admin presses Publish', async () => {
    await openSpec(page, team, 'PUB', target.spec.slug, 'requirements')
    await expect(line(page)).toHaveAttribute('data-publication', 'off')
    await (await act(page, 'publish')).press('Enter')
    await expect(line(page)).toHaveAttribute('data-publication', /waiting|published/)
    await published(page)
    await expect(line(page)).toContainText('Freigegebene Spezifikationen 🗂️')
    url = (await publicationOf(team, target)).documents[0]!.url
  })

  await test.step('somebody deletes the page there: the next publication says so, and Try again makes a new one', async () => {
    await place.remove(/\/pages\/(\d+)/.exec(url)![1]!)
    await clientOf(team).call('specs.phases.reopen', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'requirements' }, body: { reason: 'One more change' } })
    await expect(line(page)).toHaveAttribute('data-publication', 'failed', { timeout: PUBLISH_MS })
    await expect(line(page).locator('[data-publication-problem="page_deleted"]')).toHaveText(p('problem.pageDeleted'))
    await expect(line(page).locator('[data-publication-next]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    // the project's settings name the spec
    const other = await page.context().newPage()
    await openShown(other, team, settings(team, 'PUB'), other.locator('[data-publishing-spec="failed"]'))
    await expect(other.locator('[data-publishing-spec="failed"] a')).toHaveText(SPEC_NAME)
    await expectNoSeriousViolations(other)
    await expectNoOverflow(other)
    await other.close()
    await (await act(page, 'publish')).click()
    await published(page)
    const now = (await publicationOf(team, target)).documents[0]!
    expect(now.url).not.toBe(url)
    expect(now.version).toBe(revision)
    url = now.url
    expect((await place.page(url))!.body).toContain('500 euros')
  })

  await test.step('the account is switched off: the spec and the place say it, and another credential brings what was missed', async () => {
    await place.revoke(place.token)
    await write(page, team, target, 'Cards of all countries.')
    await approve(team, target)
    await expect(line(page)).toHaveAttribute('data-publication', 'failed', { timeout: PUBLISH_MS })
    await expect(line(page).locator('[data-publication-problem="target_failing"]')).toHaveText(en('web.settings.connections.problem.credentialRefused'))
    const other = await page.context().newPage()
    await openShown(other, team, connections(team), card(other))
    await expect(card(other)).toHaveAttribute('data-publish-target-state', 'failing')
    await expect(card(other).locator('[data-connection-finding="problem"]')).toContainText(w('stopped'))
    await expectNoSeriousViolations(other)
    const fresh = `made-up-${crypto.randomUUID()}`
    await place.allow(fresh)
    await card(other).locator('[data-publish-action="credential"]').press('Enter')
    await expect(dialog(other, 'replace-publish-credential')).toContainText('Freigegebene Spezifikationen 🗂️')
    await expectNoSeriousViolations(other)
    await field(other, 'token').fill(fresh)
    await field(other, 'token').press('Enter')
    await expect(other.locator('[data-publish-notice]')).toBeFocused()
    await expect(card(other)).toHaveAttribute('data-publish-target-state', 'ok')
    await card(other).locator('[data-publish-action="check"]').click()
    await expect(other.locator('[data-publish-notice]')).toHaveText(en('web.settings.connections.checkedOk', { name: `Wiki ${place.key}` }))
    await other.close()
    await expect.poll(async () => (await place.page(url))!.body, { timeout: PUBLISH_MS, intervals: [1_000] }).toContain('Cards of all countries.')
    await reloadLine(page, team)
    await published(page)
  })

  await test.step('stopped, by keyboard: no approval changes the page any more, and the line still leads to it', async () => {
    await (await act(page, 'stop')).press('Enter')
    await expect(line(page)).toHaveAttribute('data-publication', 'off')
    await expect(line(page).locator('[data-publication-link="requirements"]')).toHaveAttribute('href', url)
    await expect(await act(page, 'publish')).toHaveText(p('spec.publish'))
    if (await isNewPage(page)) {
      await closeDocumentMenu(page)
      await expect(page.locator('[data-page-bar-menu]')).toBeFocused()
      // the focus stays at the line, not at the top of the page
    } else expect(await page.evaluate(() => document.activeElement?.closest('[data-publication]') !== null || document.activeElement?.querySelector('[data-publication]') !== null)).toBe(true)
    await reloadLine(page, team)
    await expect(line(page)).toHaveAttribute('data-publication', 'off')
  })

  await test.step('with the kill switch off nothing can be published; the place can still be removed, and the page stays', async () => {
    await setFlag('specs.publishing', '--deny-org', team.orgSlug)
    await reloadLine(page, team, line(page).locator('[data-publication-off]'))
    await expectNoAct(page, 'publish')
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'PUB')}/settings/general`, page.locator('[data-settings-tab="members"]'))
    await expect(page.locator('[data-settings-tab="publishing"]')).toHaveCount(0)
    await openShown(page, team, connections(team), card(page))
    await expect(page.locator('[data-publish-action="add"]')).toBeDisabled()
    await expect(card(page).locator('[data-publish-action="check"]')).toBeDisabled()
    await card(page).locator('[data-publish-action="remove"]').press('Enter')
    const remove = dialog(page, 'remove-publish-target')
    await expect(remove).toContainText(w('removeHelp_one', { number: '1' }))
    await expectNoSeriousViolations(page)
    await remove.getByRole('button', { name: w('removeConfirm') }).press('Enter')
    await expect(card(page)).toHaveCount(0)
    expect((await place.page(url))!.body).toContain('Cards of all countries.')
    await openSpec(page, team, 'PUB', target.spec.slug, 'requirements')
    await showTab(page, 'history')
    await expect(step(page, 'requirements')).toBeVisible()
    await expect(line(page)).toHaveCount(0)
  })
})

test('somebody changes a number in the page there: a comment, then a suggestion; accepted it is published, refused the page goes back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await setUp(team, { [VIEWER]: 'viewer' })
  const place = await ownPlace()
  await chosenPlace(team, target.project.id, place)
  await approve(team, target)
  const reopen = (reason: string) => clientOf(team).call('specs.phases.reopen', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'requirements' }, body: { reason } })
  const change = async (from: string, to: string) => {
    const { body } = (await place.page(url))!
    expect(body).toContain(from)
    await place.change(url, body.replace(from, to))
  }
  const suggestion = page.locator('[data-suggestion-source="automation"]')
  let url = ''

  await test.step('the document is approved: the change is a comment, nothing is written over, and the line says what waits', async () => {
    await openSpec(page, team, 'PUB', target.spec.slug, 'requirements')
    await published(page)
    url = (await publicationOf(team, target)).documents[0]!.url
    await change('500 euros', '700 euros')
    await (await act(page, 'publish')).press('Enter')
    await expect(line(page)).toHaveAttribute('data-publication', 'edited', { timeout: PUBLISH_MS })
    await expect(line(page)).toContainText(p('state.edited', { place: 'Approved specs' }))
    await showTab(page, 'history')
    await expect(line(page).locator('[data-publication-edits="1"]')).toBeVisible()
    await expectNoAct(page, 'publish')
    await openPanel(page, 'comments')
    await expect(page.locator('[data-comment-thread-author]')).toHaveText([en('specs.comments.source.publishedPage')])
    await page.locator('[data-comment-thread-item] button').press('Enter')
    const thread = page.locator('[data-comment-thread-view]')
    await expect(thread.locator('[data-comment-author]')).toHaveText(en('specs.comments.source.publishedPage'))
    await expect(thread).toContainText(p('edits.changed', { before: '500 euros', after: '700 euros' }))
    await expect(thread.getByRole('link', { name: p('edits.open') })).toHaveAttribute('href', url)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    expect((await place.page(url))!.body).toContain('700 euros')
  })

  await test.step('a Viewer reads that something waits; the settings of the project name the spec', async () => {
    const other = team.people[VIEWER]!.page
    await openSpec(other, team, 'PUB', target.spec.slug, 'requirements')
    await expect(line(other)).toHaveAttribute('data-publication', 'edited')
    await expect(line(other).locator('button')).toHaveCount(0)
    await openShown(other, team, settings(team, 'PUB'), other.locator('[data-publishing-spec="edited"]'))
    await expect(other.locator('[data-publishing-spec="edited"]')).toContainText(p('settings.edited'))
    await expectNoSeriousViolations(other)
  })

  await test.step('opened again it is a suggestion, which somebody accepts by keyboard; the next approval publishes it', async () => {
    await reopen('The limit was mended in the wiki')
    await openPanel(page, 'suggestions', { byKey: true })
    await expect(suggestion).toHaveCount(1, { timeout: PUBLISH_MS })
    await expect(suggestion.locator('[data-suggestion-author]')).toHaveText(en('specs.comments.source.publishedPage'))
    await expect(suggestion.locator('[data-suggestion-before]')).toHaveText('500')
    await expect(suggestion.locator('[data-suggestion-after]')).toHaveText('700')
    await expect(suggestion.locator('[data-suggestion-page]')).toHaveAttribute('href', url)
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
    await suggestion.locator('[data-suggestion-accept]').press('Enter')
    await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('700 euros'), 'the accepted number')
    await expect(line(page)).toHaveAttribute('data-publication', 'published', { timeout: PUBLISH_MS })
    await approve(team, target)
    await expect.poll(async () => (await publicationOf(team, target)).documents[0]!.newerVersion, { timeout: PUBLISH_MS, intervals: [1_000] }).toBe(false)
    const { body } = (await place.page(url))!
    expect(body).toContain('700 euros')
    expect(body).not.toContain(p('page.newer'))
  })

  await test.step('another change is refused: the page says the approved text again', async () => {
    await change('by card', 'by cheque')
    await reopen('Somebody touched the page again')
    await expect(suggestion).toHaveCount(1, { timeout: PUBLISH_MS })
    await expect(suggestion.locator('[data-suggestion-after]')).toHaveText('cheque')
    expect((await place.page(url))!.body).toContain('by cheque')
    await suggestion.locator('[data-suggestion-reject]').click()
    await expect(suggestion).toHaveCount(0)
    await expect.poll(async () => (await place.page(url))!.body, { timeout: PUBLISH_MS, intervals: [1_000] }).toContain('by card')
    await published(page)
    await expect(line(page).locator('[data-publication-edits]')).toHaveCount(0)
  })
})

test('a folder of SharePoint gets a PDF; an Editor and a Viewer see where it is and have no button; a stranger to the project nothing', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await setUp(team, { [VIEWER]: 'viewer', [EDITOR]: 'editor' })

  const { tenant, folder, clientId, secret } = await sharePointFolder()
  await test.step('add the folder', async () => {
    await openShown(page, team, connections(team), page.locator('[data-publish-action="add"]'))
    await page.locator('[data-publish-action="add"]').click()
    await page.locator('[data-choice="kind:sharepoint"]').check()
    await expect(page.locator('[data-connection-rights] [data-right]')).toHaveCount(2)
    await field(page, 'name').fill('Files')
    await field(page, 'tenant').fill(tenant)
    await field(page, 'clientId').fill(clientId)
    await field(page, 'secret').fill(secret)
    await field(page, 'places').fill(folder)
    await expectNoSeriousViolations(page)
    await page.locator('[data-connection-save]').click()
    await expect(card(page).locator('[data-publish-place]')).toContainText('Approved')
  })
  const [place] = (await clientOf(team).call('specs.publishTargets.list', { params: { orgId: team.orgId } })).targets
  await clientOf(team).call('specs.publishing.set', { params: { orgId: team.orgId, projectId: target.project.id }, body: { targetId: place!.id, specs: 'all', timeZone: 'UTC' } })
  await approve(team, target)

  await test.step('the PDF is there, and everybody on the project is told', async () => {
    for (const email of [EDITOR, VIEWER]) {
      const other = team.people[email]!.page
      await openSpec(other, team, 'PUB', target.spec.slug, 'requirements')
      await published(other)
      const link = line(other).locator('[data-publication-link="requirements"]')
      await expect(link).toHaveAttribute('href', /^https:\/\/fabrikam\.sharepoint\.com\/sites\/specs\/.*\.pdf/)
      await expect(line(other).locator('[data-publication-link="spec"]')).toHaveCount(0)
      await expect(line(other).locator('button')).toHaveCount(0)
      await expectNoSeriousViolations(other)
      await openShown(other, team, settings(team, 'PUB'), other.locator('[data-publishing-count="1"]'))
      await expect(other.locator('[data-publishing-save], [data-choice]')).toHaveCount(0)
    }
    await expectNoOverflow(team.people[VIEWER]!.page)
  })

  await test.step('nobody but an Owner or Admin sees the places of the organisation; a stranger to the project gets nothing', async () => {
    const status = async (email: string, path: string) => (await team.people[email]!.page.request.get(`/api/v1/orgs/${team.orgId}/${path}`)).status()
    expect([await status(EDITOR, 'publish-targets'), await status(VIEWER, 'publish-targets')]).toEqual([403, 403])
    const client = clientOf(team)
    await client.call('specs.projects.update', { params: { orgId: team.orgId, projectId: target.project.id }, body: { visibility: 'private' } })
    await client.call('specs.members.remove', { params: { orgId: team.orgId, projectId: target.project.id, userId: team.people[VIEWER]!.userId } })
    expect([await status(VIEWER, `specs/${target.spec.id}/publication`), await status(VIEWER, `spec-projects/${target.project.id}/publishing`), await status(EDITOR, `specs/${target.spec.id}/publication`)]).toEqual([404, 404, 200])
  })
})
