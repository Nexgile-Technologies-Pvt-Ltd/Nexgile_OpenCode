/**
 * DBR-1.2: a database export as readable code, on the local stack (the stack's object storage checks each upload, its
 * worker reads it, and the fake GitHub holds the project's own repository, a copy of `specs-demo` with two procedures).
 *
 * - An Admin picks the file on the settings' Repositories tab, by keyboard: it is sent, read and becomes a repository of
 *   the project. The Design page lists the procedure that differs, with its place in the import and in the repository, and
 *   the trigger that is only in the database. Its file opens with the lines of the address marked, also after a reload and
 *   for a Viewer. A hidden value is named by its place and never shown. A newer export is a second version: what is new,
 *   changed and gone, and the changed lines of a file. An Editor and a Viewer read it all and change nothing.
 * - Files that are no export, cut off, of another type, empty, or stopped on their way say what is wrong and leave the
 *   version before as it is; the same button sends the right one.
 * - With `specs.code_imports` off, what is there can be read and deleted. Another project, another organisation, an import
 *   that is gone: not found. Deleting leaves nothing on the pages.
 * axe finds nothing serious, and nothing scrolls sideways at 320 px.
 */
import type { Page } from '@playwright/test'
import { exportText, type ExportedObject } from '../../../platform-api/src/testing/db-export.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@database.test'
const VIEWER = 'viewer@database.test'
const READ = { timeout: 60_000 }

/** Looks like a key of a service, and is none. */
const SECRET = `sk-ant-${'api03'}-${'Zq8Rt2Lm'.repeat(6)}`
const CLOSE_DAY = `create procedure sales.close_day()
language plpgsql
as $$
begin
  -- orders above the limit wait for a manager
  update orders set state = 'waiting' where amount > 5000;
end $$;`
const NO_WEEKEND = `create trigger no_weekend before insert on sales.orders
for each row execute function sales.refuse_weekend();`
const SHOP: ExportedObject[] = [
  { kind: 'table', schema: 'sales', name: 'orders', text: 'create table sales.orders (id bigint, amount numeric, state text);' },
  { kind: 'procedure', schema: 'sales', name: 'refresh_totals', text: 'create or replace procedure sales.refresh_totals()\nlanguage plpgsql\nas $$\nbegin\n  update totals set amount = 0;\nend $$;' },
  { kind: 'procedure', schema: 'sales', name: 'close_day', text: CLOSE_DAY },
  { kind: 'trigger', schema: 'sales', name: 'no_weekend', on: 'orders', text: NO_WEEKEND },
  { kind: 'procedure', schema: 'sales', name: 'send_orders', text: `create procedure sales.send_orders()\nlanguage sql\nas $$ select send('${SECRET}') $$;` },
  { kind: 'procedure', schema: 'sales', name: 'sealed', text: '', unreadable: 'encrypted' },
]
/** The same procedure in another layout, and the other one with an older limit. */
const IN_REPOSITORY = {
  'db/refresh.sql': '-- the totals\nCREATE OR REPLACE PROCEDURE sales.refresh_totals()\nLANGUAGE plpgsql\nAS $$\nBEGIN\n    UPDATE totals\n    SET amount = 0;\nEND $$;\n',
  'db/day.sql': `-- the end of a day\n${CLOSE_DAY.replace('5000', '1000')}\n`,
}
const FILE = 'sales/procedures/close_day.sql'
const TRIGGER = 'sales/triggers/no_weekend.sql'

