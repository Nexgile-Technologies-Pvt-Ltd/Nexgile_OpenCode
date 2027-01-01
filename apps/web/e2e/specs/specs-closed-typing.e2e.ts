/**
 * WLK-6: a form that closes while somebody writes in it, because a colleague was faster, loses no word. What was typed stands on a card over the
 * page, to copy, and goes only when its person removes it. A form that they sent, or closed themselves, leaves no card. The rule of when a form
 * closed without its person is in src/shell/__tests__/closed-typing.browser.test.ts; a page and a side sheet of something that is gone show the
 * words themselves (`specs-side-sheet`).
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { basketDifference, basketShop, decideDifference, found, reopenDifference } from './support/differences.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const WHY = 'The voucher of May says ninety days, and customers were told so in a letter.'

test('the reason for an answer that somebody else gave first stands there to copy, whether it was sent a moment too late or not at all', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await basketShop(team, fakeGithub, { [EDITOR]: 'editor' })
  await found(shop, [basketDifference(shop)])
  const { page, context, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow(/status of 409/)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 320, height: 720 })
  const card = page.locator('[data-kept-typing]')
  const field = page.locator('[data-difference-reason]')
  const write = async (words = WHY) => {
    await page.locator('[data-difference-way="not"]').click()
    await field.fill(words)
  }
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/differences/1`, page.locator('[data-difference-way="not"]'))

  // closed with Cancel: the person let go of it
  await write('Nobody knows any more why it was sixty.')
  await page.locator('[data-difference-cancel]').click()
  await expect(field).toHaveCount(0)

  // somebody else answers in the middle of the sentence
  await write()
  await decideDifference(shop, { answer: 'code_wrong' })
  await expect(field).toHaveCount(0, { timeout: 30_000 })
  await expect(card).toContainText(WHY)
  await expect(card).toContainText(en('web.keptTyping.closed'))
  await expect.poll(() => sideways(page)).toEqual([])
  await expectNoSeriousViolations(page, { include: '[data-kept-typing]' })
  await card.locator('[data-kept-copy]').click()
  await expect(card.getByRole('status').last()).toHaveText(en('web.keptTyping.copied'))
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(WHY)
  await card.locator('[data-kept-close]').click()
  await expect(card).toHaveCount(0)

  // a moment too late: the server refuses it, and the page shows what was decided
  await reopenDifference(shop)
  await expect(page.locator('[data-difference-way="not"]')).toBeVisible({ timeout: 30_000 })
  await write()
  await page.route(/\/differences\/1\/decide$/, async (route) => {
    await decideDifference(shop, { answer: 'code_wrong' })
    await route.continue()
  })
  await page.locator('[data-difference-not-send]').click()
  await expect(page.locator('[data-difference-notice]')).toHaveText(en('specs.differences.lost.decided'))
  await expect(card).toContainText(WHY)
  await card.locator('[data-kept-close]').click()
  await page.unroute(/\/differences\/1\/decide$/)

  // sent in time: no card
  await reopenDifference(shop)
  await expect(page.locator('[data-difference-way="not"]')).toBeVisible({ timeout: 30_000 })
  await write()
  await page.locator('[data-difference-not-send]').click()
  await expect(page.locator('[data-difference-result]')).toBeVisible()
  await expect(field).toHaveCount(0)
  await holds(() => card.count(), 0, 1_000, 'the cards after an answer that was sent')
})

test('the title of a work item is stored when its field is left with Tab: nobody is told that it was not sent', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Sort the basket' } })
  const { page } = team.people[EDITOR]!
  const title = page.locator('[data-item-field-open="title"]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items/SHOP-1`, title)
  await title.click()
  await page.locator('input[data-item-field="title"]').fill(WHY)
  const stored = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.ok())
  await page.keyboard.press('Tab')
  await stored
  await expect(title).toHaveText(WHY)
  await holds(() => page.locator('[data-kept-typing]').count(), 0, 1_000, 'the cards after Tab')
})
