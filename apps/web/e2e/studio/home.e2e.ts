/**
 * The Studio area (STU-1) on the local stack:
 *
 * - `studio.enabled` off, as everywhere at first: no link in the header, the address says that the feature is off without
 *   showing the page first, and `GET …/studio` answers 403 `feature_disabled` with the flag.
 * - On for the test's organisation: one click from Agents without a reload, the start page with what the owner may do, the
 *   note that nobody could approve a release and its link to Members, gone once there is a second admin; Studio turned off
 *   while the tab is open is said on the next page, and Home does not offer it then.
 * - An admin, an editor and a viewer read their own rights; somebody of another organisation finds nothing.
 * - Inside a project the link of Studio leads to the list of projects (#2087); from another area it leads back to the project.
 * - A personal space says that no release can be approved there, and nothing of a team.
 * - The keyboard, axe, and 390 and 320 px.
 */
import type { Page } from '@playwright/test'
import { STUDIO_ACTIONS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { ALL_ON, closeStudio, expectNoSidewaysScroll, leaveStudio, openStudio, othersAreDeleted, productLink, studioPaths } from './support/studio.ts'

test.beforeEach(() => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
/** What the page says the person may do. */
const rights = (page: Page) => page.locator('[data-studio-right]').evaluateAll(items => Object.fromEntries(items.map(i => [i.getAttribute('data-studio-right')!, i.getAttribute('data-has') === 'true'])))
/** Without every part on all but the right over skills: their library has a switch of its own (`studio.skills`), which is off here. */
const NAMED = STUDIO_ACTIONS.filter(action => ALL_ON || action !== 'studio.skill.approve')
const EVERY = Object.fromEntries(NAMED.map(action => [action, true]))
const startPage = (page: Page) => page.locator('[data-studio-home][data-ready]')

test('off by default: no link, the address says so without showing the page first, and the route is refused with the flag', async ({ page, org, consoleGuard }) => {
  // The page asks for the parts of each organisation of the person; another test may just have deleted one of its own
  consoleGuard.allow(/\/api\/v1\/orgs\/[0-9a-f-]{36}\/flags$/)
  await page.goto(`/o/${org.slug}/agents`)
  await expect(productLink(page, 'specs')).toBeVisible()
  // Who is signed in says which products are on, so a slow answer about the other switches holds nothing up and shows nothing of Studio
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(`**/api/v1/orgs/${org.id}/flags`, async (route) => {
    await held
    await route.continue()
  })
  const asked: string[] = []
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/studio') && request.resourceType() === 'fetch') asked.push(request.url()) })
  await page.goto(studioPaths.home(org.slug))
  const isOff = page.getByRole('heading', { level: 1, name: en('web.flags.disabled') })
  await expect(isOff).toBeVisible()
  await expect(page.locator('[data-studio-area]')).toHaveCount(0)
  await expect(productLink(page, 'studio')).toHaveCount(0)
  const answered = page.waitForResponse(`**/api/v1/orgs/${org.id}/flags`)
  release()
  await answered
  await expect(isOff).toBeVisible()
  await expect(page.locator('[data-feature-flag="studio.enabled"]')).toBeVisible()
  await expect(productLink(page, 'studio')).toHaveCount(0)
  await expect(productLink(page, 'agents')).toBeVisible()
  expect(asked).toEqual([])
  await expectNoSeriousViolations(page)

  const refused = await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio`)
  expect([refused.status(), ((await refused.json()) as { error: { code: string; details: unknown } }).error]).toEqual([403, expect.objectContaining({ code: 'feature_disabled', details: { flag: 'studio.enabled' } })])

  // and the settings of the account do not speak of it (#1580)
  othersAreDeleted(consoleGuard, org)
  await page.goto('/account/notifications')
  await page.getByRole('button', { name: en('web.notifications.preferences.scope') }).click()
  await page.getByRole('menuitemradio', { name: org.name, exact: true }).click()
  await expect(page.getByText(en('web.notifications.types.thread.needs_you.title'), { exact: true }).first()).toBeVisible()
  await expect(page.getByText(en('web.notifications.types.studio.release.waits.title'), { exact: true })).toHaveCount(0)
})

test('on for one organisation: the start page, the second approver, and the switch turned off meanwhile', async ({ page, org, addMember, consoleGuard }) => {
  await openStudio(page.request, org)
  try {
    await page.goto(`/o/${org.slug}/agents`)
    const products = page.getByRole('navigation', { name: en('web.shell.products.label') })
    await expect(products.getByRole('link')).toHaveText([en('web.shell.products.home'), en('web.shell.products.agents'), en('web.shell.products.specs'), en('web.shell.products.studio')])
    await page.evaluate(() => { (window as unknown as { __studioE2e?: string }).__studioE2e = 'same page' })
    await productLink(page, 'studio').click()
    await expect(page).toHaveURL(`${stack.web}${studioPaths.home(org.slug)}`)
    await expect(startPage(page)).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { __studioE2e?: string }).__studioE2e), 'the page was not reloaded').toBe('same page')
    await expect(productLink(page, 'studio')).toHaveAttribute('aria-current', 'page')
    await expect(products.locator('[aria-current]')).toHaveCount(1)
    await expect(page).toHaveTitle(`${en('web.titles.studio')} · ${org.name} · ${en('web.shell.productName')}`)
    await expect(page.getByRole('heading', { level: 1, name: en('studio.home.title') })).toBeVisible()
    await expect(page.getByText(en('studio.home.emptyCreate'))).toBeVisible()
    expect(await rights(page)).toEqual(EVERY)

    // One owner only: nobody could approve, and the link leads to the members
    await expect(page.locator('[data-studio-approval="one_approver"]')).toContainText(en('studio.home.approval.oneApprover'))
    await expectNoSeriousViolations(page)
    await shot(page, 'studio-home')
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(startPage(page)).toBeVisible()
      await expectNoSidewaysScroll(page, `the start page at ${width} px`)
      for (const area of ['home', 'agents', 'specs', 'studio'] as const) {
        const box = await productLink(page, area).boundingBox()
        expect(box !== null && box.x >= 0 && box.x + box.width <= width, `${area} at ${width} px: ${JSON.stringify(box)}`).toBe(true)
      }
      await shot(page, `studio-home-${width}`)
    }
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    // The keyboard: from the product switch to the link in the page, and Enter follows it
    await productLink(page, 'studio').focus()
    const invite = page.getByRole('link', { name: en('studio.home.approval.invite') })
    await expect(async () => {
      await page.keyboard.press('Tab')
      await expect(invite).toBeFocused({ timeout: 100 })
    }).toPass({ intervals: [50], timeout: 15_000 })
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/members#invite`)
    await expect(products.locator('[aria-current]')).toHaveCount(0)

    // A second admin: a release could be approved now
    await addMember(org, 'admin@acme.test', 'admin')
    await page.goto(studioPaths.home(org.slug))
    await expect(startPage(page)).toBeVisible()
    await expect(page.locator('[data-studio-approval]')).toHaveCount(0)

    // An address of the area that does not exist
    await page.goto(`${studioPaths.home(org.slug)}/nothing-here`)
    await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()

    // Turned off while the tab is open: the tab does not know yet, the next page of Studio says it and the link goes
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await closeStudio(page.request, org)
    await expect(productLink(page, 'studio')).toBeVisible()
    consoleGuard.allow(/status of 403/)
    await productLink(page, 'studio').click()
    await expect(page.getByRole('heading', { level: 1, name: en('web.flags.disabled') })).toBeVisible()
    await expect(productLink(page, 'studio')).toHaveCount(0)
    // and the first page of the organisation does not offer it
    await productLink(page, 'home').click()
    await expect(page.locator('[data-home-product="agents"]')).toBeVisible()
    await expect(page.locator('[data-home-product="studio"]')).toHaveCount(0)
  } finally {
    await closeStudio(page.request, org)
  }
})

