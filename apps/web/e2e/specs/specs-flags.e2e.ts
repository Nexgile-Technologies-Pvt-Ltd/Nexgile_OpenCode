/**
 * SOU-2 (#2252) in the web app on the local stack, with `specs.full_depth` on for the organisation: a difference that an agent names while it
 * writes a page is a flag at its sentence. The agent is played by the test, which calls the real tools with the token of an answer.
 *
 * - **The whole way**: the card in the chat says what needs a decision; Create; each flag stands under its line with what the other source says;
 *   one press takes the handbook's side and its change is accepted; "It stays as it is, because …" with its reason; somebody else is asked.
 * - **The same difference on three pages**: one press decides it on all of them. A Viewer reads and has nothing to press, a Commenter's
 *   answer waits, and whoever is second is told.
 * - **Forty flags on one page**: folded to their chips by kind, all opened with one press; keyboard only; 390 and 320 px; light and dark; axe.
 * - **The text changes first**: the sentence is written anew, or deleted, before anybody decided.
 * - **The server fails, or answers late**: it says so, nothing is lost, and pressed twice it is decided once.
 *
 * Marks, places, rights and other organisations are tested on PostgreSQL (`specs/flags/__tests__/flags.integration.ts`).
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { StartScriptedModel } from '../support/fixtures.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { shareConnection } from './support/chat-turns.ts'
import { bar } from './support/findings.ts'
import { answered, chatPath, flaggedPage, flagsShop, handbookFlag, ownPage, PAGE, PARTNER_FLAG, propose, REASON_FLAG, REFUSED, rows, threadsOf, type Flag, type FlagsShop } from './support/flags.ts'
import { openPanel } from './support/side-panel.ts'
import { editorContent, selectText, untilStored } from './support/spec-editor.ts'
import { expect, openShown, reloadShown, test, type SpecsTeam, type SpecsTeamMember } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const f = (key: string, values?: Record<string, string | number>) => en(`specs.comments.flags.${key}`, values)

/** An organisation with the switch on and a model whose answers wait: the test plays the agent. */
async function start(specsTeam: (browser: never, members: readonly SpecsTeamMember[]) => Promise<SpecsTeam>, browser: unknown, scriptedModel: StartScriptedModel, roles: Record<string, 'editor' | 'commenter' | 'viewer'>) {
  const held = gate()
  const model = await scriptedModel(() => ({ content: 'ok', holdUntil: held.promise }), { reply: 'ok' })
  const team = await specsTeam(browser as never, Object.keys(roles).map((email) => ({ email, orgRole: 'editor' as const })))
  await shareConnection(team, model)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const shop = await flagsShop(team, roles)
  return { team, shop, end: () => held.open() }
}

const openPage = (page: Page, team: SpecsTeam, shop: FlagsShop, name: string, query = '') => openShown(page, team, `${shop.pageOf(name)}${query}`, editorContent(page))
const card = (page: Page, words: string) => page.locator('[data-finding-card]').filter({ hasText: words })
const thread = (page: Page) => page.locator('[data-comment-thread-view]')
const said = (page: Page) => page.locator('[data-offers-said]')

