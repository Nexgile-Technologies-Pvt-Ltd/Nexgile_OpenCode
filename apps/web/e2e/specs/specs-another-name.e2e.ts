/**
 * Somebody gives a thing another name (QAL):
 *
 * - an address of before, in a bookmark or in a message, leads to the thing by its name of today: a document of each kind and a whole
 *   project. When another thing takes the name, the address is that one's;
 * - who saves something else in a form that is open does not take the new name back;
 * - pages that are open show the new name without a reload.
 */
import { randomUUID } from 'node:crypto'
import type { PlatformClient } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { clientOf, createProject, createSpec, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { ADAM, both, dialog, KEY, told } from './support/two-people.ts'

const DOCUMENTS = [
  { kind: 'feature', place: 'features', name: 'basket', title: 'Basket' },
  { kind: 'system_design', place: 'design', name: 'checkout-service', title: 'Checkout service', scope: 'service' },
  { kind: 'product', place: 'product', name: 'who-buys', title: 'Who buys here' },
  { kind: 'skill', place: 'skills', name: 'triage', title: 'Triage' },
] as const

type Made = (typeof DOCUMENTS)[number] & { id: string }

async function documentsOf(client: PlatformClient, params: { orgId: string; projectId: string }): Promise<Made[]> {
  const made: Made[] = []
  for (const document of DOCUMENTS) {
    const { place: _place, ...body } = document
    made.push({ ...document, id: (await client.call('specs.projectDocs.create', { params, body })).id })
  }
  return made
}

test('an address of before leads to the document, and to another one that has the name by now', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  // a screen reader has the title as the heading of the page too, before the text with its own is there
  const heading = (words: string) => page.locator('h1', { hasText: words }).first()
  for (const { id, place, name, title, kind } of await documentsOf(adam, at)) {
    const one = { orgId: at.orgId, documentId: id }
    // the page that is open goes on under the new address
    await openShown(page, team, `${base}/${place}/${name}`, heading(title))
    await adam.call('specs.projectDocs.update', { params: one, body: { name: `${name}-2`, title: `${title} of today` } })
    await expect(heading(`${title} of today`), kind).toBeVisible()
    // the address of before, opened anew
    await openShown(page, team, `${base}/${place}/${name}?from=mail`, heading(`${title} of today`))
    await expect(page, kind).toHaveURL(new RegExp(`/${place}/${name}-2(\\?|$)`))
    // twice renamed: the first address leads there too
    await adam.call('specs.projectDocs.update', { params: one, body: { name: `${name}-3` } })
    await openShown(page, team, `${base}/${place}/${name}`, heading(`${title} of today`))
    await expect(page, kind).toHaveURL(new RegExp(`/${place}/${name}-3(\\?|$)`))
  }
  // somebody makes a feature with the name of before: the address is its own
  await adam.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'basket', title: 'Basket for gifts' } })
  await openShown(page, team, `${base}/features/basket`, heading('Basket for gifts'))
  await expect(page).toHaveURL(/\/features\/basket$/)
  await openShown(page, team, `${base}/features/basket-2`, heading('Basket of today'))
  await expect(page).toHaveURL(/\/features\/basket-3$/)
})

test('a project with another short name: each address of before leads on, with what stands behind it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const spec = await createSpec(team, at.projectId, { name: 'Keep the basket', type: 'feature' })
  await adam.call('specs.projects.update', { params: at, body: { key: 'STORE' } })
  const of = (key: string) => specsPaths.project(team.orgSlug, key)

  await openShown(page, team, `${base}/requirements?view=mine`, page.locator('h1').first())
  await expect(page).toHaveURL(new RegExp(`${of('STORE')}/requirements`))
  await openShown(page, team, specsPaths.spec(team.orgSlug, KEY, spec.slug, 'requirements'), page.locator('[data-spec-editor-content]'))
  await expect(page).toHaveURL(new RegExp(`${of('STORE')}/s/${spec.slug}/requirements`))

  // another project takes the short name: its addresses are its own
  await createProject(team, { name: 'Outlet', key: KEY })
  await openShown(page, team, base, page.locator('h1').first())
  await expect(page).toHaveTitle(/Outlet/)
  await expect(page).toHaveURL(new RegExp(`${base}$`))
})

