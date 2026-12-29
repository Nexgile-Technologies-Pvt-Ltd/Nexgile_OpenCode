/** The first visit of Cowork reserves a private workspace without a Git connection or running machine; signing up and Home reserve none. */
import { test as base, expect, type Browser, type Page } from '@playwright/test'
import { ACME, errorAnswer, meBody } from '../src/shell/__tests__/fake-fetch'
import { workspace } from '../src/cloud/agents/__tests__/fixtures'
import { home, RECENT, setup } from '../src/home/__tests__/fixtures'
import { useInterFont } from './support/font'
import { withSizeShown } from './support/window-size'

/** Playwright's own, because the server is made up here. A new size of the window is shown before the test goes on. */
const test = base.extend<object, { browser: Browser }>({
  browser: [async ({ browser }, use) => use(withSizeShown(browser)), { scope: 'worker' }],
})

test('sign-in layout fits the viewport and product previews share the sign-in accent', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/me')) return route.fulfill({ status: 401, json: errorAnswer(401, 'unauthenticated').body })
    if (path.endsWith('/auth/methods')) return route.fulfill({ json: { email: true, account: true } })
    return route.fulfill({ json: {} })
  })
  await page.goto('/sign-in')
  await useInterFont(page)
  const email = page.locator('input[type=email]')
  await email.fill('member@acme.test')
  const submit = page.getByRole('button', { name: 'Continue', exact: true })
  const accent = await submit.evaluate(el => getComputedStyle(el).backgroundColor)
  const start = await email.boundingBox()
  const tabs = page.getByRole('tab')
  const gaps = await tabs.evaluateAll(elements => {
    const boxes = elements.map(tab => tab.getBoundingClientRect())
    return boxes.slice(1).map((box, i) => box.left - boxes[i]!.right)
  })
  expect(Math.min(...gaps)).toBeGreaterThan(0)
  await tabs.first().focus()
  for (const name of ['Cowork', 'Specs', 'Studio', 'Cowork']) {
    const current = page.getByRole('tab', { name, selected: true })
    await expect(current).toBeFocused()
    await expect(current).toHaveCSS('background-color', accent)
    await expect(page.getByRole('tabpanel', { name })).toBeVisible()
    expect(await email.boundingBox()).toEqual(start)
    await current.press('ArrowRight')
  }
  await expect(email).toHaveValue('member@acme.test')
  for (const [width, height] of [[1536, 728], [1024, 600], [390, 844], [320, 568], [568, 320]] as const) {
    await page.setViewportSize({ width, height })
    await expect(submit).toBeInViewport({ ratio: 1 })
    await expect(page.locator('footer')).toBeInViewport({ ratio: 1 })
    await expect.poll(() => page.locator('main').evaluate(el =>
      [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0])
  }
})

test('account-only sign-in keeps work email first and offers both account choices', async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/me')) return route.fulfill({ status: 401, json: errorAnswer(401, 'unauthenticated').body })
    if (path.endsWith('/auth/methods')) return route.fulfill({ json: { email: false, account: true } })
    return route.fulfill({ json: {} })
  })
  await page.goto('/sign-in')
  await useInterFont(page)
  const email = page.getByRole('textbox', { name: 'Work email' })
  const submit = page.getByRole('button', { name: 'Continue with work email' })
  await expect(page.locator('.auth-panel button')).toHaveText([
    'Continue with work email', 'Continue with your Nexgile account', 'Use another account',
  ])
  for (const [width, height] of [[1536, 728], [390, 844], [568, 320]] as const) {
    await page.setViewportSize({ width, height })
    await expect(email).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('link', { name: 'Create your account' })).toBeInViewport({ ratio: 1 })
    await expect(page.locator('footer')).toBeInViewport({ ratio: 1 })
  }
  await submit.click()
  await expect(email).toHaveAttribute('aria-invalid', 'true')
})

