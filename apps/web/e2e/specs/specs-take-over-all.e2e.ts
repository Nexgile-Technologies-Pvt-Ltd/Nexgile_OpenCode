/**
 * BIG-3 (#2267): every page of the agent that has no flag is taken over with one press, and taken back for a day, on the local stack with the
 * switch `specs.full_depth` (a fresh organisation per test; the answers are written into the database as the agent leaves them, so no model is needed).
 *
 * - **The normal way**: the press, how far it is, what the pages hold; those with a flag stay; the tree is right; Undo brings everything back; and a
 *   page says in its history together with which others it came.
 * - **What stays, and what fails**: a page that somebody works with stays and says why; one that could not be made is named and tried again; one
 *   that got a flag meanwhile waits.
 * - **At once**: a double press, two tabs, a reload in the middle.
 * - **Those with a flag** go with a press of their own, and **Create all** in the chat takes everything with one, both with Undo (found in the walk of #2226).
 * - **A change** of a page that exists goes the same way, and one of a page that somebody else changed in the last day has a flag.
 * - **A long run**: the same from its pages.
 * - **What fails**: five seconds for each answer, a server that answers 500, no connection, a sign-in that ends.
 * - **The screens**: 1440 to 320 pixels, light and dark, a finger, the keyboard alone, and 1,000 pages.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInEnds } from '../support/people.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { systemSql } from './support/chat-turns.ts'
import { watchMotion } from './support/less-motion.ts'
import { caretAtEndOf, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'
import { chatWithPages, openPoint, runOfPages, shopPages, small, type Written } from './support/written-pages.ts'

const KEY = 'SHOP'
const [OLIVIA, EDDIE, VIC] = ['owner@acme.test', 'editor@acme.test', 'viewer@acme.test']
const soon = { timeout: 30_000 }

const row = (page: Page, title: string) => page.locator('[data-page-to-take]').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
const taken = (page: Page) => page.locator('[data-page-taken]')
const all = (page: Page) => page.locator('[data-take-over-all-clean]')
const bar = (page: Page, state?: string) => page.locator(state ? `[data-take-bar="${state}"]` : '[data-take-bar]')
const undo = (page: Page) => page.locator('[data-take-undo]')
const named = (page: Page, what: 'failed' | 'flagged' | 'stays') => page.locator(`[data-take-named="${what}"]`)
const flagged = (page: Page) => page.locator('[data-take-over-panel="take-over-flagged"] h4')

/** The shop with the switch on, and one answer of `person` with its eight pages, three of them with a flag. */
async function shop(team: SpecsTeam, person = OLIVIA) {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Alpine Outfitters', key: KEY })
  const against = await openPoint(team, project.id, 1, 'contradiction', 'The handbook lets a customer cancel until the order is shipped, the code refuses once it is paid')
  const unclear = await openPoint(team, project.id, 2, 'assumption', 'A basket is kept for 30 days')
  const chat = await chatWithPages(team, project.id, person, [shopPages(against, unclear)])
  const home = specsPaths.project(team.orgSlug, KEY)
  return { project, chat, home, list: `${home}/take-over?chat=${chat.chatId}` }
}
/** The features and designs of the project: name, the one above it, and the id of the document. */
async function made(team: SpecsTeam, projectId: string): Promise<Array<{ name: string; under: string | null; id: string }>> {
  const out = await systemSql([`select coalesce(json_agg(json_build_object('name', d.name, 'under', u.name, 'id', d.id) order by d.name), '[]') as items from spec_documents d left join spec_documents u on u.id = d.parent_id
    where d.project_id = '${projectId}' and d.kind in ('feature', 'system_design') and d.deleted_at is null and d.spec_id is null`])
  return (JSON.parse(out) as [[{ items: Array<{ name: string; under: string | null; id: string }> }]])[0][0].items
}
/** The requests that press, from now on. */
function presses(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (r.method() === 'POST' && path.includes('/page-takes')) seen.push(path.replace(/.*\/page-takes/, ''))
  })
  return seen
}

