/**
 * A project as a whole (#1684) on the local stack:
 *
 * - With the keyboard: its name and description, a new project from this one, and deleting it. The focus goes back to the button of the menu,
 *   and to the heading once the project is gone. With axe in both themes, on a phone and at 320 px.
 * - The new project has the same files, says where it is from, and asks for the approvals again. An answer that got lost makes no second one.
 * - Who deleted a project finds it again on the start page, and brings it back.
 * - Refusals say what to do: a published release, and an organisation that has all its projects.
 * - Two people at once: each keeps what they changed, and a project that somebody else deleted meanwhile is deleted.
 * - A viewer has neither the menu nor the list of deleted projects.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const menu = (page: Page) => page.getByRole('button', { name: en('studio.project.menu'), exact: true })
const choose = async (page: Page, entry: 'studio.project.about.heading' | 'studio.project.copy.heading' | 'studio.project.delete.menu') => {
  await menu(page).click()
  await page.getByRole('menuitem', { name: en(entry), exact: true }).click()
}
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('with the keyboard: the name and the description', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project))
  await expect(heading(page, 'Refund a customer')).toBeVisible()
  await menu(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem')).toHaveText([en('studio.project.about.heading'), en('studio.project.copy.heading'), en('studio.project.delete.menu')])
  await expectAccessible(page)
  await shot(page, 'menu')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: en('studio.project.about.heading') })
  const name = dialog.getByLabel(en('studio.projects.title'))
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Refund a customer')
  await expectAccessible(page)
  await shot(page, 'name')

  await name.fill(' ')
  await page.keyboard.press('Enter')
  await expect(dialog.getByText(en('studio.projects.titleMissing'))).toBeVisible()
  await expect(name).toBeFocused()
  await name.fill('Refund a guest')
  await dialog.getByLabel(en('studio.project.about.description')).fill('For the hotels in Graz')
  await dialog.getByRole('button', { name: en('studio.project.about.save') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(heading(page, 'Refund a guest')).toBeVisible()
  await expect(menu(page)).toBeFocused()

  await page.goto(studioPaths.home(org.slug))
  await expect(page.locator(`[data-studio-project-row="${project.id}"]`)).toContainText('For the hotels in Graz')
})

test('somebody else was faster: both changes stay, a deleted project is deleted, and any name fits', async ({ page, org, consoleGuard }) => {
  // The longest name there can be: its copy has no room for “(copy)”
  const long = `استرداد 🧾 A${'🧾'.repeat(94)}`
  expect(long).toHaveLength(200)
  const project = await makeProject(page.request, org, long, example('refund'))
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  await page.goto(projectPath(org, project))
  await expect(heading(page, long)).toBeVisible()
  await expectNoSidewaysScroll(page, 'a long name')
  await choose(page, 'studio.project.about.heading')
  await client.call('studio.projects.update', { params, body: { title: 'Refund a guest' } })
  const about = page.getByRole('dialog', { name: en('studio.project.about.heading') })
  await about.getByLabel(en('studio.project.about.description')).fill('For the hotels in Graz')
  await about.getByRole('button', { name: en('studio.project.about.save') }).click()
  await expect(heading(page, 'Refund a guest')).toBeVisible()
  expect(await client.call('studio.projects.get', { params })).toMatchObject({ title: 'Refund a guest', description: 'For the hotels in Graz' })

  await client.call('studio.projects.update', { params, body: { title: long } })
  await page.reload()
  await choose(page, 'studio.project.copy.heading')
  const copy = page.getByRole('dialog', { name: en('studio.project.copy.heading') })
  await copy.getByRole('button', { name: en('studio.projects.make') }).click()
  await expect(page).not.toHaveURL(new RegExp(project.id))
  await expect(heading(page, long)).toBeVisible()

  await page.goto(projectPath(org, project))
  await choose(page, 'studio.project.delete.menu')
  await client.call('studio.projects.delete', { params })
  consoleGuard.allow(/Failed to load resource/)
  await page.getByRole('dialog').getByRole('button', { name: en('studio.project.delete.button') }).click()
  await expect(page.getByRole('button', { name: en('studio.project.deleted.bringBack') })).toBeVisible()
})

test('a new project from this one: the same files, where they are from, and one project for a lost answer', async ({ page, org, consoleGuard }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project))
  await choose(page, 'studio.project.copy.heading')
  const dialog = page.getByRole('dialog', { name: en('studio.project.copy.heading') })
  await expect(dialog.getByLabel(en('studio.projects.title'))).toHaveValue('Refund a customer (copy)')
  await expect(dialog).toContainText('begins with the files of version 1')
  await expectAccessible(page)
  await shot(page, 'copy')

  // The project is made, and no answer arrives, also when the page asks again by itself
  consoleGuard.allow(/ERR_FAILED|Failed to load resource/)
  let lost = 0
  await page.route('**/studio/projects', async (route) => {
    if (route.request().method() !== 'POST' || lost === 3) return route.fallback()
    lost += 1
    await route.fetch()
    await route.abort()
  })
  const make = dialog.getByRole('button', { name: en('studio.projects.make') })
  await make.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await make.click()
  await expect(heading(page, 'Refund a customer (copy)')).toBeVisible()
  await expect(page).not.toHaveURL(new RegExp(project.id))

  const client = platformClient(page.request)
  const { projects } = await client.call('studio.projects.list', { params: { orgId: org.id } })
  expect(projects.map(({ title }) => title).sort()).toEqual(['Refund a customer', 'Refund a customer (copy)'])
  const copy = projects.find(({ title }) => title.endsWith('(copy)'))!
  const [mine, theirs] = await Promise.all([copy, project].map(({ id }) => client.call('studio.versions.package', { params: { orgId: org.id, projectId: id, version: 1 } })))
  expect(mine!.files).toEqual(theirs!.files)
  const { versions } = await client.call('studio.versions.list', { params: { orgId: org.id, projectId: copy.id } })
  expect(versions.map(({ message }) => message)).toEqual(['Copied from version 1 of Refund a customer'])
})

