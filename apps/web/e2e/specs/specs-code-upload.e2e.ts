/**
 * RPO-17: code that is on no Git host, uploaded as an archive, on the local stack (the platform takes the parts, its worker
 * reads the archive and makes the repository, and object storage keeps both).
 *
 * - An Admin fills the form of **Upload code** by keyboard: the names and the day are there already, a field that is wrong
 *   says so and takes the focus. The code becomes a repository of the project that says it is read only: its files open with
 *   the lines of the address marked, a value that looks like a key is hidden, what was left out is listed with its reason.
 *   The second archive is the next version, and the page says what changed between the two, also when they are chosen the
 *   other way round. An Editor and a Viewer read it all and change nothing; the Editor may take it into a workspace.
 * - An archive that would write outside of its folder, one with a link out of it, one that grows without end, one with a
 *   password and one that is none are refused, each with its reason and the file it is about; one that was stopped leaves
 *   nothing, and a refused next version leaves the one before.
 * - With `specs.code_uploads` off, what is there can be read and deleted. Another project, another organisation, code that
 *   is gone: not found.
 * - In a cloud workspace made of it, a coding thread changes the copy, and its push and its pull request are refused with
 *   the reason (this one needs runner containers).
 * axe finds nothing serious, and nothing scrolls sideways at 320 px.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { READ_ONLY_COPY_REASON } from '../../../../packages/shared/src/threads/pull-requests.ts'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts, type FakeResponder } from '../../../electron/e2e/support/fake-llm-server.ts'
import { gzipped, tarOf, zipOf, type TarFile } from '../../../platform-api/src/testing/archives.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { startScriptedModel } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, cardState, SHOW_BRANCH, startThreadsWithoutAsking, threadBranchIn, threadCard } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { deleteWorkspaces, trustAndOpen } from '../support/workspace.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const READ = { timeout: 60_000 }

/** Looks like a key of a service, and is none. */
const SECRET = `sk-ant-${'api03'}-${'Zq8Rt2Lm'.repeat(6)}`
const LIMIT = 'public class Orders {\n  // orders above the limit wait for a manager\n  static final int LIMIT = 5000;\n}\n'
const FIRST = [
  { name: 'shop/src/Orders.java', content: LIMIT },
  { name: 'shop/src/Mail.java', content: `class Mail {\n  String key = "${SECRET}";\n}\n` },
  { name: 'shop/src/Old.java', content: 'class Old {}\n' },
  { name: 'shop/docs/заказы 🛒.md', content: '# Orders\n' },
  { name: 'shop/logo.png', content: new Uint8Array([137, 80, 78, 71, 0, 1, 2, 3]) },
  { name: 'shop/.svn/entries', content: '12\n' },
]
const SECOND = [
  { name: 'shop/src/Orders.java', content: LIMIT.replace('5000', '7000') },
  FIRST[1]!,
  FIRST[3]!,
  FIRST[4]!,
  { name: 'shop/src/Refunds.java', content: 'class Refunds {}\n' },
]

interface Picked {
  name: string
  mimeType: string
  buffer: Buffer
}
const zip = (name: string, files: Parameters<typeof zipOf>[0]): Picked => ({ name, mimeType: 'application/zip', buffer: Buffer.from(zipOf(files)) })
const tar = (name: string, files: readonly TarFile[]): Picked => ({ name, mimeType: 'application/gzip', buffer: Buffer.from(gzipped(tarOf(files))) })