test('a page with its flags: from the card in the chat to the sentence, one press for the handbook, a reason, and somebody to ask', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const { team, shop, end } = await start(specsTeam as never, browser, scriptedModel, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  try {
    const { page } = team.people[EDITOR]!
    const chatId = await propose(shop, EDITOR, 'Cancel an order', PAGE, [handbookFlag(shop.handbook), REASON_FLAG, PARTNER_FLAG])
    await openShown(page, team, chatPath(shop, chatId), page.locator('[data-chat-proposal]'))
    const waits = page.locator('[data-proposal-flags]')
    await expect(waits).toContainText(en('specs.agent.chat.proposal.flags.wait_other', { count: 3 }))
    await waits.locator('summary').press('Enter')
    await expect(waits.locator('[data-proposal-flag]')).toHaveCount(3)
    await expect(waits.locator('[data-proposal-flag="contradicts"]')).toContainText('REQ-CAN-002')
    await expect(waits.locator('[data-proposal-flag="contradicts"]')).toContainText('The handbook allows it "until it is shipped".')
    await expectNoSeriousViolations(page, { include: '[data-chat-proposal]' })
    await page.locator('[data-proposal-apply]').click()
    await expect(page.locator('[data-proposal-applied]')).toContainText(en('specs.agent.chat.proposal.flags.made_other', { count: 3 }), { timeout: 30_000 })
    await page.locator('[data-proposal-created]').click()

    // each under its line, in the order of the text, and none only on a chip
    await expect(rows(page)).toHaveCount(3, { timeout: 30_000 })
    expect(await rows(page).evaluateAll((all) => all.map((row) => [row.getAttribute('data-finding-kind'), row.previousElementSibling?.textContent ?? row.parentElement?.previousElementSibling?.textContent ?? '']))).toEqual([
      ['contradicts', expect.stringContaining(REFUSED)],
      ['missing', expect.stringContaining('tell each partner')],
      ['unclear', expect.stringContaining('keep the reason')],
    ])
    await expect(editorContent(page).locator('.spec-finding-chips')).toHaveCount(0)

    // Decide leads to the answers, and the one press takes a side
    const first = rows(page).first()
    await first.getByRole('button', { name: /^Decide: Contradicts, 1 of 1$/ }).click()
    await expect(thread(page).locator('[data-flag-says]')).toHaveText('The handbook allows it "until it is shipped".')
    await expect(thread(page).locator('[data-flag-wrote]')).toContainText('What the code does today.')
    await expectNoSeriousViolations(page, { include: '[data-comment-thread-view]' })
    await thread(page).locator('[data-flag-recommended]').click()
    await openPanel(page, 'comments')
    await expect(said(page)).toContainText(en('specs.comments.offers.waits_one'))
    await expect(first.getByRole('button')).toHaveText(f('show'))
    await card(page, 'The handbook allows').locator('[data-offer-accept]').or(thread(page).locator('[data-offer-accept]')).first().click()
    await expect(rows(page)).toHaveCount(2)
    await expect(editorContent(page)).toContainText('IF the order is shipped, THEN')

    // something unclear stays as it is, with the reason, by keyboard
    const unclear = card(page, 'Nobody says for how long.')
    await unclear.locator('[data-flag-open="stays"]').focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(unclear.locator('[data-flag-stays-problem]')).toBeVisible()
    await page.keyboard.type('The law says it, and it stands on the page of the law')
    await page.keyboard.press('Enter')
    await expect(rows(page)).toHaveCount(1)

    // the third one came without answers, and does not say that they are old
    await expect(page.locator('[data-flag-old]')).toHaveCount(0)
    // nobody here knows the third one: Victor is asked, and reads the question
    await rows(page).first().getByRole('button').click()
    await thread(page).locator('[data-flag-open="ask"]').click()
    await thread(page).locator('[data-walk-ask-note]').fill('Until Friday, please')
    // a look at the other way closes the form: the note is there again
    await thread(page).locator('[data-flag-open="stays"]').click()
    await expect(thread(page).locator('[data-walk-ask-note]')).toHaveCount(0)
    await thread(page).locator('[data-flag-open="ask"]').click()
    await expect(thread(page).locator('[data-walk-ask-note]')).toHaveValue('Until Friday, please')
    await thread(page).locator('[data-person-input]').fill('Victor')
    await page.getByRole('option', { name: /Victor/ }).first().click()
    await thread(page).locator('[data-walk-ask-send]').click()
    await expect(thread(page).locator('[data-comment-list]')).toContainText('Until Friday, please')
    await expect(thread(page).locator('[data-comment-list]')).toContainText('What happens when the message to a partner fails?')
    // Victor may only read: the question, and nothing to press
    const victor = team.people[VIEWER]!.page
    await openShown(victor, team, page.url().split('?')[0]!, rows(victor).first())
    await expect(rows(victor)).toHaveCount(1)
    await expect(rows(victor).first().getByRole('button')).toHaveText(f('show'))
    await rows(victor).first().getByRole('button').click()
    await expect(thread(victor)).toContainText('Until Friday, please')
    await expect(thread(victor).locator('[data-flag-answers], [data-flag-open]')).toHaveCount(0)
  } finally {
    end()
  }
})

