/**
 * SCP-4, releases and baselines, in the web app on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`), by keyboard.
 *
 * The story's criteria: the Owner freezes the whole project; a Viewer reads it as it was while the project goes on: no
 * field and no editor in it, a link to another document stays in the release, one to something made later says so and
 * offers it as it is now; the comparison lists the renamed document as renamed and the changed, new and removed
 * requirements by their IDs, and opens a document's own; the download's sums are right; a planned release is frozen, and
 * one deleted by the Owner says why. axe on each page; 320 px. A person of another organisation gets the not-found page.
 * The rights in full, the moment of the freeze and 300 documents are tested in platform-api (`releases*.integration.ts`).
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { expectOpenTab } from './support/project-tabs.ts'
import { hasTool } from './support/own-bar.ts'

const VIEWER = 'viewer@acme.test'
const KEY = 'REL'
const NAME = 'June 2027 🚀'

const requirement = (n: number, title: string, ...criteria: string[]) => [`### Requirement ${n}: ${title}`, '', '**User Story:** As a buyer, I want this, so that I get my order.', '', '#### Acceptance Criteria', '', ...criteria.map((c, i) => `${i + 1}. ${c}`), ''].join('\n')
const markdown = (title: string, ...parts: string[]) => [`# ${title}`, '', ...parts].join('\n')

const releasesUrl = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/releases`
const list = (page: Page) => page.locator('[data-releases]')
const row = (page: Page, name: string) => page.locator('[data-release-row]').filter({ hasText: name })
const frozen = (page: Page) => page.locator('[data-frozen-document]')
/** Focus on what is there, then Enter: every step of the journey is one a person without a mouse can take. */
async function press(page: Page, selector: string, text?: string): Promise<void> {
  const target = text === undefined ? page.locator(selector).first() : page.locator(selector).filter({ hasText: text }).first()
  await target.focus()
  await expect(target).toBeFocused()
  await page.keyboard.press('Enter')
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('SCP-4: freeze, read, compare, download and delete a baseline by keyboard; links stay inside; a Viewer; another organisation; axe; 320 px', async ({ page: owner, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const viewer = team.people[VIEWER]!.page
  const client = clientOf(team)
  const { orgId } = team
  const at = { orgId, projectId: project.id }

  const checkout = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  const { documents } = await client.call('specs.specs.get', { params: { orgId, specId: checkout.id } })
  const idOf = (kind: string) => documents.find((d) => d.kind === kind)!.id
  const rules = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'steering', name: 'rules', title: 'Our rules' } })
  const before = markdown(
    'Requirements Document',
    'See the [design](design.md#timeouts), [our rules](../../steering/rules.md) and [the refunds](../refunds/requirements.md).\n',
    requirement(1, 'Pay by card', 'WHEN a buyer pays THEN the system SHALL charge the card once.'),
    requirement(2, 'Pay by cheque', 'WHEN a buyer posts a cheque THEN the system SHALL wait for the bank.'),
  )
  await seedDocument(team, idOf('requirements'), before)
  await seedDocument(team, idOf('design'), markdown('Design', '## Overview', '', ...Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}.\n`), '## Timeouts', '', 'Thirty seconds.', ''))

  // ---- the Owner freezes the whole project, by keyboard ----
  await openShown(owner, team, releasesUrl(team), owner.locator('[data-releases-empty]'))
  await expectOpenTab(owner, 'releases')
  await expectNoSeriousViolations(owner, { include: '[data-releases]' })
  await press(owner, '[data-release-new]')
  const dialog = owner.getByRole('dialog')
  await expect(dialog.locator('[data-release-name-input]')).toBeFocused()
  await expect(dialog.locator('[data-release-check="warned"]')).toBeVisible()
  // refused without a name, and the focus is where it is wrong
  await press(owner, '[data-release-freeze-now]')
  await expect(dialog.getByText(en('specs.releases.form.nameMissing'))).toBeVisible()
  await expect(dialog.locator('[data-release-name-input]')).toBeFocused()
  await expectNoSeriousViolations(owner, { include: '[data-settings-dialog="new-release"]' })
  await owner.keyboard.type(NAME)
  await press(owner, '[data-release-freeze-now]')
  await expect(dialog).toHaveCount(0)
  await expect(row(owner, NAME)).toHaveAttribute('data-release-state', 'frozen')
  await expect(owner.locator('[data-releases-said]')).toHaveText(en('specs.releases.said.frozen', { name: NAME }))

  // ---- the project goes on: a rename, new words, a requirement gone and one new, a new spec ----
  await client.call('specs.projectDocs.update', { params: { orgId, documentId: rules.id }, body: { title: 'House rules' } })
  await seedDocument(team, idOf('requirements'), markdown('Requirements Document', requirement(1, 'Pay by card', 'WHEN a buyer pays THEN the system SHALL charge the card exactly once.'), requirement(3, 'Pay by phone', 'WHEN a buyer taps a phone THEN the system SHALL accept it.')))
  await createSpec(team, project.id, { name: 'Refunds', type: 'feature' })

  // ---- the Viewer reads it as it was ----
  await openShown(viewer, team, releasesUrl(team), row(viewer, NAME))
  await expect(viewer.locator('[data-release-delete]')).toHaveCount(0)
  expect(await hasTool(viewer, '[data-release-new], [data-release-policy-open]')).toBe(false)
  await press(viewer, '[data-release-link]')
  await expect(viewer.locator('[data-release-banner], [data-release-in-short]')).toContainText(en('specs.releases.view.readOnly'))
  await expect(viewer.locator('[data-release-documents]')).toContainText('Our rules')
  await expect(viewer.locator('[data-release-documents]')).not.toContainText('Refunds')
  await expectNoSeriousViolations(viewer, { include: '[data-release-page]' })
  await press(viewer, '[data-release-group="checkout"] a', 'Requirements')
  await expect(frozen(viewer)).toContainText('charge the card once.')
  await expect(frozen(viewer)).toContainText('Pay by cheque')
  await expect(viewer.locator('[data-release-open-document] h2').first()).toBeFocused()
  // nothing in it takes a word
  await expect(viewer.locator('[data-release-open-document] :is([contenteditable="true"], input, textarea, select)')).toHaveCount(0)
  await frozen(viewer).click()
  await viewer.keyboard.type('not in here')
  await expect(frozen(viewer)).not.toContainText('not in here')
  await expectNoSeriousViolations(viewer, { include: '[data-release-open-document]' })

  // a link to another document stays in the release, at its heading; Back comes back
  const inRelease = viewer.url()
  await press(viewer, '[data-frozen-link="held"]', 'design')
  await expect(viewer).toHaveURL(/\/releases\/[0-9a-f-]+\/[0-9a-f-]+#timeouts$/)
  await expect(frozen(viewer).getByRole('heading', { name: 'Timeouts' })).toBeFocused()
  await expect(frozen(viewer).getByRole('heading', { name: 'Timeouts' })).toBeInViewport()
  await viewer.goBack()
  await expect(viewer).toHaveURL(inRelease)
  await press(viewer, '[data-frozen-link="held"]', 'our rules')
  await expect(viewer.locator('[data-release-open-document] h2').first()).toHaveText('Our rules')
  await viewer.goBack()
  // one to a spec made later says so, and gives the focus back
  await press(viewer, '[data-frozen-elsewhere]', 'the refunds')
  const notice = viewer.locator('[data-frozen-notice]')
  await expect(notice).toBeFocused()
  await expect(notice).toContainText('.nexgile/specs/refunds/requirements.md')
  await press(viewer, '[data-frozen-notice-close]')
  await expect(viewer.locator('[data-frozen-elsewhere]')).toBeFocused()
  await expect(viewer).toHaveURL(inRelease)

  // ---- what changed since ----
  await press(viewer, '[data-release-compare]')
  const comparison = viewer.locator('[data-release-comparison="differs"]')
  await expect(comparison.locator('[data-compare-summary]')).toContainText(en('specs.releases.compare.requirementsSum', { added: 2, removed: 1, changed: 1, renumbered: 0 }))
  const renamed = comparison.locator(`[data-compare-document="${rules.id}"]`)
  await expect(renamed).toContainText('House rules')
  await expect(renamed).toContainText(en('specs.releases.compare.was', { name: 'Our rules' }))
  await expect(renamed).toContainText(en('specs.releases.compare.renamed'))
  await expect(renamed).not.toContainText(en('specs.releases.compare.text'))
  const ofCheckout = comparison.locator(`[data-compare-requirements-of="${idOf('requirements')}"]`)
  await expect(ofCheckout.locator('[data-compare-requirement]')).toHaveCount(3)
  await expect(ofCheckout.locator('[data-compare-requirement-change="changed"]')).toContainText('exactly once')
  await expect(ofCheckout.locator('[data-compare-requirement-change="removed"]')).toContainText('Pay by cheque')
  await expect(ofCheckout.locator('[data-compare-requirement-change="added"]')).toContainText('Pay by phone')
  await expectNoSeriousViolations(viewer, { include: '[data-release-compare-page]' })
  await press(viewer, `[data-compare-document="${idOf('requirements')}"] [data-compare-open]`)
  const one = viewer.locator('[data-release-compare-document]')
  await expect(one.locator('h2').first()).toBeFocused()
  await expect(one.locator('del').first()).toBeVisible()
  await expect(one).toContainText(NAME)
  await expectNoSeriousViolations(viewer, { include: '[data-release-compare-document]' })
  await viewer.reload()
  await expect(one).toContainText('exactly once')

  // ---- the download: every sum in it is right ----
  await openShown(viewer, team, releasesUrl(team), row(viewer, NAME))
  const [download] = await Promise.all([viewer.waitForEvent('download'), press(viewer, '[data-release-download]')])
  expect(download.suggestedFilename()).toBe('rel-june-2027.zip')
  const files = unzipSync(readFileSync(await savedAt(download)))
  const sums = new TextDecoder().decode(files['SHA256SUMS']).trim().split('\n').map((line) => /^([0-9a-f]{64}) [ *](.+)$/.exec(line)!)
  expect(sums.map((m) => m[2]).sort()).toEqual(Object.keys(files).filter((name) => name !== 'SHA256SUMS').sort())
  for (const [, sum, name] of sums) expect(createHash('sha256').update(files[name!]!).digest('hex'), name).toBe(sum!)
  expect(new TextDecoder().decode(files['.nexgile/specs/checkout/requirements.md'])).toContain('charge the card once.')

  // a download that is refused says why under the buttons, and the row keeps its form
  team.people[VIEWER]!.consoleGuard.allow(/export\.zip/)
  await viewer.route('**/export.zip', (route) => route.fulfill({ status: 422, json: { error: { code: 'secret_in_export', message: 'Forced by the test.', requestId: 'req_e2e_secret', details: { path: '.nexgile/specs/checkout/requirements.md', line: 17 } } } }))
  const nameWidth = async () => (await row(viewer, NAME).locator('[data-release-link]').boundingBox())!.width
  const wide = await nameWidth()
  await press(viewer, '[data-release-download]')
  await expect(row(viewer, NAME).getByRole('alert')).toContainText('requirements.md')
  expect(await nameWidth()).toBe(wide)
  expect(await fits(viewer)).toBe(true)
  await viewer.unroute('**/export.zip')

  // ---- 320 px ----
  await viewer.setViewportSize({ width: 320, height: 640 })
  for (const url of [releasesUrl(team), inRelease, `${inRelease.split('/').slice(0, -1).join('/')}/compare`]) {
    await openShown(viewer, team, url, viewer.locator('[data-releases-list], [data-frozen-document], [data-release-comparison]').first())
    expect(await fits(viewer), url).toBe(true)
  }

  // ---- planned, then frozen; deleted by the Owner, with a reason ----
  await press(owner, '[data-release-new]')
  await owner.keyboard.type('Version 2.0')
  // Enter plans: a freeze, which cannot be taken back, needs its own button
  await owner.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(row(owner, 'Version 2.0')).toHaveAttribute('data-release-state', 'planned')
  await press(owner, '[data-release-freeze]')
  await expect(dialog.locator('[data-release-freeze-confirm]')).toBeEnabled()
  await press(owner, '[data-release-freeze-confirm]')
  await expect(row(owner, 'Version 2.0')).toHaveAttribute('data-release-state', 'frozen')
  await expect(list(owner).locator('h2')).toBeFocused()
  await row(owner, 'Version 2.0').locator('[data-release-delete]').press('Enter')
  await press(owner, '[data-release-delete-confirm]')
  await expect(dialog.getByText(en('specs.releases.delete.reasonMissing')).first()).toBeVisible()
  await expect(dialog.locator('[data-release-delete-reason]')).toBeFocused()
  await owner.keyboard.type('Frozen a day too early')
  await press(owner, '[data-release-delete-confirm]')
  await expect(row(owner, 'Version 2.0')).toHaveCount(0)
  await press(owner, '[data-releases-deleted] summary')
  await expect(owner.locator('[data-releases-deleted]')).toContainText('Frozen a day too early')
  await expect(row(owner, NAME)).toHaveCount(1)

  // ---- a person of another organisation ----
  const outside = await browser.newContext()
  try {
    const stranger = await outside.newPage()
    await signInAs(stranger, 'owner@globex.test')
    await stranger.goto(inRelease)
    await expect(stranger.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
    await expect(stranger.locator('body')).not.toContainText(NAME)
  } finally {
    await outside.close()
  }
})

test('PGE-7: the source of a one-page summary leads to the row of a release that has no page yet', async ({ page: owner, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  const plan = async (n: number) => (await clientOf(team).call('specs.releases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: `Week ${n}`, kind: 'release', date: `2027-02-${10 + n}` } }, { idempotencyKey: randomUUID() })).release
  const releases = []
  for (let n = 1; n <= 12; n++) releases.push(await plan(n))
  // the first and the last: one of the two is below what fits on the screen
  for (const { id, name } of [releases[0]!, releases[11]!]) {
    await openShown(owner, team, `${releasesUrl(team)}#release-${id}`, row(owner, name).last())
    const asked = owner.locator(`[data-release-row="${id}"]`)
    await expect(asked).toBeFocused()
    await expect(asked).toBeInViewport({ ratio: 0.9 })
  }
})