test('email sign-up, verification and required terms lead straight to Home, and one click to a personal Cowork composer', async ({ page }) => {
  const required = [{ document: 'terms', version: '2026-12-02', url: '/legal/terms' }]
  const personal = { ...ACME, personal: true, slug: 'personal-abcdefghijkl', name: 'Personal' }
  const ws = workspace({ name: 'Chats', repositories: [], lastActiveAt: null, cowork: { canRun: true } })
  const writes: string[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  let verified = false
  let accepted = false
  let created = false
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice('/api/v1'.length)
    if (request.method() !== 'GET') writes.push(path)
    const send = (json: unknown, status = 200) => route.fulfill({ json, status })
    if (path === '/me') {
      if (request.method() === 'PATCH') return send({ displayName: 'New Member', workArea: null })
      if (!verified) return send(errorAnswer(401, 'unauthenticated').body, 401)
      if (!accepted) return send(errorAnswer(403, 'legal_not_accepted', { required }).body, 403)
      return send(meBody({
        user: { ...meBody().user, displayName: null },
        currentOrgId: created ? ACME.orgId : null, memberships: created ? [personal] : [],
      }))
    }
    if (path === '/auth/methods') return send({ email: true, account: true })
    if (path === '/auth/sso/discover') return send({ method: 'default' })
    if (path === '/auth/email/start') return send({ expiresInSeconds: 300 })
    if (path === '/auth/email/verify') {
      verified = true
      return send({ returnTo: '/' })
    }
    if (path === '/legal/required') return send({ required: accepted ? [] : required, updated: [], csrfToken: 'test-csrf', newcomer: { email: 'new-member@acme.test', displayName: null } })
    if (path === '/legal/accept') {
      accepted = true
      return send({ accepted: [{ document: 'terms', version: '2026-12-02', acceptedAt: '2026-12-03T12:00:00Z' }], required: [] })
    }
    if (path === '/me/guest-orgs') return send({ items: [] })
    if (path === '/me/company') return send({ domain: null, suggestedName: null, isHere: false, ask: null, mayStart: true, organisations: [] })
    if (path === '/me/personal-space') {
      created = true
      return send({ org: { id: ACME.orgId, slug: personal.slug, name: personal.name, createdAt: '2026-12-03T12:00:00Z', personal: true } })
    }
    if (path === '/me/current-org') return send({ currentOrgId: ACME.orgId })
    if (path.endsWith('/flags')) return send({ flags: { 'cloud.workspace.create': true, 'studio.enabled': true, 'specs.enabled': true } })
    if (path.endsWith('/home')) return send(home())
    if (path.endsWith('/setup')) return send(errorAnswer(503, 'unavailable').body, 503)
    if (path.endsWith('/workspaces')) return request.method() === 'POST' ? send({ workspace: ws }, 201) : send({ items: writes.includes(path) ? [ws] : [], nextCursor: null })
    return send({ items: [], nextCursor: null })
  })

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Sign in to Nexgile Code' })).toBeVisible()
  await expect(page.locator('[data-auth-products] .auth-product strong')).toHaveText(['Cowork', 'Specs', 'Studio'])
  await expect(page.locator('input[type=email]')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByText('Use your work email to sign in or create an account.')).toBeVisible()
  await page.locator('input[type=email]').fill('new-member@acme.test')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await page.locator('input[autocomplete=one-time-code]').fill('12345678')
  await page.locator('form button[type=submit]').click()
  // One page for the name and the terms, and nothing is made before its button is pressed
  await expect(page.getByRole('heading', { name: 'Start on your own' })).toBeVisible()
  expect(created).toBe(false)
  await page.getByLabel('Full name').fill('New Member')
  await page.getByRole('checkbox').check()
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL('/o/' + personal.slug + '/home')
  await expect(page.locator('[data-home-box] textarea')).toBeVisible()
  const names = page.locator('[data-home-products] .home-product-name')
  await expect(names).toHaveCount(3)
  expect(await names.evaluateAll(items => new Set(items.map(el => getComputedStyle(el).color)).size)).toBe(1)
  expect(writes.filter(path => path.endsWith('/workspaces'))).toHaveLength(0)
  await page.locator('[data-product-link="agents"]').click()
  await expect(page).toHaveURL('/o/' + personal.slug + '/agents/open')
  // The first look at Cowork loads its code, which takes the development server long beside another test
  await expect(page.getByRole('textbox', { name: /Describe what/ })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-product-nav] a')).toHaveText(['Home', 'Cowork', 'Specs', 'Studio'])
  for (const width of [320, 390, 720, 1024, 1536]) {
    await page.setViewportSize({ width, height: 860 })
    // A page gets its new size a moment after the window: until then its bar is as wide as before
    await expect(async () => {
      const boxes = await page.locator('.shell-bar a, .shell-bar button').evaluateAll(items =>
        items.map(item => item.getBoundingClientRect().toJSON()).filter(box => box.width > 0))
      expect(boxes.length).toBeGreaterThan(0)
      for (const [index, box] of boxes.entries()) {
        expect(box.left).toBeGreaterThanOrEqual(0)
        expect(box.right).toBeLessThanOrEqual(width)
        for (const other of boxes.slice(index + 1)) {
          expect(box.right <= other.left || box.left >= other.right || box.bottom <= other.top || box.top >= other.bottom).toBe(true)
        }
      }
    }).toPass({ timeout: 10_000 })
  }
  expect(writes.filter(path => path === '/me/personal-space')).toHaveLength(1)
  expect(writes.filter(path => path.endsWith('/workspaces'))).toHaveLength(1)
  expect(writes.some(path => /\/start$|\/git\//.test(path) && !path.startsWith('/auth/'))).toBe(false)
  expect(errors).toEqual([])
})

test('Home layout uses the available width and stacks recent work and setup on phones', async ({ page }) => {
  const recent = [...RECENT, ...['Delivery options', 'Order summary', 'Payment confirmation'].map((specName, index) => ({
    kind: 'spec' as const, at: RECENT[0]!.at, projectKey: 'CHK', projectName: 'Checkout', specSlug: `checkout-${index}`, specName, document: null,
  }))]
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/me')) return route.fulfill({ json: meBody({ memberships: [{ ...ACME, personal: true }] }) })
    if (path.endsWith('/flags')) return route.fulfill({ json: { flags: { 'specs.enabled': true, 'studio.enabled': true } } })
    if (path.endsWith('/home')) return route.fulfill({ json: home({ recent }) })
    if (path.endsWith('/setup')) return route.fulfill({ json: setup() })
    return route.fulfill({ json: { items: [], nextCursor: null } })
  })
  await page.goto('/o/acme-dev/home')
  const composer = page.locator('[data-home-box]')
  const work = page.locator('[data-home-recent]')
  const steps = page.locator('[data-home-setup]')
  await expect(work.getByRole('link')).toHaveCount(recent.length)
  await expect(steps.locator('[data-home-step]')).toHaveCount(3)
  await expect(page.locator('[data-home-product]')).toHaveCount(3)
  for (const [width, height] of [[1920, 910], [1280, 720], [390, 844], [320, 568]] as const) {
    await page.setViewportSize({ width, height })
    const main = page.locator('main')
    expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    expect((await composer.boundingBox())!.width).toBeGreaterThan(width * .9)
    const left = (await work.boundingBox())!
    const right = (await steps.boundingBox())!
    const list = work.getByRole('list')
    const heading = work.getByRole('heading')
    const top = (await heading.boundingBox())!.y
    await list.evaluate(el => { el.scrollTop = el.scrollHeight })
    expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    expect((await heading.boundingBox())!.y).toBe(top)
    expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await list.evaluate(el => { el.scrollTop = 0 })
    if (width >= 1280) {
      expect(right.y).toBe(left.y)
      expect(right.x).toBeGreaterThan(left.x + left.width)
      expect(await main.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
    } else {
      expect(right.y).toBeGreaterThan(left.y + left.height)
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.locator('[data-home-setup-hide]').click()
  await expect(steps).toHaveCount(0)
  expect((await work.boundingBox())!.width).toBe((await composer.boundingBox())!.width)
  await page.locator('[data-home-setup-show]').click()
  await expect(steps).toBeVisible()
})

test('the first product bar uses session flags while the full flags request is pending', async ({ page }) => {
  const productFlags = {
    [ACME.orgId]: { 'specs.enabled': true, 'studio.enabled': true },
  }
  let finishRefresh!: () => void
  const refresh = new Promise<void>(resolve => { finishRefresh = resolve })
  const requested = page.waitForRequest(req => req.url().endsWith('/orgs/' + ACME.orgId + '/flags'))
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/me') return route.fulfill({ json: meBody({ productFlags }) })
    if (path.endsWith('/orgs/' + ACME.orgId + '/flags')) {
      await refresh
      return route.fulfill({ json: { flags: { 'specs.enabled': true, 'studio.enabled': false } } })
    }
    if (path.endsWith('/flags')) return route.fulfill({ json: { flags: {} } })
    return route.fulfill({ json: { items: [], nextCursor: null } })
  })
  const links = page.locator('[data-product-link]')
  try {
    await page.goto('/o/acme-dev/specs')
    await requested
    await expect(links).toHaveText(['Home', 'Cowork', 'Specs', 'Studio'])
  } finally {
    finishRefresh()
  }
  await expect(links).toHaveText(['Home', 'Cowork', 'Specs'])
})

test('a sign-in return link takes priority over the first page', async ({ page }) => {
  const reservations: string[] = []
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/workspaces') || path.endsWith('/personal-space')) reservations.push(path)
    if (path === '/api/v1/me') return route.fulfill({ json: meBody() })
    if (path.endsWith('/flags')) return route.fulfill({ json: { flags: { 'studio.enabled': true, 'specs.enabled': true } } })
    return route.fulfill({ json: { items: [], nextCursor: null } })
  })
  await page.goto('/o/acme-dev/studio')
  await expect(page.locator('[data-product-nav] [aria-current="page"]')).toHaveText('Studio')
  const target = '/o/acme-dev/specs?from=share'
  await page.goto('/sign-in?returnTo=' + encodeURIComponent(target))
  await expect(page).toHaveURL(target)
  await expect(page.locator('[data-product-nav] [aria-current="page"]')).toHaveText('Specs')
  expect(reservations).toEqual([])
})

