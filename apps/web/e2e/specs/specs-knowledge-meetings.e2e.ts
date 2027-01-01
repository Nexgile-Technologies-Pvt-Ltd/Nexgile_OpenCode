/**
 * KNW-4 on the local stack: what a meeting decided, beside its recording, and with a second press as suggestions in the right pages. The
 * shop, its three meetings and what an agent finds in them are made up (`support/meeting.ts`); the agent's answer itself, its rules and
 * every right are tested in `specs/meetings/__tests__/meetings.integration.ts`.
 *
 * - The whole way: a transcript, the press, the cards of the plan's picture, a tick taken away, the suggestions, one of them taken on its
 *   page, and from its source back to the minute, which plays.
 * - Another page for a decision, a new page, a contradiction with both sides, what was only talked about, a thing to do.
 * - Who may not; another organisation; the person who is asked.
 * - A reading that goes on, stops and is old; slow and refused answers; no AI; files that are no meeting; notes and pictures.
 * - What was said about the time of a phase, there; and the setting that leaves out who said something.
 * - axe, 390 and 320 px, dark, 200 %, the keyboard.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { connectModel } from './support/connect-model.ts'
import { barAction, DESK, dialogOf, fileOf, noWiderThanScreen } from './support/knowledge-shop.ts'
import { cardLines, cardOf, cards, keepRecording, meetingOf, meetingShop, panelOf, PRICES_MEETING, putFound, RETURNS_MEETING, uploadFile, uploadMeeting, WEEKLY_MEETING, type MeetingShop } from './support/meeting.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, testBefore, userIdOf } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.meeting.${key}`, values)
const line = (page: Page, second: number) => page.locator(`[data-spoken-line="${second}"]`)
const suggestButton = (page: Page) => panelOf(page).locator('[data-meeting-suggest]')
/** Every suggestion on the pages of the shop. */
const suggestionsOf = async ({ team, pages }: MeetingShop): Promise<string[]> => {
  const client = clientOf(team)
  const all = await Promise.all(Object.entries(pages).map(async ([title, { documentId }]) => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId } })).items.map(() => title)))
  return all.flat().sort()
}

/** The cards of the plan's picture (KNW-4 in #1848). */
const PICTURE = [
  'Basket merge | Changes 1.2: the higher number is kept | In your tree: Basket / Basket merge | 1:32',
  'Basket merge | Adds: an item no longer sold stays, greyed out | In your tree: Basket / Basket merge | 2:04',
  'Basket merge | Adds: a failed merge is tried again | In your tree: Basket / Basket merge | 4:41',
  'Invoice payment | A new page, not before February | New, under Checkout / Payment | 3:20',
]

