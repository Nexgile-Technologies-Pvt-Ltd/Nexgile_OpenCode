/**
 * DSI-5 (#1099) on the local stack and its made-up Figma (`infra/dev/fake-documents.ts`), with the stack's own jobs:
 *
 * - An Owner connects Figma and adds a file in the project's settings, pastes the link of a frame beside a requirement, and
 *   sees its picture there. A designer moves the frame and changes a label: the requirement is one of the sources to check,
 *   with both pictures and the change in words, while the requirement of another frame is not. "Still right" takes the
 *   frame of now over. A frame that is deleted is shown as gone, with its last picture. The token is nowhere afterwards.
 * - While Figma lets Nexgile wait, the source and the file's card say until when, then the reading goes on by itself.
 * - A Viewer, who has no account in Figma, sees the pictures and has no button; a member of the organisation without a role
 *   on the project gets none. A frame that is not ready is refused when the project wants ready ones, and so are the link of
 *   a whole file and a file that was not added. Taking the file off the project keeps what requirements show. With the kill
 *   switch off the tab is gone.
 *
 * axe on the tab, the dialogs, the Sources tab and Sources to check, the way through by keyboard, and nothing scrolls
 * sideways at 320 px. Each test makes its own file and account on the shared fake, so tests can run beside each other.
 */
import type { Locator, Page } from '@playwright/test'
import type { PlatformApiError } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { browserStorageText, en } from '../support/session-checks.ts'
import { chosen, ownFigma, shown, type Figma } from './support/own-figma.ts'
import { caretAtEndOf, editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** A file is asked for within 15 seconds, and a page with nothing on its way reads its list every 30. */
const READ_MS = 60_000

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Paying in the shop.', '',
  '### Requirement 1: Pay', '', '**User Story:** As a buyer, I want to pay by card, so that my order is sent.', '', '#### Acceptance Criteria', '',
  '1. WHEN a buyer pays THE SYSTEM SHALL ask for the card number.',
  '2. WHEN the card is refused THE SYSTEM SHALL say why.', '',
].join('\n')

const w = (key: string, values?: Record<string, string | number>) => en(`specs.figma.${key}`, values)
const f = (key: string, values?: Record<string, string | number>) => en(`specs.sources.frame.${key}`, values)
const settings = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/figma`
const toCheck = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/sources-to-check`
const card = (page: Page) => page.locator('[data-figma-file]')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => dialog(page, 'add-source').locator(`[data-add-field="${name}"]`)
const sourcesTab = (page: Page) => page.locator('[data-side-panel-tab="sources"]')
const panel = (page: Page) => page.locator('[data-sources-panel]')
const frameIn = (within: Locator, side: 'was' | 'now' = 'was') => within.locator(`[data-frame-picture="${side}"] img`)
const entries = (page: Page) => page.locator('[data-check-source]')

async function expectNoOverflow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** The picture is a picture, not a broken image. */
async function expectPicture(image: Locator): Promise<void> {
  await image.scrollIntoViewIfNeeded()
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(300)
}

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1] = {}): Promise<{ target: EditorSpec; documentId: string; projectId: string }> {
  const target = await editorSpec(team, roles, 'FIG')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  return { target, documentId, projectId: target.project.id }
}

/** **Ask now**, as the page's button does, and the answer of Figma. */
async function asked(team: SpecsTeam, projectId: string, fileId: string): Promise<void> {
  const client = clientOf(team)
  const { file } = await client.call('specs.figma.askFile', { params: { orgId: team.orgId, projectId, fileId } })
  await expect.poll(async () => (await client.call('specs.figma.get', { params: { orgId: team.orgId, projectId } })).files[0]!.askedAt, { timeout: READ_MS, intervals: [1_000] }).not.toBe(file.askedAt)
}

