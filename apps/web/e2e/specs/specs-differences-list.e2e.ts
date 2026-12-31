/**
 * DFT-6 on the local stack: all that is out of step in one list, and one answer for several (docs/specs/drift-checks.md, "The list"). The
 * shop has thirteen places in nine designs that are behind the code, found by the checks of three pull requests, and two requirements
 * (`behindTheCode`). The offer to switch the checks on is in `specs-drift-offer.e2e.ts`.
 *
 * - The list as a person reads it, with the same number at home, beside the tree of the requirements and of the designs, and in it; the four
 *   views, the cards by document, pull request and person, a month; what stands there comes with the address, in a second tab too; what is
 *   found and decided meanwhile comes to the open page; 1280 and 1440 pixels, zoom 200 %, both themes.
 * - A Viewer chooses nothing; who works in another organisation reads nothing.
 * - Choosing with Space, Shift and the arrow keys, and what is said about it; requirements counted apart, and one by one.
 * - Searched: by a document, a file, what a side says and a number; an answer is only for what the search shows; nothing found; the address, a
 *   second tab, Next, a slow server while somebody types, a phone.
 * - "Make items instead": asked once, slow answers, a double press, a refusal, and two people at the same moment.
 * - A phone: nothing scrolls sideways, and a thumb hits every button.
 * - With runner containers and a scripted model: thirteen with one press and one review, and nothing is left; two of them that the agent could
 *   not change.
 */
import type { Browser, Page } from '@playwright/test'
import type { DifferenceOverview } from '@nexgile/platform-client'
import type { FakeGithubHelpers, StartScriptedModel } from '../support/fixtures.ts'
import { pageScroller } from '../support/page-scroller.ts'
import { signedInRequestContext } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { holds } from '../support/waits.ts'
import { shareConnection } from './support/chat-turns.ts'
import { BEHIND, behindTheCode, decideDifference, found, QUESTION, RETRY_QUESTION, sideways, upToDate, wellMade, type ShopBehind } from './support/differences.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const TEAM = [
  { email: EDITOR, orgRole: 'editor' },
  { email: VIEWER, orgRole: 'viewer' },
] as const
const ROLES = { [EDITOR]: 'editor', [VIEWER]: 'viewer' } as const
const PLACES = BEHIND.length + 2

const listPath = (team: SpecsTeam, search = '') => `${specsPaths.project(team.orgSlug, 'SHOP')}/differences${search}`
const list = (page: Page) => page.locator('[data-differences-ready]')
const openList = (page: Page, team: SpecsTeam, search = '') => openShown(page, team, listPath(team, search), list(page))
const line = (page: Page, text: string) => page.locator('[data-line]').filter({ hasText: text })
const lines = (page: Page) => page.locator('[data-line]').evaluateAll((all) => all.map((l) => Number((l as HTMLElement).dataset.line)))
const card = (page: Page, id: string) => page.locator(`[data-line-card="${id}"]`)
const cardTitles = (page: Page) => page.locator('[data-line-card] h2')
const shown = (page: Page, view: string) => page.locator(`[data-differences-show="${view}"]`)
const box = (page: Page, question: string) => line(page, question).getByRole('checkbox')
const bar = (page: Page) => page.locator('[data-choice-bar]')
const act = (page: Page, answer: 'designs' | 'items' | 'one-by-one') => bar(page).locator(`[data-choice-act="${answer}"]`)
const words = (page: Page) => bar(page).locator('[data-choice-words]')
const said = (page: Page) => page.locator('[data-differences-said]')
const asking = (page: Page) => page.getByRole('dialog', { name: /^Make/ })
const overviewOf = (shop: ShopBehind, show: 'waiting' | 'decided' | 'gone' | 'all' = 'waiting', as?: Page): Promise<DifferenceOverview> =>
  clientOf(shop.team, as).call('specs.differences.overview', { params: { orgId: shop.team.orgId, projectId: shop.project.id }, query: { show } })
/** Every answer to one request comes only after `ms`, and how often it was sent. */
async function slowly(page: Page, url: RegExp, ms: number): Promise<{ times(): number }> {
  let times = 0
  await page.route(url, async (route) => {
    times += 1
    await new Promise((done) => setTimeout(done, ms))
    await route.continue()
  })
  return { times: () => times }
}
const TOGETHER = /\/differences\/decide-together$/

async function behind(browser: Browser, build: SpecsTeamBuilder, fakeGithub: FakeGithubHelpers): Promise<{ team: SpecsTeam; shop: ShopBehind; page: Page }> {
  const team = await build(browser, [...TEAM])
  const shop = await behindTheCode(team, fakeGithub, ROLES)
  const { page } = team.owner
  await page.setViewportSize({ width: 1440, height: 900 })
  return { team, shop, page }
}