test('Cowork reserves one personal workspace, focuses New and reuses it after reload', async ({ page }) => {
  const errors: string[] = []
  const workspaceCalls: string[] = []
  const sockets: string[] = []
  const personal = workspace({ name: 'Chats', repositories: [], lastActiveAt: null, cowork: { canRun: false } })
  const created: unknown[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('websocket', ws => sockets.push(new URL(ws.url()).pathname))

  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (/\/(workspaces|git|installations|repositories)(\/|$)/.test(path)) workspaceCalls.push(request.method() + ' ' + path)
    if (path === '/api/v1/me') return route.fulfill({ json: meBody({ memberships: [{ ...ACME, personal: true }] }) })
    if (path.endsWith('/flags')) return route.fulfill({ json: { flags: { 'cloud.workspace.create': true, 'specs.enabled': true, 'studio.enabled': true } } })
    if (path.endsWith('/home')) return route.fulfill({ json: home() })
    if (path.endsWith('/setup')) return route.fulfill({ status: 503, json: errorAnswer(503, 'unavailable').body })
    if (path.endsWith('/studio')) return route.fulfill({ json: { actions: ['studio.project.create'], releaseApproval: 'personal_space' } })
    if (path.endsWith('/studio/projects')) return route.fulfill({ json: { projects: [], limit: 100 } })
    if (path.endsWith('/workspaces')) {
      if (request.method() === 'POST') {
        created.push(request.postDataJSON())
        return route.fulfill({ status: 201, json: { workspace: personal } })
      }
      return route.fulfill({ json: { items: created.length ? [personal] : [], nextCursor: null } })
    }
    return route.fulfill({ json: { items: [], nextCursor: null } })
  })

  await page.goto('/o/acme-dev/specs')
  const documentStart = await page.evaluate(() => performance.timeOrigin)
  await page.getByRole('link', { name: 'Cowork', exact: true }).click()
  const app = page.locator('[data-workspace-app]')
  await expect(app).toBeVisible({ timeout: 60_000 })
  await expect(app.getByRole('heading', { name: 'What should we work on?' })).toBeVisible()
  const composer = app.getByRole('textbox', { name: 'Describe what you’d like to work on' })
  await expect(composer).toBeVisible()
  await expect(page.locator('[data-product-nav] a')).toHaveText(['Home', 'Cowork', 'Specs', 'Studio'])
  await expect(page.locator('[data-product-nav] [aria-current="page"]')).toHaveText('Cowork')
  await expect(app.getByRole('link', { name: 'Work with a repository' })).toHaveAttribute('href', '/o/acme-dev/agents/new')
  const starters = app.getByRole('region', { name: 'Get started' })
  await expect(starters.getByRole('link', { name: /Write a specification/ })).toHaveAttribute('href', '/o/acme-dev/specs')
  await expect(starters.getByRole('link', { name: /Build an agent/ })).toHaveAttribute('href', '/o/acme-dev/studio')
  await starters.getByRole('button', { name: /Plan a task/ }).click()
  await expect(composer).toHaveValue(/Help me plan/)
  await expect(composer).toBeFocused()
  await composer.fill('My unsent request')
  const activeLink = page.locator('[data-product-nav] [aria-current="page"]')
  const here = page.url()
  await activeLink.click()
  await expect(page).toHaveURL(here)
  await expect(composer).toHaveValue('My unsent request')
  await starters.getByRole('link', { name: /Build an agent/ }).click()
  await expect(activeLink).toHaveText('Studio')
  await expect(app).toBeHidden()
  const studioHeader = page.locator('[data-studio-home] header').first()
  await expect(studioHeader).toBeVisible()
  await expect(studioHeader).toHaveCSS('flex-direction', 'row')
  await page.goBack()
  await expect(activeLink).toHaveText('Cowork')
  await expect(composer).toHaveValue('My unsent request')
  await page.goForward()
  await expect(activeLink).toHaveText('Studio')
  await expect(page).toHaveURL('/o/acme-dev/studio')
  await page.goBack()
  await expect(composer).toBeVisible()
  await expect(composer).toHaveValue('My unsent request')
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart)
  // Cowork's lazy stylesheet must leave the shell's responsive breakpoints intact.
  await page.locator('[data-product-link=specs]').click()
  const specsHeader = page.locator('[data-specs-home] h1').locator('../..')
  await expect(specsHeader).toHaveCSS('flex-direction', 'row')
  await expect(specsHeader.locator(':scope > div').last()).toHaveCSS('flex-direction', 'row')
  const desktop = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(specsHeader).toHaveCSS('flex-direction', 'column')
  await expect(specsHeader.locator(':scope > div').last()).toHaveCSS('flex-direction', 'column')
  await page.setViewportSize(desktop)
  await page.goBack()
  await expect(composer).toHaveValue('My unsent request')
  await starters.getByText('Dismiss').click()
  await app.getByText('New', { exact: true }).first().click()
  await expect(composer).toBeFocused()
  await expect(composer).toHaveValue('My unsent request')
  await expect(app.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled()
  await expect(app.getByText('Choose a workspace first.')).toHaveCount(0)
  await page.reload()
  await expect(composer).toBeVisible()
  await expect(starters).toHaveCount(0)
  await expect(app.locator('[data-host-menu]').first()).toContainText('Chats')
  await expect(page.getByRole('button', { name: 'New workspace' })).toHaveCount(0)
  await app.locator('[data-host-menu]').first().click()
  await expect(page.getByRole('menuitem', { name: 'All workspaces' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'New workspace' })).toBeVisible()
  expect(workspaceCalls).toContain('GET /api/v1/orgs/' + ACME.orgId + '/workspaces')
  expect(created).toHaveLength(1)
  expect(created[0]).toMatchObject({ name: 'Chats', personal: true, repositoryIds: [] })
  expect(workspaceCalls.every(call => call.endsWith(' /api/v1/orgs/' + ACME.orgId + '/workspaces'))).toBe(true)
  expect(sockets.some(path => /runner|workspaces/.test(path))).toBe(false)
  expect(errors).toEqual([])
  await page.goBack()
  await expect(page).toHaveURL(url => url.pathname === '/o/acme-dev/specs')
  await expect(page.locator('[data-product-nav] [aria-current="page"]')).toHaveText('Specs')
  // The bar says Specs before the page is there. WebKit calls code that a new address cuts off an error of the page
  await expect(specsHeader).toBeVisible()
  await page.goto('/')
  await expect(page).toHaveURL(url => url.pathname === '/o/acme-dev/home')
  await page.locator('[data-product-link="agents"]').click()
  await expect(composer).toBeVisible()
  // Home shares the document with Cowork: nothing is loaded again, and the composer is where it was
  await composer.fill('Still here')
  await page.locator('[data-product-link="home"]').click()
  await expect(page.locator('[data-home-box] textarea')).toBeVisible()
  await expect(app).toBeHidden()
  await page.goBack()
  await expect(composer).toHaveValue('Still here')
  expect(created).toHaveLength(1)
  expect(errors).toEqual([])
})

const REASONS = {
  firstMessage: 'You find this page here after your first message.',
  stopped: 'Your chats are paused. Send a message or open your previous chats, and you find this page here.',
  nothingShared: 'No workspace is shared with you yet. Ask an owner, admin or editor of this organisation to add you to one.',
  choose: 'Choose a workspace first. Chats, creations and tools belong to a workspace.',
}