test('the same difference on three pages: one press for all of them; a Commenter proposes; whoever is second is told', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const { team, shop, end } = await start(specsTeam as never, browser, scriptedModel, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  try {
    const { page, consoleGuard } = team.people[EDITOR]!
    const pages = []
    for (const title of ['Cancel an order', 'Basket', 'Order list']) pages.push(await flaggedPage(shop, EDITOR, title, PAGE, [handbookFlag(shop.handbook)]))

    // a Commenter's answer that keeps the text is a proposal: the flag stays open, with their words
    const mia = team.people[COMMENTER]!.page
    await openPage(mia, team, shop, pages[2]!.name)
    await openPanel(mia, 'comments')
    await card(mia, 'The handbook allows').locator('[data-flag-answer="keep"]').click()
    await expect(said(mia)).toContainText(f('reason.mayNotKeep'))
    await expect(rows(mia)).toHaveCount(1)

    await openPage(page, team, shop, pages[0]!.name)
    await openPanel(page, 'comments')
    const clash = card(page, 'The handbook allows')
    await expect(clash.locator('[data-flag-also="2"]')).toContainText('Basket')
    await expect(clash.locator('[data-flag-also="2"]')).toContainText('Order list')
    // a second tab that saw the flag too
    const other = await page.context().newPage()
    await openPage(other, team, shop, pages[0]!.name)
    await openPanel(other, 'comments')
    await expect(card(other, 'The handbook allows')).toBeVisible()
    await clash.locator('[data-flag-answer="here"]').dblclick()
    await expect(said(page)).toContainText(en('specs.comments.offers.waits_one'))
    await expect(said(page)).toContainText(f('said.elsewhere_other', { count: 2 }))
    for (const { documentId } of pages) expect((await threadsOf(shop, documentId)).map((x) => x.suggestion?.status)).toEqual(['pending'])
    await expect(card(other, 'The handbook allows').locator('[data-flag-answers]')).toHaveCount(0)
    await expect(card(other, 'The handbook allows').locator('[data-offer-waits]')).toBeVisible()
    // Undo takes this one back, and both tabs have its answers again
    await page.locator('[data-offers-undo]').click()
    await expect(clash.locator('[data-flag-answer]')).toHaveCount(2)
    await expect(card(other, 'The handbook allows').locator('[data-flag-answer]')).toHaveCount(2)
    // two at the same moment: the first counts, and the second is told
    await other.route('**/decide', async (route) => {
      await clash.locator('[data-flag-answer="keep"]').click()
      await expect(rows(page)).toHaveCount(0)
      await route.continue()
    })
    consoleGuard.allow(/decide/)
    await card(other, 'The handbook allows').locator('[data-flag-answer="here"]').click()
    await expect(said(other)).toContainText(en('specs.comments.offers.reason.settled'))
    await expect(rows(other)).toHaveCount(0)
  } finally {
    end()
  }
})

/** A page with `count` criteria and a flag at each. */
function manyFlags(handbook: string, count: number): { markdown: string; flags: Flag[] } {
  const id = (n: number) => `REQ-CAN-${String(n).padStart(3, '0')}`
  const numbers = Array.from({ length: count }, (_, i) => i + 1)
  return {
    markdown: `## Requirements\n\n${numbers.map((n) => `- ${id(n)}: IF the order number ${n} is paid, THEN the shop SHALL refuse and say why.`).join('\n')}\n`,
    flags: numbers.map((n) => (n % 2 === 0 ? { at: id(n), kind: 'missing', says: `Nobody says who is told about order ${n}.`, question: `Who is told about order ${n}?` } : { ...handbookFlag(handbook, id(n)), says: `The handbook allows order ${n} "until it is shipped".` })),
  }
}

test('forty flags: folded to their chips, opened with one press, by keyboard, narrow, light and dark', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const { team, shop, end } = await start(specsTeam as never, browser, scriptedModel, { [EDITOR]: 'editor' })
  try {
    const { page } = team.people[EDITOR]!
    const { markdown, flags } = manyFlags(shop.handbook, 40)
    const made = await flaggedPage(shop, EDITOR, 'Many orders', markdown, flags)
    await openPage(page, team, shop, made.name)
    const chips = editorContent(page).locator('.spec-finding-chips [data-finding-chip]')
    await expect(chips).toHaveCount(40, { timeout: 30_000 })
    await expect(rows(page)).toHaveCount(0)
    await expect(bar(page)).toContainText(/20 contradict\s*20 missing/)
    await page.locator('[data-flags-unfold]').focus()
    await page.keyboard.press('Enter')
    await expect(rows(page)).toHaveCount(40)
    await expect(page).toHaveURL(/flags=open/)
    await reloadShown(page, team, rows(page).nth(39))
    // each at its own sentence
    expect(await rows(page).evaluateAll((all) => all.filter((row) => !(row.closest('li') ?? row.parentElement?.previousElementSibling)?.textContent?.includes(`order number ${/order (\d+)/.exec(row.textContent ?? '')?.[1]} `)).length)).toBe(0)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect.poll(() => sideways(page), { message: `at ${width} px` }).toEqual([])
      const small = await rows(page).locator('button').evaluateAll((all) => all.filter((b) => b.getBoundingClientRect().height < 24 || b.getBoundingClientRect().right > window.innerWidth).length)
      expect(small).toBe(0)
    }
    // on a phone the answers come over the text, and one press decides
    await rows(page).first().getByRole('button').click()
    await expect(thread(page).locator('[data-flag-answers]')).toBeVisible()
    await expect.poll(() => sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    // the other 19 of them rest on the same words of the handbook, for the same word here: this one alone first, then all with one press
    const same = thread(page).locator('[data-flag-also="19"] input')
    await expect(same).toBeChecked()
    await same.uncheck()
    await thread(page).locator('[data-flag-answer="keep"]').click()
    await expect(rows(page)).toHaveCount(39)
    // what the press did stands above the list, which goes on with the next one
    const next = page.locator('[data-finding-card]').first()
    await expect(next.locator('[data-flag-also="18"] input')).toBeChecked()
    await next.locator('[data-flag-answer="keep"]').click()
    await expect(said(page)).toContainText(f('said.elsewhere_other', { count: 18 }))
    await expect(rows(page)).toHaveCount(20)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.locator('[data-flags-unfold]').click()
    await expect(rows(page)).toHaveCount(0)
    await expect(chips).toHaveCount(20)
  } finally {
    end()
  }
})