test('one press takes over the five without a flag, those with one stay, Undo brings all of it back, and the history names the others', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const { project, chat, home } = await shop(team)
  await page.goto(`${home}/ask?chat=${chat.chatId}`)
  await page.locator('[data-proposals-read-all="8"]').click()
  await expect(all(page)).toHaveText(en('specs.takeOver.all.accept_other', { count: 5, n: '5' }))
  // what "without a flag" means stands there, and the button is described by it
  await expect(page.locator('[data-take-over-means]')).toHaveText(en('specs.takeOver.all.means'))
  await expect(all(page)).toHaveAccessibleDescription(en('specs.takeOver.all.means'))
  await expectNoSeriousViolations(page)

  const steps = page.locator('nav[data-project-menu] [data-place="getStarted"]')
  await expect(steps).toContainText('0 of 6')
  const requests = presses(page)
  await all(page).click()
  await expect(bar(page, 'done')).toBeVisible(soon)
  // #2231: the menu says so at once, and not a minute later
  await expect(steps).not.toContainText('0 of 6')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  expect(requests).toEqual([''])
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.done_other', { count: 5, n: '5' }))
  await expect(page.locator('[data-take-holds]')).toHaveText([en('specs.takeOver.criteria_other', { count: 6, n: '6' }), en('specs.takeOver.all.designs_one', { count: 1, n: '1' })].join(', '))
  await expect(bar(page)).toContainText(en('specs.takeOver.all.forADay'))
  await expect(taken(page)).toHaveCount(5)
  await expect(flagged(page)).toHaveText(['Cancel an order', 'Grace period', 'Basket'])
  await expect(all(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  const five = [['catalogue-and-search', null], ['ordering', null], ['ordering-service', null], ['pay-for-an-order', 'ordering'], ['register-and-sign-in', null]]
  const docs = await made(team, project.id)
  expect(docs.map((d) => [d.name, d.under])).toEqual(five)
  expect(await storedMarkdown(team, docs.find((d) => d.name === 'pay-for-an-order')!.id)).toContain('### REQ-PAY-001: Pay for an order by card or on account')

  // it stands there after a reload too
  await page.reload()
  await expect(undo(page)).toBeVisible()
  await undo(page).click()
  await expect(bar(page, 'undone')).toBeVisible(soon)
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.undone_other', { count: 5, n: '5' }))
  await expect(taken(page)).toHaveCount(0)
  await expect(page.locator('[data-page-to-take]')).toHaveCount(8)
  expect(await made(team, project.id)).toEqual([])
  await expectNoSeriousViolations(page)

  // and once more; the first two with a flag are opened one after the other
  await all(page).click()
  await expect(bar(page, 'done')).toBeVisible(soon)
  await expect(taken(page)).toHaveCount(5)
  expect((await made(team, project.id)).map((d) => [d.name, d.under])).toEqual(five)
  await row(page, 'Cancel an order').locator('[data-page-read]').click()
  await expect(page.locator('[data-page-open] > header h2')).toHaveText('Cancel an order')
  await page.locator('[data-page-step="after"]').click()
  await expect(page.locator('[data-page-open] > header h2')).toHaveText('Grace period')
  await page.locator('[data-page-step="before"]').click()
  await expect(page.locator('[data-page-open] > header h2')).toHaveText('Cancel an order')
  await page.locator('[data-page-accept]').click()
  await expect(page.locator('[data-page-open] > header h2')).toHaveText('Grace period')

  await page.goto(`${home}/history?show=versions`)
  const entry = (title: string) => page.locator('[data-history-row]').filter({ has: page.locator('[data-history-document]').filter({ hasText: title }) }).locator('[data-version-taken-over]')
  await expect(entry('Register and sign in')).toHaveText(en('specs.versions.takenOverWithMore_one', { name: 'Olivia Owner', names: 'Ordering, Pay for an order, Catalogue and search', count: 1 }))
  await expect(entry('Cancel an order')).toHaveText(en('specs.versions.takenOver', { name: 'Olivia Owner' }))
})

test('those with a flag go with one press too, which says what becomes of the flags: each stands open in its page, and Undo has them wait with it again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { project, list } = await shop(team)
  await page.goto(list)
  const press = page.locator('[data-take-over-all-flagged]')
  await expect(press).toHaveText(en('specs.takeOver.all.acceptFlagged_other', { count: 3, n: '3' }))
  await expect(press).toHaveAccessibleDescription(en('specs.takeOver.all.flaggedMeans'))
  await expectNoSeriousViolations(page)
  await press.press('Enter')
  await expect(bar(page, 'done')).toBeVisible(soon)
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.done_other', { count: 3, n: '3' }))
  await expect(named(page, 'flagged')).toHaveCount(0)
  await expect(flagged(page)).toHaveCount(0)
  // the others wait for their own press, and it is still there
  await expect(all(page)).toHaveText(en('specs.takeOver.all.accept_other', { count: 5, n: '5' }))
  const docs = await made(team, project.id)
  expect(docs.map((d) => d.name)).toEqual(['basket', 'cancel-an-order', 'grace-period'])

  await undo(page).click()
  await expect(bar(page, 'undone')).toBeVisible(soon)
  expect(await made(team, project.id)).toEqual([])
  await expect(flagged(page)).toHaveText(['Cancel an order', 'Grace period', 'Basket'])
  await expect(press).toBeVisible()
})