test('DFT-6: all that is out of step in one list, with the same number everywhere; views, cards, a month, a second tab, and what happens meanwhile', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const { team, shop, page } = await behind(browser, specsTeam, fakeGithub)
  await openList(page, team)

  // on top: how many, when a check looked last, and at which commit
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Code and documents')
  await expect(page.locator('[data-differences-checked]')).toHaveText(new RegExp(`^${PLACES} places say different things\\. Last checked today at \\d{1,2}:\\d{2}.* on ${shop.commit.slice(0, 7)}`))
  await expect(page.locator('[data-differences-show]')).toHaveText([/^Waits for me/, /^Open/, /^Decided/, /^Gone/])
  expect(await Promise.all(['mine', 'waiting', 'decided', 'gone'].map((v) => shown(page, v).getAttribute('data-count')))).toEqual([String(PLACES), String(PLACES), '0', '0'])
  await expect(shown(page, 'waiting')).toHaveAttribute('aria-current', 'page')

  // the designs, with what the code says, what the agent thinks and who is asked; then the requirements, each with its own button
  await expect(cardTitles(page)).toHaveText(['Designs that are behind the code, 13', 'Requirements, 2'])
  await expect(card(page, 'designs').locator('[data-card-note]')).toHaveText('by pull request 208, 211, and 214')
  await expect(card(page, 'requirements').locator('[data-card-note]')).toHaveText('each one is decided by itself')
  await expect(card(page, 'designs').locator('[data-line-name]')).toHaveText(['Checkout service', 'Checkout service', 'Payment gateway', 'Web shop'])
  await expect(card(page, 'designs').locator('[data-line]').first()).toContainText('When does the clearing job run? 03:10, the design says midnight')
  await expect(card(page, 'designs').locator('[data-line]').first().locator('[data-line-opinion="code"]')).toHaveText(/the agent thinks:\s*The code/)
  await expect(card(page, 'designs').locator('[data-line-asked]').first()).toContainText('Olivia Owner')
  await expect(card(page, 'requirements').locator('[data-line-name]')).toHaveText(['Saved basket 1.2', 'Card payment 1.4'])
  await expect(line(page, QUESTION)).toContainText('90 days or 60 days')
  await expect(line(page, QUESTION).locator('[data-line-opinion="text"]')).toContainText('The requirement')
  await expect(line(page, RETRY_QUESTION).locator('[data-line-opinion="unsure"]')).toContainText('Cannot tell')
  await expect(card(page, 'requirements').locator('[data-line-decide="decide"]')).toHaveCount(2)
  await expect(card(page, 'designs').locator('[data-line-decide]')).toHaveCount(0)
  // the designs are chosen already, also those that are not shown yet
  await expect(words(page)).toHaveText('13 designs chosen')
  await expect(bar(page)).toContainText(/You read every change before it counts\. About \$\d+\.\d\d/)
  await card(page, 'designs').locator('[data-card-more]').click()
  await expect(card(page, 'designs').locator('[data-line]')).toHaveCount(13)
  await expect(box(page, BEHIND[3]!.question)).toBeChecked()
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450]] as const) {
    await page.setViewportSize({ width, height })
    await wellMade(page)
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  // the same number at home, under the tree of the requirements and of the designs, and beside Requirements
  const project = specsPaths.project(team.orgSlug, 'SHOP')
  await openShown(page, team, project, page.locator('[data-differences-link="home"]'))
  await expect(page.locator('[data-differences-link="home"]')).toHaveText(`Code and documents say different things in ${PLACES} places`)
  await wellMade(page)
  await openShown(page, team, `${project}/requirements`, page.locator('nav a[href$="/differences"]').first())
  await expect(page.locator('[data-requirements-nav-link="differences"]')).toHaveText(new RegExp(`^Code and documents\\s*${PLACES}.*wait for a decision$`))
  const tree = page.locator('[data-differences-link="tree"]')
  for (const place of ['design', `s/${shop.spec.slug}/requirements`]) {
    await openShown(page, team, `${project}/${place}`, tree)
    await expect(tree).toHaveAttribute('data-count', String(PLACES))
    await wellMade(page)
  }
  await tree.click()
  await expect(list(page)).toHaveAttribute('data-differences', String(PLACES))

  // by document, by pull request, by person: every line once, and the address keeps it
  await page.locator('[data-differences-by]').selectOption('pull_request')
  await expect(page).toHaveURL(/\?by=pull_request$/)
  await expect(cardTitles(page)).toHaveText([/^Pull request 208, 3$/, /^Pull request 214, 6$/, /^Pull request 211, 6$/])
  await page.locator('[data-differences-by]').selectOption('document')
  await expect(cardTitles(page).first()).toHaveText('Checkout service, 2')
  await expect(page.locator('[data-line-card]')).toHaveCount(11)
  await page.locator('[data-differences-by]').selectOption('person')
  await expect(cardTitles(page)).toHaveText([`Olivia Owner, ${PLACES}`])
  await wellMade(page)
  await reloadShown(page, team, list(page))
  await expect(cardTitles(page)).toHaveText([`Olivia Owner, ${PLACES}`])
  const second = await page.context().newPage()
  await openShown(second, team, listPath(team, '?by=person'), list(second))
  await expect(cardTitles(second)).toHaveText([`Olivia Owner, ${PLACES}`])

  // somebody else decides one, and the code gives in for another one: both leave the open pages
  const numberOf = async (question: string) => (await overviewOf(shop, 'all')).items.find((l) => l.question === question)!.number
  const basket = await numberOf(QUESTION)
  await clientOf(team, team.people[EDITOR]!).call('specs.differences.decide', { params: { orgId: team.orgId, projectId: shop.project.id, number: basket }, body: { answer: 'not_a_difference', reason: 'The night job is switched off.' } })
  for (const open of [page, second]) await expect(list(open)).toHaveAttribute('data-differences', String(PLACES - 1), { timeout: 15_000 })
  await shop.push({ 'shop/card.ts': 'export const TRIES_OF_A_CARD = 3\n' }, 'As the requirement says')
  for (const open of [page, second]) await expect(list(open)).toHaveAttribute('data-differences', String(PLACES - 2), { timeout: 60_000 })
  await second.close()
  await shown(page, 'decided').click()
  await expect(page).toHaveURL(/\?show=decided&by=person$/)
  await expect(line(page, QUESTION).locator('[data-line-became]')).toContainText(/It is not a difference\s*Eddie Editor/)
  await expect(line(page, QUESTION).locator('[data-line-opinion], [data-line-asked], [data-line-choose], [data-line-decide]')).toHaveCount(0)
  await shown(page, 'gone').click()
  await expect(line(page, RETRY_QUESTION).locator('[data-line-became]')).toContainText('Both say the same now')
  await expect(bar(page)).toHaveCount(0)
  await wellMade(page)
  // nobody else has any: what waits for others is one press away
  const eddie = team.people[EDITOR]!.page
  await openList(eddie, team, '?show=mine')
  await expect(eddie.locator('[data-differences-none="mine"]')).toContainText('Nothing waits for you.')
  await eddie.locator('[data-differences-none="mine"] a').click()
  await expect(cardTitles(eddie)).toHaveText(['Designs that are behind the code, 13'])

  // what was found this month, whatever became of it; a month without any; an address that says nothing
  const month = new Date().toISOString().slice(0, 7)
  await openList(page, team, `?found=${month}`)
  await expect(page.locator(`[data-differences-found="${month}"]`)).toContainText('Found in')
  await expect.poll(async () => (await overviewOf(shop, 'all')).items.length).toBe(PLACES)
  await openList(page, team, '?found=2020-01')
  await expect(page.locator('[data-differences-none]')).toContainText('No difference of this month is in this view.')
  await page.locator('[data-differences-found-clear]').click()
  await expect(cardTitles(page)).toHaveText(['Designs that are behind the code, 13'])
  await openList(page, team, '?show=nothing&by=colour&found=soon')
  await expect(cardTitles(page)).toHaveText(['Designs that are behind the code, 13'])

  // a question opens its difference, and Next goes on in the order of the list
  const order = await lines(page)
  await line(page, BEHIND[1]!.question).locator('[data-line-open]').click()
  await expect(page).toHaveURL(new RegExp(`/differences/${order[1]}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(BEHIND[1]!.question)
  await page.locator('[data-difference-go="after"]').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(BEHIND[2]!.question)
  await page.goBack()
  await page.goBack()
  await expect(list(page)).toBeVisible()
})

test('DFT-6: a Viewer reads the list and chooses nothing; somebody of another organisation reads nothing', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop } = await behind(browser, specsTeam, fakeGithub)
  const viewer = team.people[VIEWER]!.page
  await openList(viewer, team)
  await expect(cardTitles(viewer)).toHaveText(['Designs that are behind the code, 13', 'Requirements, 2'])
  await expect(viewer.locator('[data-line-choose], [data-choose-all], [data-choice-bar]')).toHaveCount(0)
  await expect(card(viewer, 'requirements').locator('[data-line-decide="open"]')).toHaveText(['Open', 'Open'])
  await expect(shown(viewer, 'mine')).toHaveAttribute('data-count', '0')
  await wellMade(viewer)
  const { items } = await overviewOf(shop)
  const refusedAs = (person: Page, orgId = team.orgId) =>
    clientOf(team, person).call('specs.differences.decideTogether', { params: { orgId, projectId: shop.project.id }, body: { answer: 'code_wrong', differences: items.map(({ number, version }) => ({ number, version })) } }).then(() => 'done', (e: { code?: string; status?: number }) => e.code ?? e.status)
  expect(await refusedAs(viewer)).toBe('forbidden')
  // somebody of another organisation: nothing says that it exists
  const outside = await signedInRequestContext('member@globex.test')
  const { csrfToken } = (await (await outside.request.get('/api/v1/me')).json()) as { csrfToken: string }
  for (const [method, path] of [['get', 'overview'], ['get', 'checks'], ['get', 'checks/cost'], ['post', 'decide-together'], ['post', 'checks'], ['post', 'checks/not-now']] as const) {
    const answer = await outside.request[method](`/api/v1/orgs/${team.orgId}/spec-projects/${shop.project.id}/differences/${path}`, method === 'post' ? { headers: { origin: new URL(viewer.url()).origin, 'x-csrf-token': csrfToken }, data: path === 'checks' ? { merges: true, pullRequests: true } : path === 'decide-together' ? { answer: 'code_wrong', differences: [{ number: 1, version: 1 }] } : {} } : {})
    expect([path, answer.status()]).toEqual([path, 404])
    expect(await answer.text()).not.toMatch(/basket|shop|checkout/i)
  }
  await outside.request.dispose()
  expect((await overviewOf(shop)).counts).toMatchObject({ waiting: PLACES, decided: 0 })
})

test('DFT-6: chosen with Space, Shift and the arrow keys, and said; requirements are counted apart and decided one by one', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, page } = await behind(browser, specsTeam, fakeGithub)
  await openList(page, team)
  const says = page.locator('[data-choice-said]')
  await expect(says).toHaveText('13 designs chosen')
  // none, then the first with Space, and with Shift all of them up to the fourth
  await bar(page).locator('[data-choice-none]').click()
  await expect(bar(page)).toHaveCount(0)
  await expect(says).toHaveText('Nothing is chosen.')
  const boxes = page.locator('[data-line-choose]')
  await boxes.first().focus()
  await page.keyboard.press('Space')
  await expect(says).toHaveText('1 design chosen')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect(boxes.nth(3)).toBeFocused()
  await page.keyboard.press('Shift+Space')
  await expect(says).toHaveText('4 designs chosen')
  expect(await page.locator('[data-line-choose]:checked').count()).toBe(4)
  // on to the first requirement: with Shift the nine that were not shown are in it too, and they are shown
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+Space')
  await expect(says).toHaveText('13 designs and 1 requirement chosen')
  await expect(card(page, 'designs').locator('[data-line]')).toHaveCount(13)
  await expect(line(page, QUESTION).getByRole('checkbox')).toBeFocused()
  // the bar never hides what has the focus
  expect(await page.evaluate(() => document.activeElement!.getBoundingClientRect().bottom <= (document.querySelector('[data-choice-bar]')?.getBoundingClientRect().top ?? innerHeight))).toBe(true)

  // two kinds: two buttons with their numbers, and why
  await box(page, RETRY_QUESTION).click()
  await expect(words(page)).toHaveText('13 designs and 2 requirements chosen')
  await expect(act(page, 'designs')).toHaveText('Bring 13 designs up to date')
  await expect(act(page, 'one-by-one')).toHaveText('Decide 2 requirements one by one')
  await expect(act(page, 'items')).toHaveText('Make items for all 15')
  await expect(bar(page).locator('[data-choice-apart]')).toHaveText('2 requirements are counted apart: people agreed to them, so they are never changed together with designs.')
  await wellMade(page)
  // only requirements: nothing changes them together
  await card(page, 'designs').locator('[data-choose-all="none"]').click()
  await expect(words(page)).toHaveText('2 requirements chosen')
  await expect(act(page, 'designs')).toHaveCount(0)
  // one by one, by keyboard: the first, then Next to the other one
  await act(page, 'one-by-one').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(QUESTION)
  await expect(page.locator('[data-difference-turn]')).toHaveText('Waits for you, 1 of 2')
  await page.locator('[data-difference-go="after"]').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(RETRY_QUESTION)
  await expect(page.locator('[data-difference-turn]')).toHaveText('Waits for you, 2 of 2')
})

test('DFT-6: the list is searched: what it finds, an answer only for what is seen, nothing found, a slow server, and the address', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop, page } = await behind(browser, specsTeam, fakeGithub)
  await openList(page, team)
  const field = (at: Page) => at.getByRole('searchbox', { name: 'Search the differences' })
  const matching = (at: Page) => at.locator('[data-differences-matching]')
  const questions = (at: Page) => at.locator('[data-line-open]')
  // the newest first: what pull request 214 brought was found after what 211 brought
  const of = (design: string) => BEHIND.filter((b) => b.design === design).sort((x, y) => y.pull - x.pull).map((b) => b.question)
  await expect(words(page)).toHaveText('13 designs chosen')
  await expect(matching(page)).toBeEmpty()

  // the document of two of them, in other capitals; the numbers of the project stay
  await field(page).fill('REPORTS ')
  await expect(matching(page)).toHaveText('2 found')
  await expect(questions(page)).toHaveText(of('Reports'))
  await expect(page).toHaveURL(/\/differences\?q=REPORTS$/)
  await expect(field(page)).toBeFocused()
  await expect(shown(page, 'waiting')).toHaveAttribute('data-count', String(PLACES))
  await expect(list(page)).toHaveAttribute('data-differences', String(PLACES))
  await wellMade(page)

  // an answer is for what is seen: one of the two, and the eleven that the search hides stay chosen
  await expect(words(page)).toHaveText('2 designs chosen')
  await box(page, BEHIND[12]!.question).click()
  await act(page, 'items').click()
  await asking(page).getByRole('button', { name: 'Make the item' }).click()
  await expect(said(page)).toContainText('1 item is made for the code.', { timeout: 20_000 })
  await expect(questions(page)).toHaveText([BEHIND[12]!.question])
  await expect(matching(page)).toHaveText('1 found')
  await field(page).fill('')
  await expect(words(page)).toHaveText('11 designs chosen')
  await expect(matching(page)).toBeEmpty()
  await expect(page).toHaveURL(/\/differences$/)
  expect((await overviewOf(shop)).counts).toMatchObject({ waiting: PLACES - 1, decided: 1 })

  // what the code says, its file, a requirement by its place in words, and a number
  const { items } = await overviewOf(shop)
  const payment = items.find((l) => l.question === BEHIND[2]!.question)!
  for (const [searched, finds] of [
    ['excel', [BEHIND[12]!.question]],
    ['mail-service.ts', [BEHIND[7]!.question]],
    ['refused again', [RETRY_QUESTION]],
    [`#${payment.number}`, [payment.question]],
  ] as const) {
    await field(page).fill(searched)
    await expect(questions(page)).toHaveText([...finds])
    await expect(matching(page)).toHaveText('1 found')
  }

  // one that is decided does not wait any more: nothing is found, and one press looks for it in all of them
  await field(page).fill('how old may')
  const nothing = page.locator('[data-nothing-found]')
  await expect(nothing.getByRole('status')).toHaveText('Nothing here has the words “how old may”.')
  await expect(bar(page)).toHaveCount(0)
  await wellMade(page)
  await nothing.getByRole('link', { name: 'Search in all of them, also the decided ones' }).click()
  await expect(questions(page)).toHaveText([BEHIND[11]!.question])
  await expect(line(page, BEHIND[11]!.question).locator('[data-line-became="code_wrong"]')).toBeVisible()
  await page.goBack()
  // signs of markup and of a pattern are only signs; one press shows everything again, and the person goes on in the search
  await field(page).fill('<b>100%</b>')
  await expect(nothing.getByRole('status')).toHaveText('Nothing here has the words “<b>100%</b>”.')
  await nothing.getByRole('button', { name: 'Clear the search' }).click()
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue('')
  // the view was opened again with a search in it: what the search hid is chosen as when the page opens
  await expect(words(page)).toHaveText('12 designs chosen')

  // Next goes through what was found, a second tab and a reload find the same, and Back comes to it
  await field(page).fill('search')
  await expect(questions(page)).toHaveText(of('Search'))
  const tab = await page.context().newPage()
  await tab.goto(page.url())
  await expect(field(tab)).toHaveValue('search')
  await expect(questions(tab)).toHaveText(of('Search'))
  await expect(words(tab)).toHaveText('2 designs chosen')
  await tab.close()
  await questions(page).first().click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(of('Search')[0]!)
  await expect(page.locator('[data-difference-turn]')).toHaveText('Waits for you, 1 of 2')
  await page.locator('[data-difference-go="after"]').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(of('Search')[1]!)
  await expect(page.locator('[data-difference-turn]')).toHaveText('Waits for you, 2 of 2')
  await openList(page, team, '?q=search')
  await reloadShown(page, team, list(page))
  await expect(questions(page)).toHaveText(of('Search'))

  // the server takes its time: no letter is lost, the lines stay until others come, and the last words win
  const OVERVIEW = /\/differences\/overview\?/
  let isFirst = true
  await page.route(OVERVIEW, async (route) => {
    const wait = isFirst ? 2_500 : 700
    isFirst = false
    await new Promise((done) => setTimeout(done, wait))
    await route.continue()
  })
  await field(page).fill('')
  await field(page).pressSequentially('stock', { delay: 450 })
  await expect(field(page)).toHaveValue('stock')
  await expect(questions(page).first()).toBeVisible()
  await expect(questions(page)).toHaveText(of('Stock'), { timeout: 15_000 })
  await holds(async () => [await field(page).inputValue(), await questions(page).allTextContents()], ['stock', of('Stock')], 3_000, 'the search')
  await page.unroute(OVERVIEW)
  // it cannot be read: it says so, and the box keeps what was typed
  await page.route(OVERVIEW, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Not now', requestId: 'r' } }) }))
  team.owner.consoleGuard.allow('503')
  await field(page).fill('stock held')
  await expect(page.getByRole('alert').first()).toBeVisible()
  await expect(field(page)).toHaveValue('stock held')
  await page.unroute(OVERVIEW)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(matching(page)).toHaveText('1 found')
  await expect(page.getByRole('alert')).toHaveCount(0)

  // a phone
  for (const [width, height] of [[390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    expect(await sideways(page), `${width} px`).toBeLessThanOrEqual(0)
    const { height: high, width: wide } = (await field(page).boundingBox())!
    expect(high).toBeGreaterThanOrEqual(44)
    expect(wide).toBeGreaterThan(width / 2)
    await wellMade(page)
  }
})

test('DFT-6: items for several: asked once, slow, pressed twice, refused, and by two people at the same moment', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop, page } = await behind(browser, specsTeam, fakeGithub)
  const itemsOf = async () => (await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: shop.project.id }, query: {} })).items
  await openList(page, team)
  const only = async (at: Page, ...questions: string[]) => {
    await bar(at).locator('[data-choice-none]').click()
    for (const question of questions) await box(at, question).click()
  }
  await only(page, BEHIND[0]!.question, BEHIND[1]!.question, QUESTION)
  await act(page, 'items').click()
  await expect(asking(page)).toContainText('Make 3 items for the code?')
  await wellMade(page)
  await page.keyboard.press('Escape')
  await expect(asking(page)).toHaveCount(0)
  await expect(act(page, 'items')).toBeFocused()
  expect(await itemsOf()).toEqual([])

  // the answer takes three seconds: it says that it works, and a second press does nothing
  const sent = await slowly(page, TOGETHER, 3_000)
  await act(page, 'items').click()
  const yes = asking(page).getByRole('button', { name: 'Make 3 items' })
  await yes.dblclick()
  await expect(asking(page)).toContainText('Making the items…')
  await expect(said(page)).toBeVisible({ timeout: 20_000 })
  await expect(said(page)).toBeFocused()
  await expect(said(page)).toContainText('3 items are made for the code.')
  expect(sent.times()).toBe(1)
  await page.unroute(TOGETHER)
  await expect(list(page)).toHaveAttribute('data-differences', String(PLACES - 3))
  await expect.poll(async () => (await itemsOf()).length).toBe(3)
  await wellMade(page)
  await said(page).locator('[data-said-link]').click()
  await expect(page.locator('[data-line-became="code_wrong"]')).toHaveCount(3)
  await expect(page.locator('[data-line-item]')).toHaveText([/^SHOP-\d$/, /^SHOP-\d$/, /^SHOP-\d$/])
  await page.goBack()

  // the server cannot: the bar says why, the choice is still there, and the same press works afterwards
  await expect(card(page, 'designs')).toBeVisible()
  await only(page, BEHIND[2]!.question)
  await page.route(TOGETHER, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Not now', requestId: 'r' } }) }))
  team.owner.consoleGuard.allow('503')
  await act(page, 'items').click()
  await asking(page).getByRole('button', { name: 'Make the item' }).click()
  await expect(bar(page).getByRole('alert')).toBeVisible()
  await expect(words(page)).toHaveText('1 design chosen')
  await wellMade(page)
  await page.unroute(TOGETHER)

  // two people press the same at the same moment: it is made once, and both read that it is made
  const eddie = team.people[EDITOR]!.page
  await eddie.setViewportSize({ width: 1440, height: 900 })
  await openList(eddie, team)
  await only(eddie, BEHIND[2]!.question)
  const press = async (at: Page) => {
    await act(at, 'items').click()
    await asking(at).getByRole('button', { name: /^Make (the item|2 items)$/ }).click()
  }
  for (const at of [page, eddie]) await slowly(at, TOGETHER, 1_500)
  await Promise.all([press(page), press(eddie)])
  for (const at of [page, eddie]) await expect(said(at)).toContainText('1 item is made for the code.', { timeout: 20_000 })
  expect(await itemsOf()).toHaveLength(4)
  // one of two is answered in another way while the answer is on its way: that one stays as it is, and it says who was faster
  const { number: faster } = (await overviewOf(shop)).items.find((l) => l.question === BEHIND[4]!.question)!
  await box(eddie, BEHIND[3]!.question).click()
  await box(eddie, BEHIND[4]!.question).click()
  await eddie.unroute(TOGETHER)
  await eddie.route(TOGETHER, async (route) => {
    await decideDifference(shop, { answer: 'not_a_difference', reason: 'The picture of the design is old.' }, faster)
    await route.continue()
  })
  await press(eddie)
  await expect(said(eddie)).toContainText('1 item is made for the code.', { timeout: 20_000 })
  await expect(said(eddie).locator('[data-said-left]')).toHaveText('1 was already answered by Olivia Owner.')
  await wellMade(eddie)
  expect(await itemsOf()).toHaveLength(5)
  for (const open of [page, eddie]) await expect(list(open)).toHaveAttribute('data-differences', String(PLACES - 6), { timeout: 15_000 })
  // without an agent nothing is decided, and it says so
  team.owner.consoleGuard.allow('409')
  await page.unroute(TOGETHER)
  await box(page, BEHIND[5]!.question).click()
  await act(page, 'designs').click()
  await expect(bar(page).getByRole('alert')).toBeVisible({ timeout: 20_000 })
  expect((await overviewOf(shop)).counts).toMatchObject({ waiting: PLACES - 6, decided: 6 })
})

