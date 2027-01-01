/**
 * WEB-03's organisation journeys on the local stack, in Chromium, Firefox and WebKit: a person
 * creates an organisation at `/orgs/new` and lands on its Agents home (a double click sends one request; the same URL
 * name again is "taken"; the first page of somebody new is first-run.e2e.ts); the form's inline errors send nothing; a
 * reserved URL name and a 429 have their messages; the switcher changes the current organisation
 * with the keyboard only, and shows the role beside a long name; an organisation the person is not in is the not-found page.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { ConsoleGuard } from './support/guards.ts'
import { pressUntilFocused } from './support/keys.ts'
import { orgsGoneElsewhere, recordOrg, signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en, expectCsrfOnEveryCall, recordUnsafeApiCalls } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'

/** Deletes an organisation a test made through the page, with a fresh sign-in of its owner (recent auth). */
async function deleteOrgAs(owner: string, org: { id: string; slug: string }): Promise<void> {
  const { request } = await signedInRequestContext(owner)
  try {
    await platformClient(request).call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: org.slug } })
  } finally {
    await request.dispose()
  }
}

/** An accessible description that holds `text` (the URL name's description is its hint, then its error). */
const holding = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))

/** Counts the `POST /api/v1/orgs` requests of a page. */
function countCreates(page: Page): { readonly count: number } {
  const counter = { count: 0 }
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/orgs') counter.count += 1
  })
  return counter
}

test('another organisation is created once and opens Cowork, and a duplicate slug is refused', async ({ page, signInNew, consoleGuard }) => {
  const hex = randomBytes(4).toString('hex')
  const email = `new-${hex}@example.test`
  const calls = recordUnsafeApiCalls(page.context())
  const creates = countCreates(page)
  await signInNew(page, email, '/orgs/new')
  await expect(page).toHaveURL(`${stack.web}/orgs/new`)
  await page.getByLabel(en('web.orgs.create.name'), { exact: true }).fill(`Example Team ${hex}`)
  await expect(page.getByLabel(en('web.orgs.create.slug'), { exact: true })).toHaveValue(`example-team-${hex}`)
  await page.getByRole('button', { name: en('web.orgs.create.submit') }).dblclick()
  await expect(page).toHaveURL(`${stack.web}/o/example-team-${hex}/home`)
  expect(creates.count, 'a double click sends one POST /api/v1/orgs').toBe(1)
  await expect(page.getByRole('button', { name: `Organisation: Example Team ${hex}, Owner` })).toContainText(`Example Team ${hex} · Owner`)
  await expect(page.locator('[data-home]')).toBeVisible()
  const me = (await (await page.request.get('/api/v1/me')).json()) as { currentOrgId: string; memberships: Array<{ orgId: string; slug: string }> }
  const created = me.memberships.find(m => m.slug === `example-team-${hex}`)!
  expect(me.currentOrgId).toBe(created.orgId)
  recordOrg({ id: created.orgId, slug: created.slug, owner: { email } })

  try {
    await page.goto('/orgs/new')
    await page.getByLabel(en('web.orgs.create.name'), { exact: true }).fill('Another team')
    await page.getByLabel(en('web.orgs.create.slug'), { exact: true }).fill(`example-team-${hex}`)
    // The browser reports the 409 itself
    consoleGuard.allow(/status of 409/)
    await page.getByRole('button', { name: en('web.orgs.create.submit') }).click()
    const slug = page.getByLabel(en('web.orgs.create.slug'), { exact: true })
    await expect(slug).toHaveAttribute('aria-invalid', 'true')
    const free = `example-team-${hex}-2`
    await expect(slug).toHaveAccessibleDescription(holding(en('web.orgs.create.slugTakenFree', { slug: free })))
    await expect(slug).toBeFocused()
    expect(creates.count).toBe(2)
    await expectNoSeriousViolations(page)
    // one press takes the free one, and nothing is sent before the person says so
    await page.getByRole('button', { name: en('web.orgs.create.slugTake', { slug: free }), exact: true }).press('Enter')
    await expect(slug).toHaveValue(free)
    await expect(slug).toBeFocused()
    await expect(slug).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('[data-take-free-slug]')).toHaveCount(0)
    expect(creates.count).toBe(2)
    await expectCsrfOnEveryCall(calls, page.request, call => new URL(call.url).pathname === '/api/v1/orgs')
    await expectNoSeriousViolations(page)
  } finally {
    await deleteOrgAs(email, { id: created.orgId, slug: created.slug })
  }
})

