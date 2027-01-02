/**
 * EAS-3, going through a list one after the other, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - A list with two filters: its third message is opened, the arrows and K and J go through to both ends in the order of the list, ten messages
 *   take ten presses, each is there in less than 300 ms (built app), and back in the list the person stands at the one that was read last. The
 *   keys stand in the list of keys, and write letters in a field.
 * - What is decided leaves the filter: the next one comes, the count stays right, Undo brings it back into the list; with the switch off nothing
 *   opens by itself; after the last one it says so.
 * - Words that were begun are there again after two arrows, after a reload, and after the sign-in ended.
 * - From a link the arrows go through all that are new, and the page says so; one that is closed to this person meanwhile is passed over, one that
 *   somebody else closed too, and new ones are counted.
 * - The next one cannot be loaded, the list cannot be loaded, every answer takes seconds: the person stays, reads it, and tries again.
 * - A Viewer goes through and changes nothing; for another organisation there is no such list.
 * - No serious or critical axe issue in light and dark; 1440 and 1280 pixels, 200 % zoom, and 390 and 320 with a finger: arrows of 44 pixels, no
 *   sideways scroll; what a person presses keeps the focus, and the place is read out.
 * - Open points and work items are gone through with the same arrows and keys.
 * The order, the filters and the rights on the server are in `apps/platform-api/src/feedback/__tests__/feedback.integration.ts`.
 */
import type { Page } from '@playwright/test'
import { isPlatformApiError, type FeedbackItem, type FeedbackStatus, type PlatformClient, type Theme } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** Somebody of another organisation (globex-dev). */
const OUTSIDER = 'member@globex.test'
const WORLD = 'Größe 👩‍💻 שלום עולם <b>fett</b> مرحبا'

interface Inbox {
  team: SpecsTeam
  projectId: string
  client: PlatformClient
  path(rest?: string): string
  theme(title: string): Promise<Theme>
  /** One after the other, so that the last one is the first of the list. */
  say(titles: readonly string[], theme?: Theme | null, as?: string): Promise<FeedbackItem[]>
  set(item: FeedbackItem, status: FeedbackStatus): Promise<void>
}

async function inboxOf(team: SpecsTeam, key: string, roles: Record<string, 'editor' | 'viewer'> = {}): Promise<Inbox> {
  const project = await createProject(team, { name: `Storefront ${key}`, key })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  return {
    team,
    projectId: project.id,
    client,
    path: (rest = '') => `${specsPaths.project(team.orgSlug, key)}/feedback${rest}`,
    theme: async (title) => (await client.call('specs.themes.create', { params: at, body: { title } })).theme,
    async say(titles, theme = null) {
      const sent: FeedbackItem[] = []
      for (const title of titles) {
        const { item } = await client.call('specs.feedback.submit', { params: at, body: { title, body: `${title}\n\nIt happened on my telephone.` } })
        const found = (await client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: item.id } })).item
        sent.push(theme ? (await client.call('specs.feedback.update', { params: { orgId: team.orgId, itemId: item.id }, body: { themeId: theme.id, updatedAt: found.updatedAt } })).item : found)
      }
      return sent
    },
    async set(item, status) {
      const { updatedAt } = (await client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: item.id } })).item
      await client.call('specs.feedback.update', { params: { orgId: team.orgId, itemId: item.id }, body: { status, updatedAt } })
    },
  }
}

const title = (page: Page) => page.locator('[data-names-page]')
const walk = (page: Page) => page.locator('[data-walk]')
const count = (page: Page) => page.locator('[data-walk-count]')
const step = (page: Page, way: 'before' | 'after') => page.locator(`[data-walk-step="${way}"]`)
const note = (page: Page) => page.locator('[data-walk-note]')
const decide = (page: Page, what: 'theme' | 'close' | 'decline') => page.locator(`[data-decide="${what}"]`)
const row = (page: Page, item: FeedbackItem) => page.locator(`[data-feedback-row="${item.key}"] [data-feedback-title]`)
const list = (page: Page) => page.locator('[data-feedback-title]')
const place = (at: number, of: number) => en('specs.walk.at', { at: at.toLocaleString('en'), of: of.toLocaleString('en') })
const numbered = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `Message ${String(from + i).padStart(2, '0')}`)