test('DFT-6: the list on a phone: nothing scrolls sideways, and every button is large enough for a thumb', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, page } = await behind(browser, specsTeam, fakeGithub)
  for (const [width, height] of [[390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    await openList(page, team)
    await box(page, QUESTION).click()
    await expect(words(page)).toHaveText('13 designs and 1 requirement chosen')
    expect(await sideways(page), `${width} px`).toBeLessThanOrEqual(0)
    for (const control of await list(page).locator(':is(button, a[data-line-decide], a[data-differences-show], select):visible').all()) expect((await control.boundingBox())!.height, await control.innerText()).toBeGreaterThanOrEqual(44)
    for (const label of await page.locator('[data-line] label:visible').all()) {
      const { width: w, height: h } = (await label.boundingBox())!
      expect(Math.min(w, h)).toBeGreaterThanOrEqual(44)
    }
    // the last line can be read above the bar
    await card(page, 'requirements').locator('[data-line]').last().scrollIntoViewIfNeeded()
    await pageScroller(page).evaluate((scroller) => scroller.scrollTo({ top: scroller.scrollHeight }))
    const [last, dock] = [await card(page, 'requirements').boundingBox(), await bar(page).boundingBox()]
    expect(last!.y + last!.height, `${width} px`).toBeLessThanOrEqual(dock!.y + 1)
    await wellMade(page)
  }
})

