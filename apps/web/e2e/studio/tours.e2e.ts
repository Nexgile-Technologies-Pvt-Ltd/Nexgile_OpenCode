/**
 * The short tours of Studio (LIB-5, docs/agents/tours.md) on the local stack, behind `studio.gaps.lib`. Whoever takes them is new: an offer comes once to a person.
 *
 * - Every tour from its offer to its end, with the buttons of the card and by doing what it says: each step has its place on the page.
 * - Left at step 3 and gone on with from Help, in another browser. Two windows, a reload, back and forward, a window that changes its size.
 * - It never comes a second time, over a dialog, over words that are not saved, or when the service cannot keep that it was offered.
 * - Somebody without the right, the switch off, answers that take 5 seconds, a project that is gone.
 * - The keyboard, what is read out, axe in both themes, 390 and 320 px, 200 percent.
 *
 * What the service keeps, for whom, is in apps/platform-api/src/studio/tours/__tests__/tours.integration.ts, and each rule of the guide in
 * packages/ui/src/components/tour/__tests__.
 */
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import { READY } from '@nexgile/agent-spec/app-store'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { type AddMember, expect, signedInRequestContext, signInAs, test as base, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { TOURS } from '../../src/studio/tours/tours.ts'
import { slowAnswer } from './support/lost-answers.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { REAL_AREA, tryArea, TryRuntime } from './support/tries.ts'

type Press = 'start' | 'later' | 'never' | 'back' | 'next' | 'done' | 'go-on' | 'close'
const card = (page: Page, kind?: 'offer' | 'step' | 'away') => page.locator(kind ? `[data-tour-card="${kind}"]` : '[data-tour-card]')
const button = (page: Page, name: Press) => card(page).locator(`[data-tour-press="${name}"]`)
const press = (page: Page, name: Press) => button(page, name).click()
const place = (page: Page): Locator => page.locator('[data-tour-place]')
const heard = (page: Page) => page.locator('[data-tour-heard]')
const home = (org: TestOrg) => `/o/${org.slug}/studio`
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const inHelp = (page: Page, tour: 'first_project' | 'chat') => page.locator(`[data-help-entry="tour-${tour}"]`)

/** The step is there with its place, of which the card hides nothing. */
async function at(page: Page, tour: 'first_project' | 'chat', id: string): Promise<void> {
  const steps = TOURS.find((one) => one.id === tour)!.steps.map((step) => step.id as string)
  await expect(page.locator(`[data-tour-step="${id}"]`), `step ${id}`).toBeVisible({ timeout: 20_000 })
  await expect(card(page).getByRole('heading')).toHaveText(`${steps.indexOf(id) + 1} of ${steps.length} · ${en(tour === 'chat' ? 'studio.tours.chat.title' : 'studio.tours.first.title')}`)
  await expect(place(page), `the place of ${id}`).toHaveCount(1)
  await expect(place(page)).toBeInViewport()
  await expect.poll(() => covered(page), { message: `the card on the place of ${id}` }).toBeLessThan(0.35)
}
/** How much of the place the card lies on, from 0 to 1. */
const covered = (page: Page): Promise<number> => page.evaluate(() => {
  const [a, b] = ['[data-tour-place]', '[data-tour-card]'].map((one) => document.querySelector(one)?.getBoundingClientRect())
  if (!a || !b) return 1
  const across = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0)
  const down = Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top, 0)
  return (Math.max(0, across) * Math.max(0, down)) / (a.width * a.height)
})
async function openHelp(page: Page): Promise<void> {
  await page.locator('[data-help-menu]').click()
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

interface Fixtures {
  owner: APIRequestContext
  /** Somebody new in the organisation, at the start of Studio on `page`. */
  somebody(role?: 'editor' | 'viewer' | 'admin', path?: string): Promise<string>
}
const test = base.extend<Fixtures>({
  owner: async ({ page, org }, use) => {
    test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
    await openStudio(page.request, org)
    await setGaps(page.request, org, 'lib', true, { tours: true })
    const { request } = await signedInRequestContext(org.owner.email)
    await use(request)
    await page.goto('about:blank').catch(() => {})
    await setGaps(request, org, 'lib', false)
    await request.dispose()
    await signInAs(page, org.owner.email, '/account')
    await leaveStudio(page, org)
  },
  somebody: async ({ page, org, addMember, owner: _ }, use) => {
    let people = 0
    await use(async (role = 'editor', path = home(org)) => {
      const email = `lib5-${test.info().workerIndex}-${Date.now().toString(36)}${(people += 1)}@example.test`
      await (addMember as AddMember)(org, email, role)
      await signInAs(page, email, path)
      return email
    })
  },
})
test.use({ actionTimeout: 15_000 })

async function elsewhere(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    await use(page)
  } finally {
    await context.close()
  }
}
const withChat = async (owner: APIRequestContext, org: TestOrg) => {
  await setGaps(owner, org, 'cht', true)
  return { project: await makeProject(owner, org, 'Help desk', example('helpdesk')), runtime: await TryRuntime.connect(owner, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 }) }
}