test('Create all in the chat is one press: the bar says how far it is, what somebody accepted before stays out, and Undo has every card wait again', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { project, chat, home } = await shop(team)
  await page.goto(`${home}/ask?chat=${chat.chatId}`)
  const createAll = page.locator('[data-proposals-create-all]')
  await expect(createAll).toHaveText(en('specs.agent.chat.proposal.createAll_other', { count: 8 }))
  const requests = presses(page)
  await createAll.dblclick()
  await expect(bar(page, 'done')).toBeVisible(soon)
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.done_other', { count: 8, n: '8' }))
  expect(requests).toEqual([''])
  await expect(createAll).toHaveCount(0)
  expect(await made(team, project.id)).toHaveLength(8)
  await expectNoSeriousViolations(page)
  await undo(page).click()
  await expect(bar(page, 'undone')).toBeVisible(soon)
  expect(await made(team, project.id)).toEqual([])
  await expect(createAll).toHaveText(en('specs.agent.chat.proposal.createAll_other', { count: 8 }))

  // one is created by its own card; the press takes the other seven, and after a reload the list has the bar with Undo
  await page.locator('[data-proposal-apply]').first().click()
  await expect(createAll).toHaveText(en('specs.agent.chat.proposal.createAll_other', { count: 7 }), soon)
  await createAll.click()
  await expect(bar(page, 'done')).toBeVisible(soon)
  await page.locator('[data-proposals-read-all="8"]').click()
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.done_other', { count: 7, n: '7' }))
  await undo(page).click()
  await expect(bar(page, 'undone')).toBeVisible(soon)
  expect(await made(team, project.id)).toHaveLength(1)
})

