/**
 * RPL-9 (#1045): closing the old system of a parity plan, in the browser, on the local stack (a fresh organisation per
 * test, SPC-16's `specsTeam`): an old shop and a new one, whose plan was started through the API.
 *
 * - **From the empty page to the closed system and back** (every browser the run has): by keyboard from the parity page to the list;
 *   a point is filled in, added and deleted; what another person changed meanwhile stays; a proof as a sentence, a link and a
 *   file, and the second person; work items; closing with a point open needs a reason; the old project then says so on its
 *   pages and in the list, and has nothing to write with; the later dates, and one that is due is ticked off; opened again;
 *   an Editor cannot close, a Viewer has no button; the kill switch; axe on the page and its dialogs; 320 px.
 *
 * - **The pages** while it is switched off: a document that is open says so at once, as the map and Knowledge do; nothing waits for
 *   anybody, and nothing is offered that is refused. Whoever types on for a moment is not taken to another page by their letters (#2554).
 *
 * - **What other systems bring in**: its projects of Jira and its files in Figma are shown with the one button that is not refused, which
 *   removes them, and nothing is added; a source of its knowledge rests, and an Admin still says who reads what was copied; opened again
 *   it all goes on.
 *
 * - **Its code** goes on changing: the evidence of a rule stays as it was on that day, and changes within a minute after the system was opened
 *   again, although nobody pushed.
 *
 * The rights, the limits, the search and the export of a closed project, the reminders and what the agent proposes are
 * tested in platform-api (`parity-closing.integration.ts`, `api.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { commentMention } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { BEGIN_NEW } from './support/new-spec.ts'
import { connectPath, openSource } from './support/knowledge-page.ts'
import { rowOf } from './support/knowledge-shop.ts'
import { chosen, ownFigma } from './support/own-figma.ts'
import { connected, copied, ownJira } from './support/own-jira.ts'
import { editorContent, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const CAL = 'admin@acme.test'
const VIC = 'viewer@acme.test'
const OLD = 'ALT'
const NEW = 'NEU'

async function aPlan(team: SpecsTeam) {
  const client = clientOf(team)
  const old = await createProject(team, { name: 'Alter Laden', key: OLD, visibility: 'private' })
  const shop = await createProject(team, { name: 'Neuer Laden', key: NEW, visibility: 'private' })
  for (const project of [old, shop]) for (const [who, role] of [[ANA, 'editor'], [CAL, 'admin'], [VIC, 'viewer']] as const) await addProjectMember(team, project.id, who, role)
  const plan = await client.call('specs.parity.create', { params: { orgId: team.orgId, projectId: shop.id }, body: { name: 'Alt nach neu', old: { projectId: old.id } } })
  const params = { orgId: team.orgId, projectId: shop.id, planId: plan.id }
  return { client, params, url: `${specsPaths.project(team.orgSlug, NEW)}/parity?plan=${plan.id}&view=closing` }
}
/** What stands at a thing of another system that is not read, as its project can only be read. */
const RESTS = en('specs.automations.state.projectReadOnly')
const dialog = (page: Page) => page.locator('dialog[open]')
const point = (page: Page, name: string) => page.locator('[data-closing-point]').filter({ hasText: name })
const date = (page: Page, name: string) => page.locator('[data-closing-date]').filter({ hasText: name })
const field = (page: Page, key: string) => dialog(page).getByLabel(en(key), { exact: true })
const save = async (page: Page) => {
  await page.locator('[data-closing-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('RPL-9: an old shop is closed with its proofs, its project is only read from then on, a later date is ticked off, and it is opened again; who may what; axe; 320 px; the kill switch', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params, url } = await aPlan(team)
  const [ana, cal, vic] = [ANA, CAL, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]

  // the way in, and nothing there yet
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, NEW)}/parity`, ana.locator('[data-parity-plan]'))
  await ana.locator('[data-parity-view="closing"]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-closing-none]')).toBeVisible()
  await expect(ana).toHaveURL(/view=closing/)
  await expectNoSeriousViolations(ana, { include: 'main' })
  await openShown(vic, team, url, vic.locator('[data-closing-none]'))
  await expect(vic.locator('[data-closing-start]')).toHaveCount(0)

  // the usual points; the other page follows without a reload, and has nothing to press
  await ana.locator('[data-closing-start]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-closing-point]')).toHaveCount(10)
  await expect(ana.locator('[data-closing-of]')).toHaveAttribute('data-closing-of', '10')
  await expect(vic.locator('[data-closing-point]')).toHaveCount(10)
  await expect(vic.locator('[data-closing] button')).toHaveCount(0)
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the list')

  // by keyboard: which data is kept. The form says what is wrong, and goes there
  await point(ana, 'Data that must be kept').locator('[data-closing-edit]').focus()
  await ana.keyboard.press('Enter')
  await expect(field(ana, 'specs.closing.point.name')).toBeFocused()
  await field(ana, 'specs.closing.point.name').fill('Rechnungen ab 2016 📦')
  await field(ana, 'specs.closing.detail.keepYears').fill('zehn')
  await ana.keyboard.press('Enter')
  await expect(ana.getByText(en('specs.closing.point.yearsWrong', { max: 100 })).first()).toBeVisible()
  await expect(field(ana, 'specs.closing.detail.keepYears')).toBeFocused()
  await field(ana, 'specs.closing.detail.keepYears').fill('10')
  await field(ana, 'specs.closing.detail.why').fill('Aufbewahrungspflicht')
  await field(ana, 'specs.closing.point.unknown').fill('Wer das Archiv lesen darf.')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a point')
  // somebody else changes the same point first: nothing is saved over it, and what was typed stays
  const kept = (await client.call('specs.closing.get', { params })).list!.points.find((p) => p.kind === 'data_keep')!
  await client.call('specs.closing.updatePoint', { params: { ...params, pointId: kept.id }, body: { version: kept.version, details: { where: 'Regal 4' } } })
  // the page behind the dialog follows by itself, so the change is made on the point as it is now
  await expect(point(ana, 'Data that must be kept')).toContainText('Regal 4')
  await save(ana)
  const invoices = point(ana, 'Rechnungen ab 2016')
  for (const words of ['10 years', 'Aufbewahrungspflicht', 'Regal 4', 'Wer das Archiv lesen darf.']) await expect(invoices).toContainText(words)

  // a point of one's own, pressed twice, is there once; and it goes after a question
  await ana.locator('[data-closing-add]').click()
  await field(ana, 'specs.closing.point.name').fill('<b>Kassenzettel</b>')
  await field(ana, 'specs.closing.point.kind').selectOption('other')
  await expect(field(ana, 'specs.closing.detail.keepYears')).toHaveCount(0)
  await ana.locator('[data-closing-save]').dblclick()
  await expect(dialog(ana)).toHaveCount(0)
  await expect(point(ana, '<b>Kassenzettel</b>')).toHaveCount(1)
  await point(ana, '<b>Kassenzettel</b>').locator('[data-closing-delete]').click()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-closing-yes="point"]').click()
  await expect(ana.locator('[data-closing-point]')).toHaveCount(10)

  // a proof as a sentence: who gave it is not asked to look at it, somebody else is
  await invoices.locator('[data-closing-prove]').click()
  await ana.locator('[data-closing-save]').click()
  await expect(ana.getByText(en('specs.closing.proof.textMissing'))).toBeVisible()
  await field(ana, 'specs.closing.proof.text').fill('Zwanzig Rechnungen aus dem Archiv gelesen.')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await save(ana)
  await expect(invoices).toHaveAttribute('data-state', 'second')
  await expect(invoices.locator('[data-closing-confirm]')).toHaveCount(0)
  await openShown(cal, team, url, cal.locator('[data-closing-point]').first())
  await point(cal, 'Rechnungen ab 2016').locator('[data-closing-confirm]').click()
  await expect(point(cal, 'Rechnungen ab 2016')).toHaveAttribute('data-state', 'done')
  await expect(invoices).toHaveAttribute('data-state', 'done')

  // a link, and a file; both are done at once, because nobody else has to look at them
  const jobs = point(ana, 'Jobs that run by themselves')
  await jobs.locator('[data-closing-prove]').click()
  await ana.getByRole('radio', { name: en('specs.closing.proof.kindLink') }).check()
  await field(ana, 'specs.closing.proof.link').fill('javascript:alert(1)')
  await ana.locator('[data-closing-save]').click()
  await expect(ana.getByText(en('specs.closing.proof.linkWrong'))).toBeVisible()
  await field(ana, 'specs.closing.proof.link').fill('https://wiki.example.test/jobs')
  await save(ana)
  await expect(jobs).toHaveAttribute('data-state', 'done')
  const monitoring = point(ana, 'Monitoring and backups')
  await monitoring.locator('[data-closing-prove]').click()
  await ana.getByRole('radio', { name: en('specs.closing.proof.kindFile') }).check()
  await field(ana, 'specs.closing.proof.about').fill('Protokoll der Abschaltung')
  await ana.locator('[data-closing-save]').click()
  await expect(ana.getByText(en('specs.closing.proof.fileMissing'))).toBeVisible()
  await expect(ana.locator('[data-closing-choose]')).toBeFocused()
  await ana.locator('[data-closing-file-input]').setInputFiles({ name: 'film.mp4', mimeType: 'video/mp4', buffer: Buffer.from('film') })
  await ana.locator('[data-closing-save]').click()
  await expect(ana.getByText(en('specs.editor.attachments.typeNotAllowed'))).toBeVisible()
  await expect(monitoring).toHaveAttribute('data-state', 'open')
  await ana.locator('[data-closing-file-input]').setInputFiles({ name: 'protokoll.txt', mimeType: 'text/plain', buffer: Buffer.from('Um 8:00 abgeschaltet.\n') })
  await ana.locator('[data-closing-save]').click()
  await expect(dialog(ana)).toHaveCount(0, { timeout: 30_000 })
  await expect(monitoring).toHaveAttribute('data-state', 'done')
  await expect(monitoring.locator('[data-closing-file]')).toHaveText('protokoll.txt')
  await expect(ana.locator('[data-closing-done]')).toHaveAttribute('data-closing-done', '3')

  // work items for what is open
  await ana.locator('[data-closing-items="7"]').click()
  await expect(ana.locator('[data-closing-done-note]')).toContainText('7 work items')
  await expect(ana.locator('[data-closing-items]')).toHaveCount(0)
  await expect(ana.locator('[data-closing-item]')).toHaveCount(7)

  // an Editor cannot close it. An Admin of both projects can, and says why although points are open
  await expect(ana.locator('[data-closing-close]')).toHaveCount(0)
  await expect(ana.getByText(en('specs.closing.close.who'))).toBeVisible()
  await cal.locator('[data-closing-close]').click()
  await expect(cal.locator('[data-closing-open]')).toHaveAttribute('data-closing-open', '7')
  await cal.locator('[data-closing-save]').click()
  await expect(cal.getByText(en('specs.closing.close.reasonMissing'))).toBeVisible()
  await field(cal, 'specs.closing.close.reason').fill('Der Rest folgt im Januar.')
  await field(cal, 'specs.closing.close.day').fill('2026-12-01')
  await expectNoSeriousViolations(cal, { include: 'dialog[open]' })
  await fits(cal, 'the form of closing')
  await save(cal)
  await expect(cal.locator('[data-closing="closed"]')).toBeVisible()
  await expect(cal.locator('[data-closing-reason]')).toContainText('Der Rest folgt im Januar.')
  await expect(ana.locator('[data-closing="closed"]')).toBeVisible()
  // a proof that was missing can still come, and nothing else
  await expect(ana.locator('[data-closing-edit], [data-closing-add], [data-closing-delete]')).toHaveCount(0)
  await expect(ana.locator('[data-closing-prove]')).toHaveCount(7)
  await expectNoSeriousViolations(cal, { include: 'main' })
  await fits(cal, 'the closed list')

  // the old project says so everywhere, and its Editor and its Admin have nothing to write with
  for (const page of [ana, cal]) {
    await openShown(page, team, specsPaths.project(team.orgSlug, OLD), page.locator('[data-switched-off="2026-12-01"]'))
    await expect(page.locator('[data-switched-off]')).toContainText('replaced by Neuer Laden')
    await expect(page.locator(BEGIN_NEW)).toHaveCount(0)
  }
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the note on the closed project')
  await openShown(ana, team, specsPaths.home(team.orgSlug), ana.locator(`[data-project-row="${OLD}"]`))
  await expect(ana.locator(`[data-project-row="${OLD}"] [data-switched-off]`)).toBeVisible()
  await expect(ana.locator(`[data-project-row="${NEW}"] [data-switched-off]`)).toHaveCount(0)
  await openShown(ana, team, specsPaths.project(team.orgSlug, OLD), ana.locator('[data-switched-off]'))
  await ana.locator('[data-switched-off]').getByRole('link', { name: en('specs.closing.note.list') }).click()
  await expect(ana.locator('[data-closing="closed"]')).toBeVisible()

  // the later dates are planned; one more is added, is due, did not work, and then did
  await expect(ana.locator('[data-closing-date]')).toHaveCount(2)
  await expect(date(ana, 'Delete: Rechnungen ab 2016')).toContainText('Dec 1, 2036')
  await client.call('specs.closing.addDate', { params, body: { kind: 'read_sample', name: 'Bänder prüfen', dueOn: '2026-12-02', everyYears: 2, role: 'editor' } })
  const tapes = date(ana, 'Bänder prüfen')
  await expect(tapes).toHaveAttribute('data-state', 'due')
  await tapes.locator('[data-closing-date-done]').click()
  await ana.getByRole('radio', { name: en('specs.closing.date.failed') }).check()
  await ana.locator('[data-closing-save]').click()
  await expect(ana.getByText(en('specs.closing.date.whatMissing'))).toBeVisible()
  await field(ana, 'specs.closing.date.what').fill('Band 3 ist nicht lesbar.')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await save(ana)
  await expect(tapes).toHaveAttribute('data-state', 'due')
  await tapes.locator('[data-closing-date-done]').click()
  await field(ana, 'specs.closing.date.what').fill('Aus der Kopie gelesen.')
  await save(ana)
  await expect(tapes).toHaveAttribute('data-state', 'later')
  await tapes.locator('summary').click()
  await expect(tapes.locator('[data-closing-check]')).toHaveCount(2)
  // by keyboard: another date, whose day and name are asked for
  await ana.locator('[data-closing-add-date]').focus()
  await ana.keyboard.press('Enter')
  await ana.keyboard.press('Enter')
  await expect(ana.getByText(en('specs.closing.date.nameMissing')).first()).toBeVisible()
  await ana.keyboard.type('Vertrag kündigen')
  await field(ana, 'specs.closing.date.kind').selectOption('other')
  await field(ana, 'specs.closing.date.day').fill('2027-03-01')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a date')
  await save(ana)
  await expect(ana.locator('[data-closing-date]')).toHaveCount(4)
  await reloadShown(vic, team, vic.locator('[data-closing-date]').first())
  await expect(vic.locator('[data-closing] button')).toHaveCount(0)
  await fits(vic, 'the later dates')

  // off: everything stays to read and nothing can be changed, but a closed system can be opened again
  try {
    await setFlag('specs.closing', '--deny-org', team.orgSlug)
    await openShown(cal, team, url, cal.locator('[data-closing-off]'))
    await expect(cal.locator('[data-closing-point]')).toHaveCount(10)
    await expect(cal.locator('[data-closing-prove], [data-closing-date-done], [data-closing-add-date]')).toHaveCount(0)
    await cal.locator('[data-closing-reopen]').click()
    await expectNoSeriousViolations(cal, { include: 'dialog[open]' })
    await cal.locator('[data-closing-yes="reopen"]').click()
    await expect(cal.locator('[data-closing="open"]')).toBeVisible()
  } finally {
    await setFlag('specs.closing', '--remove-deny-org', team.orgSlug)
  }
  // the planned dates went, those of people stay; the old project is written in again
  await openShown(ana, team, url, ana.locator('[data-closing="open"]'))
  await expect(ana.locator('[data-closing-date]')).toHaveCount(2)
  await openShown(ana, team, specsPaths.project(team.orgSlug, OLD), ana.locator(BEGIN_NEW).first())
  await expect(ana.locator('[data-switched-off]')).toHaveCount(0)
})

test('an open document says at once that its project can only be read; the map and Knowledge say it too, and nothing waits there or is offered that is refused', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params } = await aPlan(team)
  const orgId = team.orgId
  const old = (await client.call('specs.projects.list', { params: { orgId } })).items.find(({ key }) => key === OLD)!
  const at = { orgId, projectId: old.id }
  const base = specsPaths.project(team.orgSlug, OLD)
  const { page } = team.people[ANA]!
  const doc = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', title: 'Kassa', name: 'kassa' } })
  await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', title: 'Buchhaltung', name: 'buchhaltung', scope: 'service' } })
  await client.call('specs.comments.createThread', { params: { orgId, documentId: doc.id }, body: { anchor: { type: 'document' }, body: `Stimmt das, ${commentMention(userIdOf(team, ANA), 'Ana')}?` } })
  const { file } = await clientOf(team, team.people[ANA]!).call('specs.knowledge.project.createNote', { params: at, body: { name: 'Lager', markdown: '# Lager\n\nEine Kiste je Auftrag.' } })
  const line = page.locator('.project-page-whole > [data-switched-off]')
  const waits = page.getByRole('region', { name: en('specs.project.waits.heading') })

  await openShown(page, team, base, waits.locator('[data-wait]').first())
  await openShown(page, team, `${base}/knowledge/${file.id}`, page.locator('[data-page-bar-menu]'))
  await expect(line).toHaveCount(0)
  await page.locator('[data-page-bar-menu]').click()
  await expect(page.locator('[data-knowledge-keep-private]')).toBeVisible()
  await page.keyboard.press('Escape')

  // it is switched off while the page of a feature is open
  await openShown(page, team, `${base}/features/kassa`, page.locator('[data-spec-editor] [contenteditable="true"]'))
  await client.call('specs.closing.start', { params })
  const close = async () => client.call('specs.closing.close', { params, body: { version: (await client.call('specs.closing.get', { params })).list!.version, on: '2026-12-01', reason: 'Der Rest folgt im Januar.' } })
  await close()
  await expect(line).toContainText('replaced by Neuer Laden')
  await expect(line).toContainText(en('specs.closing.note.readOnly'))
  await expect(page.locator('[data-spec-editor] [contenteditable="true"]')).toHaveCount(0)
  await expect(page.locator('[data-page-alert]')).toHaveCount(0)
  await expectNoSeriousViolations(page, { include: 'main' })
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(line.getByRole('link', { name: en('specs.closing.note.open', { name: 'Neuer Laden' }) })).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  expect((await line.boundingBox())!.height, 'the line leaves a phone its text').toBeLessThan(120)
  await page.setViewportSize({ width: 1280, height: 900 })

  // the map, and a file that the reader alone has opened: they may keep nothing in this project
  await openShown(page, team, `${base}/design`, line)
  await openShown(page, team, `${base}/knowledge/${file.id}`, line)
  await page.locator('[data-page-bar-menu]').click()
  await expect(page.locator('[data-page-bar-entries]')).toBeVisible()
  await expect(page.locator('[data-knowledge-keep-private]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await openShown(page, team, base, waits.locator('[data-waits-none]'))
  await expect(waits).toContainText(en('specs.closing.note.onlyRead'))
  await openShown(page, team, `${base}/waits`, page.locator('[data-waits-none]'))
  await openShown(page, team, `${base}/automations`, page.locator('[data-lines-ask]'))
  await expect(page.locator('[data-lines-ask]')).toHaveText(en('specs.closing.note.onlyRead'))
  // asks for no address that a project which takes no feedback does not have: a refused answer fails the test
  await openShown(page, team, `${base}/feedback/connect`, page.locator('[data-connect-card="ways"]'))

  // opened again it is as before, also on a page that is open
  await openShown(page, team, `${base}/items`, page.locator('[data-switched-off]'))
  await client.call('specs.closing.reopen', { params, body: { version: (await client.call('specs.closing.get', { params })).list!.version } })
  await expect(page.locator('[data-switched-off]')).toHaveCount(0)
  await expect(page.locator('[data-rights-note="more"]')).toContainText(en('specs.project.rights.canChange'))
  await openShown(page, team, base, waits.locator('[data-wait]').first())

  // #2554: it closes again in the middle of a sentence. Nobody takes the letters after it: no G and H that open Home, no "?" that opens the list of the keys
  const text = page.locator('[data-spec-editor] [contenteditable="true"]')
  await openShown(page, team, `${base}/features/kassa`, text)
  // the last letters before it are refused, and the document says so
  team.people[ANA]!.consoleGuard.allow(/status of 403/)
  await text.click()
  await page.keyboard.type('eight ')
  await close()
  await expect(async () => {
    await page.keyboard.type('eight ', { delay: 40 })
    expect(await text.count()).toBe(0)
  }).toPass({ intervals: [0], timeout: 30_000 })
  await page.keyboard.type('eight?')
  await expect(line).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${base}/features/kassa$`))
  await expect(dialog(page)).toHaveCount(0)
})