test('inside a project the link of Studio leads to the list of projects, and from another area back to the project (#2087)', async ({ page, org }) => {
  await openStudio(page.request, org)
  try {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    const inProject = page.getByRole('heading', { level: 1, name: project.title })
    await page.goto(studioPaths.home(org.slug))
    await startPage(page).getByRole('link', { name: project.title }).first().click()
    await expect(inProject).toBeVisible()
    const address = page.url()
    await productLink(page, 'home').click()
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/home`)
    await productLink(page, 'studio').click()
    await expect(page).toHaveURL(address)
    await expect(inProject).toBeVisible()

    for (const press of [() => productLink(page, 'studio').click(), async () => { await productLink(page, 'studio').focus(); await page.keyboard.press('Enter') }]) {
      await page.goto(projectPath(org, project))
      await expect(inProject).toBeVisible()
      await press()
      await expect(page).toHaveURL(`${stack.web}${studioPaths.home(org.slug)}`)
      await expect(startPage(page).getByRole('link', { name: project.title }).first()).toBeVisible()
    }
    // on the list it stays where it is, and one step back is the project
    await productLink(page, 'studio').click()
    await expect(startPage(page)).toBeVisible()
    await page.goBack()
    await expect(inProject).toBeVisible()
    // the list was the last page of Studio only until now
    await productLink(page, 'studio').click()
    await expect(startPage(page)).toBeVisible()
    await productLink(page, 'home').click()
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/home`)
    await productLink(page, 'studio').click()
    await expect(page).toHaveURL(`${stack.web}${studioPaths.home(org.slug)}`)
  } finally {
    await leaveStudio(page, org)
  }
})