for (const [who, role, items, reason] of [
  ['an editor before the first message', 'editor', [workspace({ name: 'Chats', repositories: [], lastActiveAt: null, cowork: { canRun: true } })], REASONS.firstMessage],
  ['an editor whose workspace is stopped', 'editor', [workspace({ name: 'Chats', repositories: [], state: 'stopped', cowork: { canRun: true } })], REASONS.stopped],
  ['a viewer whom nobody has shared a workspace with', 'viewer', [], REASONS.nothingShared],
  ['a viewer who can open one of a colleague', 'viewer', [workspace({ name: 'price-match', myAccess: 'viewer' })], REASONS.choose],
] as const) {
  test(`without a running workspace every page says why, and settings offers only what works: ${who} (#1811)`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/v1/me') return route.fulfill({ json: meBody({ memberships: [{ ...ACME, role }] }) })
      if (path.endsWith('/flags')) return route.fulfill({ json: { flags: { 'cloud.workspace.create': true } } })
      return route.fulfill({ json: { items: path.endsWith('/workspaces') ? items : [], nextCursor: null } })
    })
    await page.goto('/o/acme-dev/agents/open')
    const app = page.locator('[data-workspace-app]')
    const said = app.getByText(reason, { exact: true })
    const start = role === 'viewer' ? said : app.getByRole('textbox', { name: 'Describe what you’d like to work on' })
    // the first visit loads the whole of Cowork's code
    await expect(start).toBeVisible({ timeout: 60_000 })
    // Through the menus: an address opens the start page until a workspace runs
    const pages = [['Creations'], ['Workstreams'], ...['Sources', 'Skills', 'Specs', 'Automations', 'Hooks'].map(item => ['Toolkit', item]), ['More', 'Board'], ['More', 'Workflows']]
    for (const [entry, item] of pages) {
      await app.getByRole('button', { name: entry, exact: true }).click()
      if (item) await page.getByRole('menuitem', { name: item, exact: true }).click()
      await expect(app.getByRole('heading', { name: 'What should we work on?' }), item ?? entry).toHaveCount(0)
      // A menu that closes gives the cursor back to its button
      await expect(page.getByRole('menu'), item ?? entry).toHaveCount(0)
      await expect(said, item ?? entry).toHaveCount(1)
      await expect(said, item ?? entry).toBeVisible()
    }
    // A press on New answers with the same words, or puts the cursor in the first message
    await app.getByText('New', { exact: true }).first().click()
    if (role === 'viewer') await expect(page.locator('[data-sonner-toast]')).toHaveText(reason)
    else await expect(start).toBeFocused()
    await app.getByText('More', { exact: true }).first().click()
    await expect(page.getByRole('menuitem', { name: 'Archived' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Statuses' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await app.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('navigation', { name: 'Settings' })
    await expect(settings.getByRole('button')).toHaveText(['App', 'Appearance', 'Input', 'Shortcuts'])
    await page.keyboard.press('Escape')

    // On a phone the list of chats is the whole page: it says it there
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/o/acme-dev/agents/open')
    await expect(role === 'viewer' ? said.first() : start).toBeInViewport({ ratio: 1 })
    await expect(app.getByText('No sessions yet')).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

test('the address of a stopped personal workspace offers Start, without the steps of repositories it does not have (#1812)', async ({ page }) => {
  for (const [ws, steps] of [
    [workspace({ name: 'Chats', repositories: [], state: 'stopped', desiredState: 'stopped', cowork: { canRun: true } }), 0],
    // whether a repository is trusted is asked in the chat, so there are the start and the checkout
    [workspace({ name: 'price-match', state: 'stopped', desiredState: 'stopped' }), 2],
  ] as const) {
    await page.unrouteAll()
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/v1/me') return route.fulfill({ json: meBody() })
      if (path.endsWith('/flags')) return route.fulfill({ json: { flags: { 'cloud.workspace.create': true } } })
      if (path.endsWith('/workspaces/' + ws.id)) return route.fulfill({ json: { workspace: ws } })
      return route.fulfill({ json: { items: path.endsWith('/workspaces') ? [ws] : [], nextCursor: null } })
    })
    await page.goto('/o/acme-dev/agents/w/' + ws.id)
    const startup = page.locator('[data-startup=stopped]')
    await expect(startup.getByRole('button', { name: 'Start', exact: true })).toBeVisible()
    await expect(startup.getByText(/^Step \d of 2/)).toHaveCount(steps)
  }
})

function runnerAnswers(name: string, configured: boolean) {
  const session = { id: 'chat-42', workspaceId: 'engine', name: 'First chat', messages: [], lastMessageAt: Date.now() }
  const answers: Record<string, unknown> = {
    'workspaces:get': [{ id: 'engine', name, slug: 'personal', rootPath: '/data/workspace' }],
    'window:switchWorkspace': null, 'onboarding:getAuthState': { setupNeeds: { isFullyConfigured: configured } },
    'drafts:set': null,
    'sessions:create': session, 'sessions:sendMessage': null, 'sessions:get': [session], 'sessions:getMessages': session,
    'sessions:getMetadata': session, 'LLM_Connection:listWithStatus': [], 'drafts:getAll': {},
    'sessions:getUnreadSummary': { totalUnreadSessions: 0, byWorkspace: {}, hasUnreadByWorkspace: {} },
    'cloud-workspace:get-status': { repositories: [] }, 'projects:get': [],
    'preferences:read': { content: '{}', path: '' },
    'managedSettings:get': { active: false, settings: {} }, 'steering:list': { files: [] },
    'customAgents:list': { agents: [] },
    'artifacts:getPolicy': { policy: { enabled: true, allowedTypes: [] } },
  }
  return { answers, session }
}

test('All workspaces shows the empty state when only the private Chats workspace exists', async ({ page }) => {
  const personal = workspace({ name: 'Chats', repositories: [], cowork: { canRun: true } })
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/me')) return route.fulfill({ json: meBody() })
    if (path.endsWith('/flags')) return route.fulfill({ json: { flags: { 'cloud.workspace.create': true } } })
    return route.fulfill({ json: { items: path.endsWith('/workspaces') ? [personal] : [], nextCursor: null } })
  })
  await page.goto('/o/acme-dev/agents')
  await expect(page.getByRole('heading', { name: 'No workspaces yet' })).toBeVisible()
  await expect(page.locator('[data-workspace-id]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'New workspace' })).toBeEnabled()
  await expect(page.getByRole('link', { name: 'Back to Cowork' })).toHaveAttribute('href', '/o/acme-dev/agents/open')
})

test('Back to Cowork and the Cowork tab resume the personal chat, keeping repository chats separate', async ({ page }) => {
  const personal = workspace({ name: 'Renamed chats', state: 'running', repositories: [], cowork: { canRun: true } })
  const repo = workspace({ name: 'Chats', state: 'running' })
  const list = '/o/acme-dev/agents'
  const nav = page.locator('[data-product-link=agents]')
  const back = page.getByRole('link', { name: 'Back to Cowork' })
  const transcript = (id: string) => page.getByText('Transcript ' + id, { exact: true }).first()
  const writes: string[] = []
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const send = (json: unknown) => route.fulfill({ json })
    if (path.endsWith('/me')) return send(meBody({ memberships: [ACME] }))
    if (path.endsWith('/flags')) return send({ flags: { 'cloud.workspace.create': true } })
    if (path.includes('/workspaces') && route.request().method() !== 'GET') writes.push(path)
    if (path.endsWith('/workspaces')) return send({ items: [repo, personal], nextCursor: null })
    if (path.includes('/workspaces/')) return send({ workspace: path.includes(repo.id) ? repo : personal })
    return send({ items: [], nextCursor: null })
  })
  // Deliberately reuse runner-local workspace and session IDs on both hosts.
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc/, socket => {
    const repository = socket.url().includes(repo.id)
    const { answers, session } = runnerAnswers(repository ? repo.name : personal.name, true)
    const sessions = ['newest', 'private', 'code'].map(id => ({
      ...session, id, name: 'Chat ' + id,
      messages: [{ id: 'm-' + id, role: 'assistant', content: 'Transcript ' + id, timestamp: Date.now() }],
    }))
    answers['sessions:get'] = sessions
    if (repository) {
      answers['cloud-workspace:get-status'] = { repositories: [{ nameWithOwner: 'acme-dev/hello-world', path: '/code', state: 'ready', trusted: true }] }
      answers['projects:get'] = [{ config: { slug: 'hello-world', workingDirectory: '/code' } }]
    }
    socket.onMessage(data => {
      const { id, type, channel, args } = JSON.parse(String(data))
      if (type === 'handshake') {
        socket.send(JSON.stringify({ id, type: 'handshake_ack', clientId: 'cowork', registeredChannels: Object.keys(answers) }))
      }
      if (type !== 'request') return
      const result = channel === 'sessions:getMessages' || channel === 'sessions:getMetadata'
        ? sessions.find(item => item.id === args[0]) : Object.hasOwn(answers, channel) ? answers[channel] : []
      socket.send(JSON.stringify({ id, type: 'response', channel, result }))
    })
  })
  await page.goto(list + '/w/' + personal.id + '?route=allSessions/session/private')
  await expect(transcript('private')).toBeVisible()
  const origin = await page.evaluate(() => performance.timeOrigin)
  await nav.click()
  await expect(transcript('private')).toBeVisible()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin)
  await page.goto(list + '/w/' + repo.id + '?route=allSessions/session/code')
  await expect(transcript('code')).toBeVisible()
  await nav.click()
  await expect(page).toHaveURL(url => url.pathname === list + '/w/' + personal.id)
  await expect(transcript('private')).toBeVisible()
  await page.locator('[data-host-menu]').first().click()
  await page.getByRole('menuitem', { name: 'All workspaces' }).click()
  await expect(back).toHaveAttribute('href', list + '/open')
  // The repository is named Chats and the running personal workspace has been renamed.
  await expect(page.locator('[data-workspace-id]')).toHaveAttribute('data-workspace-id', repo.id)
  await page.locator(`[data-workspace-id="${repo.id}"]`).getByRole('button', { name: 'Open', exact: true }).click()
  await expect(transcript('code')).toBeVisible()
  await page.goto(list)
  await back.press('Enter')
  await expect(transcript('private')).toBeVisible()
  expect(writes).toEqual([])
})

for (const initial of ['stopped', 'running'] as const) {
  test(`Home sends once inside Cowork and opens the conversation with the reply (runner ${initial})`, async ({ page }) => {
    await homeMessage(page, initial)
  })
}

