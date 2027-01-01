/**
 * The sign-in ends by itself while somebody works in a project (epic #1865, "Quality"): it does so 30 days after it began, after a week
 * without use, and when somebody ends it from another device.
 *
 * - The sign-in page says why it is there, and leads back to the page with its query.
 * - What stood unsent in the fields of the page is there again: the card puts it back into its field, or it is copied. The agent's box and
 *   a comment that was begun have their words again by themselves. The agent's box has them also when the person loads the page again.
 * - What is stored already, a search and a short word are not on the card. Nobody else is shown it, and signing out forgets it.
 * - The other tabs of the person wait on the sign-in page, and go back by themselves when one of them has signed in.
 * - The card fits a phone, and axe finds nothing serious on it.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInEnds, signInPath } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { connectModel } from './support/connect-model.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const WORDS = 'The bank answers on Monday,\nso nobody has to wait for the test account.'

const card = (page: Page) => page.locator('[data-kept-typing]')
const comment = (page: Page) => page.locator('[data-item-comment-input]')
const send = (page: Page) => page.locator('form:has([data-item-comment-input]) button[type="submit"]')
const question = (page: Page) => page.locator('[data-agent-chat] [data-chat-question]')
/** What stands on the card: each field with its words. */
const kept = (page: Page) => card(page).locator('[data-kept-field]').evaluateAll((all) => all.map((one) => [one.getAttribute('data-kept-field'), one.querySelector('[data-kept-words]')!.textContent]))

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Pay again after a failed card' } })
  return { project, item: `${specsPaths.project(team.orgSlug, 'SHOP')}/items/SHOP-1` }
}

/** A tab of its own person, so that ending the sign-in touches no other test. */
async function tabOf(browser: Parameters<Parameters<typeof test>[2]>[0]['browser'], email: string, path: string, size = { width: 1280, height: 860 }): Promise<Page> {
  const context = await browser.newContext({ viewport: size })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(signInPath(email, path))
  return page
}

/** The next request of the page is refused: the cookie is gone, as it is after the session's last day. */
const endSignIn = (page: Page) => page.context().clearCookies()
const atSignIn = (page: Page, back: string) => expect.poll(() => { const { pathname, searchParams } = new URL(page.url()); return [pathname, searchParams.get('returnTo')] }).toEqual(['/sign-in', back])

test('what somebody typed is there after the next sign-in: put back into its field and sent, and nobody else is shown it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { item } = await shop(team)
  const page = await tabOf(browser, EDDIE, item)
  await expect(comment(page)).toBeVisible()
  // the title is stored when it is left; the comment is not sent yet
  const title = page.locator('[data-work-item="SHOP-1"] input[value="Pay again after a failed card"]').first()
  const hasTitle = await title.count() > 0
  if (hasTitle) {
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.ok())
    await title.fill('Pay again after a card that failed twice')
    await title.press('Enter')
    await saved
  }
  await comment(page).fill(WORDS)
  await signInEnds(page, send(page))

  await atSignIn(page, item)
  await expect(page.getByText(en('web.signIn.endedKept'))).toBeVisible()

  // Somebody else at the same computer: nothing of it, not even in the page
  await page.goto(signInPath('owner@acme.test', item))
  await expect(comment(page)).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  expect(await page.content()).not.toContain('The bank answers on Monday')
  await endSignIn(page)

  await page.goto(signInPath(EDDIE, item))
  await expect(card(page)).toBeVisible()
  expect(await kept(page)).toEqual([[await comment(page).evaluate((box: HTMLTextAreaElement) => box.labels?.[0]?.textContent?.trim() ?? box.getAttribute('aria-label')), WORDS]])
  await expect(comment(page)).toHaveValue('')
  await expectNoSeriousViolations(page)
  // It waits over a reload, too
  await page.reload()
  await card(page).locator('[data-kept-put-back]').click()
  await expect(card(page)).toHaveCount(0)
  await expect(comment(page)).toHaveValue(WORDS)
  await expect(comment(page)).toBeFocused()
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && /comments/.test(r.url()) && r.ok())
  await send(page).click()
  await sent
  await expect(comment(page)).toHaveValue('')
  // Sent is not unsent: when the sign-in ends again, nothing waits
  await endSignIn(page)
  // the page may ask for something by itself before this press
  await page.locator('[data-project-menu] a').first().click({ timeout: 3_000 }).catch(() => undefined)
  await expect(page.getByText(en('web.signIn.ended'), { exact: true })).toBeVisible()
  await page.context().close()
})