test('pages that are open while the system is switched off and opened again follow; what somebody keeps for themselves there can only be read', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params } = await aPlan(team)
  const old = (await client.call('specs.projects.list', { params: { orgId: team.orgId } })).items.find(({ key }) => key === OLD)!
  const at = { orgId: team.orgId, projectId: old.id }
  const base = specsPaths.project(team.orgSlug, OLD)
  const [ana, cal] = [team.people[ANA]!.page, team.people[CAL]!.page]
  const mine = clientOf(team, team.people[ANA]!)
  const { area } = await mine.call('specs.knowledge.private.open', { params: at })
  const idea = (await mine.call('specs.knowledge.project.createNote', { params: { ...at, projectId: area.id }, body: { name: 'Idee', markdown: '# Idee\n\nEin Korb für zwei.' } })).file
  const shared = (await mine.call('specs.knowledge.project.createNote', { params: at, body: { name: 'Lager', markdown: '# Lager\n\nEine Kiste je Auftrag.' } })).file
  const own = rowOf(ana, 'Idee')
  const add = ana.getByRole('button', { name: en('specs.knowledge.tree.add.label'), exact: true })
  const connect = cal.locator('[data-knowledge-systems-connect]')
  const menu = async (entry: string) => {
    await ana.locator('[data-page-bar-menu]').click()
    await expect(ana.locator('[data-page-bar-entries]')).toBeVisible()
    const found = await ana.locator('[data-page-bar-entries]').getByText(en(entry), { exact: true }).count()
    await ana.keyboard.press('Escape')
    return found
  }
  const version = async () => (await client.call('specs.closing.get', { params })).list!.version
  await client.call('specs.closing.start', { params })

  await openShown(ana, team, `${base}/knowledge`, own)
  await openShown(cal, team, `${base}/knowledge`, connect)
  await expect(add).toBeVisible()
  await expect(own.locator('.tree-menu')).toHaveCount(1)
  expect(await menu('specs.knowledge.pages.deleted.title')).toBe(1)
  await client.call('specs.closing.close', { params, body: { version: await version(), on: '2026-12-01', reason: 'Der Rest folgt im Januar.' } })
  await expect(ana.locator('[data-switched-off]')).toHaveCount(1)
  await expect(add).toHaveCount(0)
  await expect(connect).toHaveCount(0)
  await expect(own).toBeVisible()
  // what was deleted there is brought back by nobody, so nobody is led to it: the service refuses it, and the page blamed the reader's role
  expect(await menu('specs.knowledge.pages.deleted.title')).toBe(0)
  await openShown(ana, team, `${base}/knowledge?show=deleted`, ana.locator('#main').getByText(en('specs.closing.note.onlyRead'), { exact: true }))

  // their own page and folder are read there, and nobody copies one of the project for themselves
  await openShown(ana, team, `${base}/knowledge/${idea.id}`, ana.getByText('Ein Korb für zwei.'))
  for (const entry of ['specs.knowledge.folders.rename', 'specs.knowledge.folders.move', 'specs.knowledge.delete']) expect(await menu(entry), entry).toBe(0)
  await expect(own.locator('.tree-menu')).toHaveCount(0)
  await openShown(ana, team, `${base}/knowledge/${shared.id}`, ana.getByText('Eine Kiste je Auftrag.'))
  expect(await menu('specs.knowledge.private.copy')).toBe(0)

  // the setting of Figma, and what people send, on pages that stay open
  const ready = cal.locator('[data-figma-ready-only]')
  await openShown(cal, team, `${base}/settings/figma`, ready)
  await expect(ready).toBeDisabled()
  await client.call('specs.closing.reopen', { params, body: { version: await version() } })
  await expect(ready).toBeEnabled()
  await expect.poll(() => menu('specs.knowledge.private.copy')).toBe(1)
  // the same for a role that changes: where pages are published to is an Admin's to say
  const places = ana.locator('#main').getByRole('link', { name: en('specs.publishing.settings.openConnections') })
  await addProjectMember(team, old.id, ANA, 'admin')
  await openShown(ana, team, `${base}/settings/publishing`, places)
  await addProjectMember(team, old.id, ANA, 'editor')
  await expect(places).toHaveCount(0)
  await addProjectMember(team, old.id, ANA, 'admin')
  await expect(places).toHaveCount(1)
  await openShown(cal, team, `${base}/feedback/connect`, cal.locator('[data-connect-way="form"]').getByText(en('specs.feedback.connect.ways.off'), { exact: true }))
  await client.call('specs.closing.close', { params, body: { version: await version(), on: '2026-12-01', reason: 'Der Rest folgt im Januar.' } })
  await expect(cal.locator('[data-connect-way="form"]').getByText(en('specs.feedback.connect.ways.off'), { exact: true })).toHaveCount(0)
})

