/**
 * DPH-5 (#2240) in the web app on the local stack, with `specs.full_depth` on for the organisation: an open question stands under its requirement
 * (docs/specs/checks.md#is-it-complete), with the answers that somebody can choose and the person who might know. No container is needed: the
 * questions are left by an agent that the test plays. The check that finds them is in `specs-depth-check.e2e.ts`.
 *
 * - **One press**: the answer writes its criterion as a suggestion under the requirement; accepted, the question is gone. Whoever has changes in the text
 *   at once gets it there, with Undo, and the keyboard goes on at the next question.
 * - **Who may**: a Commenter suggests, a Viewer reads, and the person who might know is asked once, in a comment.
 * - **The text changes first, the server fails, answers late, is pressed twice, in two tabs.**
 * - **Thirty questions**, 390 and 320 px, light and dark, axe, a finger, less motion.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { StartScriptedModel } from '../support/fixtures.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { pressIn } from '../support/toasts.ts'
import { shareConnection } from './support/chat-turns.ts'
import { watchMotion } from './support/less-motion.ts'
import { flagsShop, type FlagsShop } from './support/flags.ts'
import { HOW_LONG, openQuestion, PARTNER, PARTNER_FAILS, questionsPage, REASON, TRY_AGAIN, TWO_YEARS } from './support/open-questions.ts'
import { editorContent, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, test, userIdOf, type SpecsTeam, type SpecsTeamMember } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const q = (key: string, values?: Record<string, string | number>) => en(`specs.comments.questions.${key}`, values)

const gates: Array<{ open(): void }> = []
test.afterEach(() => gates.splice(0).forEach((held) => held.open()))

type MakeTeam = (browser: never, members: readonly SpecsTeamMember[]) => Promise<SpecsTeam>
/** An organisation with the switch on and a model whose answers wait: the test plays the agent. */
async function shopOf(specsTeam: unknown, browser: unknown, scriptedModel: StartScriptedModel, roles: Record<string, 'editor' | 'commenter' | 'viewer'>) {
  const held = gate()
  gates.push(held)
  const model = await scriptedModel(() => ({ content: 'ok', holdUntil: held.promise }), { reply: 'ok' })
  const team = await (specsTeam as MakeTeam)(browser as never, Object.keys(roles).map((email) => ({ email, orgRole: 'editor' as const })))
  await shareConnection(team, model)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  return { team, shop: await flagsShop(team, roles) }
}
const box = (page: Page, words: string) => page.locator('[data-question-box]').filter({ hasText: words })
const boxes = (page: Page) => editorContent(page).locator('[data-question-box]')
const answer = (page: Page, words: string, n = 0) => box(page, words).locator(`[data-question-answer="${n}"]`)
const open = (page: Page, team: SpecsTeam, shop: FlagsShop, name: string) => openShown(page, team, shop.pageOf(name), boxes(page).first())
const toast = (page: Page, words: string) => page.locator('[data-sonner-toast]').filter({ hasText: words })
/** The lines of the page's list, without what stands between them. */
const lines = async (team: SpecsTeam, documentId: string) => (await storedMarkdown(team, documentId)).split('\n').filter((line) => line.startsWith('- '))

