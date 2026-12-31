/**
 * BIG-3 (#2267): pages of the agent are sent to somebody who reads and accepts them, changes of pages that exist go with the press, and an
 * organisation can want the pages of a spec one by one; on the local stack with the switch `specs.full_depth` (no model is needed).
 *
 * - **Send to somebody**: the flagged ones are chosen first; the person finds them under "Waits for you", reads and accepts them, and sees nothing
 *   else of the chat; whoever sent them sees it, and takes back what still waits. Who may not make pages cannot be chosen; another organisation
 *   gets nothing.
 * - **A change** of a page goes into its text with the press and out again with Undo. One of a page that somebody else changed in the last day
 *   has a flag with their name, and stays.
 * - **One by one**: the owner switches it on, and the press leaves out the page of the spec, which is accepted alone.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { caretAtEndOf, editorArea, editorContent, seedDocuments, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'
import { chatWithPages, openPoint, shopPages, small, type WrittenChat } from './support/written-pages.ts'

const KEY = 'SHOP'
const [OLIVIA, EDDIE, MIA, VIC, GRACE] = ['owner@acme.test', 'editor@acme.test', 'member@acme.test', 'viewer@acme.test', 'owner@globex.test']
const soon = { timeout: 30_000 }

const row = (page: Page, title: string) => page.locator('[data-page-to-take]').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
const all = (page: Page) => page.locator('[data-take-over-all-clean]')
const bar = (page: Page, state: string) => page.locator(`[data-take-bar="${state}"]`)
const dialog = (page: Page) => page.locator('dialog[open]')

async function shop(team: SpecsTeam, members: Record<string, 'editor' | 'viewer'> = {}) {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Alpine Outfitters', key: KEY })
  for (const [email, role] of Object.entries(members)) await addProjectMember(team, project.id, email, role)
  const against = await openPoint(team, project.id, 1, 'contradiction', 'The handbook lets a customer cancel until the order is shipped, the code refuses once it is paid')
  const unclear = await openPoint(team, project.id, 2, 'assumption', 'A basket is kept for 30 days')
  const chat = await chatWithPages(team, project.id, OLIVIA, [shopPages(against, unclear)])
  const home = specsPaths.project(team.orgSlug, KEY)
  return { project, chat, home, list: `${home}/take-over?chat=${chat.chatId}` }
}
/** Cards of the agent that change pages which exist, behind those of the answer. */
const changes = (chat: WrittenChat, cards: ReadonlyArray<{ documentId: string; documentTitle: string; find: string; replace: string }>) =>
  systemSql([
    `update spec_agent_chat_messages set proposals = proposals || ${literal(JSON.stringify(cards.map(({ find, replace, ...card }, i) => ({ id: `p${i + 9}`, kind: 'suggestion', summary: 'Other words', ...card, changes: [{ find, replace }], applied: null }))))}::jsonb where id = '${chat.messageIds[0]}'`,
  ])

