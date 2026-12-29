/**
 * DFT-5 on the local stack: who is asked about a difference between code and documents, and who is asked too when nobody answers. The days
 * go by with `remindAt`, which does what the hourly job would do then; everything else is what people press.
 *
 * - **Looks after this** at the name of a page: whom the rule finds, choosing somebody, nobody in particular, who may not, a feature and a
 *   design page, and nothing of it without the new screens.
 * - The page of a difference: who is asked and why, who comes next, giving it to somebody with a line, who was asked too, their message, and
 *   that it waits for nobody after the answer.
 * - The project's settings: the days, switched off, wrong numbers, the time zone, two people at once, who only reads.
 * - A personal space, where nobody else is.
 * - A phone, a narrow window, 200 %, both themes, keyboard alone, and names that are long.
 */
import type { Browser, Page } from '@playwright/test'
import type { Difference } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { platformClient } from '../support/platform.ts'
import { BASKET_JOB, basketDifference, basketJob, basketShop, differenceOf, found, remindAt, waitingFor, type BasketShop } from './support/differences.ts'
import { openFacts } from './support/facts.ts'
import { openDocument } from './support/spec-editor.ts'
import { clientOf, expect, openInbox, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const MEMBER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const TEAM = [
  { email: EDITOR, orgRole: 'editor' },
  { email: MEMBER, orgRole: 'editor' },
  { email: VIEWER, orgRole: 'viewer' },
] as const
const ROLES = { [EDITOR]: 'editor', [MEMBER]: 'editor', [VIEWER]: 'viewer' } as const
const DAY = 86_400_000

const soon = (timeout = 30_000) => ({ timeout, intervals: [100, 250, 500] })
const openDifference = (page: Page, team: SpecsTeam, shop: BasketShop) => openShown(page, team, `${specsPaths.project(team.orgSlug, shop.project.key)}/differences/1`, page.locator('[data-difference-sides]').first())
const turn = (page: Page) => page.locator('[data-difference-turn]')
const first = (page: Page) => page.locator('[data-difference-responsible]')
const comes = (page: Page) => page.locator('[data-difference-asked-next]')
const askedToo = (page: Page) => page.locator('[data-difference-asked-too]')
const given = (page: Page) => page.locator('[data-difference-given]')
const line = (page: Page) => page.locator('[data-looks-after]')
const change = (page: Page) => page.locator('[data-looks-after-change]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

/** Types the first letters of a name into the open form and takes the person. */
async function pick(page: Page, letters: string, name: string): Promise<void> {
  await page.locator('[data-difference-person-form] [data-person-input]').fill(letters)
  await page.locator('[data-person-option]').filter({ hasText: name }).click()
}

async function shopOf(browser: Browser, build: SpecsTeamBuilder, fakeGithub: FakeGithubHelpers, isNew = true) {
  const team = await build(browser, [...TEAM])
  await setNewScreens(team, isNew)
  const shop = await basketShop(team, fakeGithub, ROLES)
  return { team, shop, olivia: team.owner.page, eddie: team.people[EDITOR]!.page, mia: team.people[MEMBER]!.page, victor: team.people[VIEWER]!.page }
}
const handTo = (shop: BasketShop, number: number, email: string) =>
  clientOf(shop.team).call('specs.differences.handOver', { params: { orgId: shop.team.orgId, projectId: shop.project.id, number: String(number) }, body: { userId: userIdOf(shop.team, email) } })
const chosen = (shop: BasketShop, documentId: string, email: string | null) =>
  clientOf(shop.team).call('specs.differences.lookAfter', { params: { orgId: shop.team.orgId, documentId }, body: { userId: email && userIdOf(shop.team, email) } })

test('DFT-5: who looks after a page is asked first and says who is next; given on with a line, asked too when nobody answers, and nobody after the answer', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop, olivia, eddie, mia, victor } = await shopOf(browser, specsTeam, fakeGithub)
  for (const page of [olivia, eddie, mia, victor]) await page.setViewportSize({ width: 1440, height: 900 })

  // at the name of the page: nobody was chosen and nobody agreed to it, so it is who made it
  await openDocument(olivia, team, shop, 'requirements')
  await expect(line(olivia)).toContainText('Looks after this: you, made this page on')
  // Escape leaves it as it was
  await change(olivia).press('Enter')
  await expect(olivia.locator('[data-person-input]')).toBeFocused()
  await olivia.keyboard.press('Escape')
  await expect(olivia.locator('[data-looks-after-form]')).toHaveCount(0)
  await expect(change(olivia)).toBeFocused()
  // somebody is chosen
  await change(olivia).click()
  await olivia.locator('[data-difference-person-send]').click()
  await expect(olivia.locator('[data-looks-after-form]')).toContainText('Choose a person.')
  await pick(olivia, 'Edd', 'Eddie Editor')
  await expect(olivia.locator('[data-difference-person-send]')).toHaveText('Eddie Editor looks after it')
  await expectNoSeriousViolations(olivia)
  await olivia.locator('[data-difference-person-send]').click()
  await expect(line(olivia)).toContainText('Looks after this: Eddie Editor, chosen by you on')
  await expect(change(olivia)).toBeFocused()
  await expect(line(olivia).getByRole('status')).toHaveText('Eddie Editor looks after this now.')
  // the design is another page of the same spec: who may only read sees the same person, and no way to change it
  await openDocument(victor, team, shop, 'design')
  await expect(line(victor)).toContainText('Looks after this: Eddie Editor, chosen by Olivia Owner on')
  await expect(change(victor)).toHaveCount(0)

  // a check finds a difference: Eddie is asked, with the reason
  await found(shop, [basketDifference(shop)])
  await openDifference(olivia, team, shop)
  await expect(first(olivia)).toHaveText('Eddie Editor is asked first, because they look after “Saved basket”.')
  await expect(comes(olivia)).toHaveText('After 3 working days without an answer, you are asked too.')
  await expect(turn(olivia)).toHaveText('Waits for Eddie Editor, 1 of 1')
  await openDifference(eddie, team, shop)
  await expect(first(eddie)).toHaveText('You are asked first, because you look after “Saved basket”.')
  await expect(comes(eddie)).toHaveText('After 3 working days without an answer, Olivia Owner is asked too.')
  await expect(turn(eddie)).toHaveText('Waits for you, 1 of 1')
  expect([await waitingFor(shop, eddie), await waitingFor(shop, mia), await waitingFor(shop, olivia)]).toEqual([1, 0, 0])
  // the line stands directly under what the agent thinks, as in the target picture
  const [opinion, clock] = [(await eddie.locator('[data-difference-opinion]').boundingBox())!, (await comes(eddie).boundingBox())!]
  expect(clock.y - (opinion.y + opinion.height)).toBeLessThan(20)
  expect(Math.abs(clock.x - opinion.x)).toBeLessThan(4)

  // Eddie asks Mia instead, with a line: it is on her list at once, and no longer on his
  await openDifference(mia, team, shop)
  await eddie.locator('[data-difference-way="handOver"]').click()
  const form = eddie.locator('[data-difference-hand-over]')
  await expect(form.locator('[data-difference-person-send]')).toHaveText('Ask them instead')
  // a Viewer cannot be asked, and it says why they are not there
  await form.locator('[data-person-input]').fill('Vic')
  await expect(form.locator('[data-person-matches]')).toHaveText('Nobody who can answer in this project has this name. A Viewer, a Commenter or a guest cannot be asked.')
  await expect(eddie.locator('[data-person-option]')).toHaveCount(0)
  await pick(eddie, 'Mia', 'Mia Member')
  await form.getByLabel('A line for them (optional)').fill('You talked to customer service.\nWhat did they say?')
  await expect(form.locator('[data-difference-person-send]')).toHaveText('Ask Mia Member instead')
  await expectNoSeriousViolations(eddie)
  await form.locator('[data-difference-person-send]').click()
  await expect(given(eddie)).toContainText(/^You asked Mia Member instead \(/)
  await expect(given(eddie)).toBeFocused()
  await expect(form).toHaveCount(0)
  await expect(turn(eddie)).toHaveText('Waits for Mia Member, 1 of 1')
  await expect(comes(eddie)).toHaveText('After 3 working days without an answer, you are asked too.')
  await expect(given(mia)).toContainText(/^Eddie Editor asked you instead \(/, soon())
  await expect(given(mia).locator('blockquote')).toHaveText('You talked to customer service.\nWhat did they say?')
  await expect(turn(mia)).toHaveText('Waits for you, 1 of 1')
  expect([await waitingFor(shop, eddie), await waitingFor(shop, mia)]).toEqual([0, 1])
  await expectNoSeriousViolations(mia)

  // nobody answers for some working days: Eddie is asked too, and has a message that leads here. Mia still has it
  expect(await remindAt(shop, new Date(Date.now() + 6 * DAY))).toMatchObject({ asked: 1 })
  await expect(askedToo(eddie)).toHaveText(/^Nobody answered, so you are asked too since .+\.$/, soon())
  await expect(askedToo(mia)).toHaveText(/^Nobody answered, so Eddie Editor is asked too since .+\.$/)
  await expect(comes(mia)).toHaveText('After 7 working days without an answer, the Owners and Admins of the project are asked too.')
  expect([await waitingFor(shop, eddie), await waitingFor(shop, mia), await waitingFor(shop, olivia)]).toEqual([1, 1, 0])
  await openInbox(eddie, team)
  await expect(eddie.getByText('SHOP: code and documents say different things in 1 place')).toBeVisible()
  await eddie.getByRole('link', { name: 'You were asked which is right: the code or the document' }).click()
  await expect(eddie.locator('[data-difference-page]')).toBeVisible()
  await expect(eddie).toHaveURL(/\/specs\/SHOP\/differences\/1$/)

  // and then the Admins, with nobody left after them
  expect(await remindAt(shop, new Date(Date.now() + 20 * DAY))).toMatchObject({ asked: 1 })
  await expect(askedToo(olivia)).toHaveText([/^Nobody answered, so Eddie Editor is asked too since/, /^Nobody answered, so the Owners and Admins of the project are asked too since .+: you\.$/], soon())
  await expect(comes(olivia)).toHaveCount(0)
  await expect(turn(olivia)).toHaveText('Waits for you, 1 of 1')
  expect(await remindAt(shop, new Date(Date.now() + 21 * DAY))).toMatchObject({ asked: 0, told: 0 })

  // one of them answers: it waits for nobody any more
  await eddie.locator('[data-difference-press="code_wrong"]').click()
  for (const page of [olivia, mia, victor]) {
    if (page === victor) await openDifference(page, team, shop)
    await expect(page.locator('[data-difference-result]')).toContainText('Eddie Editor decided this on', soon())
    await expect(page.locator('[data-difference-who]')).toHaveCount(0)
    await expect(given(page)).toHaveCount(0)
  }
  expect(await Promise.all([olivia, eddie, mia].map((page) => waitingFor(shop, page)))).toEqual([0, 0, 0])
})

test('DFT-5: nobody in particular looks after a page, a choice of somebody else while the page is open, a refusal, features and designs, and the old screens', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, shop, olivia, eddie } = await shopOf(browser, specsTeam, fakeGithub)
  await openDocument(eddie, team, shop, 'requirements')
  await expect(line(eddie)).toContainText('Looks after this: Olivia Owner, made this page on')
  // chosen by somebody else meanwhile: the open page follows
  await chosen(shop, shop.requirements, MEMBER)
  await expect(line(eddie)).toContainText('Looks after this: Mia Member, chosen by Olivia Owner on', soon())
  await change(eddie).click()
  await eddie.locator('[data-looks-after-nobody]').click()
  await expect(line(eddie)).toContainText('Looks after this: Olivia Owner, made this page on')
  await expect(line(eddie).getByRole('status')).toHaveText('Nobody is chosen any more.')

  // the server cannot do it, and then whom they chose may not answer any more: it says so, nothing is changed, and the form stays
  team.people[EDITOR]!.consoleGuard.allow(/status of (500|400)/)
  await change(eddie).click()
  await expect(eddie.locator('[data-looks-after-nobody]')).toHaveCount(0)
  await pick(eddie, 'Mia', 'Mia Member')
  const put = /\/looked-after$/
  await eddie.route(put, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up' } }) }) : route.continue()))
  await eddie.locator('[data-difference-person-send]').click()
  await expect(eddie.locator('.web-request-error')).toBeVisible()
  await expect(eddie.locator('[data-looks-after-form]')).toBeVisible()
  await eddie.unroute(put)
  await clientOf(team).call('specs.members.put', { params: { orgId: team.orgId, projectId: shop.project.id, userId: userIdOf(team, MEMBER) }, body: { role: 'viewer' } })
  await eddie.locator('[data-difference-person-send]').click()
  await expect(line(eddie).getByRole('alert')).toBeVisible()
  await expect(line(eddie)).toContainText('Looks after this: Olivia Owner')
  await expectNoSeriousViolations(eddie)

  // a feature and a design page have one too; a page of the product has not
  const params = { orgId: team.orgId, projectId: shop.project.id }
  await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'baskets', title: 'Baskets' } })
  await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'shop', title: 'The shop as a whole', scope: 'overview' } })
  await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'steering', name: 'words', title: 'Our words' } })
  const project = specsPaths.project(team.orgSlug, shop.project.key)
  for (const [path, says] of [[`${project}/features/baskets`, 'than this feature'], [`${project}/design/shop`, 'than this design']] as const) {
    await openShown(olivia, team, path, olivia.locator('[data-editor-ready="true"]'))
    await expect(olivia.locator('[data-fact="person"]')).toHaveText('You look after it')
    await openFacts(olivia)
    await expect(line(olivia)).toContainText('you, made this page on')
    await change(olivia).click()
    await expect(olivia.locator('[data-looks-after-form]')).toContainText(says)
    await pick(olivia, 'Edd', 'Eddie Editor')
    await olivia.locator('[data-difference-person-send]').click()
    await expect(line(olivia)).toContainText('Eddie Editor, chosen by you on')
    await expect(olivia.locator('[data-fact="person"]')).toHaveText('Eddie Editor looks after it')
    await expectNoSeriousViolations(olivia)
  }
  await openShown(olivia, team, `${project}/product/words`, olivia.locator('[data-project-doc="words"]'))
  await expect(line(olivia)).toHaveCount(0)

  // without the new screens nothing of it stands there
  await setNewScreens(team, false)
  await openDocument(olivia, team, shop, 'requirements')
  await expect(line(olivia)).toHaveCount(0)
  await openShown(olivia, team, `${project}/features/baskets`, olivia.locator('[data-project-doc="baskets"]'))
  await expect(line(olivia)).toHaveCount(0)
})