test('an open question stands under its requirement: one press suggests the criterion, and the person who might know is asked once', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const { team, shop } = await shopOf(specsTeam, browser, scriptedModel, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' })
  const { page } = team.people[EDITOR]!
  const made = await questionsPage(shop, EDITOR, { who: VIEWER })
  await open(page, team, shop, made.name)

  // under the line that it is about, in the order of the text; the other marks of a flag do not stand there too
  await expect(boxes(page)).toHaveCount(2)
  await expect(boxes(page).nth(0).locator('[data-question-words]')).toHaveText(`${q('label')} ${PARTNER.question} ${PARTNER.says}`)
  await expect(boxes(page).nth(1).locator('[data-question-words]')).toHaveText(`${q('label')} ${REASON.question} ${REASON.says}`)
  await expect(editorContent(page).locator('[data-flag-row], [data-finding-chip]')).toHaveCount(0)
  const [asks, below, next] = await Promise.all([editorContent(page).getByText('tell each partner'), box(page, PARTNER.question), editorContent(page).getByText('keep the reason of the customer')].map((one) => one.first().boundingBox()))
  expect(asks!.y).toBeLessThan(below!.y)
  expect(below!.y + below!.height).toBeLessThanOrEqual(next!.y)
  await expect(box(page, PARTNER.question).locator('[data-question-answer]')).toHaveText(['Try it again for a day', 'Leave it'])
  await expectNoSeriousViolations(page)

  // one press: the criterion waits under the requirement as a line of its own, and the box says so
  await answer(page, PARTNER.question).click()
  await expect(box(page, PARTNER.question).locator('[data-offer-waits]')).toContainText(en('specs.comments.offers.waiting.byYou'))
  await expect(box(page, PARTNER.question)).toBeFocused()
  await expect(box(page, PARTNER.question).locator('[data-question-answer], [data-question-ask]')).toHaveCount(0)
  expect((await lines(team, made.documentId)).length).toBe(4)
  await expect(editorContent(page)).toContainText(TRY_AGAIN)
  await editorContent(page).getByRole('button', { name: /^Accept/ }).first().click()
  await expect(boxes(page)).toHaveCount(1)
  await untilStored(team, made.documentId, (text) => text.includes(TRY_AGAIN), 'the new criterion')
  // a rule of one line stands in the list of all of them: the new one is the last
  expect((await lines(team, made.documentId)).slice(-2)).toEqual([expect.stringContaining('keep the reason of the customer'), expect.stringContaining(TRY_AGAIN)])

  // nobody here knows the other one: Victor is asked, once, also after the page was opened anew
  await box(page, REASON.question).locator(`[data-question-ask="${userIdOf(team, VIEWER)}"]`).dblclick()
  await expect(box(page, REASON.question).locator('[data-question-asked]')).toHaveText(q('asked', { name: 'Victor Viewer' }))
  await expect(box(page, REASON.question).locator('[data-question-answer]')).toHaveCount(2)
  await reloadShown(page, team, boxes(page).first())
  await expect(box(page, REASON.question).locator('[data-question-asked]')).toBeVisible()
  await expect(box(page, REASON.question).locator('[data-question-ask]')).toHaveCount(0)
  const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: made.documentId }, query: { status: 'open' } })
  expect(items[0]!.comments.map((c) => c.mentions)).toEqual([[], [userIdOf(team, VIEWER)]])

  // Victor reads it, with what he was asked, and has nothing to press
  const victor = team.people[VIEWER]!.page
  await open(victor, team, shop, made.name)
  await expect(box(victor, REASON.question).locator('[data-question-answer], [data-question-ask]')).toHaveCount(0)
  await box(victor, REASON.question).locator('[data-question-more]').click()
  await expect(victor.locator('[data-comment-thread-view] [data-comment-list]')).toContainText(REASON.question)
  // a Commenter may suggest: the answer waits, for the others too
  const mia = team.people[COMMENTER]!.page
  await open(mia, team, shop, made.name)
  await answer(mia, REASON.question).click()
  await expect(box(mia, REASON.question).locator('[data-offer-waits]')).toBeVisible()
  await expect(box(page, REASON.question).locator('[data-offer-waits]')).toContainText('Mia Member')
  await expect(box(page, REASON.question).locator('[data-question-answer]')).toHaveCount(0)
})

