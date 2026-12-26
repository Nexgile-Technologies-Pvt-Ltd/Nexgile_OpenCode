/**
 * What a person hears who does not see the other pages of the app (#1674): the settings and Specs, each press with the keyboard, in Chromium
 * and Firefox, with Orca. One page for each way in which a place for messages is written.
 */
import { randomUUID } from 'node:crypto'
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, specsPaths, test } from '../specs/support/specs-fixtures.ts'
import { open, press } from './support.ts'

test('the settings of an organisation', async ({ page: first, org }) => {
  const page = await open(first, `/o/${org.slug}/settings/general`)
  const zone = page.locator('form[data-org-time-zone]')
  await zone.locator('select').selectOption('Asia/Kolkata')
  await press(page, zone.locator('button[type="submit"]'), en('web.settings.general.timeZone.saved'))
  await zone.locator('select').selectOption('Europe/Berlin')
  await press(page, zone.locator('button[type="submit"]'), en('web.settings.general.timeZone.saved'))
})

test('an open point of a project', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Refunds', key: 'REF' })
  const params = { orgId: team.orgId, projectId: project.id }
  const { point } = await clientOf(team).call('specs.openPoints.create', { params, body: { kind: 'assumption', title: 'Refunds are paid within 14 days', assumed: '14 days', howToCheck: 'Ask Sales', ifWrong: 'The date check changes', links: [] } }, { idempotencyKey: randomUUID() })
  const page = await open(team.owner.page, `${specsPaths.project(team.orgSlug, project.key)}/open-points/${point.key}`)
  // the focus stays where it is, or its button waits for more words
  await page.locator('[data-point-comment-send]').locator('xpath=ancestor::form').locator('textarea').fill('Sales knows.')
  await press(page, page.locator('[data-point-comment-send]'), en('specs.openPoints.said.commented'))
  // the button is gone, and the focus goes to the title of the point
  await page.locator('[data-point-action="dismiss"]').press('Enter')
  const dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill('It is no question any more.')
  await press(page, dialog.locator('button[type="submit"]'), en('specs.openPoints.said.dismissed'))
})