test('a page that somebody works with stays and says why; a name that is taken meanwhile is named and tried again; a flag that came meanwhile keeps a page out', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { project, chat, list } = await shop(team)
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const params = { orgId: team.orgId, projectId: project.id }
  await page.goto(list)
  await expect(all(page)).toBeVisible()
  // while the list is open, somebody makes a page with one of the names, and a source of another one is open to discussion again. The list reads
  // itself anew with each change of the project: here it hears of none before the press
  const [isPressed, reads] = [gate(), /\/agent-chats\/[^/]+\/pages(\?|$)/]
  await page.route(reads, (route) => isPressed.promise.then(() => route.continue()))
  const other = await clientOf(team, team.people[EDDIE]!).call('specs.projectDocs.create', { params, body: { kind: 'feature', title: 'Catalogue and search', name: 'catalogue-and-search' } })
  const doubt = await openPoint(team, project.id, 3, 'contradiction', 'Two pages say how somebody signs in')
  await systemSql([`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{6,sources}', '[{"anchor":"REQ-REG-001","anchorText":"Sign in with an email address","point":"${doubt}"}]') where id = '${chat.messageIds[0]}'`])
  const press = page.waitForRequest((r) => r.method() === 'POST' && /\/page-takes$/.test(new URL(r.url()).pathname))
  await all(page).click()
  await press
  isPressed.open()
  await expect(bar(page, 'done')).toBeVisible(soon)
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.done_other', { count: 3, n: '3' }))
  await expect(named(page, 'failed')).toContainText('Catalogue and search')
  await expect(named(page, 'flagged')).toContainText('Register and sign in')
  await expect(named(page, 'flagged')).toContainText('Two pages say how somebody signs in')
  await expect(flagged(page)).toContainText(['Register and sign in'])
  await expectNoSeriousViolations(page)

  // the name is free again
  await clientOf(team, team.people[EDDIE]!).call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: other.id }, body: { title: 'Another catalogue', name: 'another-catalogue' } })
  await page.locator('[data-take-again]').click()
  await expect(named(page, 'failed')).toHaveCount(0, soon)
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.done_other', { count: 4, n: '4' }))

  // Eddie comments on one page; Undo takes back the others and names this one, and the page above it stays with it
  const pay = (await made(team, project.id)).find((d) => d.name === 'pay-for-an-order')!
  await clientOf(team, team.people[EDDIE]!).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: pay.id }, body: { anchor: { type: 'document' }, body: 'Which cards?' } })
  await undo(page).click()
  await expect(bar(page, 'undone')).toBeVisible(soon)
  await expect(page.locator('[data-take-words]')).toHaveText(en('specs.takeOver.all.undone_other', { count: 2, n: '2' }))
  await expect(named(page, 'stays').getByRole('listitem')).toHaveCount(2)
  await expect(named(page, 'stays').getByRole('listitem').filter({ hasText: 'Pay for an order' })).toContainText(en('specs.takeOver.stays.comment'))
  await expect(named(page, 'stays').getByRole('listitem').filter({ hasText: /^Ordering:/ })).toContainText(en('specs.takeOver.stays.under'))
  await expect(undo(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  expect((await made(team, project.id)).map((d) => d.name)).toEqual(['another-catalogue', 'ordering', 'pay-for-an-order'])
  await named(page, 'stays').getByRole('link', { name: 'Pay for an order' }).click()
  await expect(page).toHaveURL(/\/features\/pay-for-an-order$/)
})

test('a double press, two tabs at the same moment and a reload in the middle: every page once, and both tabs show the same', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const { project, home } = await shop(team)
  const chat = await chatWithPages(team, project.id, OLIVIA, [Array.from({ length: 20 }, (_, i): Written => ({ title: `Part ${i + 1}`, name: `part-${i + 1}`, markdown: small('PRT', `Do thing ${i + 1}`) }))], { title: 'Twenty pages' })
  const second = await page.context().newPage()
  for (const tab of [page, second]) {
    await tab.goto(`${home}/take-over?chat=${chat.chatId}`)
    await expect(all(tab)).toHaveAttribute('data-take-over-all-clean', '20')
  }
  const requests = presses(page)
  await Promise.all([all(page).dblclick(), all(second).click()])
  await expect(bar(page)).toBeVisible()
  await page.reload()
  for (const tab of [page, second]) {
    await expect(bar(tab, 'done')).toBeVisible(soon)
    await expect(taken(tab)).toHaveCount(20, soon)
  }
  expect(requests.length).toBeLessThanOrEqual(1)
  expect((await made(team, project.id)).map((d) => d.name).filter((name) => name.startsWith('part-'))).toHaveLength(20)
  // taken back in one tab: the other one hears of it when somebody comes back to it
  await undo(second).click()
  await expect(bar(second, 'undone')).toBeVisible(soon)
  await page.bringToFront()
  await page.reload()
  await expect(page.locator('[data-page-to-take]')).toHaveCount(20)
  expect(await made(team, project.id)).toEqual([])
})