const textFile = (text: string, name = 'shop-export.txt') => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') })
const settings = (page: Page) => page.locator('[data-database-imports]')
const row = (page: Page) => settings(page).locator('[data-database-import]')
const panel = (page: Page) => page.locator('[data-database-panel]')
const list = (page: Page, name: string) => page.locator(`[data-database-list="${name}"]`)
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`

async function openSettings(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await openShown(page, team, specsPaths.settings(team.orgSlug, key, 'repositories'), settings(page))
}

/** Picks `file` with the button that `choose` finds, as a person does. */
async function pick(page: Page, choose: ReturnType<Page['locator']>, file: ReturnType<typeof textFile>, by: 'mouse' | 'keyboard' = 'mouse'): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  if (by === 'keyboard') {
    await choose.focus()
    await page.keyboard.press('Enter')
  } else await choose.click()
  await (await chooser).setFiles(file)
}
const newImport = (page: Page) => settings(page).getByRole('button', { name: en('specs.database.import') })

test('an export becomes code of the project: what differs, what is only in the database, its lines, a second version', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const demo = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  await fakeGithub.pushCommit(demo.fullName, IN_REPOSITORY, 'Two procedures')
  const project = await createProject(team, { name: 'Shop', key: 'DBI', visibility: 'organisation' })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: demo.id } })

  // ── the Admin sends the file ──
  await openSettings(page, team, 'DBI')
  await expect(settings(page)).toHaveAttribute('data-database-imports', '0')
  await expectNoSeriousViolations(page)
  await pick(page, newImport(page), textFile(exportText('postgresql', SHOP, { name: 'shop' })), 'keyboard')
  await expect(row(page)).toHaveCount(1)
  await expect(row(page).locator('[data-import-version="1"]')).toBeVisible(READ)
  await expect(row(page).locator('[data-import-version="1"]')).toContainText('PostgreSQL')
  await expect(row(page).locator('[data-import-state], [data-import-failure]')).toHaveCount(0)
  // it is no repository to export to or to disconnect, and the list of those does not have it
  await expect(page.locator('[data-connected-repositories], [data-repository-picker]').getByText('database/shop')).toHaveCount(0)

  // two databases of one name differ only in this
  await expect(row(page).locator('[data-database-full-name]')).toHaveText('database/shop')

  // ── the Design page ──
  await openShown(page, team, `${designPage(team, 'DBI')}?view=text`, panel(page))
  await expect(panel(page).locator('[data-database-compare-state="ready"]')).toBeVisible(READ)
  await expect(panel(page).locator('[data-database-full-name]')).toHaveText('database/shop')
  await expect(panel(page).locator('[data-database-comparison]')).toHaveAttribute('data-database-comparison', '1/1/2/1')
  const different = list(page, 'different').locator('[data-database-routine="sales.close_day"]')
  await expect(different.locator('[data-database-other]')).toHaveText('db/day.sql:2')
  await expect(different.locator('[data-database-other]')).toHaveAttribute('href', /\/blob\/[0-9a-f]{40}\/db\/day\.sql#L2/)
  const only = list(page, 'only-in-database')
  await expect(only.locator('[data-database-routine]')).toHaveCount(0)
  await only.getByRole('button', { expanded: false }).focus()
  await page.keyboard.press('Enter')
  await expect(only.locator('[data-database-routine]')).toHaveCount(2)
  await expect(only.locator('[data-database-routine^="sales.no_weekend"]')).toContainText('trigger')
  await list(page, 'unreadable').getByRole('button', { expanded: false }).click()
  await expect(list(page, 'unreadable').locator('[data-database-routine="sales.sealed"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await panel(page).screenshot({ path: test.info().outputPath('design-page.png') })

  // ── its file, with the lines of the address ──
  await only.locator('[data-database-routine^="sales.no_weekend"]').getByRole('link').click()
  await expect(page.locator(`[data-database-file="${TRIGGER}"]`)).toBeVisible()
  await expect(page.locator('[data-database-code]')).toHaveText(`${NO_WEEKEND}\n`)
  await expect(page.locator('[data-database-marked]')).toHaveCount(0)
  await page.goto(`${page.url()}#L2`)
  await expect(page.locator('[data-database-marked="2-2"]')).toBeVisible()
  await reloadShown(page, team, page.locator('[data-database-marked="2-2"]'))
  await expect(page.locator('[data-database-code]')).toContainText('for each row execute function sales.refuse_weekend();')
  await expectNoSeriousViolations(page)
  const { pathname } = new URL(page.url())

  // ── the version: the hidden value by its place ──
  await page.getByRole('link', { name: en('specs.database.file.back') }).click()
  const importPage = page.locator('[data-database-page]')
  await expect(importPage.locator('[data-database-version="1"]')).toBeVisible()
  await expect(page.locator('[data-database-full-name]')).toHaveText('database/shop')
  await expect(list(page, 'masked')).toHaveAttribute('data-database-total', '1')
  await list(page, 'masked').getByRole('link').click()
  await expect(page.locator('[data-database-marked="3-3"]')).toBeVisible()
  await expect(page.locator('[data-database-code]')).toContainText('[REDACTED]')
  expect(await page.content()).not.toContain(SECRET)
  // a link of a version names its commit, so it stays what it was
  const first = new URL(page.url()).searchParams.get('commit')!
  const trigger = `${pathname}?file=${encodeURIComponent(TRIGGER)}&commit=${first}#L2`

  // ── a newer export, from the import's page ──
  await page.getByRole('link', { name: en('specs.database.file.back') }).click()
  const next = SHOP.flatMap((x): ExportedObject[] => (x.name === 'no_weekend' ? [] : x.name === 'close_day' ? [{ ...x, text: CLOSE_DAY.replace('5000', '1000') }] : [x]))
  next.push({ kind: 'view', schema: 'sales', name: 'open_orders', text: "create view sales.open_orders as select * from sales.orders where state = 'open';" })
  await pick(page, importPage.locator('[data-import-choose]'), textFile(exportText('postgresql', next, { name: 'shop' })))
  await expect(importPage.locator('[data-database-version="2"]')).toBeVisible(READ)
  for (const [name, path] of [['added', 'sales/views/open_orders.sql'], ['changed', FILE], ['removed', TRIGGER]] as const) {
    await expect(list(page, name)).toHaveAttribute('data-database-total', '1')
    await list(page, name).getByRole('button', { expanded: false }).click()
    await expect(list(page, name).getByRole('link')).toHaveText(path)
  }
  // the limit is the repository's now, so nothing differs any more
  await expect(importPage.locator('[data-database-comparison]')).toHaveAttribute('data-database-comparison', '2/0/1/1', READ)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('second-version.png'), fullPage: true })

  // what changed in the file, then the whole of it, then what it was
  await list(page, 'changed').getByRole('link').click()
  await expect(page.locator('[data-database-changes="2"]')).toBeVisible()
  await expect(page.locator('[data-database-change="removed"]')).toContainText('amount > 5000')
  await expect(page.locator('[data-database-change="added"]')).toContainText('amount > 1000')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('changes.png'), fullPage: true })
  await page.locator('[data-database-whole]').click()
  await expect(page.locator('[data-database-code]')).toContainText('amount > 1000')
  await page.goBack()
  await expect(page.locator('[data-database-changes="2"]')).toBeVisible()
  // the version before, chosen in the list; its trigger is still there
  await openShown(page, team, `${pathname}?version=2`, importPage.locator('[data-database-version="2"]'))
  await page.locator('[data-database-version-select]').selectOption('1')
  await expect(importPage.locator('[data-database-version="1"]')).toBeVisible()
  expect(new URL(page.url()).search).toBe('?version=1')

  // ── a Viewer opens the trigger's address of version 1, and an Editor reads the pages; neither changes anything ──
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, trigger, viewer.locator('[data-database-marked="2-2"]'))
  await expect(viewer.locator('[data-database-newest]')).toBeVisible()
  for (const who of [viewer, team.people[EDITOR]!.page]) {
    await openShown(who, team, pathname, who.locator('[data-database-version="2"]'))
    await expect(who.locator('[data-import-choose], [data-import-delete]')).toHaveCount(0)
    await expect(who.locator('[data-database-compare]')).toBeVisible(READ)
  }
  // comparing again is for everyone who reads the project
  await viewer.locator('[data-database-compare]').click()
  await expect(viewer.locator('[data-database-compare-state="ready"]')).toBeVisible(READ)

  // ── 320 px ──
  await page.setViewportSize({ width: 320, height: 800 })
  for (const [url, shown] of [[`${designPage(team, 'DBI')}?view=text`, panel(page)], [pathname, importPage], [trigger, page.locator('[data-database-code]')], [specsPaths.settings(team.orgSlug, 'DBI', 'repositories'), row(page)]] as const) {
    await openShown(page, team, url, shown)
    expect([url, await fits(page)]).toEqual([url, true])
  }
})