test('for whoever has changes in the text at once: with the keyboard from one question to the next, and Undo brings it back', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const { team, shop } = await shopOf(specsTeam, browser, scriptedModel, { [EDITOR]: 'editor' })
  const { page } = team.people[EDITOR]!
  await clientOf(team, team.people[EDITOR]!).call('me.update', { body: { acceptsAtOnce: true } })
  try {
    const made = await questionsPage(shop, EDITOR)
    await open(page, team, shop, made.name)
    // the answers are reached with Tab, one after the other, and then what else there is
    await answer(page, PARTNER.question).focus()
    await page.keyboard.press('Tab')
    await expect(answer(page, PARTNER.question, 1)).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(box(page, PARTNER.question).locator('[data-question-more]')).toBeFocused()
    await answer(page, PARTNER.question).focus()
    await page.keyboard.press('Enter')
    await expect(boxes(page)).toHaveCount(1)
    await expect(toast(page, q('inText'))).toBeVisible()
    await expect(box(page, REASON.question)).toBeFocused()
    await untilStored(team, made.documentId, (text) => text.includes(TRY_AGAIN), 'the new criterion')
    await pressIn(toast(page, q('inText')), en('specs.comments.offers.undo'))
    await expect(boxes(page)).toHaveCount(2)
    await untilStored(team, made.documentId, (text) => !text.includes(TRY_AGAIN), 'the page without it')
    await expect(answer(page, PARTNER.question)).toBeVisible()
    // the last one: the keyboard goes back into the text
    await answer(page, REASON.question).focus()
    await page.keyboard.press('Space')
    await expect(boxes(page)).toHaveCount(1)
    await untilStored(team, made.documentId, (text) => text.includes(TWO_YEARS), 'the answer')
    expect((await lines(team, made.documentId)).at(-1)).toContain(TWO_YEARS)
    await expect(editorContent(page)).toBeFocused()
  } finally {
    await clientOf(team, team.people[EDITOR]!).call('me.update', { body: { acceptsAtOnce: false } })
  }
})