const settings = (page: Page) => page.locator('[data-uploads]')
const row = (page: Page) => settings(page).locator('[data-upload]')
const form = (page: Page) => page.getByRole('dialog')
const newCode = (page: Page) => settings(page).getByRole('button', { name: en('specs.uploads.upload'), exact: true })
const list = (page: Page, name: string) => page.locator(`[data-database-list="${name}"]`)
const codePage = (page: Page) => page.locator('[data-upload-page]')
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`
const openSettings = (page: Page, team: SpecsTeam, key: string) => openShown(page, team, specsPaths.settings(team.orgSlug, key, 'repositories'), settings(page))

/** Opens the form with `button`, picks `file` and sends it. */
async function upload(page: Page, button: ReturnType<Page['locator']>, file: Picked, values: { name?: string; named?: string; dated?: string } = {}): Promise<void> {
  await button.click()
  await form(page).locator('[data-upload-file]').setInputFiles(file)
  for (const [field, value] of Object.entries(values)) await form(page).locator(`[data-upload-${field}]`).fill(value)
  await form(page).locator('[data-upload-send]').click()
  await expect(form(page)).toHaveCount(0)
}

test('an archive becomes read-only code of the project, the next one its next version, and the two are compared', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'UPL', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')

  // ── the form, by keyboard ──
  await openSettings(page, team, 'UPL')
  await expect(settings(page)).toHaveAttribute('data-uploads', '0')
  await newCode(page).focus()
  await page.keyboard.press('Enter')
  await expect(form(page)).toBeVisible()
  await expect(form(page).locator('[data-upload-file]')).toBeFocused()
  // sent without a file: it says so, and the focus is where the change has to be
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(form(page).locator('[data-upload-file-error]')).toHaveText(en('specs.uploads.form.fileRequired'))
  await expect(form(page).locator('[data-upload-file]')).toBeFocused()
  await expect(form(page).getByText(en('specs.uploads.form.nameRequired')).first()).toBeVisible()
  await expectNoSeriousViolations(page)
  await form(page).locator('[data-upload-file]').setInputFiles(zip('Shop 4.1.zip', FIRST))
  await expect(form(page).locator('[data-upload-file-error]')).toHaveCount(0)
  await expect(form(page).locator('[data-upload-name]')).toHaveValue('Shop 4.1')
  await expect(form(page).locator('[data-upload-named]')).toHaveValue('Shop 4.1')
  await form(page).locator('[data-upload-name]').fill('Shop')
  // The chooser is opened again and closed without a file, or the same one is picked: the browser says so with an
  // event that bubbles to the dialog, which stays as it is
  await form(page).locator('[data-upload-file]').dispatchEvent('cancel', { bubbles: true })
  await expect(form(page).locator('[data-upload-name]')).toHaveValue('Shop')
  await form(page).locator('[data-upload-named]').fill('4.1')
  await form(page).locator('[data-upload-dated]').fill('2026-01-15')
  await page.screenshot({ path: test.info().outputPath('form.png') })
  await form(page).locator('[data-upload-dated]').press('Enter')
  await expect(form(page)).toHaveCount(0)
  await expect(row(page)).toHaveCount(1)
  await expect(row(page).locator('[data-upload-version="1"]')).toBeVisible(READ)
  await expect(row(page).locator('[data-upload-version="1"]')).toContainText('4.1')
  await expect(row(page).locator('[data-upload-state], [data-upload-failure]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await settings(page).screenshot({ path: test.info().outputPath('settings.png') })

  // ── its page: what it is, what was left out ──
  await row(page).getByRole('link').click()
  await expect(codePage(page).locator('[data-upload-details="1"]')).toBeVisible()
  const { pathname } = new URL(page.url())
  await expect(page.locator('[data-upload-full-name]')).toHaveText('upload/Shop')
  await expect(codePage(page)).toContainText(en('specs.uploads.readOnly'))
  await expect(page.locator('[data-upload-tag]')).toHaveText('upload-1')
  await expect(page.locator('[data-upload-folder]')).toHaveText('shop')
  await expect(list(page, 'left-out')).toHaveAttribute('data-database-total', '1')
  await expect(list(page, 'left-out')).toContainText(en('specs.uploads.leftOut.system'))
  await expect(page.locator('[data-upload-changes]')).toHaveCount(0)
  await expect(list(page, 'files')).toHaveAttribute('data-database-total', '5')
  await list(page, 'files').getByRole('button', { expanded: false }).click()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('first-version.png'), fullPage: true })

  // ── its files: marked lines, a hidden value, no text ──
  await list(page, 'files').getByRole('link', { name: 'src/Orders.java' }).click()
  await expect(page.locator('[data-database-code]')).toHaveText(LIMIT)
  const first = new URL(page.url()).searchParams.get('commit')!
  await page.goto(`${page.url()}#L2-L3`)
  await expect(page.locator('[data-database-marked="2-3"]')).toBeVisible()
  await reloadShown(page, team, page.locator('[data-database-marked="2-3"]'))
  await expectNoSeriousViolations(page)
  await page.getByRole('link', { name: en('specs.uploads.back') }).click()
  await list(page, 'files').getByRole('button', { expanded: false }).click()
  await list(page, 'files').getByRole('link', { name: 'src/Mail.java' }).click()
  await expect(page.locator('[data-database-code]')).toContainText('[REDACTED]')
  expect(await page.content()).not.toContain(SECRET)
  await openShown(page, team, `${pathname}?file=logo.png`, page.locator('[data-database-binary]'))
  await openShown(page, team, `${pathname}?file=${encodeURIComponent('docs/заказы 🛒.md')}`, page.locator('[data-database-code]'))

  // ── the next version, from its page ──
  await page.getByRole('link', { name: en('specs.uploads.back') }).click()
  await upload(page, codePage(page).locator('[data-upload-open]'), tar('shop.tar.gz', SECOND.map((f) => ({ name: f.name, content: f.content }))), { named: '4.2', dated: '2026-02-01' })
  await expect(codePage(page).locator('[data-upload-details="2"]')).toBeVisible(READ)
  await expect(page.locator('[data-upload-changes]')).toHaveAttribute('data-upload-changes', '1/1/1')
  for (const [name, path] of [['added', 'src/Refunds.java'], ['changed', 'src/Orders.java'], ['removed', 'src/Old.java']] as const) await expect(list(page, name).getByRole('link')).toHaveText(path)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('second-version.png'), fullPage: true })
  // the other way round is the same comparison, and the address keeps what was chosen
  await openShown(page, team, `${pathname}?from=2&to=1`, page.locator('[data-upload-changes="1/1/1"]'))
  await expect(page.locator('[data-upload-select="from"]')).toHaveValue('1')
  await list(page, 'changed').getByRole('link').click()
  await expect(page.locator('[data-database-change="removed"]')).toContainText('LIMIT = 5000')
  await expect(page.locator('[data-database-change="added"]')).toContainText('LIMIT = 7000')
  await page.goBack()
  await list(page, 'removed').getByRole('link').click()
  await expect(page.locator('[data-database-code]')).toHaveText('class Old {}\n')
  await openShown(page, team, pathname, codePage(page))
  await page.locator('[data-upload-select="version"]').selectOption('1')
  await expect(codePage(page).locator('[data-upload-details="1"]')).toBeVisible()
  expect(new URL(page.url()).search).toBe('?version=1')

  // ── everybody who reads the project reads it, and nobody else changes it ──
  const [viewer, editor] = [team.people[VIEWER]!.page, team.people[EDITOR]!.page]
  for (const who of [viewer, editor]) {
    await openShown(who, team, `${designPage(team, 'UPL')}?view=text`, who.locator('[data-uploads-panel="1"]'))
    await who.locator('[data-uploads-panel]').getByRole('link', { name: 'Shop' }).click()
    await expect(who.locator('[data-upload-details="2"]')).toBeVisible()
    await expect(who.locator('[data-upload-open], [data-upload-delete]')).toHaveCount(0)
  }
  // an address of version 1 stays what it was
  await openShown(viewer, team, `${pathname}?file=src%2FOrders.java&commit=${first}#L3`, viewer.locator('[data-database-marked="3-3"]'))
  await expect(viewer.locator('[data-database-code]')).toContainText('LIMIT = 5000')
  await expect(viewer.locator('[data-upload-workspace]')).toHaveCount(0)

  // ── the Editor takes it into a workspace: chosen already, also without a Git host ──
  await editor.locator('[data-upload-workspace]').click()
  await expect(editor.locator('[data-uploaded-code-item="upload/Shop"] input')).toBeChecked()
  await expect(editor.locator('[data-chosen]')).toContainText('upload/Shop')
  await expect(editor.getByLabel(en('cloud.newWorkspace.name.label'))).toHaveValue('Shop')
  await expectNoSeriousViolations(editor)
  await editor.screenshot({ path: test.info().outputPath('new-workspace.png'), fullPage: true })

  // ── a release stands for a version of it ──
  const release = page.locator('[data-release-repository]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'UPL')}/releases`, page.locator('[data-release-new]'))
  await page.locator('[data-release-new]').click()
  await release.getByRole('checkbox', { name: 'Shop' }).check()
  await expect(release.locator('[data-release-upload-version]')).toHaveValue('upload-2')
  await release.locator('[data-release-upload-version]').selectOption('upload-1')
  await page.locator('[data-release-name-input]').fill('4.1')
  await expectNoSeriousViolations(page)
  await page.locator('[data-release-plan]').click()
  await expect(form(page)).toHaveCount(0)
  const { items } = await clientOf(team).call('specs.releases.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  expect(items[0]!.repositories).toMatchObject([{ refType: 'tag', ref: 'upload-1' }])

  // ── 320 px ──
  await page.setViewportSize({ width: 320, height: 800 })
  for (const [url, shown] of [
    [`${designPage(team, 'UPL')}?view=text`, page.locator('[data-uploads-panel]')],
    [pathname, page.locator('[data-upload-changes]')],
    [`${pathname}?file=src%2FOrders.java`, page.locator('[data-database-code]')],
    [`/o/${team.orgSlug}/agents/new?repository=upload%2FShop`, page.locator('[data-chosen]')],
    [specsPaths.settings(team.orgSlug, 'UPL', 'repositories'), row(page)],
  ] as const) {
    await openShown(page, team, url, shown)
    expect([url, await fits(page)]).toEqual([url, true])
  }
  await row(page).locator('[data-upload-open]').click()
  await expect(form(page)).toBeVisible()
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('form-320.png') })
})

