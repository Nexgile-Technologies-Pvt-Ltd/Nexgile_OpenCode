/**
 * Sets of rules (CTL-6, docs/cloud/rule-sets.md) in the browser: Settings > Rule sets. What a set does to a workspace that works is
 * `rule-sets-in-a-workspace.e2e.ts`; every kind of rule at the platform and in the runner is in their own tests.
 *
 * - the normal way: start from "Strict", say what differs, give it to a repository, a group and a workspace, see for a person what holds at two repositories and
 *   why, loosen it, compare it with another one, delete it; light and dark, 1440 to 360 pixels, axe;
 * - what is looser than the organisation: not offered, and said where a set has it already;
 * - who sees what: an admin, somebody with only the right to manage rules, an editor, another organisation; the right is taken away while the page is open;
 * - two people at one set; a name that is taken; two presses; a set that is deleted meanwhile;
 * - an answer that fails, a line that is cut while saving, answers that take five seconds; the sign-in ends while somebody writes a set;
 * - names that are long, written from right to left or look like HTML; 200 sets; one set at 1,000 places;
 * - with the keyboard only, at a zoom of 200 %; a personal space; the switch off.
 */
import type { Locator, Page } from '@playwright/test'
import { READY_SET_RULES, RULE_SET_LIMITS, type RuleSet } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { seedPeople } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { madeUpWorkspaces } from './support/made-up-workspaces.ts'
import { localStack } from './support/notifications.ts'
import { signedInRequestContext, signInEnds } from './support/people.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { giveRole, makeGroup, makeRole, rolesOn } from './support/roles.ts'
import { giveSet, madeUpTasks, makeSet, RULE_SETS_FLAG, ruleSetsOn } from './support/rule-sets.ts'
import { setFlag } from './support/admin.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch')

const r = (key: string, values?: Record<string, string | number>) => en(`web.settings.ruleSets.${key}`, values)
const setsPage = (org: { slug: string }) => `/o/${org.slug}/settings/rule-sets`
const main = (page: Page) => page.locator('[data-rule-sets]')
const card = (page: Page, id: string) => page.locator(`[data-rule-set="${id}"]`)
const cards = (page: Page) => page.locator('[data-rule-set]')
const rule = (of: Locator, kind: string) => of.locator(`tr[data-rule="${kind}"]`)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, kind: string) => dialog(page, 'rule-set').locator(`[data-rule-field="${kind}"]`)
const save = (page: Page) => dialog(page, 'rule-set').locator('[data-rule-set-save]')
const said = (page: Page) => page.locator('[data-rule-sets-said]')
const here = (page: Page) => page.locator('[data-rules-here]')
const holds = (page: Page, kind: string) => here(page).locator(`[data-rule-here="${kind}"]`)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])
const listed = (page: Page, org: TestOrg) => platformClient(page.request).call('ruleSets.list', { params: { orgId: org.id } })

