/**
 * Two people change the same words at the same moment (END-5, #2215): the name of a project, a group, a set of tests, a Runtime, and the owner of a decision table. The second one is told
 * what stands there now, keeps what they typed, and nothing is overwritten in silence. The requests alone: `changed_meanwhile` in the integration tests of apps/platform-api/src/studio.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { leaveStudio, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'
import { makeSet, testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  consoleGuard.allow(/409 \(Conflict\)/)
  await openStudio(page.request, org)
  for (const group of ['org', 'flw'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['org', 'flw'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

interface Place {
  /** To the open form. */
  open(): Promise<void>
  field: Locator
  save: Locator
  /** What somebody else writes, or what stands there. */
  api: { write(words: string): Promise<unknown>; read(): Promise<string> }
}
/** Two people have the same form open. The other one saves first. */
async function theOtherWasFaster(page: Page, { open, field, save, api }: Place): Promise<void> {
  await open()
  await field.fill('My words 🧾')
  await api.write('Their words <b>ß</b>')
  await save.click()
  const told = page.getByText('It says “Their words <b>ß</b>” now.')
  await expect(told).toBeVisible()
  await expect(field).toHaveValue('My words 🧾')
  expect(await api.read()).toBe('Their words <b>ß</b>')
  await expectNoSeriousViolations(page)
  // they know now what they replace
  await save.click()
  await expect(field).toBeHidden()
  await expect.poll(api.read).toBe('My words 🧾')
}
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const studioOf = (page: Page, org: StudioOrg) => ({ call: platformClient(page.request).call, params: { orgId: org.id } })

test('the name of a project: the second person is told, and another field that the other one wrote stays', async ({ page, org }) => {
  const { call, params } = studioOf(page, org)
  const { id: projectId } = await makeProject(page.request, org, 'Refunds', example('refund'))
  const project = { ...params, projectId }
  await theOtherWasFaster(page, {
    open: async () => {
      await page.goto(projectPath(org, { id: projectId }))
      await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
      await page.getByRole('menuitem', { name: en('studio.project.about.heading'), exact: true }).click()
    },
    field: dialog(page, 'studio-describe-project').getByLabel(en('studio.projects.title')),
    save: dialog(page, 'studio-describe-project').getByRole('button', { name: en('studio.project.about.save') }),
    api: {
      write: (title) => call('studio.projects.update', { params: project, body: { title, description: 'Who pays what' } }),
      read: async () => (await call('studio.projects.get', { params: project })).title,
    },
  })
  expect((await call('studio.projects.get', { params: project })).description).toBe('Who pays what')
  await expect(page.getByText('My words 🧾').first()).toBeVisible()
})

test('the name of a group', async ({ page, org }) => {
  const { call, params } = studioOf(page, org)
  const { group } = await call('studio.groups.create', { params, body: { name: 'Payables', description: 'Pays the bills.' } })
  const at = { ...params, groupId: group.id }
  await theOtherWasFaster(page, {
    open: async () => {
      await page.goto(`${studioPaths.home(org.slug)}/access/groups/${group.id}`)
      await page.locator('[data-group-change]').click()
    },
    field: page.locator('[data-group-name]'),
    save: dialog(page, 'studio-group').getByRole('button', { name: en('studio.project.about.save') }),
    // the other person writes both fields, and this one changes only the name
    api: { write: (name) => call('studio.groups.update', { params: at, body: { name, description: 'Pays every bill.' } }), read: async () => (await call('studio.groups.get', { params: at })).group.name },
  })
  expect((await call('studio.groups.get', { params: at })).group.description).toBe('Pays every bill.')
})

test('the name of a set of tests', async ({ page, org }) => {
  const { call, params } = studioOf(page, org)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const set = await makeSet(page.request, org, project)
  const at = { ...params, projectId: project.id }
  await theOtherWasFaster(page, {
    open: () => page.goto(testsPath(org, project, { set: set.id, page: 'edit' })).then(() => {}),
    field: page.locator('[data-set-title]'),
    save: page.locator('[data-save-set]'),
    api: { write: (title) => call('studio.tests.updateSet', { params: { ...at, setId: set.id }, body: { title } }), read: async () => (await call('studio.tests.get', { params: at })).sets.find((one) => one.id === set.id)!.title },
  })
})

test('the name of a Runtime', async ({ page, org }) => {
  const { call, params } = studioOf(page, org)
  const { runtime } = await call('studio.runtimes.create', { params, body: { name: 'Werk Kiel' } })
  const at = { ...params, runtimeId: runtime.id }
  await theOtherWasFaster(page, {
    open: async () => {
      await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
      await page.locator('[data-runtime-action="rename"]').click()
    },
    field: dialog(page, 'studio-rename-runtime').getByLabel(en('studio.runtimes.name')),
    save: dialog(page, 'studio-rename-runtime').getByRole('button', { name: en('studio.runtimes.rename.save') }),
    api: { write: (name) => call('studio.runtimes.rename', { params: at, body: { name } }), read: async () => (await call('studio.runtimes.get', { params: at })).name },
  })
})

test('who answers for a decision table: the page shows the other one, and a second press replaces them', async ({ page, org }) => {
  const { call, params } = studioOf(page, org)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const made = await call('studio.decisionTables.create', { params, body: { projectId: project.id, rule: 'refund-allowed', base: project.version } })
  const at = { ...params, tableId: made.table.id }
  const owner = async () => (await call('studio.decisionTables.get', { params: at })).table.owner
  await page.goto(`${studioPaths.home(org.slug)}/decision-tables/${made.table.id}`)
  await page.locator('[data-library-owner]').click()
  await dialog(page, 'table-owner').getByLabel(en('studio.registry.owner.role'), { exact: true }).check()
  await page.locator('[data-owner-role]').fill('head-of-sales')
  await call('studio.decisionTables.change', { params: at, body: { owner: { role: 'head-of-support' } } })
  await page.locator('[data-owner-save]').click()
  await expect(dialog(page, 'table-owner')).toContainText(en('studio.errors.changedMeanwhile'))
  await expect(page.locator('[data-owner-role]')).toHaveValue('head-of-sales')
  expect(await owner()).toEqual({ role: 'head-of-support' })
  await page.locator('[data-owner-save]').click()
  await expect(dialog(page, 'table-owner')).toBeHidden()
  expect(await owner()).toEqual({ role: 'head-of-sales' })
})