test('deleted, found again on the start page, and brought back; a published release keeps the project', async ({ page, org, consoleGuard }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(studioPaths.home(org.slug))
  const deleted = page.getByRole('button', { name: en('studio.projects.deleted.heading') })
  await deleted.click()
  await expect(page.getByText(en('studio.projects.deleted.none'))).toBeVisible()

  await page.goto(projectPath(org, project))
  consoleGuard.allow(/Failed to load resource/)
  // A release is published: the project stays, and the dialog says what comes first
  let isRefused = false
  await page.route(`**/studio/projects/${project.id}`, (route) => {
    if (route.request().method() !== 'DELETE' || isRefused) return route.fallback()
    isRefused = true
    return route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'A release is published.', requestId: 'r-1', details: { reason: 'has_releases' } } } })
  })
  await choose(page, 'studio.project.delete.menu')
  const dialog = page.getByRole('dialog', { name: 'Delete “Refund a customer”?' })
  await expectAccessible(page)
  await shot(page, 'delete')
  const yes = dialog.getByRole('button', { name: en('studio.project.delete.button') })
  await yes.click()
  await expect(dialog.getByText(en('studio.errors.hasReleases'))).toBeVisible()
  await yes.click()
  await expect(dialog).toHaveCount(0)
  await expect(heading(page, en('studio.project.deleted.title'))).toBeFocused()
  await expect(page.getByRole('button', { name: en('studio.project.deleted.bringBack') })).toBeVisible()

  await page.goto(studioPaths.home(org.slug))
  await expect(page.locator('[data-studio-empty]')).toBeVisible()
  await deleted.click()
  const link = page.getByRole('link', { name: 'Refund a customer', exact: true })
  await expect(page.locator('[data-deleted-projects="1"]')).toContainText('It can be brought back until')
  await expectAccessible(page)
  await shot(page, 'deleted')
  await link.click()
  await page.getByRole('button', { name: en('studio.project.deleted.bringBack') }).click()
  await expect(heading(page, 'Refund a customer')).toBeVisible()
  await expect(menu(page)).toBeVisible()
})

test('on a phone and at 320 px everything has its place, and a viewer has no menu', async ({ page, org, addMember, signInAs, browser }) => {
  const project = await makeProject(page.request, org, 'Refund a customer who bought a very long thing in a shop with a very long name', example('refund'))
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    await page.goto(projectPath(org, project))
    await expect(menu(page)).toBeInViewport()
    await expectNoSidewaysScroll(page, `the project at ${width} px`)
    await shot(page, `page-${width}`)
    for (const [entry, title] of [['studio.project.about.heading', en('studio.project.about.heading')], ['studio.project.copy.heading', en('studio.project.copy.heading')], ['studio.project.delete.menu', /^Delete “Refund/]] as const) {
      await choose(page, entry)
      const dialog = page.getByRole('dialog', { name: title })
      const cancel = dialog.getByRole('button', { name: en('common.cancel') })
      await expect(cancel).toBeInViewport()
      await expectNoSidewaysScroll(page, `${entry} at ${width} px`)
      await cancel.click()
      await expect(menu(page)).toBeFocused()
    }
  }
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project))
    await expect(theirs.locator('[data-studio-project][data-ready]')).toBeVisible()
    await expect(menu(theirs)).toHaveCount(0)
    await theirs.goto(studioPaths.home(org.slug))
    await expect(theirs.locator('[data-studio-home][data-ready]')).toBeVisible()
    await expect(theirs.locator('[data-studio-deleted]')).toHaveCount(0)
  } finally {
    await context.close()
  }
})
