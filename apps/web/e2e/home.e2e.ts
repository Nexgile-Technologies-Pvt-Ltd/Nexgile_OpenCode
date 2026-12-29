/**
 * Home, the first page of an organisation (docs/cloud/home.md), and the three pages where something begins:
 *
 * - An owner's first day: the greeting, the box, the three products and what is left to set up, which can be put away.
 * - One box: the button follows the words, Enter starts, the words reach the product and stand in no address.
 * - A sentence becomes a private project with a spec, and Home leads back to it.
 * - A colleague who is asked to approve something finds it first, and it is gone once it is approved.
 * - A viewer sees what goes on and has nothing to start.
 * - A chat that cannot begin keeps its message.
 * - The keyboard, axe, light and dark, and 390 and 320 px.
 */
import type { Locator, Page } from '@playwright/test'
import { home, WAITING } from '../src/home/__tests__/fixtures.ts'
import { workspace } from '../src/cloud/agents/__tests__/fixtures.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, test } from './specs/support/specs-fixtures.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './studio/support/studio.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const box = (page: Page): Locator => page.locator('[data-home-box] textarea')
const startButton = (page: Page): Locator => page.locator('[data-home-start]')
const homePath = (slug: string) => `/o/${slug}/home`

/** At the widths of a phone nothing leaves the window, and the box can be reached. */
async function onPhones(page: Page, what: string): Promise<void> {
  const before = page.viewportSize()!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `${what} at ${width} px`)
    await shot(page, `${what.replaceAll(' ', '-')}-${width}`)
  }
  await page.setViewportSize(before)
}

test('the first day of an owner: the box, the products and what is left to set up @smoke', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}`)
  await expect(page).toHaveURL(`${stack.web}${homePath(org.slug)}`)
  await expect(page).toHaveTitle(new RegExp(`^${en('web.titles.home')} · `))
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Olivia')
  await expect(page.locator('header [data-product-link="home"]')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-home="first"]')).toBeVisible()
  await expect(box(page)).toBeVisible()
  await expect(page.locator('[data-home-product="agents"]')).toHaveAttribute('href', `/o/${org.slug}/agents/open`)
  await expect(page.locator('[data-home-product="specs"]')).toHaveAttribute('href', `/o/${org.slug}/specs/start`)

  // The list of what is left: each step with its page, put away and brought back in this browser
  const setup = page.locator('[data-home-setup]')
  await expect(setup.locator('[data-home-step]')).not.toHaveCount(0)
  await expect(setup.locator('[data-home-step="people"]')).toContainText(en('web.home.setup.people.alone'))
  await expect(setup.locator('[data-home-step="git"]').getByRole('link')).toHaveAttribute('href', `/o/${org.slug}/settings/git`)
  await expectNoSeriousViolations(page)
  await shot(page, 'first-day')
  await onPhones(page, 'first day')
  await page.locator('[data-home-setup-hide]').click()
  await expect(setup).toHaveCount(0)
  // now each product shows a picture that looks like the team's own work: it says that it is an example
  const examples = page.locator('.home-picture [data-home-example]')
  await expect(examples).toHaveCount(await page.locator('.home-picture').count())
  await expect(examples).not.toHaveCount(0)
  for (const example of await examples.all()) await expect(example).toBeVisible()
  await shot(page, 'first-day-examples')
  await onPhones(page, 'first day with the examples')
  await page.reload()
  await expect(box(page)).toBeVisible()
  await expect(setup).toHaveCount(0)
  await page.locator('[data-home-setup-show]').click()
  await expect(setup).toBeVisible()

  // An invitation counts as a step that is done, once the page is read again
  await platformClient(page.request).call('orgs.invitations.create', { params: { orgId: org.id }, body: { email: `home-${org.slug}@example.test`, role: 'editor' } })
  await page.reload()
  await expect(setup.locator('[data-home-step="people"]')).toHaveAttribute('data-done', 'true')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await shot(page, 'first-day-dark')
})

test('one sentence becomes a private project with a spec, and Home leads back to it', async ({ page, org, consoleGuard }) => {
  // Without an AI model the agent cannot draft yet: the spec is there all the same
  consoleGuard.allow(/\/agent-jobs$/)
  await page.goto(homePath(org.slug))
  const words = 'Customers should keep their basket when they sign in. It must work on every device.'
  await box(page).fill('Which contract ends first?')
  await expect(startButton(page)).toHaveText(en('web.home.products.agents.start'))
  await box(page).fill(words)
  await expect(startButton(page)).toHaveText(en('web.home.products.specs.start'))
  await expect(page.locator('[data-home-reason]')).toHaveText(en('web.home.products.specs.reason'))
  const addresses: string[] = []
  page.on('request', request => addresses.push(decodeURIComponent(request.url())))
  await box(page).press('Enter')
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/specs/start`)

  // The words came along, in no address; the project is named here, and only its maker sees it
  const text = page.getByRole('textbox', { name: en('specs.start.title') })
  await expect(text).toHaveValue(words)
  expect(addresses.filter(address => address.includes('basket'))).toEqual([])
  const name = page.getByLabel(en('specs.start.projectName'))
  await expect(name).toHaveValue(org.name)
  await expectNoSeriousViolations(page)
  await shot(page, 'spec-start')
  await onPhones(page, 'spec start')
  await name.fill('')
  await page.locator('[data-spec-start-go]').click()
  await expect(name).toBeFocused()
  await expect(page.getByText(en('specs.project.form.nameRequired'))).toBeVisible()
  await name.fill('Checkout')
  await page.locator('[data-spec-start-go]').click()
  // The words go on to New change. Without an AI model she writes the page herself, and it begins with them
  await expect(page).toHaveURL(url => /\/specs\/[A-Z0-9]+\/new$/.test(url.pathname), { timeout: 30_000 })
  await expect(page.locator('[data-change-form] textarea')).toHaveValue(words)
  await page.locator('[data-change-go="write"]').click()
  await expect(page).toHaveURL(url => /\/specs\/[A-Z0-9]+\/s\/customers-should-keep/.test(url.pathname), { timeout: 30_000 })
  const { items } = await platformClient(page.request).call('specs.projects.list', { params: { orgId: org.id }, query: {} })
  expect(items.map(({ name: title, visibility }) => [title, visibility])).toEqual([['Checkout', 'private']])

  await page.locator('header [data-product-link="home"]').click()
  await expect(page.locator('[data-home-recent-link]').first()).toHaveText('Customers should keep their basket when they sign in')
  await expect(box(page)).toHaveValue('')
  await page.locator('[data-home-recent-link]').first().click()
  await expect(page).toHaveURL(/\/s\/customers-should-keep/)
})

