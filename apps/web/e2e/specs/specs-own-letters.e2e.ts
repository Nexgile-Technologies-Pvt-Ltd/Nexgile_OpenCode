/**
 * #2543 on the local stack: `TC-1` is a test case in every project, `OP-1` an open point, `CR-1` a change request. No new project gets such
 * letters as its key.
 *
 * - New project: "Ticket Center" gives TIC; TC in the field is refused while it is typed, with what has these letters, and nothing is sent;
 *   axe, and 320 px without a sideways scroll. Copy project says the same. The service refuses it from everybody else.
 * - Who begins with words alone never sees the key: "Order Portal" gives ORP.
 * - A project that has such letters from before works on: its settings say so and keep them with another name, and its first work item,
 *   which has the same letters and number as its first open point, has a page of its own.
 */
import type { Page } from '@playwright/test'
import { SPEC_OWN_LETTERS } from '@nexgile/platform-client'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { pressTool } from './support/own-bar.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const nameOf = (at: ReturnType<Page['locator']>) => at.getByLabel(en('specs.project.form.name'), { exact: true })
const keyOf = (at: ReturnType<Page['locator']>) => at.getByLabel(en('specs.project.form.key'), { exact: true })
/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the row is this test's own. */
const systemSql = (statement: string) =>
  platformScript(['-e', ['const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })', `await sql.unsafe(${JSON.stringify(statement)})`, 'await sql.close()'].join('\n')])
const keysOf = async (team: SpecsTeam) => (await clientOf(team).call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items.map((p) => p.key).sort()

test('a new project and a copy get no letters that the app uses itself: they are not proposed, and refused with what has them', async ({ page, browser, specsTeam, consoleGuard }) => {
  // the check whether a key is free answers 404 for a free one
  consoleGuard.allow(/\/spec-projects\/by-key\/[A-Z0-9]+$/)
  const team = await specsTeam(browser, [])
  const sent: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/spec-projects(\/[^/]+\/copy)?$/.test(new URL(request.url()).pathname)) sent.push(request.url())
  })
  await openShown(page, team, `${stack.web}${specsPaths.newProject(team.orgSlug)}`, page.locator('[data-create-project]'))
  const main = page.locator('main')
  await nameOf(main).fill('Ticket Center')
  await expect(keyOf(main)).toHaveValue('TIC')
  await expect(page.locator('[data-key-check]')).toHaveAttribute('data-key-check', 'free')

  const why = en('specs.project.errors.keyOfTestCases', { key: 'TC' })
  expect(why).toContain('TC-1, TC-2')
  await keyOf(main).fill('tc')
  await expect(keyOf(main)).toHaveValue('TC')
  await expect(page.getByText(why)).toBeVisible()
  await expect(keyOf(main)).toHaveAttribute('aria-invalid', 'true')
  await expect(keyOf(main)).toHaveAccessibleDescription(new RegExp(why))
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(page.getByText(why)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 720 })
  // sent anyway: nothing goes, and the field has the focus
  await page.locator('[data-create-project]').click()
  await expect(keyOf(main)).toBeFocused()
  await expect(page.getByText(why)).toHaveCount(1)
  expect(sent).toEqual([])
  for (const [key, words] of [['OP', 'keyOfOpenPoints'], ['CR', 'keyOfChangeRequests'], ['GOAL', 'keyOfGoals']] as const) {
    await keyOf(main).fill(key)
    await expect(page.getByText(en(`specs.project.errors.${words}`, { key }))).toBeVisible()
  }
  await keyOf(main).fill('TIC')
  await expect(keyOf(main)).not.toHaveAttribute('aria-invalid', 'true')
  await page.locator('[data-create-project]').click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'TIC')}`)
  expect(sent).toHaveLength(1)

  await page.goto(`${specsPaths.project(team.orgSlug, 'TIC')}/requirements`)
  await pressTool(page, '[data-copy-project-open]')
  const copy = page.locator('[data-settings-dialog="copy-project"]')
  await expect(keyOf(copy)).toHaveValue('TIC2')
  await keyOf(copy).fill('BUG')
  await expect(copy.getByText(en('specs.project.errors.keyOfBugs', { key: 'BUG' }))).toBeVisible()
  await copy.locator('[data-copy-submit]').click()
  await expect(keyOf(copy)).toBeFocused()
  expect(sent).toHaveLength(1)

  for (const [key, means] of Object.entries(SPEC_OWN_LETTERS)) {
    const answer = await clientOf(team).call('specs.projects.create', { params: { orgId: team.orgId }, body: { name: 'Ticket Center', key, visibility: 'private', description: null } }).catch((error: unknown) => error)
    expect(answer).toMatchObject({ status: 422, code: 'key_reserved', details: { key, means } })
  }
  expect(await keysOf(team)).toEqual(['TIC'])
})

test('who begins with words alone gets a project whose letters mean nothing else', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await openShown(page, team, `${stack.web}/o/${team.orgSlug}/specs/start`, page.locator('[data-spec-start-go]:enabled'))
  await page.getByRole('textbox', { name: en('specs.start.title') }).fill('People order from the portal and see what they paid.')
  await page.getByLabel(en('specs.start.projectName')).fill('Order Portal')
  await page.locator('[data-spec-start-go]').click()
  await expect(page).toHaveURL((url) => url.pathname === `/o/${team.orgSlug}/specs/ORP/new`, { timeout: 60_000 })
  expect(await keysOf(team)).toEqual(['ORP'])
})

test('a project that has such letters from before keeps them: the settings say so, and its work items have pages of their own', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Order Portal', key: 'OLDOP' })
  systemSql(`update spec_projects set key = 'OP' where id = '${project.id}'`)
  const settings = `${stack.web}${specsPaths.settings(team.orgSlug, 'OP', 'general')}`
  const main = page.locator('main')
  await openShown(page, team, settings, keyOf(main))
  await expect(page.locator('[data-key-of-the-app]')).toHaveText(en('specs.project.settings.keyReserved', { key: 'OP' }))
  await expect(keyOf(main)).not.toHaveAttribute('aria-invalid', 'true')
  await expectNoSeriousViolations(page)
  // another name alone goes through, other letters of the app do not
  await nameOf(main).fill('Order Portal Europe')
  await page.locator('[data-save-project]').click()
  await expect(page.getByText(en('specs.project.settings.saved'))).toBeVisible()
  await keyOf(main).fill('TC')
  await page.locator('[data-save-project]').click()
  await expect(page.getByText(en('specs.project.errors.keyOfTestCases', { key: 'TC' }))).toBeVisible()
  await keyOf(main).fill('OP')
  await expect(page.getByText(en('specs.project.errors.keyOfTestCases', { key: 'TC' }))).toHaveCount(0)

  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Show what an order costs' } })
  const { point } = await client.call('specs.openPoints.create', { params, body: { kind: 'assumption', title: 'Who pays for the parcel?' } })
  expect([item.key, point.key]).toEqual(['OP-1', 'OP-1'])
  const at = `${stack.web}${specsPaths.project(team.orgSlug, 'OP')}`
  await page.goto(`${at}/items/OP-1`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Show what an order costs')
  await page.goto(`${at}/open-points/OP-1`)
  await expect(page.getByRole('heading', { name: 'Who pays for the parcel?' })).toBeVisible()
})