test('the URL hint follows edits and Cancel returns to the spaces without creating one', async ({ page, signInAs }) => {
  await signInAs(page, 'viewer@acme.test', '/orgs/new')
  const creates = countCreates(page)
  const name = page.getByLabel(en('web.orgs.create.name'), { exact: true })
  const slug = page.getByLabel(en('web.orgs.create.slug'), { exact: true })
  await name.fill('Design Team')
  await expect(slug).toHaveAccessibleDescription(holding('/o/design-team'))
  await slug.fill('design-hub')
  await name.fill('Design Studio')
  await expect(slug).toHaveValue('design-hub')
  await expect(slug).toHaveAccessibleDescription(holding('/o/design-hub'))
  await page.getByRole('button', { name: en('web.orgs.create.cancel'), exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}/welcome`)
  expect(creates.count).toBe(0)
})

test('the form\'s inline errors send nothing; a reserved URL name, a 429 and the server\'s own 400 have their messages', async ({ page, signInAs, consoleGuard }) => {
  await signInAs(page, 'viewer@acme.test', '/orgs/new')
  const creates = countCreates(page)
  const name = page.getByLabel(en('web.orgs.create.name'), { exact: true })
  const slug = page.getByLabel(en('web.orgs.create.slug'), { exact: true })
  const submit = page.getByRole('button', { name: en('web.orgs.create.submit') })
  await expect(page.getByRole('heading', { level: 1, name: en('web.orgs.create.title') })).toBeVisible()

  // An empty name: its error under the field, linked by aria-describedby, and focused
  await submit.click()
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  // The description also holds the field's hint (whose name this is: the organisation's, not the person's)
  await expect(name).toHaveAccessibleDescription(holding(en('web.orgs.create.nameRequired')))
  await expect(name).toBeFocused()

  await name.fill('a'.repeat(81))
  await submit.click()
  await expect(name).toHaveAccessibleDescription(holding(en('web.orgs.create.nameTooLong', { max: 80 })))

  await name.fill('Acme Testing')
  for (const bad of ['ab', '-acme', 'Acme']) {
    await slug.fill(bad)
    await submit.click()
    await expect(slug).toHaveAttribute('aria-invalid', 'true')
    await expect(slug).toHaveAccessibleDescription(holding(en('web.orgs.create.slugInvalid', { max: 40 })))
  }
  expect(creates.count, 'no request for invalid input').toBe(0)

  // A reserved URL name: the platform client refuses it against the route schema before sending
  // (PLT-13), with the message the server's 400 gets
  await slug.fill('api')
  await submit.click()
  await expect(slug).toHaveAccessibleDescription(holding(en('web.orgs.create.slugReserved')))
  expect(creates.count).toBe(0)
  // The server's own answer for it is a 400 on body.slug (sent here without the client's check)
  const { csrfToken } = (await (await page.request.get('/api/v1/me')).json()) as { csrfToken: string }
  const reserved = await page.request.post('/api/v1/orgs', { headers: { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken }, data: { name: 'API', slug: 'api' }, failOnStatusCode: false })
  expect(reserved.status()).toBe(400)
  expect(((await reserved.json()) as { error: { code: string; details: Array<{ path: string }> } }).error).toMatchObject({ code: 'validation_failed', details: [expect.objectContaining({ path: 'body.slug' })] })

  // 429 with Retry-After: 30: "try again in 30 seconds" and a disabled button, counting down
  consoleGuard.allow(/status of 429/)
  await page.route('**/api/v1/orgs', route => route.fulfill({
    status: 429,
    headers: { 'retry-after': '30', 'content-type': 'application/json' },
    body: JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests.', requestId: 'req_e2e_429' } }),
  }))
  await slug.fill(`acme-testing-${randomBytes(3).toString('hex')}`)
  await submit.click()
  await expect(page.getByRole('alert').filter({ hasText: en('web.common.rateLimited', { seconds: 30 }) })).toBeVisible()
  await expect(submit).toBeDisabled()
  await expect(page.getByRole('alert')).toHaveText(/Try again in 2\d seconds\./, { timeout: 5_000 })
  await expect(submit).toBeDisabled()
  expect(creates.count).toBe(1)
  await expectNoSeriousViolations(page)
})

test('with two organisations, the switcher changes the URL and the current organisation, with the keyboard only', async ({ page, org, signInAs }) => {
  // A session of its own: the current organisation belongs to the session, and the run's cached one is used by other
  // workers' tests at the same moment, each opening its own organisation (the /api/v1/me check below would race them)
  await signInAs(page, 'owner@acme.test', '/o/acme-dev/agents', { fresh: true })
  await expect(page).toHaveURL(`${stack.web}/o/acme-dev/agents`)
  const trigger = page.getByRole('button', { name: /^Organisation: Acme Dev, Owner$/ })
  await expect(trigger).toBeVisible()

  // Tab from the page's start to the switcher, open it with Enter
  for (let i = 0; i < 10 && !(await trigger.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitemradio', { name: /Acme Dev/ })).toHaveAttribute('aria-checked', 'true')
  await expect(menu.getByRole('menuitem', { name: en('web.orgs.switcher.create') })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: en('web.orgs.switcher.account') })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: en('web.signOut.action') })).toBeVisible()

  // Arrow down to the test's organisation (other tests' organisations of this owner may be listed too)
  const target = menu.getByRole('menuitemradio', { name: new RegExp(org.name) })
  await pressUntilFocused(target, 'ArrowDown', 40)
  await expect(target).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/home`)
  await expect(page.getByRole('button', { name: `Organisation: ${org.name}, Owner` })).toBeVisible()
  await expect.poll(async () => ((await (await page.request.get('/api/v1/me')).json()) as { currentOrgId: string }).currentOrgId).toBe(org.id)

  // Escape closes the menu and gives the focus back to the button. The page is there first: its heading takes the focus
  // when it shows
  await expect(page.locator('[data-home]')).toBeVisible()
  const switcher = page.getByRole('button', { name: `Organisation: ${org.name}, Owner` })
  await switcher.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(switcher).toBeFocused()
  await expectNoSeriousViolations(page)
})