test('an archive that is not safe or not readable is refused with its reason, and what is there stays', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Wrong archives', key: 'UPF', visibility: 'organisation' })
  await openSettings(page, team, 'UPF')

  // refused before anything is sent: another type, an empty file, no name, two lines in a name, a day that is none
  await newCode(page).click()
  const file = form(page).locator('[data-upload-file]')
  for (const [picked, key] of [[{ name: 'shop.rar', mimeType: 'application/octet-stream', buffer: Buffer.from('x') }, 'specs.uploads.pick.type'], [{ name: 'shop.zip', mimeType: 'application/zip', buffer: Buffer.alloc(0) }, 'specs.uploads.pick.empty']] as const) {
    await file.setInputFiles(picked)
    await expect(form(page).locator('[data-upload-file-error]')).toHaveText(en(key))
    await form(page).locator('[data-upload-send]').click()
    await expect(form(page)).toBeVisible()
  }
  await file.setInputFiles(zip('shop.zip', FIRST))
  await form(page).locator('[data-upload-name]').fill('x'.repeat(201))
  await form(page).locator('[data-upload-named]').fill('   ')
  await form(page).locator('[data-upload-dated]').fill('')
  await form(page).locator('[data-upload-send]').click()
  for (const field of ['name', 'named', 'dated']) await expect(form(page).locator(`[data-upload-${field}]`)).toHaveAttribute('aria-invalid', 'true')
  await expect(form(page).locator('[data-upload-name]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(newCode(page)).toBeFocused()
  await expect(row(page)).toHaveCount(0)

  // stopped on its way: the platform never answers a part
  await page.route(/\/code-imports\/[^/]+\/versions\/\d+\/parts\/\d+/, () => undefined)
  await upload(page, newCode(page), zip('stopped.zip', FIRST))
  await expect(settings(page).locator('[data-upload-progress]')).toBeVisible()
  await expect(settings(page).locator('[data-upload-state], [data-upload-failure]')).toHaveCount(0)
  await settings(page).locator('[data-upload-stop]').click()
  await expect(newCode(page)).toBeFocused()
  await expect(row(page)).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  // and before the platform's answer that there is new code: what it made by then goes again too
  await page.route(/\/spec-projects\/[^/]+\/code-uploads$/, async (route) => {
    const answer = await route.fetch()
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await route.fulfill({ response: answer }).catch(() => undefined)
  })
  await upload(page, newCode(page), zip('early.zip', FIRST))
  await settings(page).locator('[data-upload-stop]').click()
  await expect(newCode(page)).toBeFocused()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await openSettings(page, team, 'UPF')
  await expect(newCode(page)).toBeVisible()
  await expect(row(page)).toHaveCount(0)

  // a folder of its own for each: what is wrong, and which file it is about
  await upload(page, newCode(page), zip('outside.zip', [{ name: 'src/a.txt', content: 'a' }, { name: '../../etc/<b>cron</b>', content: 'x' }]), { name: '<b>Shop</b> 注文' })
  const failed = (reason: string) => row(page).locator(`[data-upload-failure="${reason}"]`)
  await expect(failed('path_outside')).toBeVisible(READ)
  await expect(row(page).locator('[data-upload-failed-path]')).toHaveText('../../etc/<b>cron</b>')
  await expect(row(page).getByRole('link')).toHaveText('<b>Shop</b> 注文')
  await expectNoSeriousViolations(page)
  await settings(page).screenshot({ path: test.info().outputPath('refused.png') })
  const again = row(page).locator('[data-upload-open]')
  await upload(page, again, tar('link.tgz', [{ name: 'src/a.txt', content: 'a' }, { name: 'src/passwd', type: '2', link: '../../../etc/passwd' }]))
  await expect(failed('link_outside')).toBeVisible(READ)
  await expect(row(page).locator('[data-upload-failed-path]')).toHaveText('src/passwd')
  await upload(page, again, zip('grows.zip', [{ name: 'src/zeros.bin', content: new Uint8Array(40_000_000) }]))
  await expect(failed('too_compressed')).toBeVisible(READ)
  await upload(page, again, zip('locked.zip', [{ name: 'src/a.txt', content: 'a', flags: 1 }]))
  await expect(failed('encrypted')).toBeVisible(READ)
  await upload(page, again, { name: 'text.zip', mimeType: 'application/zip', buffer: Buffer.from('this is a letter, not an archive\n'.repeat(20)) })
  await expect(failed('not_an_archive')).toBeVisible(READ)
  // nothing of them is code of the project
  await openShown(page, team, `${designPage(team, 'UPF')}?view=text`, page.locator('main h1, main h2').first())
  await expect(page.locator('[data-uploads-panel]')).toHaveCount(0)

  // the same row takes a right one; then a bad next version leaves it
  await openSettings(page, team, 'UPF')
  await upload(page, again, zip('shop.zip', FIRST))
  await expect(row(page).locator('[data-upload-version="1"]')).toBeVisible(READ)
  const whole = zip('cut.zip', FIRST)
  await upload(page, again, { ...whole, buffer: whole.buffer.subarray(0, -30) })
  await expect(row(page).locator('[data-upload-failure]')).toBeVisible(READ)
  await expect(row(page).locator('[data-upload-failure]')).toContainText(en('specs.uploads.state.kept', { version: 1 }))
  await expect(row(page).locator('[data-upload-version="1"]')).toBeVisible()

  // the network goes away at the end: the reason stays beside the code, and the row takes the file again
  consoleGuard.allow(/ERR_INTERNET_DISCONNECTED/)
  await page.route(/\/versions\/\d+\/complete$/, (route) => route.abort('internetdisconnected'))
  await upload(page, again, zip('shop.zip', SECOND), { named: 'late' })
  await expect(row(page).locator('[data-upload-problem]')).toHaveText(en('specs.project.errors.offline'))
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('failure-320.png'), fullPage: true })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await upload(page, again, zip('shop.zip', SECOND), { named: 'late' })
  await expect(row(page).locator('[data-upload-problem]')).toHaveCount(0)
  await expect(row(page).locator('[data-upload-version="2"]')).toBeVisible(READ)
})