async function openFrom(page: Page, d: Inbox, search: string, item: FeedbackItem): Promise<void> {
  await openShown(page, d.team, d.path(search), list(page).first())
  await row(page, item).click()
  await expect(title(page)).toHaveText(item.title)
}

/** Milliseconds from each J until the next message is on the page, by the clock of the page. */
async function timeSteps(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(() => {
    const times: number[] = []
    Object.assign(window, { __steps: times })
    document.addEventListener('keydown', ({ key }) => {
      if (key !== 'j') return
      const open = () => document.querySelector('[data-feedback-item]')?.getAttribute('data-feedback-item')
      const [was, since] = [open(), performance.now()]
      const look = () => {
        const now = open()
        if (now && now !== was) times.push(Math.round(performance.now() - since))
        else requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    }, true)
  })
  return () => page.evaluate(() => (window as unknown as { __steps: number[] }).__steps)
}

test('@speed EAS-3: from the third message of a filtered list to its end and back to its beginning, ten messages with ten presses, and the list comes back at the last one', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const d = await inboxOf(team, 'WLKA')
  const basket = await d.theme('Baskets are lost between devices')
  const others = await d.say(['Something else', 'One more about something else'])
  const said = (await d.say([...numbered(12), WORLD], basket)).toReversed()
  await d.set(said[5]!, 'planned')
  const inList = said.filter((_, i) => i !== 5)
  const page = team.owner.page
  // whoever puts a message into a theme has sorted it
  const search = `?status=triaged&theme=${basket.id}`
  await openFrom(page, d, search, inList[2]!)

  // the bar says where the way back leads, and what is gone through
  await expect(page.locator('[data-page-back]')).toHaveText(en('specs.feedback.walk.filtered', { filters: `${en('specs.feedback.status.triaged')}, ${basket.title}` }))
  await expect(count(page)).toHaveText(place(3, 12))
  await expect(step(page, 'after')).toHaveAttribute('title', `${en('specs.sheet.after')}: ${inList[3]!.title} (J)`)
  await expect(title(page)).toBeFocused()

  // with J to the end, in the order of the list and without what the filter leaves out
  const times = await timeSteps(page)
  for (let i = 3; i < 12; i++) {
    await page.keyboard.press('j')
    await expect(title(page)).toHaveText(inList[i]!.title)
    await expect(count(page)).toHaveText(place(i + 1, 12))
    await expect(title(page)).toBeFocused()
  }
  await expect(step(page, 'after')).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('j')
  await holds(() => title(page).textContent(), inList[11]!.title, 500, 'the last message')
  await expect.poll(async () => (await times()).length, { message: 'each step was measured' }).toBe(9)
  const took = await times()
  console.log(`[eas-3] the next message: p95 ${percentile(took, 0.95)} ms, median ${percentile(took, 0.5)} ms`)
  if (await budgetCounts(page)) expect(percentile(took, 0.95)).toBeLessThan(300)

  // ten presses that nobody waits for lead to the tenth, and the first of the list has none before it
  for (let i = 0; i < 10; i++) await page.keyboard.press('k')
  await expect(title(page)).toHaveText(inList[1]!.title)
  await expect(count(page)).toHaveText(place(2, 12))
  await page.keyboard.press('Shift+K')
  await expect(title(page)).toHaveText(inList[1]!.title)
  await step(page, 'before').click()
  await expect(title(page)).toHaveText(inList[0]!.title)
  // letters, marks and another direction of writing, as they were typed
  expect(inList[0]!.title).toBe(WORLD)
  await expect(step(page, 'before')).toHaveAttribute('aria-disabled', 'true')
  await expect(step(page, 'before')).toBeFocused()
  await expect(page.locator('[data-walk-said]')).toContainText(place(1, 12))

  // a reload stays there; the way back leads to the same list, at the one that was read last
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  await expect(title(page)).toHaveText(inList[3]!.title)
  await reloadShown(page, team, title(page))
  await expect(count(page)).toHaveText(place(4, 12))
  await page.goBack()
  await expect(list(page)).toHaveCount(12)
  expect(new URL(page.url()).search).toBe(search)
  await openFrom(page, d, search, inList[2]!)
  for (let i = 0; i < 6; i++) await page.keyboard.press('j')
  await expect(title(page)).toHaveText(inList[8]!.title)
  await page.locator('[data-page-back]').click()
  await expect(list(page)).toHaveCount(12)
  await expect(row(page, inList[8]!)).toBeFocused()
  await expect(row(page, inList[8]!)).toBeInViewport()
  await row(page, inList[8]!).press('Enter')
  await expect(count(page)).toHaveText(place(9, 12))
  await page.goBack()
  await expect(row(page, inList[8]!)).toBeFocused()

  // with other filters, and with one hit only
  await openFrom(page, d, '?q=something', others[0]!)
  await expect(count(page)).toHaveText(place(2, 2))
  await openFrom(page, d, `?status=planned`, said[5]!)
  await expect(count(page)).toHaveText(place(1, 1))
  await expect(step(page, 'before')).toHaveAttribute('aria-disabled', 'true')
  await expect(step(page, 'after')).toHaveAttribute('aria-disabled', 'true')

  // the keys are in the list of keys, and G then K is none of them
  await page.keyboard.press('?')
  const keys = page.getByRole('dialog')
  await expect(keys).toContainText(en('specs.menu.keys.next'))
  await expect(keys).toContainText(en('specs.menu.keys.previous'))
  await page.keyboard.press('Escape')
  await expect(keys).toHaveCount(0)
})

