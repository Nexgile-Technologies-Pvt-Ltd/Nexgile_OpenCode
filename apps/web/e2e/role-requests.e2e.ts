/**
 * A viewer asks for the role Editor (docs/cloud/organisations-and-roles.md#asking-for-the-role-editor), in two browsers: Home,
 * Specs and Cowork say what is missing, who gives it and offer to ask; the owner finds the request on Home and on the Members
 * page; the open page of the viewer becomes an editor's. A declined request, everybody at once, and putting the card away. axe on
 * each state at 1280 and 390 px.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'

const card = (page: Page) => page.locator('[data-ask-for-editor]')
const picture = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const askedNow = (page: Page, org: TestOrg) => platformClient(page.request).call('orgs.roleRequest.get', { params: { orgId: org.id } })

async function inOwnBrowser(browser: Browser, act: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    await act(await context.newPage())
  } finally {
    await context.close()
  }
}

test('a viewer asks where they are stuck; the owner says yes on the Members page; the open page becomes an editor\'s', async ({ page, browser, org, addMember, signInAs }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await inOwnBrowser(browser, async viewer => {
    await signInAs(viewer, 'viewer@acme.test', `/o/${org.slug}/home`)
    await expect(viewer.locator('[data-home-line]')).toContainText(en('web.home.line.look'))
    await expect(card(viewer)).toHaveAttribute('data-ask-for-editor', 'open')
    await expect(card(viewer)).toContainText('Olivia Owner can give it to you.')
    await expectNoSeriousViolations(viewer)
    for (const [path, title] of [['specs/start', 'specs.start.notAllowed'], ['agents/open', 'cloud.start.askTitle']] as const) {
      await viewer.goto(`/o/${org.slug}/${path}`)
      await expect(card(viewer).getByRole('heading')).toHaveText(en(title), { timeout: 20_000 })
      await expect(card(viewer)).toHaveAttribute('data-ask-for-editor', 'open')
      await expectNoSeriousViolations(viewer)
      for (const width of [1280, 390]) {
        await viewer.setViewportSize({ width, height: 900 })
        await picture(viewer, `${path.replace('/', '-')}-${width}`)
      }
      await viewer.setViewportSize({ width: 1280, height: 900 })
    }

    // Asked from Specs, with a line
    await viewer.goto(`/o/${org.slug}/specs/start`)
    await viewer.locator('[data-ask-press]').click()
    await expect(viewer.getByLabel(en('web.firstRun.ask.note'))).toBeFocused()
    await viewer.getByLabel(en('web.firstRun.ask.note')).fill('I write the specs of billing')
    await expectNoSeriousViolations(viewer)
    await picture(viewer, 'asking')
    await viewer.locator('[data-ask-send]').click()
    await expect(card(viewer)).toHaveAttribute('data-ask-for-editor', 'waiting')
    await expect(card(viewer)).toContainText('Olivia Owner can decide.')
    await expect(card(viewer).getByRole('heading')).toBeFocused()
    await expect(viewer.locator('[data-ask-press]')).toHaveCount(0)

    // The owner reads it on Home and decides on the Members page
    await page.goto(`/o/${org.slug}/home`)
    const waits = page.locator('[data-home-wait="role_requests"]')
    await expect(waits).toContainText(en('web.home.waiting.role.one', { name: 'Victor Viewer' }))
    await waits.locator('[data-home-act]').click()
    const request = page.locator('[data-requests="role-requests"] [data-request="viewer@acme.test"]')
    await expect(request.locator('[data-request-note]')).toHaveText('I write the specs of billing')
    await expect(page.locator('[data-request-all]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await picture(page, `members-${width}`)
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await request.getByRole('button', { name: en('web.settings.roleRequests.acceptOf', { name: 'Victor Viewer' }) }).click()
    await expect(page.getByText(en('web.settings.roleRequests.accepted', { name: 'Victor Viewer' }))).toBeVisible()
    await expect(page.locator('[data-requests="role-requests"]')).toHaveCount(0)

    // Their page is an editor's, by itself when they come back to it
    await viewer.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(card(viewer)).toHaveCount(0, { timeout: 20_000 })
    await expect(viewer.getByRole('textbox', { name: en('specs.start.title'), exact: true })).toBeVisible()
    expect((await askedNow(viewer, org)).ask).toEqual({ state: 'none' })
  })
})

test('everybody who asks at once, a declined request, and a card that was put away', async ({ page, browser, org, addMember, signInAs }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await addMember(org, 'viewer@globex.test', 'viewer')
  await inOwnBrowser(browser, async viewer => {
    await signInAs(viewer, 'viewer@acme.test', `/o/${org.slug}/home`)
    // "Not now" holds until something about it changes
    await card(viewer).locator('[data-ask-hide]').click()
    await expect(card(viewer)).toHaveCount(0)
    await viewer.reload()
    await expect(viewer.locator('[data-home-line]')).toContainText(en('web.home.line.look'))
    await expect(card(viewer)).toHaveCount(0)
    await platformClient(viewer.request).call('orgs.roleRequest.make', { params: { orgId: org.id }, body: {} })
    await viewer.reload()
    await expect(card(viewer)).toHaveAttribute('data-ask-for-editor', 'waiting')

    await page.goto(`/o/${org.slug}/settings/members`)
    const requests = page.locator('[data-requests="role-requests"]')
    await requests.getByRole('button', { name: en('web.settings.joinRequests.declineOf', { name: 'Victor Viewer' }) }).click()
    await expect(page.getByText(en('web.settings.joinRequests.declined', { name: 'Victor Viewer' }))).toBeVisible()
    await viewer.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(card(viewer)).toHaveAttribute('data-ask-for-editor', 'declined')
    await expect(viewer.locator('[data-ask-press]')).toHaveCount(0)
    await expectNoSeriousViolations(viewer)
    await picture(viewer, 'declined')
  })

  // Two others ask, and get it with one press
  await inOwnBrowser(browser, async viewer => {
    await signInAs(viewer, 'viewer@globex.test', `/o/${org.slug}/home`)
    await platformClient(viewer.request).call('orgs.roleRequest.make', { params: { orgId: org.id }, body: {} })
  })
  await addMember(org, 'member@globex.test', 'viewer')
  await inOwnBrowser(browser, async viewer => {
    await signInAs(viewer, 'member@globex.test', `/o/${org.slug}/home`)
    await platformClient(viewer.request).call('orgs.roleRequest.make', { params: { orgId: org.id }, body: {} })
  })
  await page.reload()
  await expect(page.locator('[data-request]')).toHaveCount(2)
  await picture(page, 'members-two')
  await page.locator('[data-request-all]').click()
  await expect(page.getByText(en('web.settings.roleRequests.acceptedMany_other', { count: 2 }))).toBeVisible()
  await expect(page.locator('[data-request]')).toHaveCount(0)
  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
  expect(items.map(member => member.role).sort()).toEqual(['editor', 'editor', 'owner', 'viewer'])
})