async function homeMessage(page: Page, initial: 'stopped' | 'running') {
  const ws = workspace({ name: 'Chats', state: initial, repositories: [], cowork: { canRun: true } })
  const { answers, session } = runnerAnswers(ws.name, true)
  const previous = { ...session, id: 'chat-before', name: 'Older conversation' }
  answers['sessions:get'] = initial === 'running' ? [previous] : []
  answers['session:event'] = null
  const writes: string[] = []
  const messages: unknown[] = []
  const errors: string[] = []
  const paths: string[] = []
  let creates = 0
  let handshakes = 0
  const consoleErrors: string[] = []
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 350))
  })
  let showTranscript!: () => void
  const transcriptReady = new Promise<void>(resolve => { showTranscript = resolve })
  let wake!: () => void
  const waiting = new Promise<void>(resolve => { wake = resolve })
  page.on('pageerror', error => errors.push(error.message))
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) paths.push(frame.url()) })
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const send = (json: unknown) => route.fulfill({ json })
    if (path.endsWith('/me')) return send(meBody({ memberships: [{ ...ACME, personal: true }] }))
    if (path.endsWith('/flags')) return send({ flags: { 'cloud.workspace.create': true, 'specs.enabled': true } })
    if (path.endsWith('/home')) return send(home())
    if (path.endsWith('/setup')) return send(setup())
    if (path.includes('/workspaces') && req.method() !== 'GET') writes.push(path)
    if (path.endsWith('/workspaces')) return send({ items: [ws], nextCursor: null })
    if (path.endsWith('/' + ws.id + '/start')) {
      await waiting
      ws.state = ws.desiredState = 'running'
    }
    if (path.includes('/workspaces/')) return send({ workspace: ws })
    return send({ items: [], nextCursor: null })
  })
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc/, socket => {
    socket.onMessage(async data => {
      const { id, type, channel, args } = JSON.parse(String(data))
      if (type === 'handshake') {
        handshakes++
        socket.send(JSON.stringify({ id, type: 'handshake_ack', clientId: 'cowork', registeredChannels: Object.keys(answers) }))
      }
      if (type !== 'request') return
      if (initial === 'stopped' && channel === 'sessions:getMessages') await transcriptReady
      if (channel === 'sessions:create') {
        creates++
        await waiting
      }
      if (channel === 'sessions:sendMessage') {
        messages.push(args)
        if (initial === 'stopped') {
          const emit = (event: object) => socket.send(JSON.stringify({ id: crypto.randomUUID(), type: 'event', channel: 'session:event', args: [event] }))
          emit({ type: 'text_complete', sessionId: previous.id, text: 'Wrong conversation' })
          emit({ type: 'text_complete', sessionId: session.id, text: 'Internal step', isIntermediate: true })
          emit({ type: 'text_complete', sessionId: session.id, text: 'Hello from Cowork' })
        }
        answers['sessions:get'] = [session, previous]
        answers['sessions:getMessages'] = { ...session, messages: [
          { id: 'm1', role: 'user', content: args[1], timestamp: Date.now() },
          { id: 'm2', role: 'assistant', content: 'Hello from Cowork', timestamp: Date.now() + 1 },
        ] }
      }
      const result = channel === 'sessions:getMessages' && args[0] === previous.id ? previous : Object.hasOwn(answers, channel) ? answers[channel] : []
      socket.send(JSON.stringify({ id, type: 'response', channel, result }))
    })
  })
  if (initial === 'running') {
    await page.goto('/o/acme-dev/agents/open')
    await expect(page.locator('[data-workspace-app]')).toBeVisible()
    await expect(page.getByText(previous.name, { exact: true }).first()).toBeVisible()
    await page.locator('[data-product-link=home]').click()
  } else {
    await page.goto('/o/acme-dev/home')
  }
  const input = page.locator('[data-home-box] textarea')
  await input.fill('hello')
  // A final screenshot misses a loader or a blank frame between the two routes.
  const timeOrigin = await page.evaluate(() => {
    function frame() {
      if (location.pathname.includes('/agents/')) {
        const text = document.querySelector('main')?.innerText ?? ''
        if (!text.includes('hello') || text.includes('Opening Cowork')) {
          document.documentElement.dataset.chatInterrupted = text.slice(0, 100) || 'blank'
          return
        }
        if (text.includes('Hello from Cowork') && !document.querySelector('[data-home-message]')) return
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    return performance.timeOrigin
  })
  if (initial === 'running') await page.locator('[data-home-product=agents]').click()
  else await input.press('Enter')
  try {
    if (initial === 'stopped') {
      await expect(page).toHaveURL(url => url.pathname === '/o/acme-dev/agents/open')
      await expect(page.locator('[data-home-message]')).toHaveText('hello')
      await expect.poll(() => writes.length).toBe(1)
    } else {
      await expect(page.locator('[data-home-message]')).toHaveText('hello')
      await expect.poll(() => creates).toBe(1)
    }
    await expect(page.locator('[data-chat-start] [role=status]')).toHaveText(initial === 'running' ? 'Sending message…' : 'Preparing your chat…')
    await expect(page.locator('.home-chat-rail')).toHaveCount(0)
    await expect(page.locator('[data-chat-start-page]')).toHaveCount(0)
    expect(messages).toHaveLength(0)
    await page.locator('[data-product-link=home]').click()
    await expect(input).toBeVisible()
    await page.locator('[data-product-link=agents]').click()
    await expect(page.locator('[data-home-message]')).toBeVisible()
  } finally {
    wake()
  }
  await expect(page).toHaveURL(url => url.pathname.endsWith('/w/' + ws.id) && url.searchParams.get('route') === 'allSessions/session/' + session.id)
  if (initial === 'stopped') {
    try {
      await expect(page.locator('[data-home-reply]')).toHaveText('Hello from Cowork')
      await expect(page.locator('[data-home-message]')).toHaveText('hello')
    } finally {
      showTranscript()
    }
  }
  await expect(page.locator('[data-chat-start]')).toHaveCount(0)
  expect(await page.getByRole('heading', { name: 'Something went wrong' }).isVisible(), [...errors, ...consoleErrors].join('\n')).toBe(false)
  await expect(page.getByText('Hello from Cowork', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin)
  expect(await page.evaluate(() => document.documentElement.dataset.chatInterrupted)).toBeUndefined()
  expect(creates).toBe(1)
  if (initial === 'stopped') expect(handshakes).toBe(1)
  expect(messages).toHaveLength(1)
  expect(messages[0]).toEqual(expect.arrayContaining([session.id, 'hello']))
  expect(writes).toEqual(initial === 'running' ? [] : ['/api/v1/orgs/' + ACME.orgId + '/workspaces/' + ws.id + '/start'])
  expect(paths.some(url => url.includes('/agents/start') || url.includes('hello'))).toBe(false)
  expect(errors).toEqual([])
}

test('switching products while a running Cowork connects does not start or reconnect it', async ({ page }) => {
  const ws = workspace({ state: 'running', repositories: [], cowork: { canRun: true } })
  const errors: string[] = []
  const writes: string[] = []
  let lists = 0
  let reads = 0
  let handshakes = 0
  let finishList: (() => void) | undefined
  let finishHandshake: (() => void) | undefined
  let gotStatus = false
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.includes('/workspaces') && req.method() !== 'GET') writes.push(path)
    if (path === '/api/v1/me') return route.fulfill({ json: meBody() })
    if (path.endsWith('/flags')) return route.fulfill({ json: { flags: { 'cloud.workspace.create': true, 'specs.enabled': true } } })
    if (path.endsWith('/workspaces')) {
      if (++lists === 1) await new Promise<void>(resolve => { finishList = resolve })
      return route.fulfill({ json: { items: [ws], nextCursor: null } })
    }
    if (path.endsWith('/workspaces/' + ws.id)) {
      reads++
      return route.fulfill({ json: { workspace: ws } })
    }
    return route.fulfill({ json: { items: [], nextCursor: null } })
  })
  const { answers } = runnerAnswers(ws.name, true)
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc/, socket => {
    socket.onMessage(data => {
      const { id, type, channel } = JSON.parse(String(data))
      if (type === 'handshake') {
        handshakes++
        finishHandshake = () => socket.send(JSON.stringify({ id, type: 'handshake_ack', clientId: 'cowork', registeredChannels: Object.keys(answers) }))
      } else if (type === 'request') {
        if (channel === 'cloud-workspace:get-status') gotStatus = true
        socket.send(JSON.stringify({ id, type: 'response', channel, result: Object.hasOwn(answers, channel) ? answers[channel] : [] }))
      }
    })
  })
  await page.goto('/o/acme-dev/specs')
  const start = await page.evaluate(() => performance.timeOrigin)
  const cowork = page.locator('[data-product-link=agents]')
  const specs = page.locator('[data-product-link=specs]')
  await cowork.click()
  await expect.poll(() => !!finishList).toBe(true)
  await specs.click()
  finishList!()
  await expect(page.locator('[data-specs-home]')).toBeVisible()
  await cowork.click()
  await expect.poll(() => !!finishHandshake).toBe(true)
  await expect(page.getByText('Opening Cowork…')).toBeVisible()
  await expect(page.getByText('Getting your chats ready…')).toHaveCount(0)
  await expect(page.getByText('All workspaces', { exact: true })).toHaveCount(0)
  await specs.click()
  await expect(page.locator('[data-specs-home]')).toBeVisible()
  expect([lists, reads, handshakes]).toEqual([1, 1, 1])
  finishHandshake!()
  await expect.poll(() => gotStatus).toBe(true)
  await expect(page).toHaveURL('/o/acme-dev/specs')
  await cowork.click()
  const app = page.locator('[data-workspace-app]')
  await expect(app).toBeVisible()
  await specs.click()
  await expect(app).toBeHidden()
  await cowork.click()
  await expect(app).toBeVisible()
  expect([reads, handshakes]).toEqual([1, 1])
  expect(writes).toEqual([])
  expect(errors).toEqual([])
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(start)
})

