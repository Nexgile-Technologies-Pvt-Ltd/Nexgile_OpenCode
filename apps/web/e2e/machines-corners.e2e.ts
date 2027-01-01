/**
 * What goes wrong and what is unusual on the page of own machines (MCH-9, MCH-10), with the platform's own answers on the local stack:
 *
 * - Answers that take five seconds, two tabs that change one pool, a press twice, Back and Forward, a reload in the middle, 200 % zoom.
 * - A sign-in that ends while somebody fills in a pool, and a right that is taken away meanwhile.
 * - A personal space: nothing speaks of an organisation, an owner or a colleague.
 * - The form of a pool among 500 people and 1,000 repositories, with names in every script.
 */
import type { Page } from '@playwright/test'
import type { MachinePool } from '@nexgile/platform-client'
import { id } from '../src/settings/__tests__/machines-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories } from './support/code-findings.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { FLAG, m, machinesPage, picture } from './support/machines-page.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { asOwner } from './support/workspace.ts'

test.beforeEach(async ({ org }) => setFlag(FLAG, '--allow-org', org.slug))
test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

const p = (key: string, values?: Record<string, string | number>) => m(`pools.${key}`, values)
const poolRow = (page: Page, name: string) => page.locator('[data-machine-pools] [data-machine-pool]', { hasText: name })
const dialogOf = (page: Page) => page.getByRole('dialog')
const nameIn = (page: Page) => dialogOf(page).getByRole('textbox', { name: p('name') })
const save = (page: Page) => page.locator('[data-pool-save]')
/** The page speaks of pools once there is a machine or a pool. */
const makePool = (org: TestOrg, name = 'Halle 0') => asOwner(org, client => client.call('machines.pools.create', { params: { orgId: org.id }, body: { name, usedBy: 'asked' } }))
const poolsOf = (org: TestOrg): Promise<MachinePool[]> => asOwner(org, async client => (await client.call('machines.list', { params: { orgId: org.id } })).pools)