test('the sentence is written anew or deleted before anybody decided; the server fails, and answers late', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const { team, shop, end } = await start(specsTeam as never, browser, scriptedModel, { [EDITOR]: 'editor' })
  try {
    const { page, consoleGuard } = team.people[EDITOR]!
    const made = await flaggedPage(shop, EDITOR, 'Cancel an order', PAGE, [handbookFlag(shop.handbook), REASON_FLAG])
    await openPage(page, team, shop, made.name)
    await openPanel(page, 'comments')
    const clash = card(page, 'The handbook allows')

    // 500, and the line gone: one sentence, and the answers are still there; then late, pressed twice, once
    consoleGuard.allow(/decide|500|ERR_FAILED|Failed to load/)
    await page.route('**/decide', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    await clash.locator('[data-flag-answer="keep"]').click()
    await expect(said(page).locator('[data-offers-failed]')).toBeVisible()
    await page.unroute('**/decide')
    await page.route('**/decide', (route) => route.abort())
    await clash.locator('[data-flag-answer="keep"]').click()
    await expect(said(page).locator('[data-offers-failed]')).toBeVisible()
    await expect(clash.locator('[data-flag-answer]')).toHaveCount(2)
    await page.unroute('**/decide')

    // the words are others now: the answers do not fit, and the flag stays at its sentence
    await selectText(page, 'paid')
    await page.keyboard.type('sent')
    await untilStored(team, made.documentId, (text) => text.includes('sent, THEN'), 'the new words')
    await expect(rows(page)).toHaveCount(2)
    await expect(clash.locator('[data-flag-answer]')).toHaveCount(0, { timeout: 15_000 })
    await rows(page).first().getByRole('button').click()
    await expect(thread(page).locator('[data-flag-old]')).toBeVisible()
    await page.keyboard.press('Escape')

    // deleted: it is under "The text is gone"
    await selectText(page, 'keep the reason of the customer')
    await page.keyboard.press('Delete')
    await expect(rows(page)).toHaveCount(1)
    await expect(page.locator('[data-findings-gone]')).toBeVisible({ timeout: 15_000 })
  } finally {
    end()
  }
})

test('a review sets a flag with answers on a page that is there; without the switch it is a comment as before', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const { team, shop, end } = await start(specsTeam as never, browser, scriptedModel, { [EDITOR]: 'editor' })
  try {
    const { page } = team.people[EDITOR]!
    const document = await ownPage(shop, 'Cancel an order', 'cancel-an-order', PAGE)
    const review = (exact: string, question: string) =>
      answered(shop, EDITOR, async (call) => {
        const { answers, recommended, other } = handbookFlag(shop.handbook)
        await call('comment_on_document', { document, quote: { exact }, kind: 'contradicts', body: 'The handbook **allows** it until it is shipped.', question, answers, recommended, other })
      })
    await review('IF the order is paid', 'Which one is right?')
    await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
    await review('tell each partner', 'Is this right too?')
    await openPage(page, team, shop, 'cancel-an-order')
    await expect(rows(page)).toHaveCount(1, { timeout: 30_000 })
    await expect(rows(page)).toContainText('The handbook allows it until it is shipped.')
    await expect(editorContent(page).locator('.spec-finding-chips [data-finding-chip]')).toHaveCount(1)
    await rows(page).getByRole('button').click()
    await expect(thread(page).locator('[data-flag-question]')).toHaveText('Which one is right?')
    await expect(thread(page).locator('[data-flag-answer]')).toHaveCount(2)
  } finally {
    await setFlag('specs.full_depth', '--remove-deny-org', team.orgSlug)
    end()
  }
})