async function openSets(page: Page, org: { slug: string }): Promise<void> {
  await expect(async () => {
    await page.goto(setsPage(org))
    await expect(main(page)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}

/** Chooses a workspace or a repository in "What holds here?". */
async function lookAt(page: Page, name: string): Promise<void> {
  await here(page).locator('[data-rule-here-place]').fill(name)
  await here(page).getByRole('option', { name }).first().click()
  await expect(here(page).locator('[data-rule-here-place]')).toHaveValue(name)
}

async function lookFor(page: Page, person: string): Promise<void> {
  await here(page).getByLabel(r('here.person'), { exact: true }).fill(person)
  await here(page).getByRole('option', { name: person }).first().click()
}

test('an owner starts from "Strict", gives it to a repository, a group and a workspace, sees what holds for somebody and why, loosens it, compares and deletes it', async ({ page, org, addMember, fakeGithub }) => {
  test.setTimeout(240_000)
  const mia = await addMember(org, 'member@acme.test', 'editor')
  await ruleSetsOn(org)
  const client = platformClient(page.request)
  await makeGroup(client, org, 'Outside help', [mia])
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo', 'hello-world'] })
  const [shop, hello] = [repositories.find(one => one.fullName.endsWith('/shop-demo'))!, repositories.find(one => one.fullName.endsWith('/hello-world'))!]
  const [checkout] = await madeUpWorkspaces(org, org.owner.userId, ['Checkout'], [mia])

  // nothing there yet: what to do first
  await openSets(page, org)
  await expect(page.locator('[data-rule-sets-none]')).toContainText(r('none'))
  await expect(holds(page, 'mode').locator('[data-rule-from]')).toHaveAttribute('data-rule-from', 'organization')
  await expectNoSeriousViolations(page)
  await shot(page, 'nothing-yet')
  await page.locator('[data-rule-set-ready="strict"]').click()
  const making = dialog(page, 'rule-set')
  await expect(making.getByLabel(r('form.name'), { exact: true })).toHaveValue(r('ready.strict'))
  await expect(field(page, 'mode')).toHaveValue('ask')
  await expect(field(page, 'threadsAtOnce')).toHaveValue('4')

  // what is wrong is said at its field, and the field gets the focus
  await field(page, 'threadsAtOnce').fill('many')
  await save(page).click()
  await expect(making).toContainText(r('problem.number', { max: RULE_SET_LIMITS.threads }))
  await expect(field(page, 'threadsAtOnce')).toBeFocused()
  await field(page, 'threadsAtOnce').fill('3')
  await making.getByLabel(r('form.description')).fill('For the payment service')
  await making.getByRole('checkbox', { name: r('form.only.skills') }).check()
  await field(page, 'skills').fill('review\ndeploy*')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `new-${colorScheme}`)
  }
  await save(page).click()
  await expect(making).toHaveCount(0)
  await expect(said(page)).toHaveText(r('new.done', { name: 'Strict' }))
  const strict = (await listed(page, org)).items[0]!
  expect(strict).toMatchObject({ name: 'Strict', ready: 'strict', description: 'For the payment service', rules: { ...READY_SET_RULES.strict, threadsAtOnce: 3, skills: ['review', 'deploy*'] } })
  await expect(card(page, strict.id).locator('[data-rule-set-nowhere]')).toHaveText(r('nowhere'))
  await expect(rule(card(page, strict.id), 'network')).toContainText(r('value.packagesOnly'))
  await expect(rule(card(page, strict.id), 'threadsAtOnce').getByRole('cell').last()).toContainText('3')
  await expect(rule(card(page, strict.id), 'size')).toHaveCount(0)

  // who has it: a repository, then a group and a workspace
  await card(page, strict.id).locator('[data-rule-set-places]').click()
  const places = dialog(page, 'rule-set-places')
  await expect(places.locator('[data-rule-places-none]')).toHaveText(r('nowhere'))
  await expect(places.locator('[data-rule-give]')).toBeDisabled()
  await places.getByRole('searchbox', { name: r('give.search') }).fill('shop')
  await places.getByRole('checkbox', { name: 'shop-demo' }).check()
  await expect(places.locator('[data-rule-give]')).toHaveText(r('give.confirm_one', { count: 1 }))
  await expectNoSeriousViolations(page)
  await shot(page, 'give')
  await places.locator('[data-rule-give]').click()
  await expect(places.locator('[data-rule-places-said]')).toHaveText(r('give.doneOne', { name: shop.fullName }))
  await expect(places.getByRole('checkbox', { name: 'shop-demo' })).toBeDisabled()
  await places.getByLabel(r('give.kind')).selectOption('group')
  await places.getByRole('searchbox', { name: r('give.search') }).fill('')
  await places.getByRole('checkbox', { name: 'Outside help' }).check()
  await places.getByLabel(r('give.kind')).selectOption('workspace')
  await places.getByRole('checkbox', { name: 'Checkout' }).check()
  await places.locator('[data-rule-give]').click()
  await expect(places.locator('[data-rule-places-said]')).toHaveText(r('give.done_other', { count: 2 }))
  await expect(places.locator('[data-rule-place]')).toHaveCount(3)
  await expectNoSeriousViolations(page)
  await shot(page, 'who-has-it')
  // and the workspace has it no more
  await places.locator('[data-rule-place^="workspace:"]').getByRole('button').click()
  await expect(places.locator('[data-rule-places-said]')).toHaveText(r('take.done', { name: 'Checkout' }))
  await expect(places.locator('[data-rule-place]')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(places).toHaveCount(0)
  await expect(card(page, strict.id).locator('[data-rule-set-places]')).toBeFocused()
  await expect(card(page, strict.id).locator('[data-rule-set-has="group"]')).toHaveText(r('named.group', { name: 'Outside help' }))
  await expect(card(page, strict.id).locator('[data-rule-set-has="repository"]')).toHaveText(r('named.repository', { name: shop.fullName }))

  // what holds: for the owner only at the shop, for Mia everywhere, through her group
  await lookAt(page, hello.fullName)
  await expect(holds(page, 'mode').locator('[data-rule-from]')).toHaveAttribute('data-rule-from', 'organization')
  await lookAt(page, shop.fullName)
  await expect(holds(page, 'mode').locator('[data-rule-from]')).toHaveAttribute('data-rule-from', strict.id)
  await expect(holds(page, 'mode')).toContainText(en('mode.askToEdit'))
  await expect(holds(page, 'mode').getByTitle(r('here.through', { set: 'Strict', places: r('named.repository', { name: shop.fullName }) }))).toBeVisible()
  await expect(holds(page, 'size').locator('[data-rule-from]')).toHaveAttribute('data-rule-from', 'organization')
  await lookAt(page, hello.fullName)
  await lookFor(page, 'Mia Member')
  await expect(holds(page, 'mode').getByTitle(r('here.through', { set: 'Strict', places: r('named.group', { name: 'Outside help' }) }))).toBeVisible()
  await expect(holds(page, 'threadsAtOnce')).toContainText('3')
  await lookAt(page, 'Checkout')
  await expect(here(page).locator('[data-rules-held="no"]')).toHaveText(r('here.notYet', { workspace: 'Checkout' }))

  // a second one is stricter in one rule and looser in another: each rule has its own winner
  const trying = await makeSet(client, org, { name: 'Trying things', rules: { mode: 'allow-all', threadsAtOnce: 2, sources: [] } })
  await giveSet(client, org, trying.id, [{ kind: 'repository', id: shop.id }])
  await openSets(page, org)
  await lookAt(page, shop.fullName)
  await expect(holds(page, 'threadsAtOnce').locator('[data-rule-from]')).toHaveAttribute('data-rule-from', trying.id)
  await expect(holds(page, 'mode').locator('[data-rule-from]')).toHaveAttribute('data-rule-from', strict.id)
  await card(page, strict.id).locator('[data-rule-set-compare]').click()
  const compare = dialog(page, 'rule-set-compare')
  await expect(rule(compare, 'mode').locator('[data-stricter]')).toContainText(r('compare.counts'))
  await expect(rule(compare, 'mode').getByRole('cell').nth(1)).toContainText(r('compare.counts'))
  await expect(rule(compare, 'threadsAtOnce').getByRole('cell').nth(2)).toContainText(r('compare.counts'))
  await expect(rule(compare, 'size')).toHaveCount(0)
  await compare.locator('[data-rule-compare-all]').check()
  await expect(rule(compare, 'size')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `compare-${colorScheme}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSeriousViolations(page)
  await shot(page, 'compare-390')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press('Escape')

  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `sets-${colorScheme}`)
  }
  for (const width of [1440, 1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(card(page, strict.id)).toBeVisible()
    await fits(page)
    if (width === 390) await expectNoSeriousViolations(page)
    await shot(page, `sets-${width}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  // loosened: what holds is read again at once
  await card(page, strict.id).locator('[data-rule-set-edit]').click()
  await field(page, 'mode').selectOption('')
  await save(page).click()
  await expect(said(page)).toHaveText(r('edit.done', { name: 'Strict' }))
  await expect(rule(card(page, strict.id), 'mode')).toHaveCount(0)
  await expect(holds(page, 'mode').locator('[data-rule-from]').first()).not.toHaveAttribute('data-rule-from', strict.id)

  // deleted: it says from whom it is taken
  await card(page, strict.id).locator('[data-rule-set-delete]').click()
  const deleting = dialog(page, 'rule-set-delete')
  await expect(deleting.locator('[data-rule-set-used] li')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await shot(page, 'delete')
  await deleting.getByRole('button', { name: r('delete.confirm') }).click()
  await expect(said(page)).toHaveText(r('delete.done', { name: 'Strict' }))
  await expect(said(page)).toBeFocused()
  await expect(card(page, strict.id)).toHaveCount(0)
  await expect(card(page, trying.id)).toBeVisible()
})

test('a set makes nothing looser than the organisation: that is not offered, and a set that has it says so', async ({ page, org }) => {
  await ruleSetsOn(org)
  const client = platformClient(page.request)
  const loose = await makeSet(client, org, { name: 'Loose', rules: { mode: 'allow-all', network: { packages: true, hosts: ['api.example.com'] } } })
  const { policy: { allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug, version } } = await client.call('ai.policy.get', { params: { orgId: org.id } })
  await client.call('ai.policy.put', { params: { orgId: org.id }, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowBypassPermissions: false, allowWorkspaceConnections, defaultConnectionSlug } })
  await openSets(page, org)
  await expect(rule(card(page, loose.id), 'mode').locator('[data-rule-looser]')).toHaveText(r('looser'))
  await expect(rule(card(page, loose.id), 'network').locator('[data-rule-looser]')).toHaveText(r('looserNames_one', { names: 'api.example.com' }))
  await expectNoSeriousViolations(page)
  await shot(page, 'looser')
  await page.locator('[data-rule-set-new]').click()
  await expect(field(page, 'mode').locator('option[value="guarded"]')).toHaveCount(1)
  await expect(field(page, 'mode').locator('option[value="allow-all"]')).toHaveCount(0)
})

test('who may do what: an admin and somebody with only this right change sets; an editor and another organisation see nothing; the right is taken away while the page is open', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await ruleSetsOn(org)
  await rolesOn(org)
  const client = platformClient(page.request)
  const strict = await makeSet(client, org, { name: 'Strict', rules: READY_SET_RULES.strict })
  const keeper = await makeRole(client, org, { name: 'Keeper of rules', rights: ['rules.manage'] })
  await giveRole(client, org, keeper.id, [eddie])

  const admins = await browser.newContext()
  const admin = await admins.newPage()
  await signInAs(admin, 'admin@acme.test')
  await openSets(admin, org)
  await expect(card(admin, strict.id).locator('[data-rule-set-edit]')).toBeEnabled()
  await admins.close()

  const eddies = await browser.newContext()
  const editor = await eddies.newPage()
  await signInAs(editor, 'editor@acme.test')
  await openSets(editor, org)
  await card(editor, strict.id).locator('[data-rule-set-edit]').click()
  await field(editor, 'threadsADay').fill('9')
  await save(editor).click()
  await expect(said(editor)).toHaveText(r('edit.done', { name: 'Strict' }))
  await expect(card(editor, strict.id)).toContainText('Eddie Editor')
  // the role is taken away while they type: the page closes by itself within seconds, and nothing of it is stored
  await card(editor, strict.id).locator('[data-rule-set-edit]').click()
  await field(editor, 'threadsADay').fill('8')
  const grant = (await client.call('roles.holders', { params: { orgId: org.id, roleId: keeper.id }, query: {} })).items[0]!.grantId!
  await client.call('roles.take', { params: { orgId: org.id, roleId: keeper.id, grantId: grant } })
  await expect(editor.getByRole('heading', { level: 1, name: en('web.settings.notAllowedTitle') })).toBeVisible()
  await expect(dialog(editor, 'rule-set')).toHaveCount(0)
  await expect(cards(editor)).toHaveCount(0)
  await expect(editor.getByRole('link', { name: r('title'), exact: true })).toHaveCount(0)
  await expect(listed(editor, org)).rejects.toMatchObject({ status: 403 })
  await expect(platformClient(editor.request).call('ruleSets.update', { params: { orgId: org.id, setId: strict.id }, body: { expectedVersion: strict.version + 1, rules: { ...READY_SET_RULES.strict, threadsADay: 8 } } })).rejects.toMatchObject({ status: 403 })
  expect((await listed(page, org)).items[0]!.rules.threadsADay).toBe(9)
  // … but everybody may know what holds for themselves, and nobody else's
  const own = platformClient(editor.request)
  expect((await own.call('ruleSets.here', { params: { orgId: org.id }, query: {} })).rules.length).toBeGreaterThan(5)
  await expect(own.call('ruleSets.here', { params: { orgId: org.id }, query: { userId: org.owner.userId } })).rejects.toMatchObject({ status: 403 })
  await eddies.close()

  const victors = await browser.newContext()
  const victor = await victors.newPage()
  await signInAs(victor, 'viewer@acme.test')
  await victor.goto(setsPage(org))
  await expect(victor.getByRole('heading', { level: 1, name: en('web.settings.notAllowedTitle') })).toBeVisible()
  await expect(cards(victor)).toHaveCount(0)
  await victors.close()

  const grace = await signedInRequestContext('owner@globex.test')
  const graces = platformClient(grace.request)
  await expect(graces.call('ruleSets.list', { params: { orgId: org.id } })).rejects.toMatchObject({ status: 404 })
  await expect(graces.call('ruleSets.here', { params: { orgId: org.id }, query: {} })).rejects.toMatchObject({ status: 404 })
  await grace.request.dispose()
})

test('two people at one set: the second sees both changes together before they are stored; a name that is taken; two presses make one set; a set that is gone', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of (404|409)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await ruleSetsOn(org)
  const client = platformClient(page.request)
  const strict = await makeSet(client, org, { name: 'Strict', rules: { mode: 'ask', threadsAtOnce: 4 } })
  await openSets(page, org)

  await page.locator('[data-rule-set-new]').click()
  const name = dialog(page, 'rule-set').getByLabel(r('form.name'), { exact: true })
  await name.fill('strict')
  await save(page).click()
  await expect(dialog(page, 'rule-set')).toContainText(r('problem.nameTaken'))
  await expect(name).toBeFocused()
  await name.fill('Twice')
  await save(page).evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(dialog(page, 'rule-set')).toHaveCount(0)
  expect((await listed(page, org)).items.map(set => set.name).sort()).toEqual(['Strict', 'Twice'])
  const twice = (await listed(page, org)).items.find(set => set.name === 'Twice')!
  await expect(card(page, twice.id).locator('[data-rule-set-empty]')).toHaveText(r('saysNothing'))

  // Adam saves first: another name, one rule more, and the number of threads
  await card(page, strict.id).locator('[data-rule-set-edit]').click()
  await field(page, 'threadsADay').fill('20')
  const adam = await signedInRequestContext('admin@acme.test')
  const adams = platformClient(adam.request)
  await adams.call('ruleSets.update', { params: { orgId: org.id, setId: strict.id }, body: { expectedVersion: strict.version, name: 'Stricter', rules: { mode: 'ask', threadsAtOnce: 2, size: 'small' } } })
  await save(page).click()
  await expect(dialog(page, 'rule-set')).toContainText(r('edit.joined', { name: 'Adam Admin' }))
  await expect(name).toHaveValue('Stricter')
  await expect(field(page, 'threadsAtOnce')).toHaveValue('2')
  await expect(field(page, 'threadsADay')).toHaveValue('20')
  await expect(field(page, 'size')).toHaveValue('small')
  await expectNoSeriousViolations(page)
  await shot(page, 'joined')
  await save(page).click()
  await expect(said(page)).toHaveText(r('edit.done', { name: 'Stricter' }))
  expect((await listed(page, org)).items.find(set => set.id === strict.id)).toMatchObject({ version: strict.version + 2, name: 'Stricter', rules: { mode: 'ask', threadsAtOnce: 2, threadsADay: 20, size: 'small' } })

  // Adam deletes the one that is open here
  await card(page, twice.id).locator('[data-rule-set-edit]').click()
  await field(page, 'threadsADay').fill('1')
  await adams.call('ruleSets.delete', { params: { orgId: org.id, setId: twice.id }, query: { expectedVersion: twice.version } })
  await adam.request.dispose()
  await save(page).click()
  await expect(dialog(page, 'rule-set').getByRole('alert')).toContainText(r('problem.gone'))
  await page.keyboard.press('Escape')
  await expect(card(page, twice.id)).toHaveCount(0, { timeout: 40_000 })
})

test('an answer that fails says so and can be asked again; a line that is cut while saving loses nothing; a slow answer shows that it is waited for', async ({ page, org, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/status of 503/)
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  await ruleSetsOn(org)
  const strict = await makeSet(platformClient(page.request), org, { name: 'Strict', rules: { mode: 'ask' } })
  await openSets(page, org)
  const isList = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/rule-sets`
  const isHere = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/rules-here`
  const refuse = { status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-1' } } }
  await page.route(isList, route => route.fulfill(refuse))
  await page.reload()
  const failed = page.locator('[data-load-failed="rule-sets"]')
  await expect(failed).toBeVisible({ timeout: 20_000 })
  await expectNoSeriousViolations(page)
  await page.unroute(isList)
  // the card beside it has its own answer, and its own way to ask again
  await page.route(isHere, route => route.fulfill(refuse))
  await failed.getByRole('button').click()
  await expect(card(page, strict.id)).toBeVisible()
  const notHere = page.locator('[data-load-failed="rules-here"]')
  await expect(notHere).toBeVisible({ timeout: 20_000 })
  await page.unroute(isHere)
  await notHere.getByRole('button').click()
  await expect(holds(page, 'mode')).toBeVisible()

  const isOne = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/rule-sets/${strict.id}`
  await card(page, strict.id).locator('[data-rule-set-edit]').click()
  await field(page, 'threadsAtOnce').fill('7')
  await page.route(isOne, route => route.abort())
  await save(page).click()
  await expect(dialog(page, 'rule-set').getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await expect(field(page, 'threadsAtOnce')).toHaveValue('7')
  await page.unroute(isOne)
  let let5s = () => {}
  const answered = new Promise<void>(resolve => { let5s = resolve })
  await page.route(isOne, async route => { await answered; await route.continue() })
  await save(page).click()
  await expect(save(page)).toHaveText(r('edit.saving'))
  await expect(save(page)).toBeDisabled()
  let5s()
  await expect(said(page)).toHaveText(r('edit.done', { name: 'Strict' }))
  expect((await listed(page, org)).items[0]!.rules).toEqual({ mode: 'ask', threadsAtOnce: 7 })
})

test('the sign-in ends while somebody writes a set: nothing is stored, and after a new one the words are there again', async ({ page, org, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  await ruleSetsOn(org)
  await openSets(page, org)
  const about = 'For the two shops that take money, <b>also</b> at night'
  const write = async () => {
    await page.locator('[data-rule-set-new]').first().click()
    await expect(dialog(page, 'rule-set')).toBeVisible()
  }
  await write()
  await dialog(page, 'rule-set').getByLabel(r('form.name'), { exact: true }).fill('Payments')
  await dialog(page, 'rule-set').getByLabel(r('form.description'), { exact: true }).fill(about)
  await signInEnds(page, save(page))
  await signInAs(page, org.owner.email, setsPage(org))
  await expect(page.locator('[data-kept-typing] [data-kept-words]')).toHaveText(['Payments', about])
  await page.locator('[data-kept-small]').click()
  expect((await listed(page, org)).items).toEqual([])
  await write()
  await expect(dialog(page, 'rule-set').getByLabel(r('form.name'), { exact: true })).toHaveValue('Payments')
  await expect(dialog(page, 'rule-set').getByLabel(r('form.description'), { exact: true })).toHaveValue(about)
  await save(page).click()
  await expect(cards(page)).toHaveCount(1)
  await expect(page.locator('[data-kept-typing]')).toHaveCount(0)
  expect((await listed(page, org)).items[0]).toMatchObject({ name: 'Payments', description: about })
})

test('@speed names of every kind, 200 sets, and one of them at 1,000 places', async ({ page, org }) => {
  test.setTimeout(240_000)
  await ruleSetsOn(org)
  const client = platformClient(page.request)
  const names = ['Zoë Größenwahn 🚀', 'כללים קשוחים', '<b>Bold</b> & Partner', 'A'.repeat(RULE_SET_LIMITS.name)]
  const made: RuleSet[] = []
  for (const name of names) made.push(await makeSet(client, org, { name, description: name, rules: { mode: 'ask', skills: [name.slice(0, 100)] } }))
  for (let i = names.length; i < RULE_SET_LIMITS.sets; i += 20) made.push(...await Promise.all(Array.from({ length: Math.min(20, RULE_SET_LIMITS.sets - i) }, (_, n) => makeSet(client, org, { name: `Set ${i + n}`, rules: READY_SET_RULES.strict }))))
  const popular = made.find(set => set.name === 'Set 100')!
  const [workspace] = await madeUpWorkspaces(org, org.owner.userId, [names[3]!.slice(0, 80)])
  const tasks = await madeUpTasks(org, workspace!.id, Array.from({ length: 1_000 }, (_, i) => `Task ${String(i).padStart(4, '0')}`))
  for (let i = 0; i < tasks.length; i += RULE_SET_LIMITS.give) await giveSet(client, org, popular.id, tasks.slice(i, i + RULE_SET_LIMITS.give).map(id => ({ kind: 'task', workspaceId: workspace!.id, id })))

  await openSets(page, org)
  await expect(page.locator('[data-rule-set-new]')).toBeDisabled()
  await expect(page.getByText(r('full', { max: RULE_SET_LIMITS.sets }))).toBeVisible()
  await expect(cards(page)).toHaveCount(20)
  await page.locator('[data-rule-sets-more]').click()
  await expect(cards(page)).toHaveCount(40)
  const search = page.getByRole('searchbox', { name: r('search') })
  for (const name of names) {
    await search.fill(name.slice(0, 12))
    const one = card(page, made.find(set => set.name === name)!.id)
    await expect(one.getByRole('heading')).toHaveText(name)
    await expect(rule(one, 'skills')).toContainText(name.slice(0, 100))
    await fits(page)
    await page.setViewportSize({ width: 360, height: 780 })
    await fits(page)
    if (name === names[3]) await shot(page, 'long-name-360')
    await page.setViewportSize({ width: 1280, height: 800 })
  }
  await search.fill('nobody at all')
  await expect(page.getByText(r('nothingFound'))).toBeVisible()
  await search.fill('set 100')
  await expect(card(page, popular.id).locator('[data-rule-set-has="task"]')).toHaveText(r('places.task_other', { number: '1,000' }))
  await card(page, popular.id).locator('[data-rule-set-places]').click()
  const places = dialog(page, 'rule-set-places')
  await expect(places.locator('[data-rule-places-total]')).toHaveText('1,000')
  await expect(places.locator('[data-rule-place]')).toHaveCount(RULE_SET_LIMITS.page)
  await places.locator('[data-rule-places-more]').click()
  // the last row of the first page comes once more with the second, which shows whether one before it was taken away
  await expect(places.locator('[data-rule-place]')).toHaveCount(2 * RULE_SET_LIMITS.page - 1)
  await places.getByRole('searchbox', { name: r('has.search') }).fill('task 0777')
  await expect(places.locator('[data-rule-place]')).toHaveCount(1)
  await fits(page)
  await page.keyboard.press('Escape')
  if (await places.isVisible()) await page.keyboard.press('Escape')
  await expect(places).toHaveCount(0)

  // from the press in the menu to the sets with their places
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.locator(`a[href="/o/${org.slug}/settings/general"]`).first().click()
    await expect(cards(page)).toHaveCount(0)
    times.push(await pressToShown(page, `a[href="${setsPage(org)}"]`, '[data-rule-set]', 20))
  }
  const p95 = percentile(times, 0.95)
  console.log(`[rule-sets] from the press in the menu to 200 sets, one at 1,000 places: p50 ${percentile(times, 0.5)} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('with 500 people "What holds here?" finds one by name', async ({ page, org }) => {
  test.setTimeout(120_000)
  await ruleSetsOn(org)
  await seedPeople(org, 500)
  await openSets(page, org)
  await lookFor(page, 'Person 0321')
  await expect(holds(page, 'mode')).toBeVisible()
  // nobody in particular
  await here(page).getByLabel(r('here.person'), { exact: true }).fill('')
  await expect(holds(page, 'mode')).toBeVisible()
})

test('a personal space has its own words, and neither people nor groups to choose', async ({ page, signInAs, browser, org }) => {
  void org // the page's person is signed in and has one more space
  void page
  const context = await browser.newContext()
  const own = await context.newPage()
  await signInAs(own, 'member@acme.test')
  const { org: space } = await platformClient(own.request).call('me.personalSpace.create', {})
  await ruleSetsOn(space)
  await openSets(own, space)
  await expect(own.locator('main')).toContainText(r('description_personalSpace'))
  await expect(here(own).getByLabel(r('here.person'), { exact: true })).toHaveCount(0)
  await expect(here(own).locator('[data-rule-here]').first()).toBeVisible()
  await own.locator('[data-rule-set-ready="trying"]').click()
  expect(await field(own, 'sharing').locator('option').evaluateAll(options => options.map(one => (one as HTMLOptionElement).value))).toEqual(['', 'nobody', 'workspace'])
  expect(await dialog(own, 'rule-set').innerText()).not.toMatch(/organisation|colleague/i)
  await save(own).click()
  await expect(cards(own)).toHaveCount(1)
  await cards(own).locator('[data-rule-set-places]').click()
  const kinds = dialog(own, 'rule-set-places').getByLabel(r('give.kind')).locator('option')
  await expect.poll(() => kinds.evaluateAll(options => options.map(one => (one as HTMLOptionElement).value))).toEqual(['repository', 'workspace', 'task', 'automation', 'door'])
  await own.keyboard.press('Escape')
  expect(await main(own).innerText()).not.toMatch(/organisation|colleague/i)
  await expectNoSeriousViolations(own)
  await shot(own, 'personal-space')
  const client = platformClient(own.request)
  const { items: [made] } = await client.call('ruleSets.list', { params: { orgId: space.id } })
  await client.call('ruleSets.delete', { params: { orgId: space.id, setId: made!.id }, query: { expectedVersion: made!.version, evenInUse: 'true' } })
  await context.close()
})

test('with the keyboard only, at a browser zoom of 200 %: make, give, look, change and delete; the focus is seen and never lost', async ({ page, org, addMember }) => {
  test.setTimeout(150_000)
  const mia = await addMember(org, 'member@acme.test', 'editor')
  await ruleSetsOn(org)
  await madeUpWorkspaces(org, org.owner.userId, ['Checkout'], [mia])
  // 1280 by 800 at 200 %
  await page.setViewportSize({ width: 640, height: 400 })
  await openSets(page, org)
  await fits(page)
  const focused = page.locator(':focus')
  /** Tab until `wanted` has the focus. */
  const tabTo = async (wanted: Locator, key = 'Tab') => {
    for (let i = 0; i < 140; i++) {
      if (await wanted.evaluate(el => el === document.activeElement).catch(() => false)) return
      await page.keyboard.press(key)
    }
    await expect(wanted).toBeFocused()
  }
  await tabTo(page.locator('[data-rule-set-new]'))
  await expect(focused).toBeInViewport()
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'rule-set').getByLabel(r('form.name'), { exact: true }))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-rule-set-new]')).toBeFocused()
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'rule-set').getByLabel(r('form.name'), { exact: true }))
  await page.keyboard.type('Careful')
  await tabTo(field(page, 'threadsAtOnce'))
  await expect(focused).toBeInViewport()
  await page.keyboard.type('1')
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'rule-set')).toHaveCount(0)
  const careful = (await listed(page, org)).items[0]!
  expect(careful.rules).toEqual({ threadsAtOnce: 1 })
  await expect(page.locator('[data-rule-set-new]')).toBeFocused()

  await tabTo(card(page, careful.id).locator('[data-rule-set-places]'))
  await page.keyboard.press('Enter')
  const places = dialog(page, 'rule-set-places')
  await tabTo(places.getByLabel(r('give.kind')))
  await page.keyboard.type('Work')
  await expect(places.getByLabel(r('give.kind'))).toHaveValue('workspace')
  await tabTo(places.getByRole('checkbox', { name: 'Checkout' }))
  await page.keyboard.press('Space')
  await tabTo(places.locator('[data-rule-give]'))
  await expect(focused).toBeInViewport()
  await fits(page)
  await page.keyboard.press('Enter')
  await expect(places.locator('[data-rule-place]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(card(page, careful.id).locator('[data-rule-set-places]')).toBeFocused()

  await tabTo(here(page).locator('[data-rule-here-place]'))
  await page.keyboard.type('check')
  await expect(here(page).getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(here(page).locator('[data-rule-here-place]')).toHaveValue('Checkout')
  await expect(holds(page, 'threadsAtOnce').locator('[data-rule-from]')).toHaveAttribute('data-rule-from', careful.id)

  await tabTo(card(page, careful.id).locator('[data-rule-set-delete]'), 'Shift+Tab')
  await page.keyboard.press('Enter')
  await tabTo(dialog(page, 'rule-set-delete').getByRole('button', { name: r('delete.confirm') }))
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(r('delete.done', { name: 'Careful' }))
  await expect(said(page)).toBeFocused()
})

test('with the switch off there is no page of the sets, and nothing asks for them', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  const asked: string[] = []
  page.on('request', request => { if (/\/api\/v1\/.*\/rule(-sets|-places|s-here)(\?|\/|$)/.test(request.url())) asked.push(request.url()) })
  await page.goto(`/o/${org.slug}/settings/secrets`)
  await expect(page.getByRole('link', { name: en('web.settings.network.title'), exact: true }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: r('title'), exact: true })).toHaveCount(0)
  await page.goto(setsPage(org))
  await expect(page.locator('main')).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  expect(asked).toEqual([])
  await expect(listed(page, org)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })

  // switched on and off again while it is open: the page says so
  await ruleSetsOn(org)
  await openSets(page, org)
  await setFlag(RULE_SETS_FLAG, '--deny-org', org.slug)
  await expect(main(page)).toHaveCount(0, { timeout: 60_000 })
})