test('direct Cowork opens the full New chat from either Home link with zero workspaces', async ({ page }) => {
  const writes: string[] = []
  const sends: unknown[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('websocket', socket => { if (socket.url().includes('/workspaces/')) writes.push(socket.url()) })
  await page.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const send = (json: unknown) => route.fulfill({ json })
    if (path.endsWith('/me')) return send(meBody({ memberships: [ACME] }))
    if (path.endsWith('/flags')) return send({ flags: { 'cloud.cowork.direct': true, 'cloud.workspace.create': true } })
    if (path.endsWith('/home')) return send(home())
    if (path.endsWith('/setup')) return send(setup())
    if (path.endsWith('/ai/cowork/models')) return send({ models: ['demo', 'second'], defaultModel: 'demo', answers: 'here' })
    if (path.endsWith('/ai/cowork')) {
      sends.push(req.postDataJSON())
      return route.fulfill({ contentType: 'application/x-ndjson', body: '{"model":"second","text":"Done"}\n{"done":true}\n' })
    }
    if (path.includes('/workspaces') && req.method() !== 'GET') writes.push(path)
    return send({ items: [], nextCursor: null })
  })
  await page.goto('/o/acme-dev/home')
  const card = page.locator('[data-home-product=agents]')
  await expect(card).toHaveAttribute('href', '/o/acme-dev/agents/open')
  await card.click()
  const chat = page.locator('[data-direct-chat]')
  const input = chat.getByRole('textbox')
  const suggestions = chat.getByRole('group', { name: 'Suggestions' }).getByRole('button')
  await expect(suggestions).toHaveCount(3, { timeout: 90000 })
  await expect(chat.locator('[data-message-box]')).toBeVisible()
  await expect(page.locator('[data-direct-history]')).toContainText('Recents')
  await expect(page.locator('[data-host-menu]').first()).toContainText('Chats')
  await expect(page.getByText('What should we work on?', { exact: true })).toHaveCount(0)
  await expect(page).toHaveURL(/\/agents\/open(?:\?|$)/)
  await chat.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(chat.getByRole('button', { name: 'Open workspace', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await suggestions.first().click()
  await expect(chat.locator('[data-code-picker]')).toBeVisible()
  await expect(input).not.toBeEmpty()
  await page.keyboard.press('Escape')
  await expect(chat.locator('[data-code-picker]')).toHaveCount(0)
  await page.locator('[data-product-link=home]').click()
  await page.locator('[data-product-link=agents]').click()
  await expect(input).toBeVisible()
  await chat.getByRole('button', { name: 'AI model' }).click()
  await chat.getByRole('button', { name: 'second', exact: true }).click()
  await chat.locator('input[type=file]').setInputFiles({ name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('demo document') })
  await expect(chat.locator('[data-chat-file]')).toHaveText('brief.txt')
  await input.fill('test message')
  await input.press('Enter')
  await expect(chat.locator('[data-direct-answer]')).toHaveText('Done')
  expect(sends).toEqual([{ message: 'test message\n\nAttached document "brief.txt":\ndemo document', modelId: 'second', turns: [] }])
  await expect(chat.locator('[data-chat-file]')).toHaveCount(0)
  await page.goto('/o/acme-dev/agents/start')
  await expect(page).toHaveURL(/\/agents\/open(?:\?|$)/)
  await expect(chat.locator('[data-direct-answer]')).toHaveText('Done')
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test('direct Cowork keeps Home and follow-ups in one chat even with no available runner', async ({ page }) => {
  const flags = { 'cloud.cowork.direct': true, 'cloud.workspace.create': true, 'specs.enabled': true, 'studio.enabled': true }
  const personal = workspace({ name: 'Chats', repositories: [], cowork: { canRun: true }, state: 'failed', stateReason: 'provider_error' })
  const sends: { message: string; turns: { question: string; answer: string }[] }[] = []
  const writes: string[] = []
  const errors: string[] = []
  let user: string = meBody().user.id
  const { session, answers: rpc } = runnerAnswers(personal.name, true)
  const commands: string[] = []
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc/, socket => {
    socket.onMessage(data => {
      const { id, type, channel, args } = JSON.parse(String(data))
      if (type === 'handshake') {
        socket.send(JSON.stringify({ id, type: 'handshake_ack', clientId: 'cowork', registeredChannels: Object.keys(rpc) }))
      }
      if (type !== 'request') return
      if (channel === 'sessions:sendMessage') {
        commands.push(args[1])
        const emit = (event: object) => socket.send(JSON.stringify({ id: crypto.randomUUID(), type: 'event', channel: 'session:event', args: [event] }))
        emit({ type: 'text_complete', sessionId: 'another-thread', text: 'wrong reply' })
        emit({ type: 'text_complete', sessionId: session.id, text: 'scratch', isIntermediate: true })
        emit({ type: 'text_complete', sessionId: session.id, text: 'Execution result' })
      }
      socket.send(JSON.stringify({ id, type: 'response', channel, result: Object.hasOwn(rpc, channel) ? rpc[channel] : [] }))
    })
  })
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const send = (json: unknown) => route.fulfill({ json })
    if (path.endsWith('/me')) return send(meBody({ user: { ...meBody().user, id: user }, memberships: [ACME] }))
    if (path.endsWith('/flags')) return send({ flags })
    if (path.endsWith('/home')) return send(home())
    if (path.endsWith('/setup')) return send(setup())
    if (path.includes('/workspaces') && req.method() !== 'GET') writes.push(path)
    if (path.endsWith('/workspaces')) return send({ items: [personal], nextCursor: null })
    if (path.endsWith('/start')) {
      if (writes.length === 1) return route.fulfill({ status: 503, json: errorAnswer(503, 'capacity_full').body })
      personal.state = personal.desiredState = 'running'
      personal.stateReason = null
    }
    if (path.includes('/workspaces/')) return send({ workspace: personal })
    if (path.endsWith('/ai/cowork')) {
      const body = req.postDataJSON()
      sends.push(body)
      const events = body.message === 'execute' ? [{ done: true, scope: 'personal' }]
        : body.message === 'simulate outage' ? [{ error: 'provider' }]
        : [{ model: 'demo' }, { text: 'Answer ' }, { text: String(sends.length) }, { done: true }]
      return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(e => JSON.stringify(e)).join('\n') + '\n' })
    }
    return send({ items: [], nextCursor: null })
  })
  await page.goto('/o/acme-dev/home')
  const homeBox = page.locator('[data-home-box] textarea')
  await homeBox.fill('hello')
  await homeBox.press('Enter')
  const chat = page.locator('[data-direct-chat]')
  const input = chat.getByRole('textbox')
  const answers = chat.locator('[data-direct-answer]')
  await expect(answers).toHaveText(['Answer 1'], { timeout: 90000 })
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(input).toBeInViewport({ ratio: 1 })
    expect((await input.boundingBox())!.y).toBeGreaterThan(590)
  }
  await input.fill('next')
  await input.press('Enter')
  await input.press('Enter')
  await expect(answers).toHaveText(['Answer 1', 'Answer 2'])
  expect(sends[1]?.turns).toEqual([{ question: 'hello', answer: 'Answer 1' }])
  await input.fill('execute')
  await input.press('Enter')
  const run = chat.getByRole('button', { name: 'Run in workspace', exact: true })
  await expect(run).toBeVisible()
  expect(writes).toEqual([])
  await run.click()
  await expect(chat.getByRole('alert')).toContainText('at capacity')
  await input.fill('still here')
  await input.press('Enter')
  await expect(answers.last()).toHaveText('Answer 4')
  expect(writes).toHaveLength(1)
  await input.fill('simulate outage')
  await input.press('Enter')
  await expect(chat.getByRole('alert')).toContainText('provider')
  await expect(input).toHaveText('simulate outage')
  await page.reload()
  const saved = page.locator('[data-direct-history]').getByRole('button', { name: 'hello', exact: true })
  await expect(answers).toHaveCount(3)
  await saved.click()
  await expect(answers).toHaveCount(3)
  await input.fill('execute')
  await input.press('Enter')
  await run.click()
  await expect(answers.last()).toHaveText('Execution result', { timeout: 20000 })
  expect(commands).toHaveLength(1)
  expect(commands[0]).toContain('still here')
  await expect(chat.getByRole('link', { name: 'Open workspace conversation' })).toHaveAttribute('href', /chat-42/)
  await input.fill('continue here')
  await input.press('Enter')
  await expect(answers.last()).toHaveText('Answer 7')
  expect(sends.at(-1)?.turns.at(-1)).toEqual({ question: 'execute', answer: 'Execution result' })
  await page.reload()
  await expect(answers).toHaveCount(5)
  expect(commands).toHaveLength(1)
  await page.locator('[data-workspace-app]').getByText('New', { exact: true }).first().click()
  await expect(answers).toHaveCount(0)
  await expect(input).toBeFocused()
  user = '00000000-0000-4000-8000-000000000003'
  await page.reload()
  await expect(page.locator('[data-direct-history]')).toBeVisible()
  await expect(saved).toHaveCount(0)
  expect(sends).toHaveLength(7)
  expect(writes).toHaveLength(2)
  expect(errors).toEqual([])
})