test('an Owner connects Figma, pastes a frame beside a requirement, and a changed label is found, a moved frame is not', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const { target, documentId, projectId } = await setUp(team)
  const figma: Figma = await ownFigma()
  const pay = await figma.frame('Pay')
  const refused = await figma.frame('Pay, card refused', [600, 100], 'Error')
  // a link that is no link of a frame, and a file the account does not see
  consoleGuard.allow(/status of (409|422)/)
  const traffic: string[] = []
  page.on('request', (request) => {
    if (`${request.url()} ${request.postData() ?? ''}`.includes(figma.token)) traffic.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })

  await test.step('connect it, on the way from the project', async () => {
    await openShown(page, team, settings(team, 'FIG'), page.locator('[data-figma-add]'))
    await expect(page.locator('[data-figma-none]')).toHaveText(w('none'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-figma-add]').click()
    await expectNoSeriousViolations(page)
    await dialog(page, 'add-figma-file').locator('[data-figma-connect]').click()
    await page.locator('[data-connection-action="connect"]').click()
    await dialog(page, 'connect').locator('[data-choice="kind:figma"]').check()
    await expect(page.locator('[data-connection-rights="figma"] [data-right]')).toHaveCount(3)
    await expect(page.locator('[data-connection-field="address"]')).toHaveCount(0)
    await expect(page.locator('[data-connection-guide]')).toHaveAttribute('href', '/guides/connect-figma')
    await page.locator('[data-connection-field="name"]').fill('Our Figma')
    await page.locator('[data-connection-field="token"]').fill(figma.token)
    await expectNoSeriousViolations(page)
    await page.locator('[data-connection-save]').click()
    await expect(page.locator('[data-connection]')).toHaveAttribute('data-connection-state', 'ok')
    await expect(page.locator('[data-connection]')).toContainText(en('web.settings.connections.figma.perProject'))
    await expectNoSeriousViolations(page)
  })

  await test.step('add the file by its link; a wrong link and a file that is not shared are said in words', async () => {
    await openShown(page, team, settings(team, 'FIG'), page.locator('[data-figma-add]'))
    await page.locator('[data-figma-add]').press('Enter')
    const add = dialog(page, 'add-figma-file')
    const link = add.locator('[data-figma-link]')
    await link.fill('https://example.test/design')
    await link.press('Enter')
    await expect(link).toBeFocused()
    await expect(add).toContainText(w('add.linkInvalid'))
    await link.fill('https://www.figma.com/design/notShared1/Secret')
    await link.press('Enter')
    await expect(add.locator('[data-specs-problem="specs.figma.errors.closed"]')).toBeVisible()
    await link.fill(pay.link)
    await add.locator('[data-figma-add-submit]').dblclick()
    await expect(page.locator('[data-figma-notice]')).toBeFocused()
    await expect(page.locator('[data-figma-notice]')).toHaveText(w('said.added', { file: 'Checkout' }))
    await expect(card(page)).toHaveCount(1)
    await expect(card(page)).toHaveAttribute('data-figma-file-state', 'followed')
    await expect(card(page).locator('[data-figma-file-next]')).toHaveText(w('whenShown'))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('the link of the frame, pasted as the address of a page, becomes a frame', async () => {
    await openDocument(page, team, target, 'requirements')
    await caretAtEndOf(page, 'ask for the card number.')
    await sourcesTab(page).click()
    await page.locator('[data-source-add]').click()
    const add = dialog(page, 'add-source')
    await expect(field(page, 'place')).toHaveValue('1.1')
    await add.locator('[data-add-kind="web"]').check()
    await field(page, 'url').fill(pay.link)
    await expect(add.locator('[data-add-kind="frame"]')).toBeChecked()
    await expect(field(page, 'link')).toBeFocused()
    await expect(field(page, 'link')).toHaveValue(pay.link)
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Enter')
    await expect(add).toHaveCount(0)
    const source = panel(page).locator('[data-source-kind="frame"]')
    await expect(source).toContainText('Checkout / Pay')
    // the picture comes with the next reading, without a reload
    await expect(source.locator('[data-frame-picture-state="here"]')).toBeVisible({ timeout: READ_MS })
    await expectPicture(frameIn(source))
    await expect(source.locator('[data-frame-open]')).toHaveAttribute('href', `${figma.address}?node-id=${pay.id.replace(':', '-')}`)
    await expect(page.locator('[data-spec-editor-content] [data-source-mark="1.1"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })
  const second = await shown(team, documentId, '1.2', refused)
  const { files } = await clientOf(team).call('specs.figma.get', { params: { orgId: team.orgId, projectId } })
  expect(files[0]!.frames).toBe(2)

  await test.step('the frame is moved on its page: nothing changes', async () => {
    await figma.change(pay, { moveBy: [900, 400] })
    await openShown(page, team, settings(team, 'FIG'), card(page))
    const before = await card(page).locator('[data-figma-file-asked]').getAttribute('data-figma-file-asked')
    const ask = card(page).locator('[data-figma-action="ask"]')
    await ask.press('Enter')
    await expect(card(page).locator('[data-figma-file-next]')).toHaveText(w('soon'))
    await expect(ask).toBeFocused()
    await expect(card(page).locator('[data-figma-file-asked]')).not.toHaveAttribute('data-figma-file-asked', before!, { timeout: READ_MS })
    await openShown(page, team, toCheck(team, 'FIG'), page.locator('[data-sources-to-check-page]'))
    await expect(page.locator('[data-check-empty]')).toBeVisible()
  })

  await test.step('a label is changed: that requirement alone is to be checked, with both pictures', async () => {
    await figma.change(pay, { words: { 'Pay now': 'Order and pay' } })
    await asked(team, projectId, files[0]!.id)
    await expect(entries(page)).toHaveCount(1, { timeout: READ_MS })
    const row = entries(page).first()
    await expect(row.locator('[data-check-place]')).toContainText('1.1')
    await expect(row.locator('[data-frame-said="changed"]')).toBeVisible()
    await expect(row.locator('[data-frame-difference]')).toHaveText([f('differs.text', { before: 'Pay now', after: 'Order and pay' })])
    await expect(row.locator('[data-frame-picture="now"][data-frame-picture-state="here"]')).toBeVisible({ timeout: READ_MS })
    for (const side of ['was', 'now'] as const) await expectPicture(frameIn(row, side))
    await expectNoSeriousViolations(page)
    await expectNoOverflow(page)
  })

  await test.step('still right, by keyboard: the frame of now is the source', async () => {
    await entries(page).first().locator('[data-check-action="confirm"]').press('Enter')
    const confirm = dialog(page, 'source-still-right')
    await expect(confirm.locator('[data-check-note]')).toBeFocused()
    await page.keyboard.type('The words changed, the rule did not.')
    await confirm.locator('[data-check-confirm]').press('Enter')
    await expect(entries(page)).toHaveCount(0)
    const { items } = await clientOf(team).call('specs.sources.list', { params: { orgId: team.orgId, documentId }, query: {} })
    expect(items.find((s) => s.anchor === '1.1')).toMatchObject({ frame: { state: 'same', seen: { version: 2 }, now: null }, confirmed: { note: 'The words changed, the rule did not.' } })
    expect(items.find((s) => s.id === second.id)).toMatchObject({ frame: { state: 'same', seen: { version: 1 } } })
  })

  await test.step('a frame that is deleted: gone, with its last picture', async () => {
    await figma.change(refused, { remove: true })
    await asked(team, projectId, files[0]!.id)
    await expect(entries(page)).toHaveCount(1, { timeout: READ_MS })
    await expect(entries(page).locator('[data-frame-state="gone"]')).toBeVisible()
    await expect(entries(page).locator('[data-frame-said="gone"]')).toBeVisible()
    await expectPicture(frameIn(entries(page).first()))
    await expect(entries(page).locator('[data-check-action="confirm"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await reloadShown(page, team, entries(page).first())
    await expectPicture(frameIn(entries(page).first()))
    await entries(page).locator('[data-check-action="remove"]').press('Enter')
    await dialog(page, 'remove-source').getByRole('button', { name: en('specs.sources.remove') }).press('Enter')
    await expect(entries(page)).toHaveCount(0)
  })

  expect(traffic).toEqual([`POST /api/v1/orgs/${team.orgId}/knowledge-connections`])
  expect(await page.content()).not.toContain(figma.token)
  expect(await browserStorageText(page)).not.toContain(figma.token)
})

test('while Figma lets Nexgile wait, the source and the file say until when, and it goes on by itself', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { target, documentId, projectId } = await setUp(team)
  const figma = await ownFigma()
  const pay = await figma.frame('Pay')
  const file = await chosen(team, projectId, figma)
  await shown(team, documentId, '1.1', pay)

  // the account has used what its seat may ask in a month
  const refused = await figma.frame('Pay, card refused', [600, 100], 'Error')
  await figma.limit(0, 40)
  await openDocument(page, team, target, 'requirements')
  await caretAtEndOf(page, 'say why.')
  await sourcesTab(page).click()
  await page.locator('[data-source-add]').click()
  await dialog(page, 'add-source').locator('[data-add-kind="frame"]').check()
  await field(page, 'link').fill(refused.link)
  await field(page, 'link').press('Enter')
  const waiting = panel(page).locator('[data-frame-state="waiting"]')
  await expect(waiting.locator('[data-frame-said="waitsFirst"]')).toContainText('Figma asked Nexgile to wait')
  await expect(panel(page).locator('[data-frame-said="waits"]')).toHaveCount(1)
  await expectNoSeriousViolations(page)
  await figma.limit(null)

  const settingsPage = await page.context().newPage()
  await openShown(settingsPage, team, settings(team, 'FIG'), card(settingsPage))
  await expect(card(settingsPage)).toHaveAttribute('data-figma-file-state', 'waiting')
  await expect(card(settingsPage).locator('[data-figma-file-hint]')).toContainText('It goes on at')
  await expect(card(settingsPage).locator('[data-figma-action="ask"]')).toHaveAttribute('aria-disabled', 'true')
  await expectNoSeriousViolations(settingsPage)
  const early = await clientOf(team).call('specs.figma.askFile', { params: { orgId: team.orgId, projectId, fileId: file.id } }).then(() => null, (error: PlatformApiError) => [error.code, error.details])
  expect(early).toEqual(['conflict', { reason: 'wait', until: expect.any(String) }])

  // nobody does anything: both pages show what came
  await expect(waiting).toHaveCount(0, { timeout: 120_000 })
  await expect(panel(page).locator('[data-frame-picture-state="here"]')).toHaveCount(2, { timeout: READ_MS })
  await expect(panel(page).locator('[data-frame-said="waits"]')).toHaveCount(0)
  await expect(card(settingsPage)).toHaveAttribute('data-figma-file-state', 'followed', { timeout: READ_MS })
  await settingsPage.close()
})

test('who sees and does what; only ready frames; a file taken off keeps its frames; the switch hides the tab', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId, projectId } = await setUp(team, { [VIEWER]: 'viewer' })
  const figma = await ownFigma('Kasse 結帳 🛒')
  const pay = await figma.frame('Pay')
  await chosen(team, projectId, figma)
  const source = await shown(team, documentId, '1.1', pay)
  const picture = `/api/v1/orgs/${team.orgId}/spec-projects/${projectId}/figma/frames/${source.frame!.frameId}/versions/1/picture`

  await test.step('a Viewer sees the picture without an account in Figma, and has no button', async () => {
    const viewer = team.people[VIEWER]!.page
    await openDocument(viewer, team, target, 'requirements')
    await sourcesTab(viewer).click()
    await expectPicture(frameIn(panel(viewer)))
    await openShown(viewer, team, settings(team, 'FIG'), card(viewer))
    await expect(card(viewer)).toContainText('Kasse 結帳 🛒')
    await expect(viewer.locator('[data-figma-add], [data-figma-action]')).toHaveCount(0)
    await expect(viewer.locator('[data-figma-ready-only]')).toBeDisabled()
    await expectNoSeriousViolations(viewer)
    await expectNoOverflow(viewer)
  })

  await test.step('a member of the organisation without a role on the project gets no picture', async () => {
    await clientOf(team).call('specs.projects.update', { params: { orgId: team.orgId, projectId }, body: { visibility: 'private' } })
    const get = async (who: Page) => (await who.request.get(picture, { maxRedirects: 0 })).status()
    expect([await get(team.people[VIEWER]!.page), await get(team.people[EDITOR]!.page)]).toEqual([302, 404])
  })

  await test.step('what cannot be a source is refused in words, and nothing of the form is lost', async () => {
    consoleGuard.allow(/status of 422/)
    await openShown(page, team, settings(team, 'FIG'), card(page))
    await page.locator('[data-figma-ready-only]').press('Space')
    await expect(page.locator('[data-figma-ready-only="true"]')).toBeChecked()
    const later = await figma.frame('Pay later', [1200, 100])
    const other = await ownFigma('Other')
    const elsewhere = await other.frame('Basket')
    await openDocument(page, team, target, 'requirements')
    await caretAtEndOf(page, 'say why.')
    await sourcesTab(page).click()
    await page.locator('[data-source-add]').click()
    const add = dialog(page, 'add-source')
    await add.locator('[data-add-kind="frame"]').check()
    for (const [link, words] of [
      [figma.address, 'specs.sources.add.linkInvalid'],
      [elsewhere.link, 'specs.sources.errors.fileNotChosen'],
      [`${figma.address}?node-id=9-9`, 'specs.sources.errors.frameNotFound'],
      [later.link, 'specs.sources.errors.frameNotReady'],
    ] as const) {
      await field(page, 'link').fill(link)
      await field(page, 'link').press('Enter')
      await expect(add).toContainText(en(words))
      await expect(field(page, 'link')).toHaveValue(link)
    }
    await expectNoSeriousViolations(page)
    await figma.change(later, { ready: true })
    await field(page, 'link').press('Enter')
    await expect(add).toHaveCount(0)
    await expect(panel(page).locator('[data-frame-ready]')).toHaveCount(1)
  })

  await test.step('the file is taken off the project: what requirements show stays', async () => {
    await openShown(page, team, settings(team, 'FIG'), card(page))
    await card(page).locator('[data-figma-action="remove"]').press('Enter')
    const remove = dialog(page, 'remove-figma-file')
    await expect(remove).toContainText(w('removal.kept_other', { number: '2' }))
    await expectNoSeriousViolations(page)
    await remove.getByRole('button', { name: w('remove') }).press('Enter')
    await expect(page.locator('[data-figma-notice]')).toBeFocused()
    await expect(card(page)).toHaveCount(0)
    await openDocument(page, team, target, 'requirements')
    await sourcesTab(page).click()
    await expect(panel(page).locator('[data-frame-said="disconnected"]')).toHaveCount(2)
    await expectPicture(frameIn(panel(page)).first())
  })

  await test.step('with the kill switch off the tab and the kind are gone, and the picture stays', async () => {
    await setFlag('specs.figma_frames', '--deny-org', team.orgSlug)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'FIG')}/settings/general`, page.locator('[data-settings-tab="members"]'))
    await expect(page.locator('[data-settings-tab="figma"]')).toHaveCount(0)
    await openDocument(page, team, target, 'requirements')
    await sourcesTab(page).click()
    await expectPicture(frameIn(panel(page)).first())
    await page.locator('[data-source-add]').click()
    await expect(dialog(page, 'add-source').locator('[data-add-kind="web"]')).toBeVisible()
    await expect(dialog(page, 'add-source').locator('[data-add-kind="frame"]')).toHaveCount(0)
  })
})