test('two people take over pages of the same names at the same moment: each is there once; what somebody writes in stays; who may only read by now takes nothing back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { project, home } = await shop(team)
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const eddies = team.people[EDDIE]!.page
  const twelve = (who: string) => Array.from({ length: 12 }, (_, i): Written => ({ title: `Part ${i + 1}`, name: `part-${i + 1}`, markdown: small('PRT', `Do thing ${i + 1} as ${who} says`) }))
  const both = [[page, OLIVIA, 'Olivia'], [eddies, EDDIE, 'Eddie']] as const
  for (const [one, email, who] of both) {
    const chat = await chatWithPages(team, project.id, email, [twelve(who)], { title: `The parts of ${who}` })
    await openShown(one, team, `${home}/take-over?chat=${chat.chatId}`, all(one))
    await expect(all(one)).toHaveAttribute('data-take-over-all-clean', '12')
  }
  await Promise.all(both.map(([one]) => all(one).click()))
  for (const [one] of both) await expect(bar(one, 'done')).toBeVisible(soon)

  // each name once, whoever was first, and the other one reads which could not be taken over
  const parts = async () => (await made(team, project.id)).filter((d) => d.name.startsWith('part-'))
  expect((await parts()).map((d) => d.name).sort()).toEqual(twelve('').map((w) => w.name!).sort())
  const count = async (one: Page) => (await taken(one).count())
  await expect.poll(async () => (await count(page)) + (await count(eddies)), soon).toBe(12)
  for (const [one] of both) {
    const missing = 12 - (await count(one))
    if (missing > 0) await expect(named(one, 'failed').getByRole('listitem')).toHaveCount(missing)
  }

  // whoever has more of them takes them back while the other one writes in one
  const [[first], [second]] = (await count(page)) >= (await count(eddies)) ? [both[0], both[1]] : [both[1], both[0]]
  const title = (await taken(first).first().locator('[dir=auto]').innerText()).trim()
  const held = (await parts()).find((d) => d.name === title.toLowerCase().replace(' ', '-'))!
  const writing = await second.context().newPage()
  await openShown(writing, team, `${home}/features/${held.name}`, writing.locator('[data-editor-ready="true"]'))
  await caretAtEndOf(writing, 'say why.')
  await writing.keyboard.type(' Nobody waits for it.')
  await untilStored(team, held.id, (text) => text.includes('Nobody waits for it.'), 'the sentence of the other person')
  const before = await count(first)
  await undo(first).click()
  await expect(bar(first, 'undone')).toBeVisible(soon)
  await expect(named(first, 'stays').getByRole('listitem')).toHaveText([new RegExp(`^${title}.*${en('specs.takeOver.stays.text')}`)])
  expect((await parts()).length).toBe(12 - before + 1)
  await expect(writing.locator('[data-editor-ready]')).toContainText('Nobody waits for it.')
  await writing.close()

  // Eddie takes one more over, and may only read before taking it back
  const last = await chatWithPages(team, project.id, EDDIE, [[{ title: 'The last one', name: 'the-last-one', markdown: small('LST', 'End here') }]], { title: 'One more' })
  await openShown(eddies, team, `${home}/take-over?chat=${last.chatId}`, all(eddies))
  await all(eddies).click()
  await expect(bar(eddies, 'done')).toBeVisible(soon)
  await addProjectMember(team, project.id, EDDIE, 'viewer')
  await expect(undo(eddies)).toHaveCount(0, soon)
  await expect(bar(eddies, 'done')).toBeVisible()
  expect((await made(team, project.id)).map((d) => d.name)).toContain('the-last-one')
})

test('somebody who may only read sees no press; the pages of a long run are taken over by who started it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }, { email: EDDIE, orgRole: 'editor' }])
  const { project, home, chat } = await shop(team)
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const { runId } = await runOfPages(team, project.id, chat, ['Ordering', 'Cancel an order', 'Pay for an order'])
  for (const person of [VIC, EDDIE]) {
    const theirs = team.people[person]!.page
    await openShown(theirs, team, `${home}/take-over?run=${runId}`, theirs.locator('[data-take-over-list="3"]'))
    await expect(all(theirs)).toHaveCount(0)
    await expect(theirs.locator('[data-take-over-send]')).toHaveCount(0)
  }
  await page.goto(`${home}/recovery?run=${runId}`)
  await page.locator('[data-work-read-ready]').click()
  await expect(all(page)).toHaveAttribute('data-take-over-all-clean', '2')
  await all(page).click()
  await expect(bar(page, 'done')).toBeVisible(soon)
  expect((await made(team, project.id)).map((d) => [d.name, d.under])).toEqual([['ordering', null], ['pay-for-an-order', 'ordering']])
  // the run knows it
  await page.goBack()
  await expect(page.locator('[data-work-read-ready]')).toBeVisible()
  const vics = team.people[VIC]!.page
  await vics.reload()
  await expect(taken(vics)).toHaveCount(2)
  await expect(undo(vics)).toHaveCount(0)
})