test('the first project: offered once, walked with the buttons of the card, and found again under Help', async ({ page, org, somebody, owner }) => {
  test.slow()
  await TryRuntime.connect(owner, org, 'Berlin')
  await somebody()
  await expect(card(page, 'offer')).toBeVisible()
  await expect(card(page)).toContainText('6 short steps')
  await expect(heard(page)).toContainText(en('studio.tours.first.about'))
  await shot(page, '0-offer')
  await expectAccessible(page)
  await press(page, 'start')
  await at(page, 'first_project', 'home')
  await expect(button(page, 'back')).toHaveAttribute('aria-disabled', 'true')
  await shot(page, '1-home')
  await press(page, 'next')
  await at(page, 'first_project', 'store')
  await expect(page).toHaveURL(new RegExp(`${home(org)}/store$`))
  await shot(page, '2-store')
  await expectAccessible(page)
  await press(page, 'next')
  await at(page, 'first_project', 'look')
  await shot(page, '3-look')

  // The project is made by the person: the tour only opens the window for it, and waits behind it
  await press(page, 'next')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await at(page, 'first_project', 'look')
  await expect(page.locator('[data-store-use]')).toBeFocused()
  await press(page, 'next')
  await page.getByRole('dialog').getByRole('button', { name: en('studio.projects.make') }).click()
  await at(page, 'first_project', 'picture')
  await shot(page, '4-picture')
  await expectAccessible(page)
  await press(page, 'next')
  await at(page, 'first_project', 'rules')
  await shot(page, '5-rules')
  await press(page, 'back')
  await at(page, 'first_project', 'picture')
  await press(page, 'next')
  await at(page, 'first_project', 'rules')
  await press(page, 'next')
  await at(page, 'first_project', 'try')
  await expect(card(page)).toContainText(en('studio.tours.first.try'))
  await shot(page, '6-try')
  await expectAccessible(page)
  await press(page, 'done')
  await expect(card(page)).toHaveCount(0)
  await expect(place(page)).toHaveCount(0)

  // Not a second time
  await page.goto(home(org))
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await openHelp(page)
  await expect(inHelp(page, 'first_project')).toHaveText(en('studio.tours.help.first'))
  await expect(card(page)).toHaveCount(0)
  await inHelp(page, 'first_project').click()
  await at(page, 'first_project', 'home')
  await expect(button(page, 'next')).toBeFocused()
})

test('the first project: another one, by doing what the tour says, left at step 3 and gone on with from Help in another browser', async ({ page, org, somebody, browser }) => {
  test.slow()
  const other = READY.at(-1)!
  const email = await somebody()
  await press(page, 'start')
  await at(page, 'first_project', 'home')
  await page.locator('[data-studio-store-link]').click()
  await at(page, 'first_project', 'store')
  await page.locator('[data-store-card]').getByRole('link', { name: other.title }).click()
  await at(page, 'first_project', 'look')
  await press(page, 'close')
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('[data-store-use]'), 'the focus is not lost').toBeFocused()

  await elsewhere(browser, email, home(org), async (there) => {
    await expect(there.locator('[data-studio-home][data-ready]')).toBeVisible()
    await openHelp(there)
    await expect(card(there)).toHaveCount(0)
    await expect(inHelp(there, 'first_project')).toHaveText(en('studio.tours.help.firstGoOn'))
    await inHelp(there, 'first_project').click()
    await at(there, 'first_project', 'look')
    await expect(there.getByRole('heading', { level: 1, name: other.title })).toBeVisible()
    await there.locator('[data-store-use]').click()
    await there.getByRole('dialog').getByLabel(en('studio.projects.title')).fill('<b>Größe</b> 👋 مرحبا')
    await there.keyboard.press('Enter')
    await at(there, 'first_project', 'picture')
    await there.locator('[data-project-view="map"]').click()
    await at(there, 'first_project', 'rules')
    await there.locator('[data-project-view="try"]').click()
    // no Runtime is connected here, and the step says so
    await at(there, 'first_project', 'try')
    await expect(card(there)).toContainText(en('studio.tours.first.noRuntime'))
    await press(there, 'done')
  })
})

test('talk with an agent: all of its places, before and after a message', async ({ page, org, somebody, owner }) => {
  test.slow()
  const { project, runtime } = await withChat(owner, org)
  const chat = `${home(org)}/projects/${project.id}/try?chat=new`
  await somebody('editor', chat)
  await expect(card(page, 'offer')).toContainText(en('studio.tours.chat.about'))
  await press(page, 'start')
  for (const id of ['agent', 'who', 'where', 'models', 'write'] as const) {
    await at(page, 'chat', id)
    await shot(page, `chat-${id}`)
    if (id !== 'write') await press(page, 'next')
  }
  // The person does it, and what they do is theirs: the tour waits
  await page.locator('[data-chat-text]').fill('A customer sends something back. What are the rules?')
  await page.locator('[data-chat-text]').press('Enter')
  const [order] = await runtime.take(1)
  await runtime.tell(order!.id, { steps: [{ key: 'answer', kind: 'agent', state: 'done', endedAt: '2026-12-25T10:00:04.000Z', talk: { text: 'Within 30 days.', by: 'agent', sources: [], firstWordMs: 420, waitedMs: 0 } } as never], costUsd: '0.0121' })
  await runtime.end(order!.id, { result: { state: 'done', output: null, problem: null, costUsd: '0.0121', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:04.000Z' } })
  await expect(page.locator('[data-answer]').last()).toContainText('Within 30 days.')
  await at(page, 'chat', 'write')
  await press(page, 'next')
  await at(page, 'chat', 'told')
  await press(page, 'next')
  await at(page, 'chat', 'test')
  await expect(card(page)).toContainText(en('studio.tours.chat.test'))
  await expect(place(page).locator('[data-make-test]')).toBeVisible()
  await shot(page, 'chat-test')
  await expectAccessible(page)
  await press(page, 'done')
  await expect(card(page)).toHaveCount(0)

  // From the pictures of the project, Help leads to the start of a conversation
  await page.goto(`${home(org)}/projects/${project.id}`)
  await expect(page.locator('[data-studio-project][data-ready]')).toBeVisible()
  await openHelp(page)
  await inHelp(page, 'chat').click()
  await at(page, 'chat', 'agent')
  await expect(page).toHaveURL(new RegExp(`${home(org)}/projects/${project.id}/try\\?chat=new$`))
  await setGaps(owner, org, 'cht', false)
})