test('a routine starts in Studio with its procedure, and Studio is not offered while it is off', async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  // Without an AI model the assistant cannot answer yet: the words wait in it
  consoleGuard.allow(/status of 409/)
  const words = 'Every morning, read the letters of customers and pay refunds up to 100 euros.'
  await closeStudio(page.request, org)
  await page.goto(homePath(org.slug))
  await box(page).fill(words)
  await expect(startButton(page)).toHaveText(en('web.home.products.agents.start'))
  await expect(page.locator('[data-home-product="studio"]')).toHaveCount(0)
  await openStudio(page.request, org)
  try {
    await page.reload()
    await box(page).fill(words)
    await expect(startButton(page)).toHaveText(en('web.home.products.studio.start'))
    await startButton(page).click()
    await expect(page.locator('[data-studio-start]')).toBeVisible()
    await page.locator('[data-studio-start-files]').setInputFiles({ name: 'Refund_procedure.md', mimeType: 'text/markdown', buffer: Buffer.from('# Refunds\n\nAmounts up to 100 euros are refunded without asking.\n') })
    await expect(page.locator('[data-studio-start]')).toContainText('Refund_procedure.md')
    await expectNoSeriousViolations(page)
    await shot(page, 'studio-start')
    await onPhones(page, 'studio start')
    await page.locator('[data-studio-start-go]').click()
    await expect(page).toHaveURL(url => new RegExp(`^/o/${org.slug}/studio/projects/[0-9a-f-]{36}/assistant`).test(url.pathname), { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Every morning, read the letters')
    await page.goto(homePath(org.slug))
    await expect(page.locator('[data-home-recent-link]').first()).toContainText('Every morning, read the letters')
  } finally {
    await closeStudio(page.request, org)
  }
})

test('an approval that waits comes first, and is gone once it is given; a viewer has nothing to start', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }, { email: 'viewer@acme.test', orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Checkout', key: 'CHK' })
  await addProjectMember(team, project.id, 'editor@acme.test', 'editor')
  const spec = await createSpec(team, project.id, { name: 'Loyalty points', type: 'feature' })
  const editor = team.people['editor@acme.test']!
  await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: spec.id }, body: { approvers: [editor.userId] } })
  const params = { orgId: team.orgId, specId: spec.id, phase: 'requirements' as const }

  await editor.page.goto(homePath(team.orgSlug))
  await expect(editor.page.locator('[data-home="first"]')).toBeVisible()
  await clientOf(team).call('specs.phases.requestReview', { params, body: { userIds: [editor.userId] } })
  // Words in the box: nothing moves below them, whatever comes in
  await box(editor.page).fill('Which contract')
  await editor.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(editor.page.locator('[data-home="first"]')).toBeVisible()
  await editor.page.reload()
  const card = editor.page.locator('[data-home-wait="approval"]')
  await expect(card).toContainText(en('web.home.waiting.approval.requirements', { name: 'Loyalty points' }))
  await expect(card).toContainText('Olivia Owner')
  await expect(editor.page.locator('[data-home-line]')).toHaveText(en('web.home.waiting.count_one'))
  await expectNoSeriousViolations(editor.page)
  await shot(editor.page, 'approval-waits')
  await card.locator('[data-home-act]').click()
  await expect(editor.page).toHaveURL(url => url.pathname === `/o/${team.orgSlug}/specs/CHK/s/${spec.slug}/requirements`)
  // The code of the page has loaded: leaving before it does is an uncaught import error
  await expect(editor.page.locator('[data-spec-page]')).toBeVisible({ timeout: 60_000 })
  const approvals = await clientOf(team, editor).call('specs.approvals.get', { params: { orgId: team.orgId, specId: spec.id } })
  await clientOf(team, editor).call('specs.phases.approve', { params, body: { revision: approvals.phases[0]!.revision! } })
  await editor.page.goto(homePath(team.orgSlug))
  await expect(box(editor.page)).toBeVisible()
  await expect(card).toHaveCount(0)

  const viewer = team.people['viewer@acme.test']!
  await viewer.page.goto(homePath(team.orgSlug))
  await expect(viewer.page.locator('[data-home-line]')).toContainText(en('web.home.line.look'))
  await expect(box(viewer.page)).toHaveCount(0)
  await expect(viewer.page.locator('[data-home-product]')).toHaveCount(0)
  await expect(viewer.page.locator('[data-home-setup]')).toHaveCount(0)
  // The project is private: the viewer reads nothing of it
  await expect(viewer.page.locator('[data-home]')).not.toContainText('Loyalty points')
  await expectNoSeriousViolations(viewer.page)
})