test('the server fails, answers late, is pressed twice, and somebody was faster; the text changes before anybody answered', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const { team, shop } = await shopOf(specsTeam, browser, scriptedModel, { [EDITOR]: 'editor' })
  const { page, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow(/decide|comments|500|ERR_FAILED|Failed to load|409/)
  const made = await questionsPage(shop, EDITOR, { who: 'owner@acme.test' })
  await open(page, team, shop, made.name)
  const partner = box(page, PARTNER.question)

  await page.route('**/decide', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
  await answer(page, PARTNER.question).click()
  await expect(partner.locator('[data-question-problem]')).toBeVisible()
  await expect(partner.locator('[data-question-answer]')).toHaveCount(2)
  await page.unroute('**/decide')
  await page.route('**/comment-threads/*/comments', (route) => route.abort())
  await partner.locator('[data-question-ask]').click()
  await expect(partner.locator('[data-question-problem]')).toBeVisible()
  await expect(partner.locator('[data-question-ask]')).toBeVisible()
  await page.unroute('**/comment-threads/*/comments')

  // late, and pressed again and beside it meanwhile: one answer
  let decided = 0
  await page.route('**/decide', async (route) => {
    decided++
    await new Promise((done) => setTimeout(done, 1_500))
    await route.continue()
  })
  await answer(page, PARTNER.question).click()
  await expect(partner).toHaveAttribute('aria-busy', 'true')
  await answer(page, PARTNER.question).click({ force: true })
  await answer(page, PARTNER.question, 1).click({ force: true })
  await expect(partner.locator('[data-offer-waits]')).toBeVisible()
  expect(decided).toBe(1)
  await page.unroute('**/decide')

  // two tabs: the second one is told
  const other = await page.context().newPage()
  await open(other, team, shop, made.name)
  await other.route('**/decide', async (route) => {
    await answer(page, REASON.question).click()
    await expect(box(page, REASON.question).locator('[data-offer-waits]')).toBeVisible()
    await route.continue()
  })
  await answer(other, REASON.question, 1).click()
  await expect(box(other, REASON.question).locator('[data-offer-waits]')).toBeVisible()
  await other.close()

  // the line of a third one is written anew: its answers do not fit any more, and the question stays
  const second = await questionsPage(shop, EDITOR, { title: 'Send it back' })
  await open(page, team, shop, second.name)
  await selectText(page, 'tell each partner')
  await page.keyboard.type('write to each partner')
  await untilStored(team, second.documentId, (text) => text.includes('write to each partner'), 'the new words')
  await expect(partner.locator('[data-question-old]')).toBeVisible({ timeout: 15_000 })
  await expect(partner.locator('[data-question-answer]')).toHaveCount(0)
  await expect(answer(page, REASON.question)).toBeVisible()
  // and gone with its line
  await selectText(page, 'THE shop SHALL keep the reason of the customer.')
  await page.keyboard.press('Delete')
  await expect(box(page, REASON.question)).toHaveCount(0)
})

test('thirty questions with long words: narrow, with a finger, light and dark, and with less motion', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const { team, shop } = await shopOf(specsTeam, browser, scriptedModel, { [EDITOR]: 'editor' })
  const { page } = team.people[EDITOR]!
  const id = (n: number) => `REQ-CAN-${String(n + 1).padStart(3, '0')}`
  const strange = 'Was geschieht mit <b>Überweisungen</b> 🧾 und عربي'
  const long = 'Donaudampfschifffahrtsgesellschaftskapitän'.repeat(4).slice(0, 160)
  const line = (n: number) => `WHEN the order number ${n + 1} is cancelled, THE shop SHALL say so.`
  const questions = Array.from({ length: 30 }, (_, n) => (n === 0 ? openQuestion(id(n), line(n), { question: `${strange}?`, says: long }, [[long.slice(0, 100), TRY_AGAIN], ['<b>Nein</b>', TWO_YEARS]]) : { ...(n % 2 ? PARTNER_FAILS : HOW_LONG), at: id(n), quote: line(n), question: `Question ${n + 1}: what happens then?` }))
  const markdown = `## Requirements\n\n${questions.map((_, n) => `- ${id(n)}: ${line(n)}`).join('\n')}\n`
  const made = await questionsPage(shop, EDITOR, { title: 'Many orders', markdown, questions, who: 'owner@acme.test' })
  // so many stand folded at first, as all flags do
  await openShown(page, team, shop.pageOf(made.name), page.locator('[data-flags-unfold]'))
  await expect(boxes(page)).toHaveCount(0)
  await page.locator('[data-flags-unfold]').click()
  await expect(boxes(page)).toHaveCount(30)
  await expect(boxes(page).first()).toContainText(strange)
  // each under its own line
  expect(await boxes(page).evaluateAll((all) => all.filter((one, n) => {
    const line = [...document.querySelectorAll('[data-spec-editor-content] li')].find((li) => li.textContent?.includes(`order number ${n + 1} is`))!.getBoundingClientRect()
    return one.getBoundingClientRect().bottom < line.top || Math.abs(one.getBoundingClientRect().top - line.bottom) > 80 && !(one.getBoundingClientRect().top >= line.top && one.getBoundingClientRect().bottom <= line.bottom + 4)
  }).length)).toBe(0)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  const moved = await watchMotion(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => sideways(page), { message: `at ${width} px` }).toEqual([])
    expect(await boxes(page).evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().right > innerWidth || one.scrollWidth > one.clientWidth + 1).length)).toBe(0)
  }
  await answer(page, 'Question 2:').click()
  await expect(box(page, 'Question 2:').locator('[data-offer-waits]')).toBeVisible()
  expect(await moved()).toEqual([])
  // with a finger each of them is 44 pixels high
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const touched = await phone.newPage()
  await openShown(touched, team, shop.pageOf(made.name), touched.locator('[data-flags-unfold]'))
  await touched.locator('[data-flags-unfold]').click()
  await expect(boxes(touched)).toHaveCount(30)
  expect(await touched.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
  expect(await boxes(touched).locator('button').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 44).map((one) => one.textContent))).toEqual([])
  await phone.close()
})