test('answers that take five seconds, a press twice, two tabs, a reload in the middle, and 200 % zoom', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  await makePool(org)
  let wait = 5_000
  await page.route(`**/api/v1/orgs/${org.id}/machine*`, async (route) => {
    await new Promise(done => setTimeout(done, wait))
    await route.continue().catch(() => {})
  })
  await page.goto(machinesPage(org))
  // something says that it is read, and nothing says that there is no machine
  await expect(page.locator('main').getByRole('status').or(page.locator('main [aria-busy="true"]')).first()).toBeVisible()
  await expect(page.getByText(m('empty'), { exact: true })).toHaveCount(0)
  await expect(poolRow(page, 'Halle 0')).toBeVisible({ timeout: 20_000 })

  // pressed twice while the platform is slow: one pool
  wait = 1_500
  await page.locator('[data-pool-new]').click()
  await nameIn(page).fill('Halle 1')
  await save(page).dblclick()
  await expect(save(page)).toBeDisabled()
  await expect(save(page)).toHaveText(en('web.settings.network.saving'))
  await expect(dialogOf(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(poolRow(page, 'Halle 1')).toHaveCount(1, { timeout: 15_000 })
  expect(await poolsOf(org)).toHaveLength(2)
  wait = 0

  // two tabs have the form open: the second one is told, and what it typed stays
  const other = await page.context().newPage()
  await other.goto(machinesPage(org))
  for (const tab of [page, other]) await poolRow(tab, 'Halle 1').locator('[data-pool-open]').click()
  await nameIn(page).fill('Halle 2')
  await nameIn(other).fill('Halle 3')
  await save(page).click()
  await expect(poolRow(page, 'Halle 2')).toBeVisible()
  await save(other).click()
  await expect(dialogOf(other).getByText(p('problem.changed'))).toBeVisible()
  await expect(nameIn(other)).toHaveValue('Halle 3')
  expect((await poolsOf(org)).map(one => one.name)).toEqual(['Halle 0', 'Halle 2'])
  // without the form both show the same
  await other.keyboard.press('Escape')
  await expect(poolRow(other, 'Halle 2')).toBeVisible()
  await other.close()

  // a reload with the form open, and Back and Forward: nothing is made
  await page.locator('[data-pool-new]').click()
  await nameIn(page).fill('Never saved')
  await page.reload()
  await expect(poolRow(page, 'Halle 2')).toBeVisible()
  await expect(dialogOf(page)).toHaveCount(0)
  await page.goto(`/o/${org.slug}/settings/api-tokens`)
  await page.goBack()
  await expect(poolRow(page, 'Halle 2')).toBeVisible()
  expect(await poolsOf(org)).toHaveLength(2)

  // 200 % of 1280 pixels
  await page.setViewportSize({ width: 640, height: 400 })
  expect(await sideways(page)).toEqual([])
  await poolRow(page, 'Halle 2').locator('[data-pool-open]').click()
  await expect(save(page)).toBeVisible()
  expect(await sideways(page)).toEqual([])
  await expectNoSeriousViolations(page)
})

test('a sign-in that ends while a pool is filled in, and a right that is taken away meanwhile', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|403)/)
  const long = 'The machines of the hall in Duisburg'
  await makePool(org)
  await page.goto(machinesPage(org))
  await page.locator('[data-pool-new]').click()
  await nameIn(page).fill(long)
  await signInEnds(page, save(page))
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(long)
  await signInAs(page, org.owner.email, machinesPage(org))
  const kept = page.locator('[data-kept-typing]')
  await expect(kept.locator('[data-kept-words]')).toHaveText(long)
  await page.locator('[data-pool-new]').click()
  await expect(nameIn(page)).toBeVisible()
  await expectNoSeriousViolations(page)
  await nameIn(page).fill(long)
  await save(page).click()
  await expect(poolRow(page, long)).toBeVisible()

  // an administrator who is made an editor while the form is open
  const userId = await addMember(org, 'admin@acme.test', 'admin')
  const context = await page.context().browser()!.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'admin@acme.test', machinesPage(org))
    await poolRow(theirs, long).locator('[data-pool-open]').click()
    await nameIn(theirs).fill('Mine now')
    await asOwner(org, client => client.call('orgs.members.update', { params: { orgId: org.id, userId }, body: { role: 'editor' } }))
    await save(theirs).click()
    await expect(theirs.locator('[data-machine-pools]').or(dialogOf(theirs)).first()).toBeVisible()
    await expect.poll(async () => (await theirs.locator('body').innerText()).includes(en('web.settings.notAllowed'))).toBe(true)
    expect((await poolsOf(org)).map(one => one.name)).toEqual(['Halle 0', long])
    await theirs.reload()
    await expect(theirs.locator('main')).toBeVisible()
    await expect(theirs.locator('[data-pool-new]')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('a personal space: no word is about an organisation, and a pool is for repositories', async ({ org, browser }) => {
  test.slow()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  await signInAs(page, 'member@acme.test')
  const { org: space } = await platformClient(page.request).call('me.personalSpace.create', {})
  await setFlag(FLAG, '--allow-org', space.slug)
  try {
    const speaksOfNoOrganisation = async (where: string) => expect((await page.locator('main, [role="dialog"]').allInnerTexts()).join('\n'), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague/i)
    await page.goto(`/o/${space.slug}/settings/machines`)
    await expect(page.locator('[data-machine-pair]')).toBeVisible()
    await speaksOfNoOrganisation('the page without a machine')
    await page.locator('[data-machine-pair]').click()
    await expect(page.locator('[data-pair-commands]')).toBeVisible()
    await speaksOfNoOrganisation('pairing')
    await page.locator('[data-pair-close]').click()
    const target = { orgId: space.id }
    const { pool } = await platformClient(page.request).call('machines.pools.create', { params: target, body: { name: 'At home', usedBy: 'all' } })
    await page.reload()
    await expect(poolRow(page, 'At home')).toBeVisible()
    await speaksOfNoOrganisation('the page')
    await picture(page, 'corners-personal')
    await page.locator('[data-pool-new]').click()
    await dialogOf(page).getByRole('radio', { name: p('for.listedRepositories') }).check()
    await expect(dialogOf(page).locator('[data-pool-people]')).toHaveCount(0)
    await speaksOfNoOrganisation('a pool')
    await picture(page, 'corners-personal-pool')
    // it goes, so that the next run begins with none
    await platformClient(page.request).call('machines.pools.remove', { params: { ...target, poolId: pool.id }, body: {} })
  } finally {
    await setFlag(FLAG, '--remove-allow-org', space.slug)
    await context.close()
  }
})

test('the form among 500 people and 1,000 repositories: both are found by typing, and names stand as they were typed', async ({ page, org, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/net::ERR_FAILED/)
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  try {
    const { workspace } = await connectRepositories(page.request, org, Array.from({ length: 1_000 }, (_, n) => `service-${String(n).padStart(4, '0')}`))
    await makePool(org)
    // 500 people cannot all sign in here: their list is put in
    const odd = ['Jürgen Groß 🏗️', 'فاطمة الزهراء', '<b>Bold</b> Person', `Long ${'name '.repeat(38)}`.trim()]
    const [one] = (await asOwner(org, client => client.call('orgs.members.list', { params: { orgId: org.id }, query: {} }))).items
    const people = [one!, ...Array.from({ length: 499 }, (_, n) => ({ ...one!, userId: id(9_000 + n), displayName: odd[n] ?? `Person ${n}`, email: `person-${n}@acme.test`, role: 'editor' as const }))]
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/members`, (route) => {
      const from = Number(new URL(route.request().url()).searchParams.get('cursor') ?? 0)
      return route.fulfill({ json: { items: people.slice(from, from + 100), nextCursor: from + 100 < people.length ? String(from + 100) : null } })
    })
    await page.goto(machinesPage(org))
    await page.locator('[data-pool-new]').click()
    const dialog = dialogOf(page)
    await nameIn(page).fill('Hall 7')
    await dialog.getByRole('radio', { name: p('for.listed'), exact: true }).check()
    const rows = dialog.locator('[data-pool-repositories]').getByRole('checkbox')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    await dialog.getByRole('searchbox', { name: p('findRepository') }).fill('service-0742')
    await expect(rows).toHaveCount(1)
    await rows.check()
    const person = dialog.getByRole('combobox', { name: p('addPerson') })
    for (const [typed, name] of [['jürgen', odd[0]!], ['فاطمة', odd[1]!], ['<b>', odd[2]!], ['long name', odd[3]!]] as const) {
      await person.fill(typed)
      await page.getByRole('option', { name }).first().click()
      await expect(dialog.locator('[data-pool-people]')).toContainText(name)
    }
    await expect(dialog.locator('b')).toHaveCount(0)
    expect(await sideways(page)).toEqual([])
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await expectNoSeriousViolations(page)
    await picture(page, 'corners-many')
    await page.setViewportSize({ width: 360, height: 740 })
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await picture(page, 'corners-many-phone')
    const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/machine-pools'))
    await page.route(`**/api/v1/orgs/${org.id}/machine-pools`, route => route.abort())
    await save(page).click()
    const body = (await sent).postDataJSON() as { repositoryIds: string[]; userIds: string[] }
    expect([body.repositoryIds.length, body.userIds]).toEqual([1, [0, 1, 2, 3].map(n => id(9_000 + n))])
    expect(workspace).toContain('shop-')
  } finally {
    await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
  }
})