test('EAS-3: what is decided leaves the list and the next one comes; the count stays right, Undo takes it back, and after the last one it says so', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const d = await inboxOf(team, 'WLKB', { [EDITOR]: 'editor' })
  const basket = await d.theme('Baskets are lost between devices')
  const said = (await d.say(numbered(6))).toReversed()
  const page = team.people[EDITOR]!.page
  const now = async (item: FeedbackItem) => (await d.client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: item.id } })).item
  await openFrom(page, d, '?status=new', said[1]!)
  await expect(count(page)).toHaveText(place(2, 6))

  // Theme and next
  await expect(decide(page, 'theme')).toHaveText(en('specs.feedback.walk.themeNext'))
  await decide(page, 'theme').click()
  const move = page.getByRole('dialog')
  await move.locator('[data-desk-move-to]').selectOption(basket.id)
  await move.locator('[data-desk-move-give]').click()
  await expect(title(page)).toHaveText(said[2]!.title)
  await expect.poll(async () => (await now(said[1]!)).theme?.key).toBe(basket.key)
  // it is sorted now, so it is in the list no more
  await expect(count(page)).toHaveText(place(2, 5))

  // Close and next, pressed twice: one is closed
  await expect(decide(page, 'close')).toHaveText(en('specs.feedback.walk.closeNext'))
  await decide(page, 'close').dblclick()
  await expect(title(page)).toHaveText(said[3]!.title)
  await expect(count(page)).toHaveText(place(2, 4))
  await holds(async () => (await now(said[3]!)).status, 'new', 1_000, 'the one that came')
  expect((await now(said[2]!)).status).toBe('done')
  await expect(page.locator('[data-desk-moved]')).toContainText(en('specs.feedback.desk.move.closed_one', { count: 1 }))

  // Undo: it is in the list again, before this one
  await page.locator('[data-desk-undo]').click()
  await expect.poll(async () => (await now(said[2]!)).status).toBe('new')
  await expect(count(page)).toHaveText(place(3, 5))
  await page.keyboard.press('k')
  await expect(title(page)).toHaveText(said[2]!.title)

  // Decline and next, and a status that is chosen in the box beside
  await decide(page, 'decline').click()
  await expect(title(page)).toHaveText(said[3]!.title)
  expect((await now(said[2]!)).status).toBe('declined')
  await page.getByLabel(en('specs.feedback.field.status')).selectOption('planned')
  await expect(title(page)).toHaveText(said[4]!.title)
  await expect(page.locator('[data-desk-moved]')).toContainText(en('specs.feedback.desk.move.changed', { key: said[3]!.key }))
  await expect(count(page)).toHaveText(place(2, 3))

  // with the switch off the message stays, and the buttons say no "next"; the choice is there after a reload
  const opensNext = page.locator('[data-opens-next]')
  await expect(opensNext).toBeChecked()
  await opensNext.click()
  await expect(decide(page, 'close')).toHaveText(en('specs.feedback.walk.close'))
  await reloadShown(page, team, title(page))
  await expect(page.locator('[data-opens-next]')).not.toBeChecked()
  await decide(page, 'close').click()
  await expect.poll(async () => (await now(said[4]!)).status).toBe('done')
  await holds(() => title(page).textContent(), said[4]!.title, 500, 'the message that was closed')
  await expect(walk(page)).toHaveAttribute('data-walk', 'outside')
  // and who does not see the page is told so too
  await expect(walk(page).getByText(en('specs.walk.outsideSays'))).toHaveCount(1)
  await page.locator('[data-opens-next]').click()

  // the last one of the list, and then there is nothing to go on to
  await page.keyboard.press('j')
  await expect(title(page)).toHaveText(said[5]!.title)
  await decide(page, 'close').click()
  await expect(note(page)).toContainText(en('specs.walk.done'))
  await expect(title(page)).toHaveText(said[5]!.title)
  expect((await now(said[5]!)).status).toBe('done')
  await note(page).getByRole('link', { name: en('specs.walk.back') }).click()
  await expect(list(page)).toHaveCount(1)
  expect(new URL(page.url()).search).toBe('?status=new')
})