test('a file that cannot be imported says why and leaves the version before; a stopped one leaves nothing', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Wrong files', key: 'DBF', visibility: 'organisation' })
  await openSettings(page, team, 'DBF')

  // refused before anything is sent
  for (const [file, key] of [[textFile('x', 'shop.sql'), 'specs.database.pick.type'], [textFile('', 'shop.txt'), 'specs.database.pick.empty']] as const) {
    await pick(page, newImport(page), file)
    await expect(settings(page).getByText(en(key))).toBeVisible()
  }
  await expect(row(page)).toHaveCount(0)

  // stopped on its way: storage never answers
  await page.route(/127\.0\.0\.1:9500|localhost:9500/, async (route) => {
    if (route.request().method() === 'PUT') return // held until the page gives up
    await route.continue()
  })
  await pick(page, newImport(page), textFile(exportText('postgresql', SHOP, { name: 'shop' })))
  await expect(settings(page).locator('[data-import-progress="uploading"]')).toBeVisible()
  await expect(settings(page).getByText(en('specs.database.pick.empty'))).toHaveCount(0)
  await settings(page).locator('[data-import-stop]').click()
  await expect(newImport(page)).toBeFocused()
  await expect(row(page)).toHaveCount(0)
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // no export at all: a dump somebody took for it
  await pick(page, newImport(page), textFile('create table a (id int);\n', 'dump.txt'))
  await expect(row(page).locator('[data-import-failure="not_an_export"]')).toBeVisible(READ)
  await expect(row(page)).toContainText('dump.txt')
  await expectNoSeriousViolations(page)
  // the same row takes the right file; the name of its table is shown as text
  await pick(page, row(page).locator('[data-import-choose]'), textFile(exportText('mysql', [{ kind: 'table', schema: 'shop', name: '<img src=x onerror=alert(1)>', text: 'create table `<img src=x onerror=alert(1)>` (id int)' }, { kind: 'table', schema: 'shop', name: 'заказы 🛒', text: 'create table `заказы 🛒` (id int)' }], { name: '<b>shop</b> 注文' })))
  await expect(row(page).locator('[data-import-version="1"]')).toBeVisible(READ)
  await expect(row(page).getByRole('link')).toHaveText('<b>shop</b> 注文')

  // cut off, then one of another database: version 1 stays
  const good = exportText('mysql', [{ kind: 'table', schema: 'shop', name: 'a', text: 'create table a (id int)' }], { name: 'shop' })
  await pick(page, row(page).locator('[data-import-choose]'), textFile(good.slice(0, -40)))
  await expect(row(page).locator('[data-import-failure="cut_off"]')).toBeVisible(READ)
  await expect(row(page).locator('[data-import-version="1"]')).toBeVisible()
  await pick(page, row(page).locator('[data-import-choose]'), textFile(exportText('oracle', SHOP)))
  await expect(row(page).locator('[data-import-failure="other_database"]')).toBeVisible(READ)
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('failure-320.png'), fullPage: true })

  // its page: the two tables, whatever they are called
  await row(page).getByRole('link').click()
  await list(page, 'added').getByRole('button', { expanded: false }).click()
  await expect(list(page, 'added').getByRole('link')).toHaveCount(2)
  await list(page, 'added').getByRole('link').first().click()
  await expect(page.locator('[data-database-code]')).toContainText('create table')
  expect(await fits(page)).toBe(true)
})