test('every answer takes five seconds, the server answers 500, the line is gone, the sign-in ends: a waiting state, one sentence, and nothing is lost', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/./)
  const team = await specsTeam(browser, [])
  const { project, list } = await shop(team)
  await page.goto(list)
  await expect(all(page)).toBeVisible()
  const takes = /\/page-takes(\/|$)/
  await page.route(takes, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"Internal"}}' }))
  await all(page).click()
  const alert = page.locator('[data-take-over-list]').getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(all(page)).toBeEnabled()
  await expect(page.locator('[data-page-to-take]')).toHaveCount(8)
  await page.unroute(takes)
  await page.context().setOffline(true)
  await all(page).click()
  await expect(alert).toBeVisible()
  await page.context().setOffline(false)

  await page.route(takes, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    // the page asks again how far it is while it waits: the last of these is let go below
    await route.continue().catch(() => undefined)
  })
  await all(page).click()
  await expect(all(page)).toHaveText(en('specs.takeOver.accepting'))
  await expect(all(page)).toBeDisabled()
  await expect(bar(page, 'done')).toBeVisible(soon)
  await page.unroute(takes)
  await expect(taken(page)).toHaveCount(5)

  await signInEnds(page, undo(page))
  expect(await made(team, project.id)).toHaveLength(5)
})