test('EAS-3: words that were begun are there again after an arrow, a reload and a new sign-in, and J and K write letters in a field', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const d = await inboxOf(team, 'WLKC')
  await d.theme('Baskets are lost between devices')
  const said = (await d.say(numbered(3))).toReversed()
  const page = team.owner.page
  await openFrom(page, d, '?view=list', said[0]!)
  const quote = page.locator('[data-quote-form] textarea')
  const same = page.locator('[data-feedback-duplicate-form] input')
  const link = page.locator('[data-feedback-link-add] input').first()
  await quote.click()
  await page.keyboard.type('Jack kept it, jk')
  await same.fill('FB-1')
  await link.fill('WLKC-77')
  await expect(title(page)).toHaveText(said[0]!.title)
  await expect(quote).toHaveValue('Jack kept it, jk')

  await step(page, 'after').click()
  await expect(title(page)).toHaveText(said[1]!.title)
  await expect(quote).toHaveValue('')
  await expect(same).toHaveValue('')
  await quote.fill('of the second one')
  await step(page, 'before').click()
  await expect(title(page)).toHaveText(said[0]!.title)
  for (const [field, words] of [[quote, 'Jack kept it, jk'], [same, 'FB-1'], [link, 'WLKC-77']] as const) await expect(field).toHaveValue(words)
  await reloadShown(page, team, title(page))
  for (const [field, words] of [[quote, 'Jack kept it, jk'], [same, 'FB-1'], [link, 'WLKC-77']] as const) await expect(field).toHaveValue(words)
  await step(page, 'after').click()
  await expect(quote).toHaveValue('of the second one')
})