test('three pages go to Eddie, who finds them, reads and accepts one; Olivia sees it and takes another back; the rest of the chat stays hers', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/404/)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { project, chat, home, list } = await shop(team, { [EDDIE]: 'editor', [VIC]: 'viewer' })
  await page.goto(list)
  await page.locator('[data-take-over-send="8"]').click()
  await expect(dialog(page).locator('[data-send-chosen="3"]')).toBeVisible()
  // Victor may only read, and Mia is not in the project
  const names = page.locator('[data-send-to] option:not([disabled])')
  await expect(names.filter({ hasText: 'Eddie Editor' })).toHaveCount(1)
  expect((await names.allTextContents()).join()).not.toMatch(/Victor|Mia/)
  await expect(page.locator('[data-send-pages]')).toBeDisabled()
  await page.locator('[data-send-to]').selectOption({ label: 'Eddie Editor' })
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await page.locator('[data-send-pages="3"]').click()
  await expect(page.locator('[data-take-over-sent="3"]')).toHaveText(en('specs.takeOver.send.done_other', { count: 3, n: '3', name: 'Eddie Editor' }))
  await expect(page.locator('[data-page-sent="away"]')).toHaveCount(3)
  await expectNoSeriousViolations(page)

  const eddie = team.people[EDDIE]!.page
  team.people[EDDIE]!.consoleGuard.allow(/404/)
  await openShown(eddie, team, home, eddie.locator('section[data-waits] [data-wait-kind="sent_page"], section[data-waits] [data-waits-kind="sent_page"], section[data-waits] a[href*="sent=1"]').first())
  await eddie.locator('section[data-waits] a[href*="sent=1"]').first().click()
  await expect(eddie.locator('[data-page-to-take]')).toHaveCount(3)
  await expect(eddie.locator('[data-page-sent="here"]').first()).toHaveText(en('specs.takeOver.send.fromBy', { name: 'Olivia Owner' }))
  await expectNoSeriousViolations(eddie)
  await row(eddie, 'Cancel an order').locator('[data-page-read]').click()
  await expect(eddie.locator('[data-page-open] > header h2')).toHaveText('Cancel an order')
  await expectNoSeriousViolations(eddie)
  await eddie.locator('[data-page-accept]').click()
  await expect(eddie.locator('[data-page-open] > header h2')).toHaveText('Grace period')
  // the chat itself is not his
  expect(await clientOf(team, team.people[EDDIE]!).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.chatId } }).catch((err: { status?: number }) => err.status)).toBe(404)

  await page.reload()
  await expect(page.locator('[data-page-taken]').filter({ hasText: 'Cancel an order' })).toHaveCount(1)
  await row(page, 'Grace period').locator('[data-page-take-back]').click()
  await expect(page.locator('[data-take-over-sent="1"]')).toHaveText(en('specs.takeOver.send.back_one', { count: 1, n: '1' }))
  await expect(page.locator('[data-page-sent="away"]')).toHaveCount(1)
  // Eddie had it open
  await eddie.locator('[data-page-accept]').click()
  await expect(eddie.getByText(en('specs.takeOver.send.notHere')).first()).toBeVisible()
  await eddie.goto(`${home}/take-over?sent=1`)
  await expect(eddie.locator('[data-page-to-take]')).toHaveCount(1)
  // nobody else finds anything
  const vic = team.people[VIC]!.page
  await openShown(vic, team, `${home}/take-over?sent=1`, vic.locator('[data-take-over-none]'))
  await expect(vic.locator('[data-page-to-take]')).toHaveCount(0)
  const globex = await (await browser.newContext()).newPage()
  await signInAs(globex, GRACE, '/account')
  const refused = await globex.evaluate(async ([org, id]) => (await fetch(`/api/v1/orgs/${org}/spec-projects/${id}/sent-pages`)).status, [team.orgId, project.id])
  expect([403, 404]).toContain(refused)
  await globex.context().close()
})

test('somebody who is alone in the project is led to where a colleague is added, and then sends the pages to them', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { project, list } = await shop(team)
  await page.goto(list)
  await page.locator('[data-take-over-send="8"]').click()
  // Eddie is in the organisation and may only read this project
  await expect(dialog(page).locator('[data-send-nobody]')).toContainText(en('specs.takeOver.send.nobodyThere'))
  await expect(page.locator('[data-send-pages]')).toBeDisabled()
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await dialog(page).locator('[data-add-somebody]').click()
  await expect(page).toHaveURL(new RegExp(`/specs/${KEY}/settings/members$`))
  await expect(dialog(page)).toHaveCount(0)
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await page.goBack()
  await page.locator('[data-take-over-send="8"]').click()
  await page.locator('[data-send-to]').selectOption({ label: 'Eddie Editor' })
  await expect(dialog(page).locator('[data-send-nobody]')).toHaveCount(0)
})

test('changes of pages go into their text with the press and out again; one of a page that Eddie changed today has a flag with his name', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { project, chat, home, list } = await shop(team, { [EDDIE]: 'editor' })
  const make = (name: string, title: string) => clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', title, name } })
  const [returns, invoices] = [await make('returns', 'Returns'), await make('invoices', 'Invoices')]
  await seedDocuments(team, [returns, invoices].map(({ id, title }) => ({ document: id, markdown: `# ${title}\n\n${small('OLD', `Keep ${title}`)}` })))
  const eddie = team.people[EDDIE]!.page
  await openShown(eddie, team, `${home}/features/invoices`, editorArea(eddie))
  await expect(editorContent(eddie)).toContainText('Keep Invoices')
  await caretAtEndOf(eddie, 'Keep Invoices')
  await eddie.keyboard.type(' for ten years')
  await untilStored(team, invoices.id, (text) => text.includes('for ten years'), 'what Eddie typed')
  await changes(chat, [
    { documentId: returns.id, documentTitle: 'Returns', find: 'within 2 seconds', replace: 'within 1 second' },
    { documentId: invoices.id, documentTitle: 'Invoices', find: 'within 2 seconds', replace: 'within 3 seconds' },
  ])
  await page.goto(list)
  await expect(all(page)).toHaveAttribute('data-take-over-all-clean', '6')
  await expect(page.locator('[data-take-over-panel="take-over-flagged"]').filter({ hasText: 'Eddie Editor' })).toHaveCount(1)
  await expectNoSeriousViolations(page)
  const was = await storedMarkdown(team, returns.id)
  await all(page).click()
  await expect(bar(page, 'done')).toBeVisible(soon)
  await expect(page.locator('[data-take-words]')).toHaveText(`${en('specs.takeOver.all.done_other', { count: 5, n: '5' })} ${en('specs.takeOver.all.changed_one', { count: 1, n: '1' })}`)
  await expect.poll(() => storedMarkdown(team, returns.id)).toContain('within 1 second.')
  expect(await storedMarkdown(team, invoices.id)).toContain('within 2 seconds')
  await page.locator('[data-take-undo]').click()
  await expect(bar(page, 'undone')).toBeVisible(soon)
  await expect.poll(() => storedMarkdown(team, returns.id)).toBe(was)
  await expect(all(page)).toHaveAttribute('data-take-over-all-clean', '6')
})

