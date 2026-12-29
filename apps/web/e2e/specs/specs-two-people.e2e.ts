/**
 * Two people have the same thing open, and both change it (QAL): Olivia at the page, Adam through the API here. Whoever saves
 * second does not write over what they have not seen, and nothing that either of them typed is lost:
 *
 * - who has access to a part: what Adam gave or took comes into the form, and Olivia saves again;
 * - a design category: each changed another field, so both stay without a word; the same field: Olivia sees Adam's words first;
 * - whether open work of a retired feature goes on: Olivia sees Adam's answer, and replaces it or not;
 * - what somebody may do in the project or in a document: a role chosen on an old page lets nobody in again;
 * - a page that Adam deletes says so by its name, and what Olivia typed on it is there to copy.
 *
 * The settings that are saved with both changes in them: `specs-settings-together.e2e.ts`. The forms that stay open while the page
 * goes on: `specs-open-forms.e2e.ts`.
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { itemTitle } from './support/item-screen.ts'
import { showTab } from './support/side-panel.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { addProjectMember, clientOf, createSpec, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { ADAM, both, dialog, KEY, SUE, told } from './support/two-people.ts'

test('access to a part: what somebody else gave or took meanwhile is in the form before it is saved', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: SUE, orgRole: 'editor' }])
  const { page, adam, at, base } = await both(team)
  const feature = async (title: string) => (await adam.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', title, name: title.toLowerCase() } })).id
  const [shipping, pricing, returns] = [await feature('Shipping'), await feature('Pricing'), await feature('Returns')]
  const sue = { ...at, userId: team.people[SUE]!.userId }
  const give = (documentIds: string[], role: 'viewer' | 'commenter' | 'editor' = 'viewer') => adam.call('specs.areas.put', { params: sue, body: { role, documentIds } })
  const has = async () => {
    const member = (await adam.call('specs.areas.list', { params: at })).items.find((one) => one.userId === sue.userId)
    return member ? [member.role, ...member.areas.map((one) => one.title)] : null
  }
  await give([shipping, pricing])
  const choice = (id: string) => dialog(page).locator(`[data-area-choice="${id}"]`)
  const save = () => dialog(page).locator('[data-project-part-save]').click()
  const row = page.locator(`[data-part-member="${sue.userId}"]`)

  // Adam takes Pricing away while Olivia adds Returns: Pricing does not come back
  await openShown(page, team, `${base}/settings/parts`, row)
  await row.locator('[data-part-change]').click()
  await choice(returns).check()
  await give([shipping], 'commenter')
  await save()
  await expect(dialog(page).getByText(en('web.settings.changedMeanwhile'))).toBeVisible()
  await expect(choice(pricing)).not.toBeChecked()
  await expect(choice(returns)).toBeChecked()
  await expect(dialog(page).locator('[data-area-role="commenter"]')).toBeChecked()
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  expect(await has()).toEqual(['commenter', 'Shipping'])
  await save()
  await expect(dialog(page)).toHaveCount(0)
  expect(await has()).toEqual(['commenter', 'Returns', 'Shipping'])

  // Adam takes all of it away: the form then gives it anew, with what Olivia had added alone
  await row.locator('[data-part-change]').click()
  await choice(pricing).check()
  await adam.call('specs.areas.remove', { params: sue })
  await save()
  await expect(dialog(page).getByText(en('web.settings.changedMeanwhile'))).toBeVisible()
  await expect(choice(shipping)).not.toBeChecked()
  await expect(choice(pricing)).toBeChecked()
  expect(await has()).toBeNull()
  await save()
  await expect(dialog(page)).toHaveCount(0)
  expect(await has()).toEqual(['commenter', 'Pricing'])
})

test('a design category: changes of two fields stay both, and nobody writes over words they have not read', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const made = await adam.call('specs.designCategories.create', { params: at, body: { name: 'Interfaces', startingText: 'What we connect to.' } })
  const params = { orgId: at.orgId, categoryId: made.id }
  const now = async () => {
    const { name, startingText } = (await adam.call('specs.designCategories.list', { params: at })).items[0]!
    return { name, startingText }
  }
  const form = page.locator('[data-design-category-form="edit"]')
  const field = (name: string) => form.locator(`[data-design-category-field="${name}"]`)
  const save = () => form.locator('[data-design-category-save]').click()

  const edit = page.locator('[data-design-category-edit]')
  await openShown(page, team, `${base}/settings/design-categories`, edit)
  await edit.click()
  await field('startingText').fill('Which systems, and why.')
  await adam.call('specs.designCategories.update', { params, body: { name: 'Connections' } })
  await save()
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-design-category="Connections"]')).toContainText('Which systems, and why.')
  expect(await now()).toEqual({ name: 'Connections', startingText: 'Which systems, and why.' })

  await edit.click()
  await field('startingText').fill('Systems, owners and limits.')
  await adam.call('specs.designCategories.update', { params, body: { startingText: 'Systems, and whom to call.' } })
  await save()
  await expect(told(page)).toContainText('Systems, and whom to call.')
  await expect(field('startingText')).toHaveValue('Systems, owners and limits.')
  await expectNoSeriousViolations(page)
  expect((await now()).startingText).toBe('Systems, and whom to call.')
  await save()
  await expect(form).toHaveCount(0)
  expect(await now()).toEqual({ name: 'Connections', startingText: 'Systems, owners and limits.' })
})

test('open work of a feature that is retired: the answer of somebody else is shown before it is replaced', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'editor' }])
  const { page, adam, at, base } = await both(team)
  await addProjectMember(team, at.projectId, ADAM, 'admin')
  const owner = clientOf(team)
  const till = await owner.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'till', title: 'Till' } })
  const drawer = await createSpec(team, at.projectId, { name: 'New drawer', type: 'feature' })
  await owner.call('specs.features.setForSpec', { params: { orgId: at.orgId, specId: drawer.id }, body: { documentIds: [till.id] } })
  const params = { orgId: at.orgId, documentId: till.id }
  const { today } = await owner.call('specs.retirement.get', { params })
  const answer = async () => (await adam.call('specs.retirement.get', { params })).specs[0]!.answer
  await owner.call('specs.retirement.plan', { params, body: { reason: 'Nobody pays with cash.', retireOn: today, replacedById: null, touched: 'Two shops.', told: 'By letter.', approverId: team.people[ADAM]!.userId } })

  await openShown(page, team, `${base}/features/till`, page.locator('[data-editor-ready="true"]'))
  await showTab(page, 'history')
  const decide = page.locator(`[data-retirement-decide="${drawer.id}"]`)
  await decide.click()
  await dialog(page).locator('input[type="radio"][value="stops"]').check()
  await dialog(page).locator('textarea').fill('The drawer is not bought any more.')
  await adam.call('specs.retirement.decideWork', { params, body: { kind: 'spec', id: drawer.id, decision: 'goes_on', note: 'It is ordered already.' } })
  const save = () => dialog(page).locator('[data-retirement-save]').click()
  await save()
  await expect(dialog(page).getByText(en('specs.meanwhile.changed'))).toBeVisible()
  await expect(told(page)).toContainText('It is ordered already.')
  await expect(dialog(page).locator('textarea')).toHaveValue('The drawer is not bought any more.')
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  expect(await answer()).toMatchObject({ decision: 'goes_on', note: 'It is ordered already.' })
  await save()
  await expect(dialog(page)).toHaveCount(0)
  expect(await answer()).toMatchObject({ decision: 'stops', note: 'The drawer is not bought any more.' })
})

test('a role chosen on an old page lets nobody in again', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: SUE, orgRole: 'editor' }])
  const { page, adam, at, base } = await both(team)
  await addProjectMember(team, at.projectId, SUE, 'editor')
  const sue = team.people[SUE]!.userId
  const members = async () => (await adam.call('specs.members.list', { params: at, query: {} })).items.filter((one) => one.userId === sue).map((one) => one.role)
  const row = page.locator('tr').filter({ has: page.locator('[data-member-name]', { hasText: /sue/i }) })
  const choose = (role: string) => row.locator('select').selectOption(role)

  await openShown(page, team, `${base}/settings/members`, row)
  await adam.call('specs.members.put', { params: { ...at, userId: sue }, body: { role: 'commenter' } })
  await choose('viewer')
  const said = page.getByText(/^What .*sue.* may do here changed while you had this open/i)
  await expect(said).toBeVisible()
  await expect(row.locator('select')).toHaveValue('commenter')
  expect(await members()).toEqual(['commenter'])
  await choose('viewer')
  await expect(said).toHaveCount(0)
  await expect.poll(members).toEqual(['viewer'])

  await adam.call('specs.members.remove', { params: { ...at, userId: sue } })
  await choose('editor')
  await expect(said).toBeVisible()
  await expect(row).toHaveCount(0)
  await expectNoSeriousViolations(page)
  expect(await members()).toEqual([])

  // the same in Share of a document
  const doc = await adam.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'till', title: 'Till' } })
  const share = { params: { orgId: at.orgId, documentId: doc.id, userId: sue } }
  await adam.call('specs.shares.put', { ...share, body: { role: 'commenter' } })
  await openShown(page, team, `${base}/features/till`, page.locator('[data-editor-ready="true"]'))
  await runDocumentAction(page, 'shares.share')
  const shared = dialog(page).locator(`[data-share-row="${sue}"]`)
  await expect(shared).toBeVisible()
  await adam.call('specs.shares.remove', share)
  await shared.locator('select').selectOption('viewer')
  await expect(dialog(page).getByText(/^What .*sue.* may do here changed while you had this open/i)).toBeVisible()
  await expect(shared).toHaveCount(0)
  expect((await adam.call('specs.shares.list', { params: { orgId: at.orgId, documentId: doc.id } })).items).toEqual([])
})

test('a page that somebody else deletes says so by its name, and gives back what was typed on it', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  team.owner.consoleGuard.allow('the server responded with a status of 404')
  const gone = page.locator('[data-page-gone]')
  const words = 'The bank answers on Monday, so nothing goes out before.'

  const item = await adam.call('specs.workItems.create', { params: at, body: { title: 'Wire the till' } })
  const address = specsPaths.item(team.orgSlug, KEY, item.key)
  await openShown(page, team, address, itemTitle(page))
  await page.locator('[data-item-comment-input]').fill(words)
  await adam.call('specs.workItems.delete', { params: { orgId: at.orgId, key: item.key } })
  await expect(gone).toContainText('“Wire the till” was here when you opened it.')
  await expect(gone.locator('[data-kept-words]')).toHaveText([words])
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 360, height: 640 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await gone.locator('[data-page-home]').click()
  await expect(page).toHaveURL(base)
  // back on it, by whoever left without copying: the name is known, and the words are still there
  await page.goBack()
  await expect(gone).toContainText('“Wire the till” was here when you opened it.')
  await expect(gone.locator('[data-kept-words]')).toHaveText([words])
  // loaded anew, the page is like any that is not there
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
  await expect(page.getByText(en('web.shell.notFound.description'))).toBeVisible()
  await expect(gone).toHaveCount(0)
  await expect(page.locator('[data-page-home]')).toHaveText('Go to Shop')

  await page.setViewportSize({ width: 1440, height: 900 })
  const spec = await createSpec(team, at.projectId, { name: 'Saved basket', type: 'feature' })
  await openShown(page, team, specsPaths.spec(team.orgSlug, KEY, spec.slug), page.locator('[data-editor-ready="true"]'))
  await adam.call('specs.specs.delete', { params: { orgId: at.orgId, specId: spec.id } })
  await expect(gone).toContainText('“Saved basket” was here when you opened it.')
  // Adam brings it back: the page is there again by itself
  await adam.call('specs.specs.restore', { params: { orgId: at.orgId, specId: spec.id } })
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
  await expect(gone).toHaveCount(0)
})