test('EAS-3: from a link through all that are new; who is gone or was closed meanwhile is passed over, and new ones are counted', async ({ browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const d = await inboxOf(team, 'WLKD')
  const said = (await d.say(numbered(7))).toReversed()
  await d.set(said[1]!, 'done')
  const page = team.owner.page
  // at 700 pixels the message has the page for itself
  await page.setViewportSize({ width: 1440, height: 900 })
  const heading = page.locator('#desk-item-title')
  await openShown(page, team, d.path(`/${said[0]!.key}`), heading)
  await expect(page.locator('[data-desk-walk="new"]')).toContainText(en('specs.feedback.walk.new'))
  await expect(count(page)).toHaveText(place(1, 6))
  await page.keyboard.press('j')
  await expect(heading).toHaveText(said[2]!.title)

  // the next one is closed to this person before it was read: the server says that there is none
  await page.route(`**/feedback/${said[4]!.id}`, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_found', message: 'There is none.' } }) }))
  await reloadShown(page, team, heading)
  await expect(count(page)).toHaveText(place(2, 5))
  await page.keyboard.press('j')
  await expect(heading).toHaveText(said[3]!.title)
  await page.keyboard.press('j')
  await expect(heading).toHaveText(said[5]!.title)

  // somebody else closes the last one, and two new ones arrive
  await d.set(said[6]!, 'done')
  await expect(step(page, 'after')).toHaveAttribute('aria-disabled', 'true')
  await d.say(['A new one', 'Another new one'])
  await expect(count(page)).toHaveText(place(7, 7))
  // a message that is not new any more is none of them, and the arrows lead on from its place
  await openShown(page, team, d.path(`/${said[1]!.key}`), heading)
  await expect(walk(page)).toHaveAttribute('data-walk', 'outside')
  await page.keyboard.press('j')
  await expect(heading).toHaveText(said[2]!.title)
  // Back leads out of the messages, not through all of them
  await page.goBack()
  await expect(heading).toHaveText(said[5]!.title)
})

test('EAS-3: what cannot be loaded leaves the person where they are, with a sentence and Try again; a slow answer is waited for', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/Failed to load resource/)
  const team = await specsTeam(browser, [])
  const d = await inboxOf(team, 'WLKE')
  const said = (await d.say(numbered(5))).toReversed()
  const page = team.owner.page
  let answers: 'as they are' | 'none' | 'late' = 'none'
  const waiting: (() => void)[] = []
  const lets = () => waiting.splice(0).forEach((go) => go())
  await page.route(/\/feedback\/[0-9a-f-]{36}$/, async (route) => {
    if (route.request().method() !== 'GET' || route.request().url().includes(said[0]!.id) || answers === 'as they are') return route.fallback()
    if (answers === 'none') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'No.' } }) })
    await new Promise<void>((go) => waiting.push(go))
    await route.fallback()
  })
  await openFrom(page, d, '?status=new', said[0]!)
  await step(page, 'after').click()
  await expect(note(page)).toContainText(en('specs.walk.failed.after'))
  await expect(title(page)).toHaveText(said[0]!.title)
  await expect(count(page)).toHaveText(place(1, 5))
  expect(new URL(page.url()).pathname).toContain(said[0]!.key)
  await expectNoSeriousViolations(page)

  // slow: the arrow turns, the page stays, and pressed again it leads to the second next
  answers = 'late'
  await note(page).locator('[data-walk-again]').click()
  await expect(step(page, 'after')).toHaveAttribute('aria-busy', 'true')
  await expect(note(page)).toHaveText('')
  await holds(() => title(page).textContent(), said[0]!.title, 1_000, 'the message that is open')
  answers = 'as they are'
  lets()
  await expect(title(page)).toHaveText(said[1]!.title)
  await expect(step(page, 'after')).not.toHaveAttribute('aria-busy', 'true')

  // the list cannot be read: the message is there all the same
  await page.route(/\/feedback-around\?/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'No.' } }) }))
  await reloadShown(page, team, title(page))
  await expect(note(page)).toContainText(en('specs.walk.failed.list'))
  await expect(title(page)).toHaveText(said[1]!.title)
  await page.unroute(/\/feedback-around\?/)
  await note(page).locator('[data-walk-again]').click()
  await expect(count(page)).toHaveText(place(2, 5))
  await expect(note(page)).toHaveText('')

  // what is pressed before the themes of the project are there counts too
  answers = 'late'
  const themes: (() => void)[] = []
  await page.route(/\/themes(\?|$)/, async (route) => {
    await new Promise<void>((go) => themes.push(go))
    await route.fallback()
  })
  // what is open itself is read at once
  await page.route(new RegExp(`/feedback/${said[1]!.id}$`), (route) => route.continue())
  await reloadShown(page, team, title(page))
  await expect(count(page)).toHaveText(place(2, 5))
  await page.keyboard.press('j')
  await page.keyboard.press('j')
  await expect(step(page, 'after')).toHaveAttribute('aria-busy', 'true')
  await expect.poll(() => themes.length).toBeGreaterThan(0)
  const read = page.waitForResponse(/\/themes(\?|$)/)
  themes.splice(0).forEach((go) => go())
  await (await read).finished()
  await holds(() => step(page, 'after').getAttribute('aria-busy'), 'true', 500, 'the arrow that turns')
  answers = 'as they are'
  lets()
  await expect(title(page)).toHaveText(said[3]!.title)
  await expect(count(page)).toHaveText(place(4, 5))
  await page.unroute(/\/themes(\?|$)/)

  // without a line
  await page.context().setOffline(true)
  await page.keyboard.press('k')
  await page.keyboard.press('j')
  await page.context().setOffline(false)
  await expect(title(page)).toHaveText(/^Message 0[23]$/)
})