test('beside a long organisation name the switcher still shows the role of each row inside the menu', async ({ page, org, signInAs }) => {
  await signInAs(page, org.owner.email, `/o/${org.slug}/agents`)
  const name = 'Northwind Release Engineering and Operations'
  await platformClient(page.request).call('orgs.update', { params: { orgId: org.id }, body: { name } })
  await page.reload()
  await page.getByRole('button', { name: `Organisation: ${name}, Owner` }).click()
  const menu = page.getByRole('menu')
  // The first forty characters of the name, over two lines, tell it from another that begins the same
  await expect(menu.locator(`[data-org-slug="${org.slug}"]`)).toContainText('Northwind Release Engineering and Opera')
  const cutOff = await menu.evaluate(el => {
    const end = el.getBoundingClientRect().right
    return [...el.querySelectorAll('[role=menuitemradio] > span')].filter(cell => cell.getBoundingClientRect().right > end).map(cell => cell.textContent)
  })
  expect(cutOff).toEqual([])
})

test('a person in forty organisations sees the one where they work when the menu opens, and the account and "Sign out" below the list', async ({ page, org, signInAs }) => {
  // the server gives them by name: the test's own one stands in the middle
  await page.route('**/api/v1/me', async route => {
    const answer = await route.fetch()
    const me = await answer.json() as { memberships: Array<{ orgId: string; slug: string; name: string }> }
    const own = me.memberships.find(({ slug }) => slug === org.slug)
    if (!own) return await route.fulfill({ response: answer })
    const others = Array.from({ length: 39 }, (_, at) => ({ ...own, orgId: crypto.randomUUID(), slug: `customer-${at + 1}`, name: `Customer ${String(at + 1).padStart(2, '0')}` }))
    await route.fulfill({ response: answer, json: { ...me, memberships: [...others.slice(0, 20), own, ...others.slice(20)] } })
  })
  await signInAs(page, org.owner.email, `/o/${org.slug}/agents`)
  await page.getByRole('button', { name: `Organisation: ${org.name}, Owner` }).click()
  const menu = page.getByRole('menu')
  await expect(menu.locator('[data-org-slug^="customer-"]')).toHaveCount(39)
  await expect(menu.locator(`[data-org-slug="${org.slug}"]`)).toBeInViewport()
  await expect(menu.getByRole('menuitem', { name: en('web.orgs.switcher.account') })).toBeInViewport()
  await expect(menu.getByRole('menuitem', { name: en('web.signOut.action') })).toBeInViewport()
  // on a laptop whose window is low the list gives way, and not what stands below it
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1093, height: 620 })
  await page.getByRole('button', { name: `Organisation: ${org.name}, Owner` }).click()
  await expect(menu.locator(`[data-org-slug="${org.slug}"]`)).toBeInViewport()
  await expect(menu.getByRole('menuitem', { name: en('web.signOut.action') })).toBeInViewport()
  // whoever knows the name types it
  await page.keyboard.type('Customer 37')
  const typed = menu.locator('[data-org-slug="customer-37"]')
  await expect(typed).toBeFocused()
  await expect(typed).toBeInViewport()
})

test('the short addresses of an organisation lead on: its own to its first page, its settings to the first of theirs', async ({ page, org, signInAs }) => {
  await signInAs(page, 'owner@acme.test', `/o/${org.slug}`)
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/home`)
  await page.goto(`/o/${org.slug}/specs`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goto(`/o/${org.slug}/`)
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/home`)
  await page.goto(`/o/${org.slug}/settings`)
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/general`)
  await page.goto('/o/no-such-organisation')
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
})

test('an organisation the person is not in shows the not-found page, the same as one that does not exist', async ({ browser, org, signInAs }) => {
  // A browser of the viewer's own (the test's page is the owner's, who made the organisation)
  const context = await browser.newContext()
  const page = await context.newPage()
  const guard = new ConsoleGuard(orgsGoneElsewhere).attach(page)
  await signInAs(page, 'viewer@acme.test', `/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
  const notMember = await page.locator('main').innerText()
  const otherRequests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/orgs')) otherRequests.push(request.url())
  })
  await page.goto(`/o/no-such-org-${randomBytes(4).toString('hex')}/agents`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
  expect(await page.locator('main').innerText()).toBe(notMember)
  // Nothing is asked about the organisation: the page decides from the person's memberships
  await holds(() => otherRequests.length, 0, 500, 'requests about the organisation')
  await expectNoSeriousViolations(page)
  guard.check()
  await context.close()
})