test('nothing scrolls sideways from 1440 to 320 pixels while it works and after it, light and dark; with a finger and with the keyboard alone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const { project, list, chat } = await shop(team)
  // one that fails and one that stays, with a long name
  const long = `Ünï ${'Rechnungsverarbeitungsgrundlagen '.repeat(5)}<b>أهلا</b> 🧾`.slice(0, 190)
  await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'feature', title: 'Catalogue and search', name: 'catalogue-and-search' } })
  await systemSql([`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{5,title}', to_jsonb('${long}'::text)) where id = '${chat.messageIds[0]}'`])
  await page.goto(list)
  const moves = await watchMotion(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // the keyboard alone: to the button, the press, and on to Undo
  await page.locator('[data-take-over-title]').focus()
  for (let i = 0; i < 6 && !(await all(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(all(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(bar(page, 'done')).toBeVisible(soon)
  await expect(undo(page)).toBeFocused()
  expect(await moves()).toEqual([])
  await expect(named(page, 'failed')).toContainText('<b>')
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await sideways(page), `at ${width}`).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }
  await page.keyboard.press('Enter')
  await expect(bar(page, 'undone')).toBeVisible(soon)
  await expect(all(page)).toBeVisible()

  const phone = await browser.newContext({ ...page.viewportSize()!, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
  const small = await phone.newPage()
  await small.goto(list)
  await expect(all(small)).toBeVisible()
  expect(await missedByThumb(small)).toEqual([])
  await all(small).tap()
  await expect(bar(small, 'done')).toBeVisible(soon)
  expect(await missedByThumb(small)).toEqual([])
  expect(await sideways(small)).toEqual([])
  // two that stay, one above the other
  for (const doc of (await made(team, project.id)).filter((d) => ['ordering-service', 'register-and-sign-in'].includes(d.name)))
    await clientOf(team).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: doc.id }, body: { anchor: { type: 'document' }, body: 'Is this so?' } })
  await undo(small).tap()
  await expect(bar(small, 'undone')).toBeVisible(soon)
  await expect(named(small, 'stays').getByRole('link')).toHaveCount(2)
  expect(await missedByThumb(small)).toEqual([])
  expect(await sideways(small)).toEqual([])
  await phone.close()
})

test('1,000 pages go with one press; the project can be used meanwhile, and Undo brings them back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Alpine Outfitters', key: KEY })
  const many = Array.from({ length: 50 }, (_, a) => Array.from({ length: 20 }, (_, i): Written => ({ title: `Page ${a * 20 + i + 1}`, name: `page-${a * 20 + i + 1}`, markdown: small('PGE', `Do thing ${a * 20 + i + 1}`) })))
  const chat = await chatWithPages(team, project.id, OLIVIA, many, { title: 'A thousand pages' })
  const home = specsPaths.project(team.orgSlug, KEY)
  const few = await chatWithPages(team, project.id, OLIVIA, [many[0]!.slice(0, 5).map((p) => ({ ...p, name: `${p.name}-few` }))], { title: 'Five pages' })
  const shownAfter = async (chatId: string) => {
    const times: number[] = []
    const answers: number[] = []
    for (let i = 0; i < 5; i++) {
      const from = Date.now()
      const answered = page.waitForResponse((r) => r.url().includes(`/agent-chats/${chatId}/pages`))
      await page.goto(`${home}/take-over?chat=${chatId}`)
      const { requestStart, responseEnd } = (await answered).request().timing()
      await expect(page.locator('[data-page-to-take]').first()).toBeVisible()
      times.push(Date.now() - from)
      answers.push(Math.round(responseEnd - requestStart))
    }
    return `${times.join(', ')} ms, the answer of the service ${answers.join(', ')} ms`
  }
  console.log(`5 pages stand there after ${await shownAfter(few.chatId)}`)
  console.log(`1,000 pages stand there after ${await shownAfter(chat.chatId)}`)
  const count = Number(await all(page).getAttribute('data-take-over-all-clean'))
  const pressed = Date.now()
  await all(page).click()
  await expect(bar(page, 'working')).toBeVisible(soon)
  console.log(`the press on ${count} pages is answered after ${Date.now() - pressed} ms`)
  // meanwhile another page of the project
  const other = await page.context().newPage()
  const from = Date.now()
  await other.goto(home)
  await expect(other.locator('section[data-waits]')).toBeVisible()
  console.log(`the home of the project opens meanwhile in ${Date.now() - from} ms`)
  await other.close()
  await expect(bar(page, 'done')).toBeVisible({ timeout: 400_000 })
  console.log(`${count} pages are there after ${Math.round((Date.now() - pressed) / 1000)} s`)
  await expect(page.locator('[data-take-over-panel="take-over-taken"]')).toHaveAttribute('data-count', String(count))
  const back = Date.now()
  await undo(page).click()
  await expect(bar(page, 'undone')).toBeVisible({ timeout: 400_000 })
  console.log(`they are taken back after ${Math.round((Date.now() - back) / 1000)} s`)
  await expect(all(page)).toHaveAttribute('data-take-over-all-clean', String(count))
  expect(await made(team, project.id)).toEqual([])
})