test('switched off, of another project or organisation, deleted in another tab, deleted', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'UPS', visibility: 'private' })
  await createProject(team, { name: 'Other', key: 'UPO', visibility: 'organisation' })
  await openSettings(page, team, 'UPS')
  await upload(page, newCode(page), zip('shop.zip', FIRST), { name: 'Shop' })
  await expect(row(page).locator('[data-upload-version="1"]')).toBeVisible(READ)
  await row(page).getByRole('link').click()
  await expect(page.locator('[data-upload-details="1"]')).toBeVisible()
  const { pathname } = new URL(page.url())
  const missing = (who: Page) => who.getByRole('heading', { name: en('web.shell.notFound.title') })

  // the private project's code, for somebody who is not in it; then as a member of it
  const viewer = team.people[VIEWER]!
  viewer.consoleGuard.allow(/404/)
  await openShown(viewer.page, team, pathname, missing(viewer.page))
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await openShown(viewer.page, team, pathname, viewer.page.locator('[data-upload-details="1"]'))
  // under another project, as an imported database, and files it does not have
  consoleGuard.allow(/404/)
  await openShown(page, team, pathname.replace('/UPS/', '/UPO/'), missing(page))
  await openShown(page, team, pathname.replace('/upload/', '/database/'), missing(page))
  for (const none of ['src/None.java', '../../../etc/passwd']) await openShown(page, team, `${pathname}?file=${encodeURIComponent(none)}`, page.locator('[data-database-file-gone]'))

  try {
    await setFlag('specs.code_uploads', '--deny-org', team.orgSlug)
    await openShown(page, team, pathname, page.locator('[data-import-off]'))
    await expect(page.locator('[data-upload-open], [data-upload-workspace]')).toHaveCount(0)
    await expect(page.locator('[data-upload-details="1"]')).toBeVisible()
    await openSettings(page, team, 'UPS')
    await expect(settings(page).locator('[data-import-off]')).toBeVisible()
    await expect(settings(page).locator('[data-upload-open]')).toHaveCount(0)
    // a project without uploaded code has no section then, and a new workspace offers none
    await openShown(page, team, specsPaths.settings(team.orgSlug, 'UPO', 'repositories'), page.getByRole('tab', { selected: true }).or(page.locator('[aria-current="page"]')).first())
    await expect(settings(page)).toHaveCount(0)
    await openShown(page, team, `/o/${team.orgSlug}/agents/new?repository=upload%2FShop`, page.locator('[data-step="repositories"]'))
    await expect(page.locator('[data-uploaded-code]')).toHaveCount(0)
  } finally {
    await setFlag('specs.code_uploads', '--remove-deny-org', team.orgSlug)
  }

  // two tabs: deleted in the first, still shown in the second, where it is gone when it is deleted again
  await openSettings(page, team, 'UPS')
  const second = await page.context().newPage()
  await openShown(second, team, pathname, second.locator('[data-upload-delete]'))
  await row(page).locator('[data-upload-delete]').click()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(form(page)).toHaveCount(0)
  await expect(row(page)).toHaveCount(1)
  await row(page).locator('[data-upload-delete]').click()
  await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name: en('specs.uploads.delete.confirm') }).click()
  await expect(row(page)).toHaveCount(0)
  await expect(settings(page).getByText(en('specs.uploads.delete.done', { name: 'Shop' }))).toBeVisible()
  await second.locator('[data-upload-delete]').click()
  await second.getByRole('dialog').or(second.getByRole('alertdialog')).getByRole('button', { name: en('specs.uploads.delete.confirm') }).click()
  await expect(second).toHaveURL(new RegExp(`${designPage(team, 'UPS')}\\?view=text$`))
  await second.close()
  await openShown(page, team, pathname, missing(page))
})