testBefore('a meeting becomes suggestions in the right pages with two presses, and a requirement leads back to its minute', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  await keepRecording(shop, file, 310)
  const { page } = team.people[EDITOR]!
  await page.setViewportSize(DESK)
  await openShown(page, team, shop.filePath(file), fileOf(page))

  await test.step('the lines of the transcript, and what an agent can do with it', async () => {
    await expect(line(page, 92)).toContainText('OliviaNo, people would pay for two. Take the higher number.')
    // the last two are one turn of one person
    await expect(page.locator('[data-spoken-line]')).toHaveCount(WEEKLY_MEETING.lines.length - 1)
    await expect(page.locator('[data-decided]')).toHaveCount(0)
    await expect(page.locator('[data-meeting-hint="none"]')).toContainText(words('intro'))
    await expectNoSeriousViolations(page)
  })

  await test.step('without an AI connection the press says what is missing', async () => {
    team.people[EDITOR]!.consoleGuard.allow(/status of 409/)
    await page.locator('[data-meeting-hint-open]').click()
    await expect(panelOf(page)).toContainText(en('specs.agent.errors.agentNotReady'))
    expect(await meetingOf(shop, file)).toMatchObject({ reading: null, points: [] })
    await expectNoSeriousViolations(page)
  })

  await test.step('the first press starts the reading, and nothing is written by it', async () => {
    await connectModel(team)
    await panelOf(page).locator('[data-meeting-find-decisions]').click()
    await expect(page.locator('[data-meeting-reading]')).toBeVisible()
    await putFound(shop, file, WEEKLY_MEETING)
    await expect(cards(page)).toHaveCount(4, { timeout: 15_000 })
    expect(await cardLines(page)).toEqual(PICTURE)
    await expect(panelOf(page).locator('[data-meeting-count]')).toHaveText(`4 decisions, 1 thing to do. ${words('places_other')}`)
    await expect(panelOf(page).locator('[data-meeting-talked-about]')).toHaveCount(1)
    await expect(panelOf(page).locator('[data-meeting-talked] [data-meeting-tick], [data-meeting-talked] [data-meeting-make-item]')).toHaveCount(0)
    expect(await suggestionsOf(shop)).toEqual([])
    await expectNoSeriousViolations(page)
  })

  await test.step('a marked line leads to its card, and a card to its minute', async () => {
    expect(await page.locator('[data-spoken-line][data-decided]').evaluateAll((all) => all.map((one) => Number(one.getAttribute('data-spoken-line'))))).toEqual([92, 124, 200, 209, 281])
    await line(page, 281).click()
    await expect(cardOf(page, 'a failed merge is tried again')).toBeFocused()
    await cardOf(page, 'the higher number is kept').locator('[data-meeting-minute]').click()
    await expect(line(page, 92)).toHaveAttribute('data-spoken-shown', '')
    await expect(page.locator('[data-knowledge-player="playing"]')).toBeVisible()
    await expect.poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(92)
    await page.locator('[data-player-button]').click()
    await expect(page.locator('[data-knowledge-player="still"]')).toBeVisible()
  })

  await test.step('a tick that is taken away stays away: after a reload and in a second tab', async () => {
    await cardOf(page, 'a failed merge is tried again').locator('[data-meeting-tick]').uncheck()
    await expect(suggestButton(page)).toHaveText(words('suggest_other', { count: 3 }))
    await expect.poll(async () => (await meetingOf(shop, file)).points.filter((p) => !p.ticked).map((p) => p.short)).toEqual(['a failed merge is tried again'])
    await reloadShown(page, team, panelOf(page))
    await expect(suggestButton(page)).toHaveText(words('suggest_other', { count: 3 }))
    const second = await page.context().newPage()
    await openShown(second, team, `${shop.filePath(file)}?panel=meeting`, panelOf(second))
    await expect(cardOf(second, 'a failed merge is tried again').locator('[data-meeting-tick]')).not.toBeChecked()
    await second.close()
  })

  await test.step('the box for a question stands whole under the cards, in a low window too', async () => {
    for (const height of [720, 800, DESK.height]) {
      await page.setViewportSize({ width: DESK.width, height })
      await expect(page.locator('[data-chat-form]'), `at ${height} pixels`).toBeInViewport({ ratio: 1 })
      await expect(suggestButton(page)).toBeInViewport({ ratio: 1 })
      // Firefox shows the cards after a reload where they were scrolled to
      await cards(page).first().scrollIntoViewIfNeeded()
      await expect(cards(page).first()).toBeInViewport({ ratio: 1 })
    }
  })

  await test.step('a small phone and a low window show the button too; where there is no room for both, the chat waits until the points are taken (#2231)', async () => {
    for (const [width, height, hasChat] of [[320, 568, false], [740, 500, false], [DESK.width, 620, true]] as const) {
      await page.setViewportSize({ width, height })
      const show = page.locator('[data-meeting-hint-open]')
      await expect(panelOf(page).or(show).filter({ visible: true }).first()).toBeVisible()
      if (!(await panelOf(page).isVisible())) await show.click()
      // the size before ended at the chat, and the page stays where it was scrolled to
      await cards(page).first().scrollIntoViewIfNeeded()
      await expect(suggestButton(page), `at ${width} x ${height}`).toBeInViewport({ ratio: 1 })
      await expect(page.locator('[data-chat-form]'), `the chat at ${width} x ${height}`).toBeVisible({ visible: hasChat })
      // each card can be reached, and the page behind the panel does not become longer
      await cards(page).last().scrollIntoViewIfNeeded()
      await expect(cards(page).last()).toBeInViewport()
      await expect(suggestButton(page), `at ${width} x ${height}, at the last card`).toBeInViewport({ ratio: 1 })
      expect(await page.locator('main').evaluate((main) => main.scrollHeight - main.clientHeight), `the page at ${width} x ${height}`).toBeLessThanOrEqual(1)
    }
    await page.setViewportSize(DESK)
  })

  await test.step('the second press writes the ticked ones as suggestions, and nothing more', async () => {
    await suggestButton(page).click()
    await expect(panelOf(page).locator('[data-meeting-taken]')).toHaveText(words('taken.done_other', { count: 3 }))
    await expect(panelOf(page).locator('[data-meeting-taken]')).toBeFocused()
    await expect(cards(page).locator('[data-meeting-result]')).toHaveCount(3)
    await expect(suggestButton(page)).toHaveText(words('suggestNone'))
    expect(await suggestionsOf(shop)).toEqual(['Basket merge', 'Basket merge'])
    await expectNoSeriousViolations(page)
  })

  await test.step('it is taken on its page, and its source is the minute', async () => {
    await cardOf(page, 'the higher number is kept').locator('[data-meeting-result="suggestion"]').click()
    await page.waitForURL(new RegExp(shop.pages['Basket merge']!.slug))
    const { documentId } = shop.pages['Basket merge']!
    const card = page.locator('[data-change-card]')
    await expect(card).toContainText('weekly-12-december.vtt, Olivia, at 1:32')
    await card.locator('[data-change-decision="accept"]').click()
    await expect.poll(async () => (await clientOf(team).call('specs.sources.list', { params: { orgId: team.orgId, documentId } })).items.filter((s) => s.state === 'active').map((s) => [s.anchor, s.spoken])).toEqual([['1.2', { second: 92, speaker: 'Olivia' }]])
    await page.locator('.frame-panel').getByRole('tab', { name: en('specs.frame.connections') }).click()
    // the other suggestion has its own, further down
    const source = page.locator('.frame-panel [data-source-kind="knowledge"]').filter({ hasText: 'Take the higher number.' })
    await expect(source.locator('[data-source-headings]')).toHaveText('Olivia, at 1:32')
    await source.locator('[data-source-name]').click()
    // the recording stands at this minute, and plays from there
    await expect(line(page, 92).locator('[data-passage-mark]')).toBeVisible()
    await expect(page.locator('[data-player-time]')).toHaveText(words('player.time', { at: '1:32', length: '5:10' }))
    await expect(page.locator('[data-knowledge-player="still"]')).toBeVisible()
    await page.locator('[data-player-button]').click()
    await expect.poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(92)
    // the card says what became of it
    await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
    await expect(cardOf(page, 'the higher number is kept').locator('[data-meeting-outcome]')).toContainText(words('done.suggestion.accepted'))
  })
})