test('the settings of a project: a new description does not take back the name that a colleague gave it', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at } = await both(team)
  const form = page.locator('[data-general-settings]')
  const [name, description, save] = [form.locator('[name="name"]'), form.locator('[name="description"]'), form.locator('[data-save-project]')]
  const now = async () => {
    const { name: called, description: about } = await adam.call('specs.projects.get', { params: at })
    return { called, about }
  }
  await openShown(page, team, specsPaths.settings(team.orgSlug, KEY, 'general'), save)
  await description.fill('Where people buy.')
  await adam.call('specs.projects.update', { params: at, body: { name: 'Big store' } })
  await expect(name).toHaveValue('Big store', { timeout: 60_000 })
  await expect(description).toHaveValue('Where people buy.')
  await expect(told(page)).toHaveCount(0)
  await save.click()
  await expect(form.getByText(en('specs.project.settings.saved'))).toBeVisible()
  expect(await now()).toEqual({ called: 'Big store', about: 'Where people buy.' })

  // both give it a name: the form says which one it has now, and whoever saves knows it
  await name.fill('Shop of today')
  await adam.call('specs.projects.update', { params: at, body: { name: 'Corner shop' } })
  await expect(told(page)).toContainText('Corner shop', { timeout: 60_000 })
  await expect(name).toHaveValue('Shop of today')
  await expectNoSeriousViolations(page, { include: '[data-general-settings]' })
  await save.click()
  await expect(form.getByText(en('specs.project.settings.saved'))).toBeVisible()
  await expect(told(page)).toHaveCount(0)
  expect(await now()).toEqual({ called: 'Shop of today', about: 'Where people buy.' })
})

test('a dialog for a new name sends only what its person changed', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  for (const { id, place, name, title, kind } of await documentsOf(adam, at)) {
    const one = { orgId: at.orgId, documentId: id }
    // the bar has a heading with these words, and the text too once it is there
    await openShown(page, team, `${base}/${place}/${name}`, page.locator('h1', { hasText: title }).first())
    await (await inDocumentMenu(page, '[data-item-rename]')).click()
    const form = dialog(page)
    await form.locator('[name="name"], [data-rename-skill-name]').fill(`${name}-new`)
    // Adam gives it another title while Olivia types a new address
    await adam.call('specs.projectDocs.update', { params: one, body: { title: `${title} by Adam` } })
    await expect(page.locator('h1', { hasText: `${title} by Adam` }).first(), kind).toBeAttached()
    await form.locator('button[type="submit"]').click()
    await expect(form, kind).toHaveCount(0)
    await expect.poll(async () => {
      const { name: called, title: words } = (await adam.call('specs.projectDocs.list', { params: at, query: { kind } })).items.find((one) => one.id === id)!
      return { called, words }
    }, { message: kind }).toEqual({ called: `${name}-new`, words: `${title} by Adam` })
  }
})

test('open pages show the new name: a theme on its message and in the list of themes, a spec on its work item', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const org = { orgId: at.orgId }
  const { theme } = await adam.call('specs.themes.create', { params: at, body: { title: 'Lost baskets' } }, { idempotencyKey: randomUUID() })
  const { item: message } = await adam.call('specs.feedback.submit', { params: at, body: { title: 'My basket is gone', body: 'It was full.' } }, { idempotencyKey: randomUUID() })
  const { item: read } = await adam.call('specs.feedback.get', { params: { ...org, itemId: message.id } })
  await adam.call('specs.feedback.update', { params: { ...org, itemId: message.id }, body: { updatedAt: read.updatedAt, themeId: theme.id } })
  // Olivia comes back to the window: before that it is read again once a minute
  const rename = async (title: string) => {
    await adam.call('specs.themes.update', { params: { ...org, themeId: theme.id }, body: { title } })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }

  const shown = page.locator(`[data-feedback-item="${message.key}"]`)
  await openShown(page, team, `${base}/feedback/${message.key}`, shown.getByText('Lost baskets').first())
  await rename('Baskets that vanish')
  await expect(shown.getByText('Baskets that vanish').first()).toBeVisible()
  await expect(shown).not.toContainText('Lost baskets')

  const row = page.locator(`[data-theme-row="${theme.key}"]`)
  await openShown(page, team, `${base}/feedback/themes`, row)
  await rename('Baskets that come back')
  await expect(row).toContainText('Baskets that come back')

  const spec = await createSpec(team, at.projectId, { name: 'Keep the basket', type: 'feature' })
  const item = await adam.call('specs.workItems.create', { params: at, body: { title: 'Show the basket', specId: spec.id } })
  const link = page.locator('[data-item-spec]')
  await openShown(page, team, `${base}/items/${item.key}`, link)
  await expect(link).toContainText('Keep the basket')
  await adam.call('specs.specs.update', { params: { ...org, specId: spec.id }, body: { title: 'Keep the basket for a year' } })
  await expect(link).toContainText('Keep the basket for a year', { timeout: 15_000 })
})