test('in a workspace of it, a thread changes the copy; its push and its pull request are refused, and it says why', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  const hex = randomBytes(3).toString('hex')
  const title = `Raise the limit ${hex}`
  let respond: FakeResponder = () => undefined
  const model = await startScriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    return respond(body) ?? (askedBy(body) === 'coordinator' ? { content: 'NO_REPLY' } : undefined)
  }, { reply: 'OK.' })
  const team = await specsTeam(browser, [])
  try {
    const project = await createProject(team, { name: 'Shop', key: 'UPW', visibility: 'organisation' })
    await openSettings(page, team, 'UPW')
    await upload(page, newCode(page), zip('shop.zip', FIRST), { name: `Shop ${hex}` })
    await expect(row(page).locator('[data-upload-version="1"]')).toBeVisible(READ)
    await row(page).getByRole('link').click()
    await page.locator('[data-upload-workspace]').click()
    await expect(page.locator('[data-chosen]')).toContainText(`upload/Shop-${hex}`)
    await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
    const route = await trustAndOpen(page, model, { guard: consoleGuard })
    await startThreadsWithoutAsking(page, route)

    let started = false
    respond = (body) => {
      if (askedBy(body) === 'coordinator') {
        if (started || !allMessagesText(body).includes(`Limit 7000 ${hex}`)) return undefined
        started = true
        return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: 'Raise the limit of an order to 7000.' } }] }
      }
      if (askedBy(body) !== 'thread' || !allMessagesText(body).includes(title)) return undefined
      const bash = (command: string) => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
      const results = toolResultTexts(body)
      if (results.length === 0) return bash(`sed -i s/5000/7000/ src/Orders.java && git -c user.name=T -c user.email=t@example.test commit -qam 'Raise the limit' && git log --oneline | head -3 && ${SHOW_BRANCH}`)
      if (results.length === 1) return bash(`git push -u origin ${threadBranchIn(results)}`)
      if (results.length === 2) return bash('gh pr create --title Limit --body Limit')
      if (results.length === 3) return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The limit is 7000 in the copy.', did: 'Changed the limit.' } }] }
      return { content: 'Reported.' }
    }
    const input = page.getByTestId('project-chat-input')
    await input.fill(`Limit 7000 ${hex}`)
    await input.press('Enter')
    await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
    await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })
    const asked = model.requests.filter((r) => askedBy(r.body) === 'thread' && allMessagesText(r.body).includes(title))
    // it was told before it began, and the machine refuses what it tries anyway
    expect(allMessagesText(asked[0]!.body)).toContain(READ_ONLY_COPY_REASON)
    const [commit, push, pull] = toolResultTexts(asked.at(-1)!.body)
    expect(commit).toContain('Raise the limit')
    expect(commit).toContain('nexgile/thread-')
    expect(push).toContain('read-only copy of code that was uploaded')
    expect(pull).toContain('read-only copy of code that was uploaded')
    await page.screenshot({ path: test.info().outputPath('thread.png') })
    // the code of the project is what was uploaded
    const { items } = await clientOf(team).call('specs.codeImports.list', { params: { orgId: team.orgId, projectId: project.id } })
    expect(items.map((i) => [i.current!.number, i.current!.code!.files])).toEqual([[1, 5]])
  } finally {
    await deleteWorkspaces(team.org).catch(() => {})
    await model.close()
  }
})