test('everything that waits, over all products: three cards, then rows, each with its page', async ({ page, org }) => {
  const waiting = [WAITING.run, WAITING.approval, WAITING.release, WAITING.questions, WAITING.pull_request, WAITING.comments, WAITING.automation, WAITING.chat]
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/home`, route => route.fulfill({ json: home({ waiting, waitingTotal: 14 }) }))
  await page.goto(homePath(org.slug))
  await expect(page.locator('[data-home-waiting="14"]')).toBeVisible()
  await expect(page.locator('.home-wait')).toHaveCount(3)
  await expect(page.locator('[data-home-rest] > li')).toHaveCount(5)
  await expect(page.getByText(en('web.home.waiting.more_other', { count: 6 }))).toBeVisible()
  const pull = page.locator('[data-home-wait="pull_request"] [data-home-act]')
  await expect(pull).toHaveAttribute('target', '_blank')
  await expect(pull).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(page.locator('[data-home-wait="questions"] [data-home-act]')).toHaveAttribute('href', new RegExp(`^/answer/${org.slug}/`))
  await expectNoSeriousViolations(page)
  await shot(page, 'waiting')
  await onPhones(page, 'waiting')
  // On a narrow phone the words of a long button take a second line: they stay in their row
  const { width, height } = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await page.locator('[data-home-rest] > li').evaluateAll(rows => rows.flatMap((row) => {
    const end = row.getBoundingClientRect().right
    return [...row.children].filter(part => part.getBoundingClientRect().right > end + 1).map(part => part.textContent)
  }))).toEqual([])
  await page.setViewportSize({ width, height })
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
})

test('a page that does not load says so and is there again after one press', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  let down = true
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/home`, route => (down ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'down', requestId: 'req_1' } } }) : route.fallback()))
  await page.goto(homePath(org.slug))
  await expect(page.getByRole('heading', { name: en('web.home.failed') })).toBeVisible({ timeout: 30_000 })
  down = false
  await page.getByRole('button', { name: en('common.retry') }).click()
  await expect(box(page)).toBeVisible()
})

