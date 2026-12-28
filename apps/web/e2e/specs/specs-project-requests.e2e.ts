/**
 * SGN-5, requests between projects, in the web app on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`), with a person on each side who has no role in the other's project.
 *
 * - Orders asks Customers from a work item, with the keyboard; the person Customers names hears of it, accepts it, and the
 *   date shows on both items. A later date warns the asking side at once, on its open page and in its inbox. Neither side
 *   gets a link to the other's item or may read it. The item done makes the request done.
 * - A circle over both projects is refused with both names; a request refused with a reason; changed and withdrawn; sent
 *   from a spec; a Viewer reads and has no button; a project that takes no requests; the settings; 320 px; axe.
 */
import type { Locator, Page } from '@playwright/test'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { inItemMenu, inItemMenuByKey, unfoldInItem } from './support/item-screen.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, HAS_NEW_SCREENS, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { aboveList } from './support/work-items.ts'

const ANN = 'editor@acme.test'
const BEN = 'member@acme.test'
const VERA = 'viewer@acme.test'
const FOLLOW_MS = 30_000

/** The day `n` days from today (UTC). */
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const requestsUrl = (team: SpecsTeam, key: string, rest = '') => `${specsPaths.project(team.orgSlug, key)}/requests${rest}`
const rows = (page: Page) => page.locator('[data-request-row]')
const thePage = (page: Page) => page.locator('[data-request]')
const dialog = (page: Page, name: string): Locator => page.locator(`[data-settings-dialog="${name}"]`)