test('DFT-6: when a check looked and nothing waits, the list says so; a new one comes to the open page', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop, page } = await behind(browser, specsTeam, fakeGithub)
  const { items } = await overviewOf(shop)
  for (const { number } of items) await decideDifference(shop, { answer: 'not_a_difference', reason: 'Both mean the same.' }, number)
  await openList(page, team)
  // the last check was that of a pull request, which reads only what that one changes
  await expect(page.locator('[data-differences-of-pull]')).toHaveText(new RegExp(`^No difference is open\\. Checked today at \\d{1,2}:\\d{2}.* on ${shop.commit.slice(0, 7)}.*That was the check of pull request \\d+\\.`))
  await wellMade(page)
  // a check after a merge reads the documents: once nothing of it is open either, both say the same
  await shop.push({ 'shop/shelves.ts': 'export const SHELVES = 4\n' }, 'The shelves of the shop')
  await found(shop, [{ question: 'How many shelves are there?', passages: [{ documentId: shop.design, anchor: 'Overview', says: 'The baskets are in one table.', value: 'one shelf' }], code: [{ path: 'shop/shelves.ts', text: 'export const SHELVES = 4\n', line: 'export const SHELVES = 4', value: '4 shelves' }] }])
  await decideDifference(shop, { answer: 'not_a_difference', reason: 'Shelves are no tables.' }, PLACES + 1)
  await openList(page, team)
  await expect(page.locator('[data-differences-same]')).toHaveText(new RegExp(`^Code and documents say the same\\. Checked today at \\d{1,2}:\\d{2}.* on ${shop.commit.slice(0, 7)}`))
  await wellMade(page)
  await expect(page.locator('[data-differences-line]')).toHaveCount(0)
  const COPIES = 'export const TABLES = 2\n'
  await shop.push({ 'shop/copies.ts': COPIES }, 'A copy of every basket')
  await found(shop, [{ question: 'In how many tables are the baskets?', passages: [{ documentId: shop.design, anchor: 'Overview', says: 'The baskets are in one table.', value: 'one table' }], code: [{ path: 'shop/copies.ts', text: COPIES, line: 'export const TABLES = 2', value: '2 tables' }], opinion: { side: 'code' } }])
  await expect(cardTitles(page)).toHaveText(['Designs that are behind the code, 1'], { timeout: 30_000 })
  // it came while the page was open: nobody chose it
  await expect(bar(page)).toHaveCount(0)
  // the code is wrong, and says it still: nothing waits for a decision, and they are not the same
  await decideDifference(shop, { answer: 'code_wrong' }, PLACES + 2)
  await expect(page.locator('[data-differences-to-put-right="1"]')).toContainText('Nothing waits for a decision. 1 is decided, and the change is still to come.', { timeout: 15_000 })
  await expect(page.locator('[data-differences-same]')).toHaveCount(0)
  await wellMade(page)
})