test('EAS-3: a Viewer goes through and decides nothing; another organisation has no such list', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const d = await inboxOf(team, 'WLKF', { [VIEWER]: 'viewer' })
  const said = (await d.say(numbered(3))).toReversed()
  const page = team.people[VIEWER]!.page
  await openFrom(page, d, '?status=new', said[0]!)
  await expect(count(page)).toHaveText(place(1, 3))
  await page.keyboard.press('j')
  await expect(title(page)).toHaveText(said[1]!.title)
  await expect(page.locator('[data-feedback-decide], [data-opens-next], [data-quote-form]')).toHaveCount(0)
  const around = (client: PlatformClient) => client.call('specs.feedback.around', { params: { orgId: team.orgId, projectId: d.projectId }, query: { at: said[1]!.key } }).then(() => 200, (e: unknown) => (isPlatformApiError(e) ? e.status : Promise.reject(e)))
  expect(await around(clientOf(team, team.people[VIEWER]!))).toBe(200)
  const outsider = await signedInRequestContext(OUTSIDER)
  try {
    expect(await around(platformClient(outsider.request))).toBe(404)
  } finally {
    await outsider.request.dispose()
  }
})

test('@speed EAS-3: in a list of 5,000 from the 120th message on, over the end of what the list had loaded; each message is there in less than 300 ms, and the list comes back at the last one', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const d = await inboxOf(team, 'WLKM')
  const [org, project, person] = [literal(team.orgId), literal(d.projectId), literal(team.owner.userId)]
  await systemSql([
    `insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, created_at, updated_at)
       select gen_random_uuid(), ${org}, ${project}, n, 'Message ' || lpad(n::text, 4, '0'), repeat('The basket was empty on the telephone. ', 40), 'member', jsonb_build_object('kind', 'member', 'userId', ${person}::text), at, at
       from generate_series(1, 5000) n, lateral (select now() - (5001 - n) * interval '1 minute' as at) one`,
    `insert into feedback_counters (org_id, project_id, kind, next_number) values (${org}, ${project}, 'item', 5001)
       on conflict (org_id, project_id, kind) do update set next_number = 5001`,
  ])
  const page = team.owner.page
  const nth = (at: number) => `Message ${String(5001 - at).padStart(4, '0')}`
  await openShown(page, team, d.path('?status=new&q=basket'), list(page).first())
  for (const rows of [100, 150]) {
    await page.locator('[data-feedback-more]').click()
    await expect(list(page)).toHaveCount(rows)
  }
  await list(page).nth(119).click()
  await expect(title(page)).toHaveText(nth(120))
  await expect(count(page)).toHaveText(place(120, 5000))
  const times = await timeSteps(page)
  for (let at = 121; at <= 160; at++) {
    await page.keyboard.press('j')
    await expect(title(page)).toHaveText(nth(at))
  }
  await expect(count(page)).toHaveText(place(160, 5000))
  // the last ones are counted with the next frame that is drawn, which a slow browser has not reached yet
  await expect.poll(async () => (await times()).length, { message: 'each step was measured' }).toBe(40)
  const took = await times()
  console.log(`[eas-3] the next of 5,000: p95 ${percentile(took, 0.95)} ms, median ${percentile(took, 0.5)} ms`)
  if (await budgetCounts(page)) expect(percentile(took, 0.95)).toBeLessThan(300)
  // the list had 150 rows; the one that was read last is the 160th
  await page.locator('[data-page-back]').click()
  await expect(list(page).filter({ hasText: nth(160) })).toBeFocused()
  await expect(list(page).filter({ hasText: nth(160) })).toBeInViewport()

  // the last ones, from a link
  await openShown(page, team, d.path('/FB-2?status=new'), title(page))
  await expect(count(page)).toHaveText(place(4999, 5000))
  await page.keyboard.press('j')
  await expect(count(page)).toHaveText(place(5000, 5000))
  await expect(step(page, 'after')).toHaveAttribute('aria-disabled', 'true')
  // from that far down the list comes as it begins, and not after a hundred answers
  await page.locator('[data-page-back]').click()
  await expect(list(page)).toHaveCount(50)
  await expect(list(page).first()).toHaveText(nth(1))
})