test('WLK-1: once all of it is in the project the page says how it goes on: with the plan that a chat began, and with what the report of a run has to decide', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // no model is set up here: a chat that is started says so, where the page still stands when that answer comes
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [])
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const project = await createProject(team, { name: 'Laundry room', key: KEY })
  const home = specsPaths.project(team.orgSlug, KEY)
  const goOn = page.getByRole('button', { name: en('specs.agent.getStarted.planGoOn'), exact: true })
  const chat = await chatWithPages(team, project.id, OLIVIA, [[
    { title: 'Problem and goals', documentType: 'product', name: 'problem', markdown: '---\ninclusion: manual\n---\n\n# Problem and goals\n\n## The problem\n\nTwo flats stand in front of one machine.\n' },
    { title: 'Measures of success', documentType: 'product', name: 'measures', markdown: '# Measures of success\n\n- Booked in a minute\n' },
  ]])
  const save = (step: string) => systemSql([`insert into spec_workflow_runs (org_id, project_id, workflow, state, started_by) values ('${team.orgId}', '${project.id}', 'get_started', '{"step": "${step}", "product": "new"}'::jsonb, '${team.owner.userId}')
    on conflict (org_id, project_id, workflow) do update set state = excluded.state`])
  await save('features')

  await openShown(page, team, `${home}/take-over?chat=${chat.chatId}`, all(page))
  await expect(goOn, 'two pages wait: they come first').toHaveCount(0)
  // what a page says to agents about itself is no part of what a person reads here, and it is taken over with the page
  await row(page, 'Problem and goals').locator('[data-page-read]').click()
  await expect(page.locator('[data-written-page]')).toContainText('Two flats stand in front of one machine.', soon)
  await expect(page.locator('[data-written-page] .spec-front-matter')).toBeHidden()
  await openShown(page, team, `${home}/take-over?chat=${chat.chatId}`, all(page))
  await all(page).click()
  await expect(taken(page)).toHaveCount(2, soon)
  await expect(goOn).toBeVisible(soon)
  await expectNoSeriousViolations(page)
  // the same words on the home, which had none before: the product documents have text now
  await openShown(page, team, home, page.locator('[data-get-started]'))
  await expect(page.locator('[data-get-started]')).toHaveText(en('specs.agent.getStarted.planGoOn'))
  await expect(page.locator('[data-get-started-resumes]')).toBeVisible()
  // and the press opens the chat of the agent with the words that go on with it
  await openShown(page, team, `${home}/take-over?chat=${chat.chatId}`, goOn)
  await goOn.click()
  await expect(page.locator('[data-agent-drawer]').filter({ visible: true }).first()).toBeVisible(soon)
  // the agent asked something in a chat of the plan and waits: that chat opens with its question, instead of a new one that asks the same again
  const asked = await chatWithPages(team, project.id, OLIVIA, [[]], { title: 'The plan' })
  const question = JSON.stringify([{ id: 'q1', kind: 'text', text: 'Which features come first?' }])
  await systemSql([
    `update spec_agent_chat_messages set text = 'One question first.', questions = '${question}'::jsonb, created_at = now() + interval '1 second' where id = '${asked.messageIds[0]}'`,
    `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, skill_ids, created_at)
      select gen_random_uuid(), '${team.orgId}', '${asked.chatId}', 'person', 'Get started', 'done', array_agg(id), now() from spec_documents where project_id = '${project.id}' and skill_source = 'builtin/get-started'`,
  ])
  await openShown(page, team, `${home}/take-over?chat=${chat.chatId}`, goOn)
  await goOn.click()
  const questions = page.locator('[data-agent-drawer] [data-chat-questions]')
  await expect(questions).toContainText('Which features come first?', soon)
  await expect(page.locator('[data-agent-drawer] [data-chat-message="person"]')).toHaveCount(1)
  // a plan that is over goes nowhere
  await save('done')
  await openShown(page, team, `${home}/take-over?chat=${chat.chatId}`, taken(page).first())
  await expect(goOn).toHaveCount(0)

  // a run that wrote two features: its report is the way on, and the home has what stands open in them
  const against = await openPoint(team, project.id, 1, 'contradiction', 'The brief says two slots a week, the minutes say three')
  const pages = shopPages(against, against)
  const written = await chatWithPages(team, project.id, OLIVIA, [pages.slice(0, 2)])
  const { runId } = await runOfPages(team, project.id, written, pages.slice(0, 2).map((p) => p.title))
  await systemSql([`update recovery_runs set state = 'done', pause = null, way = 'tree', tree_version = 1, ended_at = now() where id = '${runId}'`])
  const line = page.locator('[data-waits] [data-wait-kind="long_run"]')
  await openShown(page, team, `${home}/take-over?run=${runId}`, page.locator('[data-take-over-list="2"]'))
  const report = page.locator('[data-take-over-report]')
  await expect(report).toHaveCount(0)
  for (const press of [all(page), page.locator('[data-page-take]')]) if (await press.count()) await press.first().click()
  await expect(taken(page)).toHaveCount(2, soon)
  await expect(report).toHaveAttribute('href', `${home}/recovery/report?run=${runId}`)
  await openShown(page, team, home, line)
  await expect(line).toContainText(en('specs.project.waits.longRun.decisions'))
  await line.locator('[data-wait-go="decide"]').click()
  await expect(page).toHaveURL(new RegExp(`/recovery/report\\?run=${runId}$`))
})
