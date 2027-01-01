/**
 * The pages of the epic "The machine" (#2297) as one walk, on any local stack: what each of its tasks tests for its own page holds for all of them at once.
 *
 * - With every switch off the settings, the workspaces and the network are as before, no address opens one of the pages, and each route refuses.
 * - With every switch on an Owner finds each page in the navigation and its guide on it, at 390 pixels too, and comes to its first step with the keyboard alone.
 * - An Editor and a Viewer are offered nothing of it that they may not have, and the platform refuses them.
 *
 * What the parts do together is in `machines-together.e2e.ts`, with real containers.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { pressUntilFocused } from './support/keys.ts'
import { gotoReady } from './support/load.ts'
import { picture } from './support/machines-page.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

const SWITCHES = [
  'cloud.environments', 'cloud.side_services', 'cloud.thread_machines', 'cloud.containers', 'cloud.own_machines', 'cloud.gpu_size', 'cloud.private_network', 'cloud.identity_tokens', 'cloud.desktop_screen', 'cloud.phone_emulator',
]
const settings = (org: TestOrg, page: string) => `/o/${org.slug}/settings/${page}`
const navigation = (page: Page) => page.getByRole('navigation', { name: en('web.settings.navLabel') })
const card = (page: Page, id: string) => page.locator(`section[aria-labelledby="${id}"]`)

/** Each page with its name in the navigation, what it shows first, and the button that begins. */
const PAGES: ReadonlyArray<{ id: string; title: string; guide: string; begin(page: Page): Locator }> = [
  { id: 'environments', title: en('web.settings.environments.title'), guide: 'workspace-machines', begin: page => page.getByRole('button', { name: en('web.settings.environments.add') }) },
  { id: 'machines', title: en('web.settings.machines.title'), guide: 'workspace-machines', begin: page => page.locator('[data-machine-pair]') },
  { id: 'cloud-sign-in', title: en('web.settings.cloudSignIn.title'), guide: 'cloud-sign-in', begin: page => page.locator('[data-steps-add]') },
]
/** The cards on pages that were there before. */
const CARDS = [
  { page: 'workspaces', id: 'settings-workspaces-containers', guide: 'workspace-machines' },
  { page: 'workspaces', id: 'settings-workspaces-phones', guide: 'workspace-machines' },
  { page: 'network', id: 'settings-network-systems', guide: 'inner-systems' },
]

/** What the platform says to this person, without any page. */
async function answers(email: string, org: TestOrg): Promise<Record<string, number>> {
  const { request } = await signedInRequestContext(email)
  try {
    const client = platformClient(request)
    const status = (call: Promise<unknown>) => call.then(() => 200, (error: { status?: number }) => error.status ?? 0)
    const params = { orgId: org.id }
    return {
      environments: await status(client.call('environments.list', { params })),
      'a new environment': await status(client.call('environments.create', { params, body: { repositoryId: '01890000-0000-7000-8000-000000000001' } })),
      machines: await status(client.call('machines.list', { params })),
      'a key for a machine': await status(client.call('machines.keys.create', { params, body: {} })),
      systems: await status(client.call('network.systems.list', { params, query: {} })),
      'cloud sign-ins': await status(client.call('cloudSignIns.list', { params })),
    }
  } finally {
    await request.dispose()
  }
}

test('with every switch off the settings are as before, no address opens a page, and each route refuses', async ({ page, org, orgOwner, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  await gotoReady(page, settings(org, 'workspaces'), () => expect(page.getByRole('heading', { level: 1, name: en('web.settings.workspaces.title') })).toBeVisible())
  for (const { title } of PAGES) await expect(navigation(page).getByRole('link', { name: title, exact: true })).toHaveCount(0)
  for (const one of CARDS) {
    await page.goto(settings(org, one.page))
    await expect(page.locator('main h1')).toBeVisible()
    await expect(card(page, one.id)).toHaveCount(0)
  }
  for (const one of PAGES) {
    await page.goto(settings(org, one.id))
    await expect(page.locator('main')).toBeVisible()
    await expect(one.begin(page)).toHaveCount(0)
  }
  for (const [what, status] of Object.entries(await answers(orgOwner, org))) expect([403, 404], `${what}: ${status}`).toContain(status)
})

test('with every switch on an Owner finds each page and its guide, at 390 pixels and with the keyboard alone; an Editor and a Viewer get nothing that is not theirs', async ({ page, org, orgOwner, addMember, signInAs, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (403|404)/)
  for (const one of SWITCHES) await setFlag(one, '--allow-org', org.slug)
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoReady(page, settings(org, 'workspaces'), () => expect(navigation(page).getByRole('link', { name: PAGES[0]!.title, exact: true })).toBeVisible())
    for (const one of PAGES) {
      await test.step(one.id, async () => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await navigation(page).getByRole('link', { name: one.title, exact: true }).click()
        await expect(one.begin(page)).toBeVisible()
        await expect(page.locator(`main a[href^="/guides/${one.guide}"]`).first()).toBeVisible()
        // the keyboard alone, from the top of the page to its first step
        await page.reload()
        await expect(one.begin(page)).toBeVisible()
        await pressUntilFocused(one.begin(page), 'Tab', 90)
        await expect(one.begin(page)).toBeFocused()
        await page.setViewportSize({ width: 390, height: 844 })
        await expect(one.begin(page)).toBeVisible()
        expect(await sideways(page), `${one.id} at 390 px`).toEqual([])
        await expectNoSeriousViolations(page)
        await picture(page, `machine-pages-${one.id}-390`, true)
      })
    }
    for (const one of CARDS) {
      await test.step(one.id, async () => {
        await page.goto(settings(org, one.page))
        await expect(card(page, one.id)).toBeVisible()
        await expect(card(page, one.id).locator(`a[href^="/guides/${one.guide}"]`).first()).toBeVisible()
        expect(await sideways(page), `${one.page} at 390 px`).toEqual([])
      })
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    expect(await answers(orgOwner, org)).toMatchObject({ environments: 200, machines: 200, 'a key for a machine': 200, systems: 200, 'cloud sign-ins': 200 })

    for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
      await test.step(role, async () => {
        await addMember(org, email, role)
        await signInAs(page, email, settings(org, 'workspaces'))
        await expect(page.getByRole('heading', { level: 1, name: en('web.settings.workspaces.title') })).toBeVisible()
        // the states of the environments are for everybody who works with them, the other two pages are not
        await expect(navigation(page).getByRole('link', { name: PAGES[0]!.title, exact: true })).toBeVisible()
        for (const { title } of PAGES.slice(1)) await expect(navigation(page).getByRole('link', { name: title, exact: true })).toHaveCount(0)
        for (const one of PAGES) {
          await page.goto(settings(org, one.id))
          await expect(page.locator('main')).toBeVisible()
          await expect(one.begin(page)).toHaveCount(0)
        }
        const said = await answers(email, org)
        expect(said.environments, role).toBe(200)
        for (const what of ['a new environment', 'machines', 'a key for a machine', 'systems', 'cloud sign-ins']) expect(said[what], `${role}: ${what}`).toBe(403)
      })
    }
  } finally {
    for (const one of SWITCHES) await setFlag(one, '--remove-allow-org', org.slug)
  }
})