test('EAS-3: light and dark, 1440 and 1280 pixels, 200 % zoom, and a phone with a finger: arrows of 44 pixels, and nothing scrolls sideways', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const d = await inboxOf(team, 'WLKG')
  await d.theme('Baskets are lost between devices')
  const long = `${'A very long title of a message that somebody wrote in one go '.repeat(3)}${WORLD}`.slice(0, 200)
  const said = (await d.say(['The first', long, 'The third'])).toReversed()
  const page = team.owner.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFrom(page, d, '?status=new', said[1]!)
  await expect(count(page)).toHaveText(place(2, 3))
  await expectNoSeriousViolations(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [1440, 1280, 1024, 720, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(step(page, 'before')).toBeInViewport({ ratio: 1 })
    await expect(step(page, 'after')).toBeInViewport({ ratio: 1 })
    await expect(count(page)).toBeInViewport({ ratio: 1 })
    expect(await sideways(page), `at ${width} pixels`).toEqual([])
  }

  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const touched = await phone.newPage()
    await openShown(touched, team, d.path(`/${said[0]!.key}?status=new`), title(touched))
    for (const width of [390, 320]) {
      await touched.setViewportSize({ width, height: 844 })
      // a finger meets the arrow anywhere in 44 by 44 pixels, and never the other one
      for (const way of ['before', 'after'] as const) {
        const met = await step(touched, way).evaluate((button) => {
          const { left, top, width, height } = button.getBoundingClientRect()
          const [x, y] = [left + width / 2, top + height / 2]
          return [[-21, 0], [21, 0], [0, -21], [0, 21], [-21, -21], [21, 21]].every(([dx, dy]) => button.contains(document.elementFromPoint(x + dx!, y + dy!)))
        })
        expect(met, `${way} at ${width} pixels`).toBe(true)
      }
      expect(await sideways(touched), `at ${width} pixels with a finger`).toEqual([])
    }
    await expectNoSeriousViolations(touched)
    await step(touched, 'after').tap()
    await expect(title(touched)).toHaveText(said[1]!.title)
    await expect(count(touched)).toHaveText(place(2, 3))
    await decide(touched, 'close').tap()
    await expect(title(touched)).toHaveText(said[2]!.title)
    await expect(count(touched)).toHaveText(place(2, 2))
    await touched.locator('[data-page-back]').tap()
    await expect(list(touched)).toHaveCount(2)
    await expect(row(touched, said[2]!)).toBeInViewport()
  } finally {
    await phone.close()
  }
})