test('switched off, of another project or organisation, deleted', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'DBS', visibility: 'private' })
  await createProject(team, { name: 'Other', key: 'OTH', visibility: 'organisation' })
  await openSettings(page, team, 'DBS')
  await pick(page, newImport(page), textFile(exportText('postgresql', SHOP, { name: 'shop' })))
  await expect(row(page).locator('[data-import-version="1"]')).toBeVisible(READ)
  await row(page).getByRole('link').click()
  await expect(page.locator('[data-database-version="1"]')).toBeVisible()
  const { pathname } = new URL(page.url())
  const missing = (who: Page) => who.getByRole('heading', { name: en('web.shell.notFound.title') })

  // the private project's import, for somebody who is not in it; then as a member of it
  const viewer = team.people[VIEWER]!
  viewer.consoleGuard.allow(/404/)
  await openShown(viewer.page, team, pathname, missing(viewer.page))
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await openShown(viewer.page, team, pathname, viewer.page.locator('[data-database-version="1"]'))
  // under another project, and a file it does not have
  consoleGuard.allow(/404/)
  await openShown(page, team, pathname.replace('/DBS/', '/OTH/'), missing(page))
  await openShown(page, team, `${pathname}?file=sales%2Fnone.sql`, page.locator('[data-database-file-gone]'))
  await openShown(page, team, `${pathname}?file=${encodeURIComponent('../../../etc/passwd')}`, page.locator('[data-database-file-gone]'))

  try {
    await setFlag('specs.code_imports', '--deny-org', team.orgSlug)
    await openShown(page, team, pathname, page.locator('[data-import-off]'))
    await expect(page.locator('[data-import-choose], [data-database-compare]')).toHaveCount(0)
    await expect(page.locator('[data-database-version="1"]')).toBeVisible()
    await openSettings(page, team, 'DBS')
    await expect(settings(page).locator('[data-import-off]')).toBeVisible()
    await expect(settings(page).locator('[data-import-choose]')).toHaveCount(0)
    // a project without an import has no section then
    await openShown(page, team, specsPaths.settings(team.orgSlug, 'OTH', 'repositories'), page.getByRole('tab', { selected: true }).or(page.locator('[aria-current="page"]')).first())
    await expect(settings(page)).toHaveCount(0)

    // deleted while it is off: Cancel first, then for good
    await openSettings(page, team, 'DBS')
    await settings(page).locator('[data-import-delete]').click()
    const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'))
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(row(page)).toHaveCount(1)
    await settings(page).locator('[data-import-delete]').click()
    await dialog.getByRole('button', { name: en('specs.database.delete.confirm') }).click()
    // nothing is left to show while it is off
    await expect(row(page)).toHaveCount(0)
  } finally {
    await setFlag('specs.code_imports', '--remove-deny-org', team.orgSlug)
  }
  await openShown(page, team, pathname, missing(page))
  await openShown(page, team, `${designPage(team, 'DBS')}?view=text`, page.locator('main h1, main h2').first())
  await expect(panel(page)).toHaveCount(0)
})