test('a model that only a workspace reaches: the chat says so first, and the answers come from the workspace', async ({ page }) => {
  const personal = workspace({ name: 'Chats', repositories: [], cowork: { canRun: true }, state: 'stopped', desiredState: 'stopped', lastActiveAt: null })
  const { session, answers: rpc } = runnerAnswers(personal.name, true)
  const commands: string[] = []
  const starts: string[] = []
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc/, socket => {
    socket.onMessage(data => {
      const { id, type, channel, args } = JSON.parse(String(data))
      if (type === 'handshake') socket.send(JSON.stringify({ id, type: 'handshake_ack', clientId: 'cowork', registeredChannels: Object.keys(rpc) }))
      if (type !== 'request') return
      if (channel === 'sessions:sendMessage') {
        commands.push(args[1])
        socket.send(JSON.stringify({ id: crypto.randomUUID(), type: 'event', channel: 'session:event', args: [{ type: 'text_complete', sessionId: session.id, text: `Workspace answer ${commands.length}` }] }))
      }
      socket.send(JSON.stringify({ id, type: 'response', channel, result: Object.hasOwn(rpc, channel) ? rpc[channel] : [] }))
    })
  })
  await page.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const send = (json: unknown) => route.fulfill({ json })
    if (path.endsWith('/me')) return send(meBody({ memberships: [ACME] }))
    if (path.endsWith('/flags')) return send({ flags: { 'cloud.cowork.direct': true, 'cloud.workspace.create': true } })
    if (path.endsWith('/home')) return send(home())
    if (path.endsWith('/setup')) return send(setup())
    if (path.endsWith('/ai/cowork/models')) return send({ models: [], defaultModel: null, answers: 'workspace' })
    if (path.endsWith('/ai/cowork')) return route.fulfill({ contentType: 'application/x-ndjson', body: '{"error":"workspace"}\n' })
    if (path.endsWith('/workspaces')) return send({ items: [personal], nextCursor: null })
    if (path.endsWith('/start')) {
      starts.push(path)
      personal.state = personal.desiredState = 'running'
    }
    if (path.includes('/workspaces/')) return send({ workspace: personal })
    return send({ items: [], nextCursor: null })
  })

  // From Home nobody has read yet what an answer needs, so the first one waits for the person's word
  await page.goto('/o/acme-dev/home')
  const homeBox = page.locator('[data-home-box] textarea')
  await homeBox.fill('hello')
  await homeBox.press('Enter')
  const chat = page.locator('[data-direct-chat]')
  const answers = chat.locator('[data-direct-answer]')
  const start = chat.getByRole('button', { name: 'Start it and answer', exact: true })
  await expect(start).toBeVisible({ timeout: 90000 })
  await expect(chat.getByRole('alert')).toContainText('answers from your private workspace')
  await expect(chat.getByRole('textbox')).toHaveText('hello')
  expect(starts).toEqual([])
  await start.click()
  await expect(answers).toHaveText(['Workspace answer 1'], { timeout: 20000 })
  expect(starts).toHaveLength(1)

  // The next message in the box goes the same way, and takes what was said before with it
  const input = chat.getByRole('textbox')
  await input.fill('and then?')
  await input.press('Enter')
  await expect(answers).toHaveText(['Workspace answer 1', 'Workspace answer 2'], { timeout: 20000 })
  expect(commands[1]).toContain('and then?')
  expect(commands[1]).toContain('Workspace answer 1')

  // The person allowed it, so a message from Home is not held back again
  await page.locator('[data-product-link=home]').click()
  await homeBox.fill('another question')
  await homeBox.press('Enter')
  await expect(answers).toHaveText(['Workspace answer 3'], { timeout: 20000 })
  await expect(start).toHaveCount(0)

  // A new chat says it before anything is sent
  await page.locator('[data-workspace-app]').getByText('New', { exact: true }).first().click()
  await expect(chat.locator('[data-answers-in-workspace]')).toContainText('answers from your private workspace')
  await expect(chat.locator('[data-no-model]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('an answer that reached the greatest length says so and goes on, and a chat without any model says who can help', async ({ page }) => {
  let answersFrom = 'here'
  const sends: { message: string; turns: unknown[] }[] = []
  await page.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const send = (json: unknown) => route.fulfill({ json })
    if (path.endsWith('/me')) return send(meBody({ memberships: [{ ...ACME, role: 'editor' }] }))
    if (path.endsWith('/flags')) return send({ flags: { 'cloud.cowork.direct': true, 'cloud.workspace.create': true } })
    if (path.endsWith('/home')) return send({ ...home(), facts: { ...home().facts, aiModel: 'own', helper: 'Adam Admin' } })
    if (path.endsWith('/setup')) return send(setup())
    if (path.endsWith('/ai/cowork/models')) return send(answersFrom === 'here' ? { models: ['demo'], defaultModel: 'demo', answers: 'here' } : { models: [], defaultModel: null, answers: 'nowhere' })
    if (path.endsWith('/ai/cowork')) {
      sends.push(req.postDataJSON())
      const cut = sends.length === 1
      return route.fulfill({ contentType: 'application/x-ndjson', body: `\n{"model":"demo"}\n{"text":"${cut ? 'The first half' : 'and the second'}"}\n{"done":true,"scope":null${cut ? ',"cut":true' : ''}}\n` })
    }
    return send({ items: [], nextCursor: null })
  })
  await page.goto('/o/acme-dev/agents/open')
  const chat = page.locator('[data-direct-chat]')
  const input = chat.getByRole('textbox')
  await expect(input).toBeVisible({ timeout: 90000 })
  await input.fill('tell me everything')
  await input.press('Enter')
  await expect(chat.getByText('The answer ends here')).toBeVisible()
  await chat.getByRole('button', { name: 'Go on', exact: true }).click()
  await expect(chat.locator('[data-direct-answer]')).toHaveText(['The first half', 'and the second'])
  expect(sends[1]).toEqual({ message: 'Go on exactly where your answer ended.', turns: [{ question: 'tell me everything', answer: 'The first half' }] })
  await expect(chat.getByText('The answer ends here')).toHaveCount(0)

  // A connection is there for other workspaces, so Home counts one, but none is there for this person
  answersFrom = 'nowhere'
  await page.reload()
  await expect(chat.locator('[data-no-model]')).toContainText('Adam Admin can connect one')
})