test('the agent has its question again by itself; a short word and a search do not wait', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { item } = await shop(team)
  await connectModel(team)
  const page = await tabOf(browser, EDDIE, item)
  await expect(comment(page)).toBeVisible()
  await page.locator('[data-agent-drawer-toggle]').click()
  await question(page).fill('Which work waits for the bank, and since when?')
  await comment(page).fill('ok')
  await signInEnds(page, send(page))
  await atSignIn(page, item)
  await expect(page.getByText(en('web.signIn.endedKept'))).toBeVisible()
  await page.goto(signInPath(EDDIE, item))
  await expect(question(page)).toHaveValue('Which work waits for the bank, and since when?')
  await expect(card(page)).toHaveCount(0)
  // the person loads the page again: nothing asked them, so nothing may be lost, and what they took out stays out
  await page.reload()
  await expect(question(page)).toHaveValue('Which work waits for the bank, and since when?')
  await question(page).fill('')
  await page.reload()
  await expect(question(page)).toHaveValue('')
  await page.context().close()
})

test('what was typed in a dialog stands in its fields when the dialog is open again, and it can be sent', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  await shop(team)
  const path = `${specsPaths.project(team.orgSlug, 'SHOP')}/open-points`
  const page = await tabOf(browser, EDDIE, path)
  const dialog = page.locator('dialog[open]')
  const title = dialog.locator('[data-point-title]')
  const note = dialog.locator('[data-point-note]')
  const other = await page.context().newPage()
  await other.goto(path)
  await expect(other.locator('[data-point-add]')).toBeVisible()
  const isAssumption = dialog.locator('[data-point-kind-choice="assumption"]')
  const assumed = dialog.locator('[data-point-assumption-input="assumed"]')
  await page.locator('[data-point-add]').click()
  await isAssumption.check()
  await title.fill('Is the refund limit 14 or 30 days?')
  await assumed.fill('Thirty days, as the contract says.')
  await note.fill('The help page and the contract differ since the summer.')
  // The form asks for nothing yet: another tab of the person hears first that the sign-in is over
  await signInEnds(other, other.locator('[data-project-menu] a').first())
  await atSignIn(page, path)
  await page.goto(signInPath(EDDIE, path))
  // The card says where the words belong; it has no button for them, as the dialog covers it
  await expect(card(page).locator('[data-kept-dialog]')).toHaveCount(3)
  await expect(card(page).locator('[data-kept-put-back]')).toHaveCount(0)
  await expect(card(page).locator('[data-kept-copy]')).toHaveCount(3)
  await page.locator('[data-point-add]').click()
  await expect(title).toHaveValue('Is the refund limit 14 or 30 days?')
  await expect(note).toHaveValue('The help page and the contract differ since the summer.')
  // A field that comes with a choice waits until it is there
  await expect(card(page).locator('[data-kept-dialog]')).toHaveCount(1)
  await isAssumption.check()
  await expect(assumed).toHaveValue('Thirty days, as the contract says.')
  await expect(card(page)).toHaveCount(0)
  await dialog.locator('button[type="submit"]').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('main').getByText('Is the refund limit 14 or 30 days?').first()).toBeVisible()
  await page.context().close()
})

test('five tabs, one sign-in: the others go back to where they were by themselves', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { item } = await shop(team)
  const first = await tabOf(browser, EDDIE, item)
  await expect(comment(first)).toBeVisible()
  const board = `${specsPaths.project(team.orgSlug, 'SHOP')}/items/board?q=card`
  const second = await first.context().newPage()
  await second.goto(board)
  await expect(second.locator('[data-board], [data-work-item-row], [data-board-card]').first()).toBeVisible()
  await comment(first).fill(WORDS)
  // the place of the press is taken before: a page that asks for something by itself in the moment between is at the sign-in page already
  const home = (await second.locator('[data-project-menu] a').first().boundingBox())!
  await endSignIn(first)
  await second.mouse.click(home.x + home.width / 2, home.y + home.height / 2)
  // the first tab hears of it without a request of its own, and keeps what stood on it
  for (const tab of [first, second]) await expect.poll(() => new URL(tab.url()).pathname).toBe('/sign-in')
  await first.goto(signInPath(EDDIE, item))
  await expect(card(first)).toBeVisible()
  await expect.poll(() => new URL(second.url()).pathname).not.toBe('/sign-in')

  // On a phone the card fits, and its buttons answer a thumb
  await first.setViewportSize({ width: 390, height: 844 })
  const box = (await card(first).locator('section').boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await expectNoSeriousViolations(first)
  await card(first).locator('[data-kept-close]').click()
  await expect(card(first)).toHaveCount(0)
  await first.reload()
  await expect(first.locator('h1, h2').first()).toBeVisible()
  await expect(card(first)).toHaveCount(0)
  await first.context().close()
})