test('another page for a decision, a contradiction with both sides, and what was only talked about', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  const file = await uploadMeeting(shop, RETURNS_MEETING)
  await putFound(shop, file, RETURNS_MEETING)
  const { page } = team.people[EDITOR]!
  page.setDefaultTimeout(20_000)
  await page.setViewportSize(DESK)
  await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
  await expect(cards(page)).toHaveCount(5)

  await test.step('the opposite of what a page says shows both, and says what becomes of it', async () => {
    const against = cardOf(page, 'the shipping is not paid back')
    await expect(against.locator('[data-meeting-change]')).toHaveText(words('change.against', { at: '1.2', short: 'the shipping is not paid back' }))
    await expect(against.locator('[data-meeting-sides] dd')).toHaveText(['THE SYSTEM SHALL pay back the shipping costs', 'THE SYSTEM SHALL not pay back the shipping costs'])
    await expect(panelOf(page).locator('[data-meeting-talked] li')).toHaveText([/return an order in a shop/, /pay back on the same day, taken back/])
    // without the recording the minute shows the words
    const minute = against.locator('[data-meeting-minute]')
    await expect(minute).toHaveAccessibleName(words('line.show', { time: '3:22' }))
    await minute.click()
    await expect(line(page, 202)).toHaveAttribute('data-spoken-shown', '')
    await expect(page.locator('[data-knowledge-player]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  await test.step('what nobody decided stays as an open point, once, and says where it comes from', async () => {
    const open = panelOf(page).locator('[data-meeting-talked] li').first()
    const keep = open.locator('[data-meeting-keep-open]')
    const points = async () => (await clientOf(team).call('specs.openPoints.list', { params: shop.params, query: {} })).items
    // an answer that does not come is said, and the same press tries it again
    await page.route(/\/open-points$/, (route) => route.abort())
    team.people[EDITOR]!.consoleGuard.allow(/ERR_FAILED/)
    await keep.click()
    await expect(open.getByRole('alert')).toBeVisible()
    await page.unroute(/\/open-points$/)
    await keep.click()
    await expect(open.locator('[data-meeting-kept]')).toContainText(words('keptOpen'))
    await expect(keep).toHaveCount(0)
    await expectNoSeriousViolations(page)
    const [kept, ...more] = await points()
    expect(more).toEqual([])
    expect(kept).toMatchObject({ kind: 'assumption', state: 'open', assumed: null, ownerId: userIdOf(team, EDITOR) })

    // after a reload the page does not know of it, and leads to the one that is there
    await reloadShown(page, team, panelOf(page))
    team.people[EDITOR]!.consoleGuard.allow(/status of 409/)
    await keep.focus()
    await page.keyboard.press('Enter')
    await expect(open.locator('[data-meeting-open-point]')).toHaveText(words('openPoint', { number: kept!.number }))
    expect(await points()).toHaveLength(1)
    await open.locator('[data-meeting-open-point]').click()
    await expect(page.getByRole('heading', { name: kept!.title })).toBeVisible()
    await expect(page.locator('main')).toContainText('It was not decided:')
    // nobody assumed anything, so it is a question: there is nothing to confirm, and nothing that was wrong
    await expect(page.locator('[data-point-kind="assumption"]')).toHaveText('Question')
    await expect(page.locator('[data-point-action="wrong"]')).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText('What we assume')
    await page.locator('[data-point-action="confirm"]').focus()
    await page.keyboard.press('Enter')
    const answer = dialogOf(page, 'confirm-assumption')
    await expect(answer).toContainText(`Answer ${kept!.key}`)
    await expect(answer).not.toContainText(/assum|confirm/i)
    await expectNoSeriousViolations(page)
    await answer.getByRole('button', { name: 'Answer', exact: true }).click()
    await expect(answer.getByRole('alert')).toHaveCount(2)
    await answer.locator('[data-point-text="decision"]').fill('Not before the summer.')
    await answer.locator('[data-point-text="reason"]').fill('The same people said it a day later.')
    await answer.getByRole('button', { name: 'Answer', exact: true }).click()
    await expect(answer).toHaveCount(0)
    await expect(page.locator('[data-point-state="confirmed"]')).toHaveText('Answered')
    await expect(page.locator('[data-point-outcome="confirmed"]')).toContainText('Not before the summer.')
    await expect(page.locator('[data-point-event="confirmed"]')).toContainText('answered the question')
    await expectNoSeriousViolations(page)
    await page.goBack()
    await expect(cards(page)).toHaveCount(5)
  })

  await test.step('Put them elsewhere: a page that is there, and one that is not', async () => {
    await panelOf(page).locator('[data-meeting-elsewhere]').click()
    // what is taken away is taken away where it stands
    await expect(cards(page).locator('[data-meeting-move]')).toHaveCount(4)
    const broken = cardOf(page, 'shipping is paid back for a broken item')
    await broken.locator('[data-meeting-move]').click()
    const dialog = dialogOf(page, 'meeting-place')
    await expect(dialog.locator('[data-meeting-choice]')).toHaveCount(7)
    await expect(dialog.locator('[data-meeting-choice] input:checked')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await dialog.getByText('Return an order').click()
    await dialog.locator('[data-meeting-place-save]').click()
    await expect(dialog).toHaveCount(0)
    await expect(broken.locator('[data-meeting-place]')).toHaveText(words('place.page', { path: 'Returns / Return an order' }))
    await expect(broken.locator('[data-meeting-move]')).toBeFocused()

    await broken.locator('[data-meeting-move]').click()
    await dialog.locator('[data-meeting-choice="new"] input').check()
    await dialog.locator('[data-meeting-new-title]').fill('')
    await dialog.locator('[data-meeting-place-save]').click()
    await expect(dialog.locator('[data-meeting-missing]')).toHaveText(words('move.nameMissing'))
    await dialog.locator('[data-meeting-new-title]').fill('Broken items')
    await expect(dialog.locator('[data-meeting-missing]')).toHaveCount(0)
    await dialog.locator('[data-meeting-new-folder]').selectOption({ label: 'Returns' })
    await dialog.locator('[data-meeting-place-save]').click()
    await expect(dialog).toHaveCount(0)
    await expect(broken.locator('[data-meeting-place]')).toHaveText(words('place.new', { path: 'Returns' }))
    await expect(broken.locator('[id$="-title"]')).toHaveText('Broken items')
    // Escape leaves everything as it is
    await broken.locator('[data-meeting-move]').click()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(broken.locator('[id$="-title"]')).toHaveText('Broken items')
    expect(await suggestionsOf(shop)).toEqual([])
  })

  await test.step('the press: three changes wait, the opposite is a contradiction on its page, the new page is a draft in the tree', async () => {
    await suggestButton(page).click()
    await expect(panelOf(page).locator('[data-meeting-taken]')).toHaveText(words('taken.done_other', { count: 5 }))
    await expect(suggestButton(page)).toHaveCount(0)
    expect(await suggestionsOf(shop)).toEqual(['Return an order', 'Return an order', 'Return an order'])
    const { items } = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: shop.pages.Refunds!.documentId } })
    expect(items.map((one) => one.kind)).toEqual(['contradicts'])
    await cardOf(page, 'the shipping is not paid back').locator('[data-meeting-result="comment"]').click()
    await page.waitForURL(new RegExp(shop.pages.Refunds!.slug))
    await expect(page.locator('[data-comment-thread-view]')).toContainText('THE SYSTEM SHALL not pay back the shipping costs')
    await expect(page.locator('.document-tree')).toContainText('Broken items')
  })

  await test.step('taken, the statement says what was decided, and its source is the minute in which it was said', async () => {
    const thread = page.locator('[data-comment-thread-view]')
    const { documentId } = shop.pages.Refunds!
    const sources = async () =>
      (await clientOf(team).call('specs.sources.list', { params: { orgId: team.orgId, documentId } })).items.filter((s) => s.state === 'active' && s.anchorText.includes('not pay back')).map((s) => [s.anchorText, s.spoken?.second])
    await thread.locator('[data-offer-main]').click()
    await expect(thread.locator('[data-offer-waits]')).toBeVisible()
    await thread.locator('[data-offer-accept]').click()
    await expect.poll(sources).toEqual([['THE SYSTEM SHALL not pay back the shipping costs', 202]])
    await page.locator('.frame-panel').getByRole('tab', { name: en('specs.frame.connections') }).click()
    await expect(page.locator('.frame-panel [data-source-kind="knowledge"]').filter({ hasText: 'we do not pay it back any more' }).locator('[data-source-headings]')).toContainText('3:22')
  })
})