test('a personal space says that nobody can approve a release there', async ({ page, signInNew }) => {
  const email = `stu1-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`
  await signInNew(page, email, '/welcome')
  const { org } = await platformClient(page.request).call('me.personalSpace.create', {})
  await openStudio(page.request, org)
  try {
    await page.goto(studioPaths.home(org.slug))
    await expect(startPage(page)).toBeVisible()
    await expect(page.locator('[data-studio-approval="personal_space"]')).toContainText(en('studio.home.approval.personalSpace'))
    expect(await rights(page)).toEqual({ ...EVERY, 'studio.release.approve': false })
    await expect(page.getByText(en('studio.home.intro_personalSpace'))).toBeVisible()
    await expect(page.getByText(en('studio.home.emptyCreate_personalSpace'))).toBeVisible()
    await expect(page.locator('[data-studio-home]')).not.toContainText(/your team|this organisation/i)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 800 })
    await expectNoSidewaysScroll(page, 'a personal space at 320 px')
    await shot(page, 'studio-personal-320')
  } finally {
    await closeStudio(page.request, org)
  }
})

test('an admin, an editor and a viewer read their own rights; another organisation finds nothing', async ({ page, org, addMember, signInAs, browser }) => {
  await openStudio(page.request, org)
  const viewer = ['studio.project.view']
  const editor = [...viewer, 'studio.project.create', 'studio.package.edit']
  try {
    for (const [email, role, has] of [['admin@acme.test', 'admin', [...STUDIO_ACTIONS]], ['editor@acme.test', 'editor', editor], ['viewer@acme.test', 'viewer', viewer]] as const) {
      await addMember(org, email, role)
      const context = await browser.newContext()
      try {
        const theirs = await context.newPage()
        await signInAs(theirs, email, studioPaths.home(org.slug))
        await expect(startPage(theirs)).toBeVisible()
        expect([role, await rights(theirs)]).toEqual([role, Object.fromEntries(NAMED.map(action => [action, (has as readonly string[]).includes(action)]))])
        await expect(theirs.getByText(en(role === 'viewer' ? 'studio.home.emptyView' : 'studio.home.emptyCreate'))).toBeVisible()
        await expect(theirs.getByRole('link', { name: en('studio.home.approval.invite') })).toHaveCount(0)
      } finally {
        await context.close()
      }
    }
    const outside = await signedInRequestContext('owner@globex.test')
    try {
      expect((await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio`)).status()).toBe(404)
    } finally {
      await outside.request.dispose()
    }
  } finally {
    await closeStudio(page.request, org)
  }
})