test.describe('DFT-6 with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  const withAgent = async (browser: Browser, build: SpecsTeamBuilder, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel, without: Parameters<typeof upToDate>[0] = []) => {
    const model = await scriptedModel(upToDate(without), { reply: 'ok' })
    const all = await behind(browser, build, fakeGithub)
    // runner containers coming and going make Chromium fail requests in flight
    for (const person of [all.team.owner, ...Object.values(all.team.people)]) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(all.team, model)
    return all
  }
  const job = (page: Page) => page.locator('[data-differences-job]')
  const dock = (page: Page) => page.locator('[data-review-dock]')

  test('thirteen designs with one press and one review, each as a suggestion; then nothing of them is left', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
    test.setTimeout(900_000)
    const { team, shop, page } = await withAgent(browser, specsTeam, fakeGithub, scriptedModel)
    await openList(page, team)
    const sent = await slowly(page, TOGETHER, 1_000)
    await expect(act(page, 'designs')).toHaveText('Bring them up to date')
    // the one press; the second of a double press does nothing
    await act(page, 'designs').dblclick()
    await expect(job(page)).toHaveAttribute('data-differences-job', 'writing', { timeout: 20_000 })
    expect(sent.times()).toBe(1)
    await expect(job(page).getByRole('heading')).toHaveText('13 designs are being brought up to date')
    await expect(cardTitles(page)).toHaveText(['Requirements, 2'])
    await wellMade(page)
    await expect(job(page)).toHaveAttribute('data-differences-job', 'waiting', { timeout: 420_000 })
    await expect(job(page).getByRole('heading')).toHaveText('The changes for 13 designs are ready')
    await expect(job(page)).toContainText('13 changes wait in 9 documents. They count once somebody accepts them.')
    await wellMade(page)
    // nothing changed by itself: each design still says the old thing, with its suggestions
    const client = clientOf(team)
    const pending = async () => (await Promise.all(Object.values(shop.designs).map(async (documentId) => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items))).flat()
    expect(await pending()).toHaveLength(13)

    // one review through all nine documents, with the bar; it leads back to the list at the end
    await job(page).locator('[data-job-review]').click()
    await expect(page).toHaveURL(/[?&]job=/)
    for (let at = 1; at <= 9; at++) {
      await expect(dock(page).locator('[data-dock-place]')).toHaveText(`Document ${at} of 9`, { timeout: 30_000 })
      if (at === 1) await wellMade(page)
      await dock(page).locator('[data-dock-accept-all]').click()
      await expect(dock(page).locator('[data-dock-all-decided]')).toBeVisible({ timeout: 20_000 })
      if (at < 9) await dock(page).locator('[data-dock-next-document]').click()
    }
    // the bar is done when the changes left the text, a moment before the last answer is stored
    await expect.poll(async () => (await pending()).length, { timeout: 20_000 }).toBe(0)
    await dock(page).locator('[data-dock-back]').click()
    await expect(list(page)).toHaveAttribute('data-differences', '2', { timeout: 60_000 })
    await expect(job(page)).toHaveCount(0, { timeout: 60_000 })
    // one whose new words come to no value ("on the server") has ended a minute after its suggestion was accepted
    await expect.poll(async () => (await overviewOf(shop, 'all')).items.filter((l) => l.group === 'designs').map((l) => l.state), { timeout: 180_000 }).toEqual(Array.from({ length: 13 }, () => 'gone'))
    await expect(cardTitles(page)).toHaveText(['Requirements, 2'])
  })

  test('two of thirteen that the agent could not change are open again with the reason; the other eleven are there', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
    test.setTimeout(900_000)
    const without = [BEHIND[2]!, BEHIND[8]!]
    const { team, page } = await withAgent(browser, specsTeam, fakeGithub, scriptedModel, without)
    await openList(page, team)
    await act(page, 'designs').click()
    await expect(job(page)).toHaveAttribute('data-differences-job', 'waiting', { timeout: 420_000 })
    await expect(job(page).getByRole('heading')).toHaveText('The changes for 11 designs are ready')
    await expect(cardTitles(page)).toHaveText(['Designs that are behind the code, 2', 'Requirements, 2'], { timeout: 30_000 })
    for (const { question } of without) await expect(line(page, question).locator('[data-line-problem]')).toContainText('The agent could not change this one.')
    // they need a look first, so nobody chose them
    await expect(bar(page)).toHaveCount(0)
    await wellMade(page)
  })
})