test('a chat that cannot begin keeps its message, and another page can be looked at meanwhile', async ({ page, org, consoleGuard }) => {
  // Exercise the fallback deployment that sends every message through a runner.
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/flags`, async route => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: { ...body, flags: { ...body.flags, 'cloud.cowork.direct': false } } })
  })
  // The answer to who is signed in names the flags of the products too, and comes first
  await page.route(url => url.pathname === '/api/v1/me', async route => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: { ...body, productFlags: { ...body.productFlags, [org.id]: { ...body.productFlags?.[org.id], 'cloud.cowork.direct': false } } } })
  })
  consoleGuard.allow(/status of 503/)
  const mine = workspace({ name: 'Chats', repositories: [], owner: { userId: org.owner.userId, displayName: 'Olivia Owner', left: false }, lastActiveAt: null, cowork: { canRun: true } })
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const starts: string[] = []
  await page.route(url => url.pathname.startsWith(`/api/v1/orgs/${org.id}/workspaces`), async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.endsWith('/workspaces')) return route.fulfill({ json: { items: [mine], nextCursor: null } })
    if (route.request().method() === 'GET') return route.fulfill({ json: { workspace: mine } })
    starts.push(pathname)
    await held
    return route.fulfill({ status: 503, json: { error: { code: 'runner_provider_not_configured', message: 'no runner', requestId: 'req_1' } } })
  })
  await page.goto(homePath(org.slug))
  await box(page).fill('Compare the contracts of our suppliers')
  await box(page).press('Enter')
  await expect(page).toHaveURL(url => url.pathname === `/o/${org.slug}/agents/open`)
  await expect(page.locator('[data-chat-start="runner"]')).toBeVisible()
  await expect(page.locator('[data-home-message]')).toHaveText('Compare the contracts of our suppliers')
  await expect(page.locator('[data-chat-start] [role=status]')).toHaveText(en('cloud.cowork.sending'))
  await expect(page.locator('[data-chat-start-page]')).toHaveCount(0)
  // Nobody connected an AI model here: said while it starts, not only afterwards
  const noModel = page.locator('[data-chat-start] [data-no-model]')
  await expect(noModel).toContainText(en('cloud.start.noModel.waits'))
  await expect(noModel.getByRole('link', { name: en('cloud.start.noModel.connect') })).toHaveAttribute('href', `/o/${org.slug}/settings/ai#connect`)
  await expectNoSeriousViolations(page)
  await shot(page, 'chat-starts')

  // Home meanwhile, and back: the same start, not a second one
  await page.locator('header [data-product-link="home"]').click()
  await expect(box(page)).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-chat-start="runner"]')).toBeVisible()
  release()
  await expect(page.locator('[data-chat-start="failed"]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-chat-start="failed"]')).toContainText(en('cloud.start.failed'))
  await expect(noModel).toHaveCount(0)
  expect(starts).toHaveLength(1)
  await expectNoSeriousViolations(page)
  await onPhones(page, 'chat failed')
  await page.getByRole('button', { name: en('cloud.start.change') }).click()
  const again = page.getByRole('textbox', { name: en('cloud.start.title') })
  await expect(again).toHaveValue('Compare the contracts of our suppliers')
  await expect(again).toBeFocused()
})