testBefore('who reads only has no buttons, who is asked has them, and another organisation finds nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const shop = await meetingShop(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize(DESK)

  await test.step('a viewer, before anybody had it read, and after', async () => {
    await openShown(viewer, team, `${shop.filePath(file)}?panel=meeting`, panelOf(viewer))
    await expect(panelOf(viewer).locator('[data-meeting-none="role"]')).toHaveText(words('not.role'))
    await expect(panelOf(viewer).getByRole('button')).toHaveCount(0)
    await putFound(shop, file, WEEKLY_MEETING)
    await reloadShown(viewer, team, panelOf(viewer))
    await expect(cards(viewer)).toHaveCount(4)
    await expect(panelOf(viewer).locator('[data-meeting-read-only]')).toHaveText(words('readOnly'))
    await expect(panelOf(viewer).locator('[data-meeting-tick], [data-meeting-suggest], [data-meeting-elsewhere], [data-meeting-make-item], [data-meeting-again]')).toHaveCount(0)
    await expect(panelOf(viewer).locator('[data-meeting-minute]')).toHaveCount(6)
    await expectNoSeriousViolations(viewer)
  })

  await test.step('somebody was asked: it says by whom, and their press makes it', async () => {
    const editor = team.people[EDITOR]!
    await systemSql([
      `update spec_meeting_points set state = 'asked', asked_user_id = ${literal(editor.userId)}, asked_by = ${literal(team.owner.userId)}, asked_at = now()
       where file_id = ${literal(file)} and short = 'the higher number is kept'`,
    ])
    await reloadShown(viewer, team, panelOf(viewer))
    await expect(cardOf(viewer, 'the higher number is kept').locator('[data-meeting-outcome]')).toHaveText(words('asked.other', { name: 'Eddie Editor' }))
    await editor.page.setViewportSize(DESK)
    await openShown(editor.page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(editor.page))
    const asked = cardOf(editor.page, 'the higher number is kept')
    await expect(asked.locator('[data-meeting-outcome]')).toHaveText(words('asked.you', { name: 'Olivia Owner' }))
    for (const other of ['no longer sold', 'tried again', 'not before February']) await cardOf(editor.page, other).locator('[data-meeting-tick]').uncheck()
    await expect(suggestButton(editor.page)).toHaveText(words('suggest_one', { count: 1 }))
    await suggestButton(editor.page).click()
    await expect(asked.locator('[data-meeting-outcome]')).toContainText(words('done.suggestion.pending', { name: 'Eddie Editor' }))
    // whoever has it open sees that it was done
    await expect(cardOf(viewer, 'the higher number is kept').locator('[data-meeting-outcome]')).toContainText(words('done.suggestion.pending', { name: 'Eddie Editor' }), { timeout: 40_000 })
  })

  await test.step('something to do becomes a work item by a press of its own', async () => {
    const { page } = team.people[EDITOR]!
    const todo = panelOf(page).locator('[data-meeting-kind="todo"]')
    await expect(todo).toContainText('send legal our text for the invoice (Adam)')
    await todo.locator('[data-meeting-make-item]').click()
    await expect(todo.locator('[data-meeting-outcome]')).toContainText(words('done.work_item.done', { name: 'Eddie Editor', key: `${shop.project.key}-1` }))
    await todo.locator('[data-meeting-result="work_item"]').click()
    await page.waitForURL(new RegExp(`${shop.project.key}-1`))
    await expect(page.locator('main')).toContainText('Send the legal team our text for the invoice.')
  })

  await test.step('another organisation finds neither the page nor the decisions', async () => {
    const context = await browser.newContext()
    const outsider = await context.newPage()
    await signInAs(outsider, 'owner@globex.test')
    const answer = await outsider.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${shop.project.id}/meetings/${file}`)
    expect(answer.status()).toBe(404)
    await openShown(outsider, team, `${shop.filePath(file)}?panel=meeting`, outsider.locator('main').first())
    await expect(outsider.locator('body')).not.toContainText('higher number')
    await expect(panelOf(outsider)).toHaveCount(0)
    await context.close()
  })
})

testBefore('a reading that goes on, stops, goes on, is old, and found nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  await connectModel(team)
  const file = await uploadMeeting(shop, PRICES_MEETING)
  const { page, consoleGuard } = team.people[EDITOR]!
  page.setDefaultTimeout(20_000)
  await page.setViewportSize(DESK)
  await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))

  await test.step('nobody is named: a time for each paragraph, and no name', async () => {
    await expect(line(page, 5)).toContainText('Guten Morgen zusammen.')
    await expect(page.locator('[data-spoken-lines]').first()).not.toContainText('Unknown')
  })

  await test.step('it reads, and somebody stops it', async () => {
    await panelOf(page).locator('[data-meeting-find-decisions]').click()
    const stop = panelOf(page).locator('[data-meeting-stop]')
    await expect(stop.or(panelOf(page).locator('[data-meeting-stopped]')).first()).toBeVisible()
    if (await stop.isVisible()) {
      await expect(panelOf(page)).toContainText(words('reading'))
      await expectNoSeriousViolations(page)
      await stop.click()
    }
    await expect(panelOf(page).locator('[data-meeting-stopped]')).toContainText(words('stoppedAtFirst'), { timeout: 30_000 })
    await expect(panelOf(page).locator('[data-meeting-go-on]')).toHaveText(words('tryAgain'))
  })

  await test.step('it stopped at 60 %: what was found up to there, how far it came, why, and the way on', async () => {
    await putFound(shop, file, PRICES_MEETING, { parts: 5, partsRead: 3, refusal: { code: 'quota_exceeded', reason: 'specs.agent_jobs.daily' }, only: (short) => !short.includes('180') && !short.includes('three refused') })
    await reloadShown(page, team, panelOf(page))
    await expect(cards(page)).toHaveCount(3)
    const stopped = panelOf(page).locator('[data-meeting-stopped]')
    await expect(stopped).toContainText(words('stoppedAt', { far: words('farTime', { until: '4:37', of: '7:41' }) }))
    await expect(stopped).toContainText(en('specs.agent.errors.jobsDaily'))
    await expectNoSeriousViolations(page)
    // what was found can be suggested already
    await expect(suggestButton(page)).toHaveText(words('suggest_other', { count: 3 }))
    // nobody is named, so a paragraph has one time for all of it: a decision that is said later in it is marked there, and its minute leads to it
    expect(await page.locator('[data-spoken-line][data-decided]').evaluateAll((all) => all.map((one) => Number(one.getAttribute('data-spoken-line'))))).toEqual([48, 130, 210])
    const minute = cards(page).nth(1).locator('[data-meeting-minute]')
    await expect(minute).toHaveAccessibleName(words('line.show', { time: '2:22' }))
    await minute.click()
    await expect(page.locator('[data-spoken-shown]')).toHaveCount(1)
    await expect(line(page, 130)).toHaveAttribute('data-spoken-shown', '')
    await expect(line(page, 130)).toBeInViewport()
    await stopped.locator('[data-meeting-go-on]').click()
    await expect(page.locator('[data-meeting-progress="3/5"], [data-meeting-stopped]:not([data-meeting-stopped="quota_exceeded"])').first()).toBeVisible()
    await expect(cards(page)).toHaveCount(3)
  })

  await test.step('the words of the file changed: it says so, and offers to read again', async () => {
    await putFound(shop, file, PRICES_MEETING)
    await systemSql([`update spec_meeting_readings set file_version = file_version + 1, words_hash = repeat('1', 64), left_out = 2, is_cut = true where file_id = ${literal(file)}`])
    await reloadShown(page, team, panelOf(page))
    await expect(panelOf(page).locator('[data-meeting-old]')).toContainText(words('old'))
    await expect(panelOf(page).locator('[data-meeting-again]')).toHaveCount(1)
    await expect(panelOf(page).locator('[data-meeting-left-out="2"]')).toHaveText(words('leftOut_other', { count: 2 }))
    await expect(panelOf(page).locator('[data-meeting-cut]')).toHaveText(words('cut'))
  })

  await test.step('nothing was decided: it says so', async () => {
    await putFound(shop, file, PRICES_MEETING, { only: () => false })
    await reloadShown(page, team, panelOf(page))
    await expect(panelOf(page).locator('[data-meeting-nothing]')).toHaveText(words('nothing'))
    await expect(cards(page)).toHaveCount(0)
    await expect(suggestButton(page)).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })
})

testBefore('slow and refused answers: a press counts once, says what went wrong, and goes again', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await meetingShop(team, { [EDITOR]: 'editor' })
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  await putFound(shop, file, WEEKLY_MEETING)
  const { page, consoleGuard } = team.people[EDITOR]!
  page.setDefaultTimeout(20_000)
  await page.setViewportSize(DESK)

  await test.step('the decisions cannot be read: it says so, and reads them again', async () => {
    consoleGuard.allow(/status of 50[03]/)
    await page.route(`**/meetings/${file}`, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now', requestId: 'x' } } }))
    await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
    await expect(panelOf(page).locator('[data-specs-problem]')).toBeVisible({ timeout: 30_000 })
    // the text of the meeting is there all the same
    await expect(line(page, 92)).toBeVisible()
    await page.unroute(`**/meetings/${file}`)
    await panelOf(page).getByRole('button', { name: en('specs.project.retry') }).click()
    await expect(cards(page)).toHaveCount(4)
  })

  await test.step('three seconds: one request, and the button says what it does', async () => {
    const sent: string[] = []
    await page.route(`**/meetings/${file}/suggest`, async (route) => {
      sent.push(route.request().postData() ?? '')
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No', requestId: 'x' } } })
    })
    await suggestButton(page).click()
    await expect(suggestButton(page)).toHaveText(words('suggesting'))
    await expect(suggestButton(page)).toBeDisabled()
    await expect(cards(page).locator('[data-meeting-tick]:enabled')).toHaveCount(0)
    await suggestButton(page).click({ force: true })
    await expect(page.getByText(en('web.common.unexpected'))).toBeVisible()
    expect(sent).toHaveLength(1)
    expect(await suggestionsOf(shop)).toEqual([])
    await page.unroute(`**/meetings/${file}/suggest`)
  })

  await test.step('a tick that is refused comes back', async () => {
    await page.route(`**/meetings/${file}/points/*`, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No', requestId: 'x' } } }))
    await cardOf(page, 'tried again').locator('[data-meeting-tick]').click()
    await expect(page.getByText(en('web.common.unexpected')).first()).toBeVisible()
    await expect(cardOf(page, 'tried again').locator('[data-meeting-tick]')).toBeChecked()
    await page.unroute(`**/meetings/${file}/points/*`)
  })

  await test.step('somebody else was faster: nothing is written twice', async () => {
    const [first, ...rest] = (await meetingOf(shop, file, EDITOR)).points.filter((p) => p.place !== null)
    await clientOf(team).call('specs.meetings.suggest', { params: { ...shop.params, fileId: file }, body: { points: [first!.id] } })
    await suggestButton(page).click()
    await expect(cards(page).locator('[data-meeting-result]')).toHaveCount(4)
    expect(rest).toHaveLength(3)
    expect(await suggestionsOf(shop)).toEqual(['Basket merge', 'Basket merge', 'Basket merge'])
  })
})

testBefore('on a phone, in the dark, at 200 % and with the keyboard alone', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const shop = await meetingShop(team)
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  await keepRecording(shop, file, 310)
  await putFound(shop, file, WEEKLY_MEETING)
  const { page } = team.owner
  page.setDefaultTimeout(20_000)
  for (const [width, height, colorScheme] of [[1280, 800, 'light'], [390, 844, 'light'], [320, 700, 'dark'], [720, 450, 'dark']] as const) {
    await test.step(`${width} px, ${colorScheme}`, async () => {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height })
      await openShown(page, team, shop.filePath(file), fileOf(page))
      await expect(line(page, 92)).toHaveAttribute('data-decided', /./)
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      const hint = page.locator('[data-meeting-hint-open]')
      if (await hint.isVisible()) await hint.click()
      await expect(suggestButton(page)).toBeVisible()
      await noWiderThanScreen(page)
      await expectNoSeriousViolations(page)
      await cardOf(page, 'not before February').scrollIntoViewIfNeeded()
      await cardOf(page, 'not before February').locator('[data-meeting-minute]').click()
      await expect(page.locator('[data-knowledge-player="playing"]')).toHaveCount(1)
    })
  }

  await test.step('the keyboard: untick, tick, suggest', async () => {
    await page.setViewportSize(DESK)
    await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
    const tick = cardOf(page, 'the higher number is kept').locator('[data-meeting-tick]')
    await tick.focus()
    await page.keyboard.press('Space')
    await expect(suggestButton(page)).toHaveText(words('suggest_other', { count: 3 }))
    await page.keyboard.press('Space')
    await expect(suggestButton(page)).toHaveText(words('suggest_other', { count: 4 }))
    // the marked line: its button leads to the card
    await page.locator('[data-spoken-line="281"] [data-decided-card]').focus()
    await page.keyboard.press('Enter')
    await expect(cardOf(page, 'tried again')).toBeFocused()
    for (let i = 0; i < 20 && !(await suggestButton(page).evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(panelOf(page).locator('[data-meeting-taken]')).toBeFocused()
    await expect(panelOf(page).locator('[data-meeting-taken]')).toHaveText(words('taken.done_other', { count: 4 }))
  })
})

test('typed notes, a picture and any other file: offered where it may be a meeting, and in the menu of every file', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const shop = await meetingShop(team, { [VIEWER]: 'viewer' })
  const client = clientOf(team)
  const { page } = team.owner
  page.setDefaultTimeout(20_000)
  await page.setViewportSize(DESK)

  await test.step('a text that nobody recorded: the menu of the file has it', async () => {
    const file = await uploadFile(shop, 'handbook.md', Buffer.from('# Handbook\n\nWe decided to take the higher number.\n'), 'text/markdown')
    await openShown(page, team, shop.filePath(file), fileOf(page))
    await expect(fileOf(page)).toContainText('We decided to take the higher number.')
    await expect(panelOf(page)).toHaveCount(0)
    await expect(page.locator('[data-meeting-hint]')).toHaveCount(0)
    await barAction(page, words('find'))
    await expect(panelOf(page).locator('[data-meeting-none="ready"]')).toHaveText(words('intro'))
    await expect(panelOf(page).locator('[data-meeting-find-decisions]')).toBeVisible()
    // who may not have it read is not offered that, only to see what was found
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, shop.filePath(file), fileOf(viewer))
    await barAction(viewer, words('show'))
    await expect(panelOf(viewer).locator('[data-meeting-none="role"]')).toHaveText(words('not.role'))
    await expect(panelOf(viewer).getByRole('button')).toHaveCount(0)
  })

  await test.step('notes: a quiet button, and the words that decided something lead to their card', async () => {
    const quote = 'We decided that a failed merge is tried again.'
    const { file } = await client.call('specs.knowledge.project.createNote', { params: shop.params, body: { name: 'weekly.md', markdown: `# Weekly\n\n${quote} Lunch was good.\n` } })
    await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: file.id } })).file.status, { timeout: 60_000 }).toBe('ready')
    await openShown(page, team, shop.filePath(file.id), fileOf(page))
    const agent = page.locator('.frame-panel').getByRole('tab', { name: en('specs.frame.agent') })
    await agent.click()
    await panelOf(page).locator('[data-meeting-ask]').click()
    await expect(panelOf(page).locator('[data-meeting-none="ready"]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  await test.step('a file and a note whose name says that they are a meeting: the button stands above the text', async () => {
    const text = '# Notes\n\nWe decided to take the higher number.\n'
    const uploaded = await uploadFile(shop, 'Meeting 12 Dec.md', Buffer.from(text), 'text/markdown')
    const { file: note } = await client.call('specs.knowledge.project.createNote', { params: shop.params, body: { name: 'Workshop returns', markdown: text } })
    await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: note.id } })).file.status, { timeout: 60_000 }).toBe('ready')
    // beside the agent's tab, which has the same button, there is no second one
    await expect(page.locator('[data-meeting-hint]')).toHaveCount(0)
    await page.locator('.frame-panel').getByRole('tab', { name: en('specs.frame.comments') }).click()
    const hint = (at: Page) => at.locator('[data-meeting-hint="none"]')
    for (const id of [uploaded, note.id]) {
      await openShown(page, team, shop.filePath(id), hint(page))
      await expect(hint(page)).toContainText(words('intro'))
      await expect(hint(page).getByRole('button', { name: words('find') })).toBeInViewport({ ratio: 1 })
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(hint(page).getByRole('button', { name: words('find') })).toBeVisible()
      await noWiderThanScreen(page)
      await page.setViewportSize(DESK)
    }
    // who may not have it read is told nothing of it
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, shop.filePath(uploaded), fileOf(viewer))
    await expect(fileOf(viewer)).toContainText('We decided to take the higher number.')
    await expect(viewer.locator('[data-meeting-hint]')).toHaveCount(0)
  })

  await test.step('a picture without a description has no words yet', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const file = await uploadFile(shop, 'whiteboard.png', png, 'image/png')
    await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
    await expect(panelOf(page).locator('[data-meeting-none="no_text"]')).toHaveText(words('not.no_text'))
    await panelOf(page).getByRole('button', { name: en('specs.knowledge.page.describe') }).click()
    await expect(page.locator('[data-knowledge-about] textarea')).toBeVisible()
  })

  await test.step('switched off, the page speaks of none of it, and the text looks as before', async () => {
    const file = await uploadMeeting(shop, WEEKLY_MEETING)
    await putFound(shop, file, WEEKLY_MEETING)
    await setFlag('specs.meeting_points', '--deny-org', team.orgSlug)
    await expect.poll(async () => (await client.call('flags.org', { params: { orgId: team.orgId } })).flags['specs.meeting_points'], { timeout: 30_000 }).toBe(false)
    await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, fileOf(page))
    await expect(fileOf(page)).toContainText('Take the higher number.')
    await expect(page.locator('[data-meeting], [data-meeting-hint], [data-spoken-line], [data-decided]')).toHaveCount(0)
  })
})

test('"not before February" stands at the phase, where a person changes it; and a project can leave out who said something', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const shop = await meetingShop(team)
  const file = await uploadMeeting(shop, WEEKLY_MEETING)
  await putFound(shop, file, WEEKLY_MEETING)
  const { page } = team.owner
  await page.setViewportSize(DESK)
  const work = `${specsPaths.project(team.orgSlug, 'SHOP')}/items`
  const note = async () => (await clientOf(team).call('specs.phases.list', { params: shop.params })).items.flatMap((p) => (p.note === undefined ? [] : [`${p.name}: ${p.note}`]))

  await test.step('the press writes it at the phase of the page', async () => {
    await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
    await expect(cards(page)).toHaveCount(4)
    await suggestButton(page).click()
    await expect(cards(page).locator('[data-meeting-result]')).toHaveCount(4)
    expect(await note()).toEqual([expect.stringMatching(/^Spring release: .*not before February/)])
  })
  await test.step('the list by phase and the roadmap say it', async () => {
    const inList = page.locator('[data-phase-said]')
    await openShown(page, team, work, inList)
    await expect(inList).toContainText('not before February')
    const said = page.locator('[data-roadmap-lane] [data-phase-said]')
    await openShown(page, team, `${work}/roadmap?lanes=phase`, said)
    await expect(said).toContainText('not before February')
    // it has its own line in the lane, inside of it
    expect(await said.evaluate((one) => one.parentElement!.getBoundingClientRect().bottom - one.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0)
    await expectNoSeriousViolations(page)
  })
  await test.step('a person changes it and takes it away', async () => {
    await page.locator('[data-roadmap-phases]').click()
    const field = page.locator(`[data-phase-note="${shop.phases['Spring release']}"]`)
    await expect(field).toHaveValue(/not before February/)
    await expectNoSeriousViolations(page)
    await field.fill('Invoice payment: not before March\nAsk the bank first')
    await field.press('Tab')
    await expect.poll(note).toEqual(['Spring release: Invoice payment: not before March\nAsk the bank first'])
    await field.fill('')
    await field.press('Tab')
    await expect.poll(note).toEqual([])
    await expect(page.locator('[data-phase-said]')).toHaveCount(0)
  })
  await test.step('without the names it was a participant, on the cards and at the source', async () => {
    const names = page.locator('[data-speaker-names]')
    await openShown(page, team, specsPaths.settings(team.orgSlug, 'SHOP', 'general'), names)
    await expect(names).toBeChecked()
    await names.uncheck()
    await page.locator('[data-save-project]').click()
    await expect(page.getByText(en('specs.project.settings.saved'))).toBeVisible()
    await expectNoSeriousViolations(page)
    await reloadShown(page, team, names)
    await expect(names).not.toBeChecked()
    await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
    const card = cardOf(page, 'the higher number is kept')
    await card.getByText(words('words'), { exact: true }).click()
    await expect(card.locator('[data-meeting-said]')).toContainText(words('saidBy', { name: words('participant'), time: '1:32' }))
    await expect(panelOf(page)).not.toContainText('Olivia, at')
    await openShown(page, team, shop.pages['Basket merge']!.path, page.locator('[data-change-card], [data-suggestion-id]').first())
    await expect(page.getByText(`weekly-12-december.vtt, ${words('participant')}, at 1:32`).first()).toBeVisible()
  })
})
