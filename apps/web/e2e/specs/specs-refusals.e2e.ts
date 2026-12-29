/**
 * QAL (#1865): the server says no, and the page says why. `src/specs/__tests__/refusal-words.test.ts` holds that each of its reasons and
 * limits has words; here some of them are met in the app: a limit names itself, its number and what to do, and works again once there is
 * room; an item that somebody deleted, while the news of it does not arrive, says so at the first change; and a plan that somebody froze
 * meanwhile is not deleted as a plan.
 */
import { randomUUID } from 'node:crypto'
import { VIEW_LIMITS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { setItemField } from './support/item-screen.ts'
import { aboveList } from './support/work-items.ts'

test('a limit says which one it is, how much it allows and what to do; with room again the same press goes through', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.workItems.create', { params, body: { title: 'Say when a price has changed' } })
  const many = async (count: number, make: (n: number) => Promise<unknown>) => {
    for (let from = 0; from < count; from += 10) await Promise.all(Array.from({ length: Math.min(10, count - from) }, (_, at) => make(from + at + 1)))
  }
  const view = (name: string) => client.call('specs.views.create', { params, body: { name, kind: 'table', query: { status: ['ready'] } } }, { idempotencyKey: randomUUID() })
  const phase = (name: string) => client.call('specs.phases.create', { params, body: { name } }, { idempotencyKey: randomUUID() })
  const [first, , lastPhase] = [await view('Mine 1'), await many(VIEW_LIMITS.personalPerProject - 1, (n) => view(`Mine ${n + 1}`)), await phase('Launch'), await many(VIEW_LIMITS.phasesPerProject - 1, (n) => phase(`Phase ${n}`))]
  consoleGuard.allow(/status of 422/)
  const page = team.owner.page
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items${HAS_NEW_SCREENS ? '?look=table' : ''}`, page.locator('[data-work-item-row]').first())

  await test.step('one view too many', async () => {
    await (await aboveList(page, '[data-view-save-as]')).click()
    await page.locator('[data-view-name]').fill('One more')
    await page.locator('[data-view-save-submit]').click()
    const dialog = page.locator('dialog[open]')
    await expect(dialog).toContainText(en('specs.refusals.limits.ownViews', { max: '100' }))
    await expect(page.locator('[data-view-name]'), 'the name is still there').toHaveValue('One more')
    await expectNoSeriousViolations(page)
    await client.call('specs.views.delete', { params: { orgId: team.orgId, viewId: first.id } })
    await page.locator('[data-view-save-submit]').click()
    await expect(page).toHaveURL(/[?&]view=[0-9a-f-]{36}/)
  })

  await test.step('one phase too many', async () => {
    await (await aboveList(page, '[data-manage-phases]')).click()
    const phases = page.locator('[data-settings-dialog="phases"]')
    await phases.locator('[data-new-phase-name]').fill('After the launch')
    await phases.locator('[data-new-phase-add]').click()
    await expect(phases).toContainText(en('specs.refusals.limits.phases', { max: '200' }))
    await expect(phases.locator('[data-new-phase-name]')).toHaveValue('After the launch')
    await client.call('specs.phases.delete', { params: { orgId: team.orgId, phaseId: lastPhase.id } })
    await phases.locator('[data-new-phase-add]').click()
    await expect(phases.locator('[data-new-phase-name]')).toHaveValue('')
  })
})

test('an item that somebody deleted, while the news of it does not arrive, says so at the first change', async ({ browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Say when a price has changed' } })
  const page = team.owner.page
  await page.route(/\/events(\?|$)|\/stream(\?|$)/, (route) => route.abort())
  consoleGuard.allow(/status of 404/)
  consoleGuard.allow(/ERR_FAILED/)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items/${item.key}`, page.getByRole('heading', { name: item.title }))
  await clientOf(team).call('specs.workItems.delete', { params: { orgId: team.orgId, key: item.key } })
  await setItemField(page, 'priority', 'urgent')
  await expect(page.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
})

test('a planned release that somebody froze while its Delete was open is not deleted: the dialog says what would go now', async ({ browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.specs.create', { params, body: { name: 'Keep the basket', type: 'feature' } }, { idempotencyKey: randomUUID() })
  const { release } = await client.call('specs.releases.create', { params, body: { name: 'Winter', kind: 'release', date: '2030-01-15' } }, { idempotencyKey: randomUUID() })
  const page = team.owner.page
  await page.route(/\/events(\?|$)|\/stream(\?|$)/, (route) => route.abort())
  consoleGuard.allow(/status of 409/)
  consoleGuard.allow(/ERR_FAILED/)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/releases`, page.locator('[data-release-delete]'))
  await page.locator('[data-release-delete]').click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog).toContainText(en('specs.releases.delete.plannedIntro'))
  await dialog.locator('[data-release-delete-reason]').fill('We ship in spring')
  await client.call('specs.releases.freeze', { params: { orgId: team.orgId, releaseId: release.id }, body: { version: release.version } })
  await dialog.locator('[data-release-delete-confirm]').click()
  await expect(dialog).toContainText(en('specs.releases.errors.frozenMeanwhile'))
  await expect(dialog).toContainText(en('specs.releases.delete.frozenIntro'))
  await expect(dialog.locator('[data-release-delete-reason]'), 'the reason is still there').toHaveValue('We ship in spring')
  await expectNoSeriousViolations(page)
  expect((await client.call('specs.releases.get', { params: { orgId: team.orgId, releaseId: release.id } })).release.state, 'nothing was deleted').toBe('frozen')
  // who reads it and still wants it presses once more
  await dialog.locator('[data-release-delete-confirm]').click()
  await expect(page.locator('[data-releases-said]')).toHaveText(en('specs.releases.said.deleted', { name: 'Winter' }))
})