test('the tickets and the files in Figma of a closed project are shown, none is added or read, and each can be removed', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params } = await aPlan(team)
  const orgId = team.orgId
  const old = (await client.call('specs.projects.list', { params: { orgId } })).items.find(({ key }) => key === OLD)!
  const settings = (tab: string) => `${specsPaths.project(team.orgSlug, OLD)}/settings/${tab}`
  const jira = await ownJira(3)
  const figma = await ownFigma()
  const tracker = await copied(team, old.id, await connected(team, jira), jira, 3)
  const [page, ana] = [team.owner.page, team.people[ANA]!.page]
  const trackerButtons = (of: Page) => of.locator('[data-tracker-action]').evaluateAll((all) => all.map((one) => one.getAttribute('data-tracker-action')))
  const fileButtons = (of: Page) => of.locator('[data-figma-action]').evaluateAll((all) => all.map((one) => one.getAttribute('data-figma-action')))

  await client.call('specs.closing.start', { params })
  const version = async () => (await client.call('specs.closing.get', { params })).list!.version
  const close = async () => client.call('specs.closing.close', { params, body: { version: await version(), on: '2026-12-01', reason: 'Der Rest folgt im Januar.' } })
  await close()
  // nothing is chosen in Figma yet: nobody is told to ask somebody who could not do it either
  await openShown(page, team, settings('figma'), page.locator('[data-figma-none]'))
  await expect(page.locator('[data-figma-none]')).toHaveText(en('specs.figma.none'))
  await expect(page.locator('[data-figma-add]')).toHaveCount(0)
  await client.call('specs.closing.reopen', { params, body: { version: await version() } })
  await expect(page.locator('[data-switched-off]')).toHaveCount(0)
  await expect(page.locator('[data-figma-add]')).toBeVisible()
  await chosen(team, old.id, figma)
  await close()

  for (const [who, buttons] of [[page, ['remove']], [ana, []]] as const) {
    await openShown(who, team, settings('tickets'), who.locator(`[data-tracker-key="${jira.key}"]`))
    await expect(who.locator('[data-tracker-add], [data-trackers-where]')).toHaveCount(0)
    // what the last reading did is not how it is now
    await expect(who.locator('[data-tracker-status]')).toHaveText(RESTS)
    expect(await trackerButtons(who)).toEqual([...buttons])
    await openShown(who, team, settings('figma'), who.locator('[data-figma-file]'))
    await expect(who.locator('[data-figma-add]')).toHaveCount(0)
    await expect(who.locator('[data-figma-file]')).toContainText(RESTS)
    expect(await fileButtons(who)).toEqual([...buttons])
  }
  await expectNoSeriousViolations(page, { include: 'main' })
  // how the tickets follow is there to read, without a button and without the advice to ask somebody
  for (const view of ['sync', 'mapping']) {
    await openShown(page, team, `${settings('tickets')}?${view}=${tracker}`, page.locator(view === 'sync' ? '[data-sync-on]:not([data-sync-on=""])' : '[data-mapping-saved]:not([data-mapping-saved=""])'))
    await expect(page.locator('[data-switched-off]').first()).toBeVisible()
    await expect(page.locator('main')).not.toContainText(en(`specs.trackers.${view}.readOnly`, { tracker: 'Jira' }))
  }

  await openShown(page, team, settings('tickets'), page.locator('[data-tracker-action="remove"]'))
  await page.locator('[data-tracker-action="remove"]').click()
  await dialog(page).locator('[data-tracker-copy="delete"]').check()
  await dialog(page).locator('[data-tracker-remove]').click()
  await expect(page.locator('[data-trackers-none]')).toHaveText(en('specs.trackers.none'))
  await expect(page.locator('[data-trackers-where]')).toHaveCount(0)

  // opened again: what was left goes on, and another one can be connected
  await client.call('specs.closing.reopen', { params, body: { version: await version() } })
  await expect(page.locator('[data-trackers-where]')).toBeVisible()
  await openShown(page, team, settings('figma'), page.locator('[data-figma-file]'))
  await expect(page.locator('[data-figma-add]')).toBeVisible()
  expect((await fileButtons(page)).sort()).toEqual(['ask', 'remove'])
})