for (const isNew of [true, false]) {
  test(`DFT-5: the days until others are asked too are settings of the project${isNew ? '' : ', without the new screens'}`, async ({ browser, specsTeam, fakeGithub }) => {
    test.setTimeout(240_000)
    const { team, shop, olivia, eddie } = await shopOf(browser, specsTeam, fakeGithub, isNew)
    await chosen(shop, shop.requirements, EDITOR)
    await found(shop, [basketDifference(shop)])
    const path = specsPaths.settings(team.orgSlug, shop.project.key, 'drift-checks')
    const form = (page: Page) => page.locator('[data-drift-nobody-answers]')
    const days = (step: 'second' | 'admins') => olivia.locator(`[data-drift-days="${step}"]`)
    const save = olivia.locator('[data-drift-days-save]')
    const next = async () => (await differenceOf(shop)).next && { after: (await differenceOf(shop)).next!.afterDays, who: (await differenceOf(shop)).next!.person?.name ?? 'admins' }
    expect(await next()).toEqual({ after: 3, who: 'Olivia Owner' })

    await openShown(olivia, team, path, form(olivia))
    await expect(days('second')).toHaveValue('3')
    await expect(days('admins')).toHaveValue('7')
    await expect(save).toBeDisabled()
    // a number that nobody can mean says so and is not sent
    for (const wrong of ['0', '31', '']) {
      await days('second').fill(wrong)
      await expect(form(olivia)).toContainText('Enter a whole number from 1 to 30.')
      await expect(save).toBeDisabled()
    }
    await expectNoSeriousViolations(olivia)
    // with the keyboard alone: the number, the zone with its letters, and Enter
    await days('second').fill('1')
    await olivia.locator('[data-drift-zone]').focus()
    await olivia.keyboard.type('Europe/Ber')
    await expect(olivia.locator('[data-drift-zone]')).toHaveValue('Europe/Berlin')
    await days('second').press('Enter')
    await expect(form(olivia).getByText('Saved.')).toBeVisible()
    await expect(save).toBeDisabled()
    // whom the checks are attributed to is not changed by it
    const settings = () => clientOf(team).call('specs.drift.settings', { params: { orgId: team.orgId, projectId: shop.project.id } })
    expect(await settings()).toMatchObject({ secondAfterDays: 1, adminsAfterDays: 7, timeZone: 'Europe/Berlin', responsible: { userId: team.owner.userId } })
    expect(await next()).toEqual({ after: 1, who: 'Olivia Owner' })

    // two people at once: each keeps what they changed
    await clientOf(team).call('specs.drift.updateSettings', { params: { orgId: team.orgId, projectId: shop.project.id }, body: { timeZone: 'Asia/Kolkata' } })
    await olivia.locator('[data-drift-ask="second"]').uncheck()
    await expect(days('second')).toHaveCount(0)
    await olivia.locator('[data-drift-ask="admins"]').uncheck()
    await save.click()
    await expect(form(olivia).getByText('Saved.')).toBeVisible()
    await expect(olivia.locator('[data-drift-zone]')).toHaveValue('Asia/Kolkata')
    expect(await settings()).toMatchObject({ secondAfterDays: null, adminsAfterDays: null, timeZone: 'Asia/Kolkata' })
    expect(await next()).toBeNull()
    // nobody is asked too, however long it waits
    expect(await remindAt(shop, new Date(Date.now() + 30 * DAY))).toMatchObject({ asked: 0 })
    await reloadShown(olivia, team, form(olivia))
    await expect(olivia.locator('[data-drift-ask="second"]')).not.toBeChecked()

    // an Editor reads them
    await openShown(eddie, team, path, form(eddie))
    await expect(form(eddie)).toHaveAttribute('data-drift-nobody-answers', 'read')
    await expect(eddie.locator('[data-drift-days-save]')).toHaveCount(0)
    for (const field of await form(eddie).locator('input, select').all()) await expect(field).toBeDisabled()
    // on a phone
    await olivia.setViewportSize({ width: 390, height: 844 })
    expect(await sideways(olivia)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(olivia)
  })
}

test('DFT-5: in a personal space there is nobody else to choose or to ask', async ({ page, consoleGuard, signInNew, fakeGithub }) => {
  test.setTimeout(240_000)
  const email = `dft5-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`
  await signInNew(page, email, '/welcome')
  const me = platformClient(page.request)
  const { org } = await me.call('me.personalSpace.create', {})
  const { user } = await me.call('me.get', {})
  const team: SpecsTeam = { org: { ...org, owner: { email, userId: user.id } }, orgId: org.id, orgSlug: org.slug, owner: { email, userId: user.id, page, request: page.request, consoleGuard }, people: {} }
  await setNewScreens(team, true)
  const shop = await basketShop(team, fakeGithub)
  await found(shop, [basketDifference(shop)])
  await openDocument(page, team, shop, 'requirements')
  await expect(line(page)).toHaveCount(0)
  await openDifference(page, team, shop)
  await expect(turn(page)).toHaveText('Waits for you, 1 of 1')
  await expect(first(page)).toHaveText('You are asked first, because the drift checks of this project run in your name.')
  await expect(comes(page)).toHaveCount(0)
  await expect(page.locator('[data-difference-way="not"]')).toBeVisible()
  await expect(page.locator('[data-difference-way="handOver"]')).toHaveCount(0)
  expect(await remindAt(shop, new Date(Date.now() + 30 * DAY))).toMatchObject({ asked: 0 })
  await openShown(page, team, specsPaths.settings(team.orgSlug, shop.project.key, 'drift-checks'), page.locator('[data-drift-settings]'))
  await expect(page.locator('[data-drift-nobody-answers]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
})

test('DFT-5: on a phone, in a narrow window, enlarged, in the dark and with the keyboard alone; long names stay inside', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const { team, shop, olivia: page } = await shopOf(browser, specsTeam, fakeGithub)
  await found(shop, [basketDifference(shop)])
  const long = 'Maximiliane-Theodora von Hohenlohe-Schillingsfürst-Bartenstein (Customer service)'
  const get = /\/api\/.*\/differences\/1$/
  await page.route(get, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as Difference
    const at = new Date().toISOString()
    const somebody = (n: number, name: string) => ({ person: { userId: `00000000-0000-4000-8000-0000000000${10 + n}`, name }, at })
    const askedToo: Difference['askedToo'] = [{ ...somebody(1, long), why: 'deputy' }, ...Array.from({ length: 9 }, (_, i) => ({ ...somebody(i + 2, `${long} ${i + 1}`), why: 'admin' as const }))]
    await route.fulfill({ response: answer, json: { ...body, askedToo, next: { person: { userId: askedToo[0]!.person.userId, name: long }, afterDays: 3, at }, responsible: { ...body.responsible!, why: 'person', by: { userId: null, name: null }, at, words: 'x'.repeat(400), document: null } } })
  })
  for (const [width, height] of [[390, 844], [320, 640], [720, 450]] as const) {
    await page.setViewportSize({ width, height })
    await openDifference(page, team, shop)
    await expect(askedToo(page)).toHaveCount(2)
    await expect(askedToo(page).nth(0)).toContainText(`so ${long} is asked too since`)
    await expect(askedToo(page).nth(0)).toContainText('as your deputy.')
    await expect(askedToo(page).nth(1)).toContainText(`${long} 1, ${long} 2, ${long} 3, and 6 more.`)
    expect([width, await sideways(page)]).toEqual([width, 0])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
  }
  await page.unroute(get)

  // giving it on with the keyboard alone, at the smallest width
  await page.setViewportSize({ width: 320, height: 640 })
  await openDifference(page, team, shop)
  await expect(first(page)).toHaveText('You are asked first, because the drift checks of this project run in your name.')
  await page.locator('[data-difference-way="handOver"]').press('Enter')
  await page.keyboard.type('Edd')
  await expect(page.locator('[data-person-option]')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.type('Please')
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-difference-person-send]')).toBeFocused()
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await page.keyboard.press('Enter')
  await expect(given(page)).toBeFocused()
  await expect(given(page)).toContainText('You asked Eddie Editor instead')
  expect((await differenceOf(shop)).responsible).toMatchObject({ name: 'Eddie Editor', why: 'person', words: 'Please' })

  // who looks after a page, on the phone
  await page.setViewportSize({ width: 320, height: 640 })
  await openDocument(page, team, shop, 'requirements')
  await expect(line(page)).toContainText('Looks after this: you')
  await change(page).click()
  await expect(page.locator('[data-looks-after-form]')).toBeVisible()
  expect(await sideways(page)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
})

test('QAL-2: the page names who changed the program and with which words, and a second difference of the day is one new message under the open bell', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...TEAM])
  const shop = await basketShop(team, fakeGithub, ROLES)
  const [page, eddie] = [team.owner.page, team.people[EDITOR]!.page]
  await found(shop, [basketDifference(shop), basketDifference(shop, { question: 'Is a basket deleted by day or by hour?', code: [{ path: BASKET_JOB, text: basketJob(60), line: basketJob(60).split('\n')[7]!, value: 'by day' }] })])

  // nobody opened a pull request: the commit says who and why
  await openDifference(page, team, shop)
  const by = page.locator('[data-difference-change]')
  // whoever opens it while the commit is still looked for has it when the page reads itself again, once a minute
  await expect(by).toContainText('Smaller basket table', { timeout: 75_000 })
  await expect(by).toHaveText(/^Changed by .+: "Smaller basket table"/)
  await expect(by.getByRole('link')).toHaveAttribute('href', new RegExp(`/commit/${shop.commit}$`))

  // the next push gives the lines other words: the open page has them, and whose they are
  const second = await shop.push({ [BASKET_JOB]: basketJob(45) }, 'Baskets go after 45 days\n\nThe disk was full on 24 December.')
  await expect(by).toContainText('"Baskets go after 45 days"', { timeout: 60_000 })
  await expect(by).toHaveAttribute('data-difference-change', second)
  await expect(by).not.toContainText('The disk was full')
  await expectNoSeriousViolations(page)

  // Eddie is given one, looks under the bell, and is given another one while the bell is open
  await handTo(shop, 1, EDITOR)
  await openShown(eddie, team, specsPaths.home(team.orgSlug), eddie.locator('main'))
  const badge = eddie.locator('[data-notification-badge]').first()
  await badge.locator('xpath=ancestor::button').click()
  const items = eddie.locator('[data-notification-item]').filter({ hasText: 'code and documents say different things' })
  await expect(items).toHaveCount(1, { timeout: 60_000 })
  const unread = await badge.textContent()
  const before = await items.first().getAttribute('data-notification-item')
  await handTo(shop, 2, EDITOR)
  await expect.poll(() => items.evaluateAll((all) => all.map((e) => e.getAttribute('data-notification-item'))), soon(60_000)).not.toContain(before)
  await expect(items).toHaveCount(1)
  await expect(items.first()).toContainText('2 places')
  await expect(badge).toHaveText(unread!)
})