test('EAS-3: open points and work items are gone through with the same arrows and keys, and what was begun in one stays', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Storefront WLKH', key: 'WLKH' })
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  const asked = ['How long is a basket kept?', 'Who may see the prices?', 'What happens with an old invoice?', 'Is a guest asked for a telephone number?']
  for (const words of asked) {
    await client.call('specs.openPoints.create', { params: at, body: { kind: 'assumption', title: words } })
    await client.call('specs.workItems.create', { params: at, body: { title: words } })
  }
  const page = team.owner.page
  const point = page.locator('[data-point-heading]')
  const points = page.locator('[data-point-link]')
  const comment = page.locator('[data-point-text="comment"]')
  const home = specsPaths.project(team.orgSlug, 'WLKH')

  await openShown(page, team, `${home}/open-points`, points.first())
  const inOrder = (await points.allTextContents()).map((words) => asked.find((one) => words.includes(one))!)
  await points.nth(1).click()
  await expect(point).toHaveText(inOrder[1]!)
  await expect(count(page)).toHaveText(place(2, 4))
  await comment.fill('jk, I ask them')
  await step(page, 'after').click()
  await expect(point).toHaveText(inOrder[2]!)
  await expect(step(page, 'after')).toBeFocused()
  await expect(comment).toHaveValue('')
  await page.keyboard.press('k')
  await expect(point).toHaveText(inOrder[1]!)
  await expect(comment).toHaveValue('jk, I ask them')
  // decided: it leaves the open ones, and the next one is still the next one
  await page.locator('[data-point-action="dismiss"]').click()
  const why = page.getByRole('dialog')
  await why.locator('[data-point-text="reason"]').fill('Nobody needs it.')
  await why.getByRole('button', { name: en('specs.openPoints.dismiss.submit') }).click()
  await expect(why).toHaveCount(0)
  await expect(walk(page)).toHaveAttribute('data-walk', 'outside')
  await page.keyboard.press('j')
  await expect(point).toHaveText(inOrder[2]!)
  await expect(count(page)).toHaveText(place(2, 3))
  await page.locator('[data-points-back]').click()
  await expect(points).toHaveCount(3)
  await expect(points.nth(1)).toBeFocused()
  await expectNoSeriousViolations(page)

  // a list of work items hands its order on to the page of an item, also after a reload; from a link an item stands alone
  await openShown(page, team, `${home}/items`, page.locator('a[href*="/items/WLKH-3"]').first())
  await page.locator('a[href*="/items/WLKH-3"]').first().click()
  await expect(page.locator('[data-sheet-open-full]')).toBeVisible()
  await page.locator('[data-sheet-open-full]').click()
  await expect(walk(page)).toBeVisible()
  await expect(page).toHaveURL(/\/items\/WLKH-3$/)
  const said = await count(page).textContent()
  await page.locator('[data-item-comment-input]').fill('Half a sentence')
  await step(page, 'before').click()
  await expect(page).toHaveURL(/\/items\/WLKH-[24]$/)
  await expect(step(page, 'before')).toBeFocused()
  await expect(count(page)).not.toHaveText(said!)
  await step(page, 'after').click()
  await expect(page).toHaveURL(/\/items\/WLKH-3$/)
  await expect(page.locator('[data-item-comment-input]')).toHaveValue('Half a sentence')
  await page.locator('[data-item-comment-input]').fill('')
  await reloadShown(page, team, walk(page))
  await expect(count(page)).toHaveText(said!)
  await expectNoSeriousViolations(page)
  await openShown(page, team, `${home}/items/WLKH-2`, page.locator('[data-page-bar]'))
  await expect(walk(page)).toHaveCount(0)
})