test('a connected source of a closed project rests: it is not read, and who reads its copies can still be said', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params } = await aPlan(team)
  const tag = randomUUID().slice(0, 8)
  const [key, name] = [`C${tag.toUpperCase()}`, `Handbuch ${tag}`]
  for (const [command, body] of [['space', { name }], ['page', { title: `Kasse ${tag}`, body: '<p>Am Abend wird die Kasse gezählt.</p>' }]] as const) {
    const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify({ product: 'cloud', space: key, ...body }) })
    if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  }
  await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name: 'Wiki', address: 'https://fabrikam.atlassian.net/wiki', credential: { token: 'made-up-confluence-cloud-token' }, places: [] } })
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
  const knowledge = `${specsPaths.project(team.orgSlug, OLD)}/knowledge`
  const [page, ana] = [team.owner.page, team.people[ANA]!.page]
  const source = (of: Page) => of.locator('[data-knowledge-connected]')
  const buttons = (of: Page) => source(of).locator('button').evaluateAll((all) => all.map((one) => (one.getAttribute('aria-label') ?? one.textContent ?? '').trim()))

  await openShown(page, team, connectPath(knowledge), page.locator('[data-knowledge-connect]'))
  await page.locator('[data-knowledge-connect]').click()
  await page.locator('[data-place-picker="space"]').getByRole('searchbox').fill(key)
  await page.locator('[data-place-picker="space"]').getByLabel(name).check()
  await page.locator('[data-choose-count]').click()
  await expect(page.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
  await page.locator('[data-choose-start]').click()
  await expect(source(page)).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })
  const before = await buttons(page)

  await client.call('specs.closing.start', { params })
  const version = async () => (await client.call('specs.closing.get', { params })).list!.version
  await client.call('specs.closing.close', { params, body: { version: await version(), on: '2026-12-01', reason: 'Der Rest folgt im Januar.' } })

  for (const who of [page, ana]) {
    await openSource(who, team, knowledge, name)
    await expect(source(who).locator('[data-knowledge-connected-status]')).toHaveText(RESTS)
    // who reads what was copied, and which files nobody reads: the rights are still asked at the source
    expect(await buttons(who)).toEqual(who === page ? [en('specs.knowledge.readers.row.changeOf', { source: name }), expect.stringContaining('nobody can read')] : [])
  }
  await expectNoSeriousViolations(page)
  await openShown(page, team, connectPath(knowledge), page.getByText(en('specs.closing.note.onlyRead')).first())
  await expect(page.locator('[data-knowledge-connect]')).toHaveCount(0)
  await openShown(page, team, knowledge, page.locator('[data-knowledge-home]'))
  await expect(page.getByText(RESTS).first()).toBeVisible()

  await client.call('specs.closing.reopen', { params, body: { version: await version() } })
  await openSource(page, team, knowledge, name)
  await expect(source(page).locator('[data-knowledge-connected-status]')).not.toHaveText(RESTS)
  expect(await buttons(page)).toEqual(before)
})