async function fits(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

/** Orders, where Ann edits, and Customers, where Ben does; neither has a role in the other's project. */
async function twoProjects(team: SpecsTeam): Promise<{ orders: SpecProjectDetail; customers: SpecProjectDetail }> {
  const orders = await createProject(team, { name: 'Orders', key: 'ORD' })
  const customers = await createProject(team, { name: 'Customers', key: 'CUS' })
  await addProjectMember(team, orders.id, ANN, 'editor')
  await addProjectMember(team, customers.id, BEN, 'editor')
  return { orders, customers }
}

/** The page of an item is there. */
const itemPage = (page: Page): Locator => page.locator('[data-item-title], [data-item-requests-section]').first()

/** The page of an item with its requests in sight. */
async function openItem(page: Page, team: SpecsTeam, projectKey: string, key: string): Promise<void> {
  await openShown(page, team, specsPaths.item(team.orgSlug, projectKey, key), page.locator('[data-item-fold="requests"], [data-item-requests-section]').first())
  await unfoldInItem(page, 'requests')
}

async function fillAsk(page: Page, toProjectId: string, title: string, neededBy: string): Promise<void> {
  const ask = dialog(page, 'ask-project')
  await ask.locator('[data-request-to]').selectOption(toProjectId)
  await ask.locator('[data-request-title]').fill(title)
  await ask.locator('[data-request-need]').fill('By their number.\nWith the address.')
  await ask.locator('[data-request-needed-by]').fill(neededBy)
}

test('SGN-5: asked from a work item, accepted with a date on both items, a later date warns at once, done together; axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }])
  const { orders, customers } = await twoProjects(team)
  const owner = team.owner.page
  const [ann, ben] = [team.people[ANN]!.page, team.people[BEN]!.page]
  const notices = async (page: Page, type: string) => (await clientOf(team, page).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n) => n.type === type)

  // Customers is private, so it takes requests only once its Owner says so, and names Ben for them
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, 'CUS')}/settings/requests`, owner.locator('[data-request-settings="edit"]'))
  await expect(owner.locator('[data-request-setting="allowed"]')).not.toBeChecked()
  await expect(owner.locator('[data-request-settings-save]')).toBeDisabled()
  await owner.locator('[data-request-setting="allowed"]').check()
  await owner.locator('[data-request-setting="person"]').selectOption(userIdOf(team, BEN))
  await owner.locator('[data-request-settings-save]').click()
  await expect(owner.getByText(en('specs.projectRequests.settings.saved'))).toBeVisible()
  await expectNoSeriousViolations(owner)

  // Ann asks from the item that needs it, with the keyboard
  const item = await clientOf(team, ann).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: orders.id }, body: { title: 'Show the address' } })
  await openShown(ann, team, specsPaths.item(team.orgSlug, 'ORD', item.key), itemPage(ann))
  await inItemMenuByKey(ann, '[data-request-ask]')
  const ask = dialog(ann, 'ask-project')
  await expect(ask.locator('[data-request-to] option')).toHaveText([en('specs.projectRequests.ask.choose'), 'Customers'])
  await ask.locator('[data-request-send]').click()
  await expect(ask.getByRole('alert')).toContainText(en('specs.projectRequests.field.neededBy'))
  await expect(ask.locator('[data-request-subject="item"]')).toContainText(item.key)
  await fillAsk(ann, customers.id, 'Look up <b>customers</b>', day(15))
  await expect(ask.getByRole('alert')).toHaveCount(0)
  await expectNoSeriousViolations(ann)
  await ask.locator('[data-request-needed-by]').press('Enter')
  await expect(ask).toHaveCount(0)
  // what was just asked is seen at once, on the new screens too, where the section is folded otherwise
  const waiting = ann.locator('[data-item-requests="asked"] [data-item-request="ORD-R1"]')
  await expect(waiting).toContainText('Look up <b>customers</b>')
  await expect(waiting.locator('[data-request-state="sent"]')).toBeVisible()

  // Ben, whom Customers names, hears of it and finds it on his side
  await expect.poll(async () => (await notices(ben, 'specs.project_request.received')).length, { timeout: FOLLOW_MS }).toBe(1)
  await openShown(ben, team, requestsUrl(team, 'CUS', '?side=received'), rows(ben).first())
  await expect(ben.locator('[data-request-side="received"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(ben)).toHaveCount(1)
  await expectNoSeriousViolations(ben)
  await rows(ben).first().locator('[data-request-link]').click()
  await expect(thePage(ben)).toHaveAttribute('data-request', 'ORD-R1')
  await expect(thePage(ben).locator('[data-request-need-text]')).toHaveText('By their number.\nWith the address.')
  // of Orders he reads the name and the item's key: no link, no person, and the item itself is refused
  await expect(thePage(ben).locator('[data-request-their-item]')).toHaveText(item.key)
  await expect(thePage(ben).locator('a[href*="/ORD"]')).toHaveCount(0)
  await expect(thePage(ben).locator('[data-request-by]')).toHaveCount(0)
  await expect(clientOf(team, ben).call('specs.workItems.get', { params: { orgId: team.orgId, key: item.key }, query: {} })).rejects.toMatchObject({ status: 404 })

  // accepted: a new item with the date, on both sides, and Ann's page follows without a reload
  await ben.locator('[data-request-act="accept"]').click()
  const accept = dialog(ben, 'request-accept')
  await expect(accept.locator('[data-request-date]')).toHaveValue(day(15))
  await accept.locator('[data-request-date]').fill(day(12))
  await expectNoSeriousViolations(ben)
  await accept.locator('[data-request-accept-confirm]').click()
  await expect(accept).toHaveCount(0)
  await expect(thePage(ben).locator(`[data-request-promised="${day(12)}"]`)).toBeVisible()
  await expect(ben.locator('[data-request-said]')).toHaveText(en('specs.projectRequests.said.accepted'))
  const answer = (await thePage(ben).locator('[data-request-our-item]').getAttribute('data-request-our-item'))!
  expect(answer).toBe('CUS-1')
  await expect(waiting.locator(`[data-item-request-promised="${day(12)}"]`)).toBeVisible({ timeout: FOLLOW_MS })
  await expect(waiting.locator('[data-request-warnings]')).toHaveCount(0)
  await expect(waiting).toContainText(answer)

  // later than it is needed: the dialog says so, and Ann is warned on her open page and in her inbox
  await ben.locator('[data-request-act="move"]').click()
  await dialog(ben, 'request-date').locator('[data-request-date]').fill(day(20))
  await expect(dialog(ben, 'request-date').locator('[data-request-late=""]')).toBeVisible()
  await dialog(ben, 'request-date').locator('[data-request-date-confirm]').click()
  await expect(waiting.locator('[data-request-warnings="late"]')).toBeVisible({ timeout: FOLLOW_MS })
  await expect.poll(async () => (await notices(ann, 'specs.project_request.warning')).map((n) => (n.payload as { kind?: string }).kind), { timeout: FOLLOW_MS }).toEqual(['late'])
  await expectNoSeriousViolations(ann)

  // the item it became has the same date and says what it is for
  await openItem(ben, team, 'CUS', answer)
  await expect(ben.locator(`[data-item-requests="answers"] [data-item-request-promised="${day(20)}"]`)).toBeVisible()
  expect((await clientOf(team, ben).call('specs.workItems.get', { params: { orgId: team.orgId, key: answer }, query: {} })).dueDate).toBe(day(20))

  // Ann's board counts it; a cloud run would warn; and the item stays unread for her too
  await openShown(ann, team, `${specsPaths.project(team.orgSlug, 'ORD')}/items/board`, ann.locator('[data-card-waits="1"]'))
  await expect(clientOf(team, ann).call('specs.workItems.get', { params: { orgId: team.orgId, key: answer }, query: {} })).rejects.toMatchObject({ status: 404 })

  // done there is done here
  await openItem(ann, team, 'ORD', item.key)
  await expect(waiting).toBeVisible()
  const read = await clientOf(team, ben).call('specs.workItems.get', { params: { orgId: team.orgId, key: answer }, query: {} })
  await clientOf(team, ben).call('specs.workItems.update', { params: { orgId: team.orgId, key: answer }, body: { version: read.version, status: 'done' } })
  await expect(waiting.locator('[data-request-state="done"]')).toBeVisible({ timeout: FOLLOW_MS })
  await waiting.getByRole('link').click()
  await expect(thePage(ann).locator('[data-request-state="done"]')).toBeVisible()
  await expect(ann.locator('[data-request-act]')).toHaveCount(0)
  await openShown(ann, team, `${specsPaths.project(team.orgSlug, 'ORD')}/items/board`, ann.locator('[data-card-link]').first())
  await expect(ann.locator('[data-card-waits]')).toHaveCount(0)
})

test('SGN-5: a circle names both projects; refused, changed, withdrawn, from a spec; who sees what; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: VERA, orgRole: 'viewer' }])
  const { orders, customers } = await twoProjects(team)
  await addProjectMember(team, orders.id, VERA, 'viewer')
  const client = clientOf(team)
  const owner = team.owner.page
  const [ann, ben, vera] = [team.people[ANN]!.page, team.people[BEN]!.page, team.people[VERA]!.page]
  const at = (project: SpecProjectDetail) => ({ orgId: team.orgId, projectId: project.id })
  // the two refusals below: a work item of another project, and a circle
  team.people[ANN]!.consoleGuard.allow(/\/requests$/)
  team.owner.consoleGuard.allow(/\/requests\/[0-9a-f-]+\/accept$/)

  // a project that takes no requests is not offered, and says so on its own list
  await openShown(ann, team, `${specsPaths.project(team.orgSlug, 'ORD')}/items`, ann.locator(HAS_NEW_SCREENS ? '[data-page-bar-menu]' : '[data-project-requests-link]'))
  await (await aboveList(ann, '[data-project-requests-link]')).click()
  await expect(ann.locator('[data-request-empty="open"]')).toBeVisible()
  await ann.locator('[data-request-ask]').click()
  await expect(dialog(ann, 'ask-project')).toContainText(en('specs.projectRequests.ask.noProjects'))
  await ann.keyboard.press('Escape')
  await ann.locator('[data-request-side="received"]').click()
  await expect(ann.locator('[data-request-closed]')).toBeVisible()
  await expect(ann).toHaveURL(/\?side=received$/)

  await client.call('specs.projectRequests.settings', { params: at(customers), body: { allowed: true, personId: userIdOf(team, BEN) } })
  await client.call('specs.projectRequests.settings', { params: at(orders), body: { allowed: true, personId: null } })
  const mine = await client.call('specs.workItems.create', { params: at(orders), body: { title: 'Show the address' } })
  const theirs = await client.call('specs.workItems.create', { params: at(customers), body: { title: 'Look up customers' } })

  // from the list, Ann names the item; a key of another project is refused in the dialog, with nothing lost
  await ann.locator('[data-request-side="asked"]').click()
  await ann.locator('[data-request-ask]').click()
  await fillAsk(ann, customers.id, 'Look up customers', day(9))
  const ask = dialog(ann, 'ask-project')
  await ask.locator('[data-request-item]').fill(theirs.key.toLowerCase())
  await ask.locator('[data-request-send]').click()
  await expect(ask).toContainText(en('specs.projectRequests.errors.item'))
  await expect(ask.locator('[data-request-title]')).toHaveValue('Look up customers')
  await ask.locator('[data-request-item]').fill(mine.key.toLowerCase())
  await ask.locator('[data-request-send]').click()
  await expect(thePage(ann)).toHaveAttribute('data-request', 'ORD-R1')

  // Ben changes nothing of it: he answers; Ann changes and withdraws, and does not answer
  await expect(ann.locator('[data-request-act]')).toHaveCount(2)
  await ann.locator('[data-request-act="edit"]').click()
  await expect(dialog(ann, 'request-edit').locator('[data-request-save]')).toBeDisabled()
  await dialog(ann, 'request-edit').locator('[data-request-title]').fill('Look up customers by number')
  await dialog(ann, 'request-edit').locator('[data-request-save]').click()
  await expect(ann.locator('h1')).toHaveText('ORD-R1 Look up customers by number')

  // Customers delivers it with an item it has; the other way round would be a circle
  await openShown(ben, team, requestsUrl(team, 'CUS', '?side=received'), rows(ben).first())
  await rows(ben).first().locator('[data-request-link]').click()
  await expect(ben.locator('[data-request-act]')).toHaveCount(2)
  await ben.locator('[data-request-act="accept"]').click()
  await dialog(ben, 'request-accept').locator('[data-request-as="existing"]').check()
  await expect(dialog(ben, 'request-accept').locator('[data-request-accept-confirm]')).toBeDisabled()
  await dialog(ben, 'request-accept').locator('[data-request-item]').fill(theirs.key)
  await dialog(ben, 'request-accept').locator('[data-request-accept-confirm]').click()
  await expect(thePage(ben).locator(`[data-request-our-item="${theirs.key}"]`)).toBeVisible()

  await openShown(ben, team, specsPaths.item(team.orgSlug, 'CUS', theirs.key), itemPage(ben))
  await inItemMenu(ben, '[data-request-ask]')
  await fillAsk(ben, orders.id, 'The address of each order', day(9))
  await dialog(ben, 'ask-project').locator('[data-request-send]').click()
  await expect(ben.locator('[data-item-request="CUS-R1"]')).toBeVisible()
  await openShown(owner, team, requestsUrl(team, 'ORD', '?side=received'), rows(owner).first())
  await rows(owner).first().locator('[data-request-link]').click()
  await owner.locator('[data-request-act="accept"]').click()
  const accept = dialog(owner, 'request-accept')
  await accept.locator('[data-request-as="existing"]').check()
  await accept.locator('[data-request-item]').fill(mine.key)
  await accept.locator('[data-request-accept-confirm]').click()
  const circle = accept.getByRole('alert')
  await expect(circle).toContainText('Orders')
  await expect(circle).toContainText('Customers')
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('Escape')
  await expect(thePage(owner).locator('[data-request-state="sent"]')).toBeVisible()

  // refused with a reason, which the other side reads
  await owner.locator('[data-request-act="refuse"]').click()
  await expect(dialog(owner, 'request-refuse').locator('[data-request-refuse-confirm]')).toBeDisabled()
  await dialog(owner, 'request-refuse').locator('[data-request-reason]').fill('Not this <i>quarter</i>.')
  await dialog(owner, 'request-refuse').locator('[data-request-refuse-confirm]').click()
  await expect(thePage(owner).locator('[data-request-state="refused"]')).toBeVisible()
  await expect(ben.locator('[data-item-request="CUS-R1"] [data-request-state="refused"]')).toBeVisible({ timeout: FOLLOW_MS })
  await ben.locator('[data-item-request="CUS-R1"]').getByRole('link').click()
  await expect(ben.locator('[data-request-reason-text]')).toHaveText('Not this <i>quarter</i>.')

  // for a spec: named in its header, and no work item waits for it
  const spec = await createSpec(team, orders.id, { name: 'Address book', type: 'feature' })
  await openShown(ann, team, specsPaths.spec(team.orgSlug, 'ORD', spec.slug), ann.locator('[data-editor-ready="true"]'))
  await (await inDocumentMenu(ann, '[data-request-ask]')).click()
  await expect(dialog(ann, 'ask-project').locator('[data-request-subject="spec"]')).toContainText('Address book')
  await fillAsk(ann, customers.id, 'A list of countries', day(30))
  await dialog(ann, 'ask-project').locator('[data-request-send]').click()
  await expect(ann.locator('[data-spec-request="ORD-R2"]')).toBeVisible()
  await expectNoSeriousViolations(ann)
  await ann.locator('[data-spec-request="ORD-R2"]').getByRole('link').click()
  await expect(thePage(ann).locator(`[data-request-spec="${spec.slug}"]`)).toBeVisible()
  await ann.locator('[data-request-act="withdraw"]').click()
  await dialog(ann, 'request-withdraw').locator('[data-request-withdraw-confirm]').click()
  await expect(thePage(ann).locator('[data-request-state="withdrawn"]')).toBeVisible()
  await expect(ann.locator('[data-request-act]')).toHaveCount(0)

  // a Viewer of Orders reads the lists and has no button; the filter is in the address
  await openShown(vera, team, requestsUrl(team, 'ORD'), rows(vera).first())
  await expect(rows(vera)).toHaveCount(1)
  await expect(vera.locator('[data-request-ask]')).toHaveCount(0)
  await vera.locator('[data-request-filter]').selectOption('withdrawn')
  await expect(rows(vera)).toHaveAttribute('data-request-row', 'ORD-R2')
  await expect(vera).toHaveURL(/\?show=withdrawn$/)
  await rows(vera).locator('[data-request-link]').click()
  await expect(thePage(vera)).toBeVisible()
  await expect(vera.locator('[data-request-act]')).toHaveCount(0)
  await openShown(vera, team, `${specsPaths.project(team.orgSlug, 'ORD')}/settings/requests`, vera.locator('[data-request-settings="read"]'))
  await expect(vera.locator('[data-request-settings-save]')).toHaveCount(0)

  // the narrowest screen: the list, a request and a dialog
  await ann.setViewportSize({ width: 320, height: 720 })
  await openShown(ann, team, requestsUrl(team, 'ORD', '?show=all'), rows(ann).first())
  await expect(rows(ann)).toHaveCount(2)
  await fits(ann)
  await expectNoSeriousViolations(ann)
  await rows(ann).filter({ hasText: 'ORD-R1' }).locator('[data-request-link]').click()
  await expect(thePage(ann)).toBeVisible()
  await fits(ann)
  await ann.locator('[data-request-act="edit"]').click()
  await expect(dialog(ann, 'request-edit')).toBeVisible()
  await fits(ann)
})
