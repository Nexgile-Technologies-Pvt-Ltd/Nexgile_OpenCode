/**
 * The made-up company on the first page of an empty map (PRV-5, docs/cloud/company-map-begin.md): what the first five minutes of the guide say, in that order. Somebody decides, asks, takes an
 * entry back and asks again. Nothing of it reaches the service or the map of the organisation. With a mouse, with the keyboard, on a phone, in German, and as somebody who may do nothing in the
 * real map. On the local stack.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { englishLeft, said, setLanguages } from './support/languages.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-example') })

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setCompanyMap(page, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

const TURNOVER = 'What was our turnover in November 2026?'
const waiting = (page: Page): Locator => page.locator('[data-map-waiting]')
const answer = (page: Page): Locator => page.locator('[data-example-answer]')
const tab = (page: Page, name: string): Locator => page.getByRole('navigation', { name: 'Ways to look at the map' }).getByRole('link', { name, exact: true })

/** Everything that changes something at the service, as long as somebody is in the made-up company. Whether they look at the map is no secret of the made-up one: the graph tells it for the picture of who is there. */
function changesOf(page: Page): string[] {
  const sent: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && request.method() !== 'GET' && !/\/tours?\b|\/me\b/.test(pathname)) sent.push(`${request.method()} ${pathname}`)
  })
  return sent
}
async function open(page: Page, org: TestOrg, press: (what: Locator) => Promise<void> = (what) => what.click()): Promise<void> {
  await noMapTours(page, org)
  await page.goto(`/o/${org.slug}/map`)
  await press(page.getByRole('link', { name: 'Open the made-up company' }))
  await expect(page.locator('[data-map-example]')).toBeVisible({ timeout: 60_000 })
  await expect(waiting(page)).toHaveText(/^14 /)
}

test('somebody decides, asks, takes an entry back and asks again, and nothing of it leaves the browser', async ({ page, org }) => {
  await open(page, org)
  const sent = changesOf(page)
  await waiting(page).click()
  // the number stays the same from one page to the next
  await expect(waiting(page)).toHaveText(/^14 /)
  await page.getByRole('list', { name: 'Entries of the map' }).getByRole('link').first().click()
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(waiting(page)).toHaveText(/^13 /)

  await tab(page, 'Ask').click()
  await page.getByRole('link', { name: TURNOVER }).click()
  await expect(answer(page)).toHaveAttribute('data-example-answer', 'answer')
  await expect(answer(page)).toContainText('€42,483,535.19')
  // the page of each entry that it rests on agrees: none of them waits for another one
  const rests = answer(page).getByRole('list').getByRole('link')
  const names = await rests.allInnerTexts()
  expect(names.length).toBeGreaterThan(1)
  for (const at of names.keys()) {
    await rests.nth(at).click()
    await expect(page.getByRole('article')).toBeVisible()
    await expect(page.locator('[data-entry-waits-for]')).toHaveCount(0)
    await page.goBack()
    await expect(answer(page)).toBeVisible()
  }

  await rests.first().click()
  await page.getByRole('button', { name: 'Not right any more' }).click()
  await page.getByRole('textbox', { name: 'Why?' }).fill('We count it in another way since January.')
  await page.getByRole('button', { name: 'It is not right any more' }).click()
  await expect(waiting(page)).toHaveText(/^14 /)
  await tab(page, 'Ask').click()
  await page.getByRole('link', { name: TURNOVER }).click()
  await expect(answer(page)).toHaveAttribute('data-example-answer', 'outdated')
  await expect(answer(page)).not.toContainText('42,483,535.19')

  // the map of the organisation itself says who looks at it, so it is asked before the way back
  expect(sent).toEqual([])
  await page.getByRole('link', { name: 'Back to your map' }).click()
  await expect(page.locator('[data-map-first]')).toBeVisible()
  // the map of the organisation is as empty as before
  const { entries } = await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { state: 'all', limit: 10 } })
  expect(entries).toEqual([])
})

test('with the keyboard alone, and after a reload everything is as at the beginning', async ({ page, org }) => {
  const byKey = async (what: Locator): Promise<void> => {
    await what.focus()
    await expect(what).toBeFocused()
    await page.keyboard.press('Enter')
  }
  await open(page, org, byKey)
  await byKey(waiting(page))
  await byKey(page.getByRole('list', { name: 'Entries of the map' }).getByRole('link').first())
  await byKey(page.getByRole('button', { name: 'Approve', exact: true }))
  await expect(waiting(page)).toHaveText(/^13 /)
  await byKey(tab(page, 'Ask'))
  await byKey(page.getByRole('link', { name: TURNOVER }))
  // whoever does not see the screen is at the answer
  await expect(answer(page).getByRole('heading', { name: TURNOVER })).toBeFocused()
  await page.reload()
  await expect(answer(page)).toBeVisible()
  await byKey(tab(page, 'Entries'))
  await expect(waiting(page)).toHaveText(/^14 /)
})

test('on a phone and in the dark, and a Viewer may try all of it', async ({ page, org, addMember }) => {
  const viewer = `viewer-${org.slug}@example.test`
  await addMember(org, viewer, 'viewer')
  await signInAs(page, viewer, `/o/${org.slug}/map`)
  await page.setViewportSize({ width: 390, height: 780 })
  await open(page, org)
  const found: string[] = []
  const look = async (where: string): Promise<void> => {
    await hasLoaded(page)
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 780 })
      for (const { kind, text, where: at } of await layoutProblems(page)) if (kind !== 'cut hint') found.push(`${where}, ${width}: ${kind}, ${text} (${at})`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${where}, ${width}`).toBeLessThanOrEqual(0)
    }
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
  }
  await look('the graph')
  await waiting(page).click()
  await look('the list')
  await page.getByRole('list', { name: 'Entries of the map' }).getByRole('link').first().click()
  await look('an entry')
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(waiting(page)).toHaveText(/^13 /)
  await page.goto(`/o/${org.slug}/map/example/ask?ask=turnover-november`)
  await expect(answer(page)).toHaveAttribute('data-example-answer', 'answer')
  await look('an answer')
  expect(found).toEqual([])
})

test('in German nothing around the made-up entries is left in English', async ({ page, org }) => {
  await setLanguages(page.request, org, true)
  await platformClient(page.request).call('me.update', { body: { language: 'de' } })
  try {
    await page.goto(`/o/${org.slug}/map/example/ask?ask=turnover-november`)
    await expect(answer(page)).toContainText(/42\.483\.535,19/)
    await expect(page.getByRole('link', { name: said('de', 'companyMap.example.leave') })).toBeVisible()
    // what somebody wrote into the made-up map stays in their words
    expect(await englishLeft(page, 'de', '[data-example-answer], [lang], [dir="auto"]')).toEqual([])
  } finally {
    await platformClient(page.request).call('me.update', { body: { language: null } })
    await setLanguages(page.request, org, false)
  }
})