test('a configured deployment wakes on send and opens the new session without Git', async ({ page }) => {
  await firstMessage(page, true)
})

test('an unconfigured workspace saves the first draft and shows provider setup only on send', async ({ page }) => {
  await firstMessage(page, false)
})

test('a failed personal runner can recover from capacity refusal and deliver a single first turn', async ({ page }) => {
  await firstMessage(page, true, true)
})

async function firstMessage(page: Page, configured: boolean, recovering = false) {
  const ws = workspace({
    name: 'Renamed', repositories: [], cowork: { canRun: true },
    ...(recovering ? { state: 'failed' as const, stateReason: 'provider_error' } : { lastActiveAt: null }),
  })
  const path = '/api/v1/orgs/' + ACME.orgId + '/workspaces'
  const writes: string[] = []
  const messages: unknown[] = []
  const drafts: unknown[] = []
  let handshakes = 0
  let closedSockets = 0
  const errors: string[] = []
  const paths: string[] = []
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) paths.push(new URL(frame.url()).pathname)
  })
  page.on('pageerror', error => errors.push(error.stack ?? error.message))
  await page.route('**/api/**', async route => {
    const req = route.request()
    const url = new URL(req.url()).pathname
    if (req.method() === 'POST' && url.startsWith(path)) writes.push(url)
    if (url === '/api/v1/me') return route.fulfill({ json: meBody() })
    if (url.endsWith('/flags')) return route.fulfill({ json: { flags: { 'cloud.workspace.create': true } } })
    if (url === path) return route.fulfill({ json: { items: [ws], nextCursor: null } })
    if (url === path + '/' + ws.id + '/start') {
      if (recovering) {
        if (writes.length === 1) return route.fulfill({ status: 503, json: { error: { code: 'capacity_full', message: 'full', requestId: 'request_1' } } })
        ws.desiredState = 'running'
        return route.fulfill({ json: { workspace: ws } })
      }
      if (writes.length === 1) return route.fulfill({ status: 403, json: { error: { code: 'feature_disabled', message: 'off', requestId: 'request_1' } } })
      ws.state = ws.desiredState = 'running'
    }
    if (recovering && url === path + '/' + ws.id && ws.desiredState === 'running') {
      ws.state = 'running'
      ws.stateReason = null
    }
    if (url.startsWith(path + '/')) return route.fulfill({ json: { workspace: ws } })
    return route.fulfill({ json: { items: [], nextCursor: null } })
  })
  const { answers, session } = runnerAnswers(ws.name, configured)
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc(\?|$)/, socket => {
    socket.onClose(() => { closedSockets++ })
    socket.onMessage(data => {
      const { id, type, channel, args } = JSON.parse(String(data))
      if (type === 'handshake') {
        handshakes++
        socket.send(JSON.stringify({ id, type: 'handshake_ack', clientId: 'cowork', registeredChannels: Object.keys(answers) }))
      }
      if (type !== 'request') return
      if (channel === 'sessions:sendMessage') messages.push(args)
      if (channel === 'drafts:set') drafts.push(args)
      socket.send(JSON.stringify({ id, type: 'response', channel, result: Object.hasOwn(answers, channel) ? answers[channel] : [] }))
    })
  })
  await page.goto('/o/acme-dev/agents/open')
  const input = page.getByRole('textbox', { name: 'Describe what you’d like to work on' })
  await input.fill('First private prompt')
  if (recovering) {
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(input).toBeInViewport({ ratio: 1 })
      expect((await input.boundingBox())!.y).toBeGreaterThan(600)
    }
  }
  await expect(page.getByText('Choose your provider', { exact: true })).toHaveCount(0)
  expect(writes).toEqual([])
  await input.press('Enter')
  await expect(page.locator('form [role=alert]')).toBeVisible({ timeout: 12000 })
  await expect(input).toHaveValue('First private prompt')
  if (recovering) {
    await expect(page.locator('form [role=alert]')).toContainText('at capacity')
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    const chat = page.locator('[data-personal-chat]')
    await expect(chat.getByRole('status')).toHaveText('Preparing your chat…')
    await expect(chat.getByText('First private prompt', { exact: true })).toBeVisible()
    await expect(input).toHaveValue('')
    await input.press('Enter')
    await expect(chat.getByRole('button', { name: 'Send message' })).toBeDisabled()
  } else {
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
  }
  await expect.poll(() => messages.length + drafts.length ? 'saved' : JSON.stringify({ paths, writes, errors }), { timeout: 30000 }).toBe('saved')
  if (configured) expect(messages[0]).toEqual(expect.arrayContaining([session.id, 'First private prompt']))
  else expect(drafts[0]).toEqual(expect.arrayContaining([session.id, { text: 'First private prompt' }]))
  expect(writes).toEqual([path + '/' + ws.id + '/start', path + '/' + ws.id + '/start'])
  await expect(page).toHaveURL(url => url.pathname.endsWith('/w/' + ws.id) && url.searchParams.get('route') === 'allSessions/session/' + session.id)
  await expect(page.locator('[data-workspace-app]')).toBeVisible()
  await expect(page.locator('[data-product-nav] [aria-current="page"]')).toHaveText('Cowork')
  await expect(page.locator('[data-product-link="studio"]')).toHaveCount(0)
  if (!configured) await expect(page.getByText('Choose your provider', { exact: true })).toBeVisible()
  expect(page.url()).not.toContain('First')
  expect(messages).toHaveLength(configured ? 1 : 0)
  if (configured) {
    // The mounted editor normalises the address after restoring the session.
    await expect(page).toHaveURL(url => url.searchParams.get('ws') === 'personal' &&
      url.searchParams.get('route') === 'allSessions/session/' + session.id)
    const loadedAt = await page.evaluate(() => performance.timeOrigin)
    const sessionUrl = page.url()
    const socketsBefore = handshakes
    const closedBefore = closedSockets
    await page.locator('[data-product-link=specs]').click()
    await expect(page.locator('[data-specs-home]')).toBeVisible()
    await expect(page).toHaveURL('/o/acme-dev/specs')
    // Allow the hidden workspace's socket to be released for idle shutdown.
    await expect(page.locator('[data-workspace-app]')).toBeHidden()
    await expect.poll(() => closedSockets, { timeout: 15000 }).toBe(closedBefore + 1)
    expect(handshakes).toBe(socketsBefore)
    await page.locator('[data-product-link=agents]').click()
    await expect(page).toHaveURL(sessionUrl)
    await expect(page.locator('[data-workspace-app]')).toBeVisible()
    await expect.poll(() => handshakes, { timeout: 15000 }).toBe(socketsBefore + 1)
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(loadedAt)
    expect(messages).toHaveLength(1)
  }
  expect(errors).toEqual([])
}