test('the owner wants the pages of a spec one by one: the press leaves it out, and it is accepted alone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { project, chat, list } = await shop(team, { [EDDIE]: 'editor' })
  await systemSql([`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{6}', (proposals -> 6) || '{"documentType":"spec","name":null,"specType":"feature","flow":"requirements-first","title":"Sign in with a code"}') where id = '${chat.messageIds[0]}'`])
  const settings = `/o/${team.orgSlug}/settings/ai`
  await page.goto(`${settings}#settings-ai-one-by-one`)
  await expect(page.locator('[data-accept-one-by-one="off"]')).toBeVisible()
  await page.locator('[data-accept-one-by-one-switch]').click()
  await expect(page.locator('[data-accept-one-by-one="on"]')).toContainText(en('web.settings.ai.oneByOne.savedOn'))
  await expectNoSeriousViolations(page)
  const eddie = team.people[EDDIE]!.page
  await openShown(eddie, team, settings, eddie.locator('[data-accept-one-by-one-read-only]'))
  await expect(eddie.locator('[data-accept-one-by-one-read-only]')).toHaveText(en('web.settings.ai.oneByOne.onReadOnly'))

  await page.goto(list)
  await expect(all(page)).toHaveAttribute('data-take-over-all-clean', '4')
  await expect(row(page, 'Sign in with a code').locator('[data-page-alone]')).toHaveText(en('specs.takeOver.oneByOne'))
  await all(page).click()
  await expect(bar(page, 'done')).toBeVisible(soon)
  await expect(row(page, 'Sign in with a code')).toHaveCount(1)
  await expect(all(page)).toHaveCount(0)
  await row(page, 'Sign in with a code').locator('[data-page-take]').click()
  await expect(page.locator('[data-page-taken]').filter({ hasText: 'Sign in with a code' })).toHaveCount(1)
  const specs = await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} } as never) as { items: Array<{ title: string }> }
  expect(specs.items.map((s) => s.title)).toEqual(['Sign in with a code'])
  await page.reload()
  await expect(page.locator('[data-page-taken]')).toHaveCount(5)
})

test('sending on a phone, from 390 to 320 pixels, light and dark, and with the keyboard alone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { list } = await shop(team, { [EDDIE]: 'editor' })
  await page.goto(list)
  await page.locator('[data-take-over-send]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-send-to]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-take-over-send]')).toBeFocused()

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
  const hand = await phone.newPage()
  await hand.goto(list)
  await hand.locator('[data-take-over-send]').tap()
  await expect(hand.locator('[data-send-to]')).toBeVisible()
  expect(await missedByThumb(hand, 'dialog[open]')).toEqual([])
  for (const width of [390, 320]) {
    await hand.setViewportSize({ width, height: 844 })
    expect(await sideways(hand), `at ${width}`).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await hand.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(hand, { include: 'dialog[open]' })
    }
  }
  await hand.locator('[data-send-pick="none"]').tap()
  await expect(hand.locator('[data-send-pages="0"]')).toBeDisabled()
  await hand.locator('[data-send-pick="all"]').tap()
  await hand.locator('[data-send-to]').selectOption({ label: 'Eddie Editor' })
  await hand.locator('[data-send-pages="8"]').tap()
  await expect(hand.locator('[data-take-over-sent="8"]')).toBeVisible()
  expect(await missedByThumb(hand)).toEqual([])
  expect(await sideways(hand)).toEqual([])
  await phone.close()
})