test('#2546: the code of a closed project goes on changing and its rules stay; opened again, they say so although nobody pushes', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params } = await aPlan(team)
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const { id: gitRepositoryId, fullName: repo } = repositories[0]!
  const file = 'src/kasse/limit.ts'
  const code = (limit: number) => `export const limit = ${limit}\n`
  const push = async (limit: number, message: string) => {
    const commit = await fakeGithub.pushCommit(repo, { [file]: code(limit) }, message)
    expect((await fakeGithub.sendWebhook('push', undefined, { repo })).status).toBeLessThan(300)
    return commit
  }
  await push(500, 'Kasse')
  const projects = (await client.call('specs.projects.list', { params: { orgId }, query: {} })).items
  /** The same rule in both projects, with the same line of the same repository. */
  const both = await Promise.all([OLD, NEW].map(async (key) => {
    const projectId = projects.find((one) => one.key === key)!.id
    await client.call('specs.repositories.connect', { params: { orgId, projectId }, body: { gitRepositoryId } })
    const feature = await client.call('specs.projectDocs.create', { params: { orgId, projectId }, body: { kind: 'feature', name: 'kasse', title: 'Kasse' } })
    await seedDocument(team, feature.id, '# Kasse\n\n## Requirements\n\n- REQ-KAS-001: Refunds over 500 euros need a second person.\n')
    await client.call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-KAS-001', target: { kind: 'code', path: file, lineFrom: 1, lineTo: 1 } } }, { idempotencyKey: randomUUID() })
    return { url: `${specsPaths.project(team.orgSlug, key)}/features/kasse`, state: async () => (await client.call('specs.sources.list', { params: { orgId, documentId: feature.id }, query: {} })).items.map((one) => one.code?.state) }
  }))
  const [old, shop] = [both[0]!, both[1]!]
  expect([await old.state(), await shop.state()]).toEqual([['checked'], ['checked']])

  await client.call('specs.closing.start', { params })
  const version = async () => (await client.call('specs.closing.get', { params })).list!.version
  await client.call('specs.closing.close', { params, body: { version: await version(), on: '2026-12-01', reason: 'Der Rest folgt im Januar.' } })
  await push(300, 'Andere Grenze')
  // the project of the new system hears of it, and the closed one does not
  await expect.poll(shop.state, { timeout: 60_000 }).toEqual(['changed'])
  expect(await old.state()).toEqual(['checked'])
  const ana = team.people[ANA]!.page
  const mark = editorContent(ana).locator('[data-source-mark="REQ-KAS-001"]')
  await openShown(ana, team, old.url, ana.locator('[data-switched-off]'))
  await expect(mark).toHaveAccessibleName('1 source: Requirement REQ-KAS-001')

  await client.call('specs.closing.reopen', { params, body: { version: await version() } })
  await expect.poll(old.state, { timeout: 90_000 }).toEqual(['changed'])
  await openShown(ana, team, old.url, mark)
  await expect(mark).toHaveAccessibleName('1 source: Requirement REQ-KAS-001. 1 to check')
  await expect(ana.locator('[data-switched-off]')).toHaveCount(0)
})
